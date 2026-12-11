/**
 * Each Word signature in an imported file as evidence: read, checked against
 * the file, and tied to the file's bytes by their hash.
 */

import { hashArtifact, safeDrawingUrl, type DocxDiagnostic, type FieldValue, type WordSignatureEvidence } from "@scrivr/core";
import type { DocxPackageReader } from "../opc";
import { readWordSignatures } from "./read";
import { checkWordSignature } from "./verify";

export interface WordSignatureEvidenceSources {
  readonly bytes: Uint8Array;
  readonly pkg: DocxPackageReader;
  /** Field ids by their signature line's GUID, in upper case (`importedSignatureLines`). */
  readonly fieldIdsBySignatureLine: ReadonlyMap<string, string>;
  /** The parts the import built the document from, so a signature that leaves one out is reported. */
  readonly contentParts: ReadonlySet<string>;
  readonly warn: (diagnostic: Omit<DocxDiagnostic, "level">) => void;
}

export interface WordSignatureImport {
  /** The file's signatures, in the order its origin lists them; none for a file nobody signed. */
  readonly signatures: WordSignatureEvidence[];
  /** The value each intact signature gives the field whose line it signed. */
  readonly fieldValues: Record<string, FieldValue>;
}

export async function wordSignatureEvidence(sources: WordSignatureEvidenceSources): Promise<WordSignatureImport> {
  const { pkg, warn } = sources;
  const { signatures, signatureParts } = readWordSignatures({
    readText: (path) => pkg.readText(path),
    fieldIdsBySignatureLine: sources.fieldIdsBySignatureLine,
    warn,
  });
  if (signatures.length === 0) return { signatures: [], fieldValues: {} };
  // Only a signed file is hashed: the hash ties evidence to its bytes, and an unsigned file has none.
  const fileHash = await hashArtifact(sources.bytes);
  const evidence: WordSignatureEvidence[] = [];
  const fieldValues: Record<string, FieldValue> = {};
  for (const { signatureImage, ...reading } of signatures) {
    const check = await checkWordSignature(reading.part, pkg, signatureParts);
    if (check.status.kind === "broken") {
      warn({ code: "word-signature-broken", message: `The Word signature in ${reading.part} is broken: ${check.status.reason}` });
    }
    // Only an intact signature misleads by what it leaves out: a broken one is reported, and an unchecked one claims nothing.
    const uncoveredContent = check.uncoveredParts.filter((part) => sources.contentParts.has(part));
    if (check.status.kind === "intact" && uncoveredContent.length > 0) {
      warn({
        code: "word-signature-uncovered-parts",
        message:
          `The Word signature in ${reading.part} does not cover ${uncoveredContent.join(", ")}, ` +
          `which the document was imported from; a change there would not break it`,
      });
    }
    evidence.push({ ...reading, status: check.status, uncoveredParts: check.uncoveredParts, fileHash });
    // A broken or unchecked signature is not a pass, and a filled field would print as signed.
    if (check.status.kind !== "intact" || reading.fieldId === null) continue;
    const value = signedValue(signatureImage, reading.signerText, reading.signedAt);
    if (value) fieldValues[reading.fieldId] = value;
    else {
      warn({
        code: "word-signature-image-not-printable",
        message:
          `The Word signature in ${reading.part} has no typed text, and its picture is not a PNG or JPEG a record can print; ` +
          `its field is left empty`,
      });
    }
  }
  return { signatures: evidence, fieldValues };
}

/** The signer's picture when it prints as a PNG or JPEG, else what they typed; `null` when neither. */
function signedValue(image: string | null, text: string | null, signedAt: string | null): FieldValue | null {
  const dated = signedAt === null ? {} : { signedAt };
  const src = image === null ? null : (safeDrawingUrl(`data:image/png;base64,${image}`) ?? safeDrawingUrl(`data:image/jpeg;base64,${image}`));
  if (src !== null) return { kind: "image", src, ...dated };
  return text === null ? null : { kind: "text", text, ...dated };
}
