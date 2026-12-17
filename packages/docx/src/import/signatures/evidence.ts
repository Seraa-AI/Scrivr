/**
 * Each Word signature in an imported file: read, checked against the file,
 * tied to the file's bytes by their hash, and, when it holds, the value it
 * gives the field whose signature line it signed.
 */

import { MAX_DRAWING_BYTES, hashArtifact, safeDrawingUrl, type DocxDiagnostic, type FieldValue, type WordSignatureEvidence } from "@scrivr/core";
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
  /**
   * The fields a signature names but leaves empty (broken, unchecked, not
   * covering the document, or with nothing to show): text typed into one in
   * Word must not stand in for the signature, or the field would print as
   * signed.
   */
  readonly emptiedFields: ReadonlySet<string>;
}

/** The file's signatures as evidence, and the fields the intact ones fill. */
export async function importWordSignatures(sources: WordSignatureEvidenceSources): Promise<WordSignatureImport> {
  const { pkg, warn } = sources;
  const { signatures, signatureParts } = readWordSignatures({
    readText: (path) => pkg.readText(path),
    fieldIdsBySignatureLine: sources.fieldIdsBySignatureLine,
    warn,
  });
  if (signatures.length === 0) return { signatures: [], fieldValues: {}, emptiedFields: new Set() };
  // Only a signed file is hashed: the hash ties evidence to its bytes, and an unsigned file has none.
  const fileHash = await hashArtifact(sources.bytes);
  const evidence: WordSignatureEvidence[] = [];
  const fieldValues: Record<string, FieldValue> = {};
  const emptiedFields = new Set<string>();
  for (const { signatureImage, ...reading } of signatures) {
    const check = await checkWordSignature(reading.part, pkg, signatureParts);
    if (check.status.kind === "broken") {
      warn({ code: "word-signature-broken", message: `The Word signature in ${reading.part} is broken: ${check.status.reason}` });
    }
    // Only an intact signature misleads by what it leaves out: a broken one is reported, and an unchecked one claims nothing.
    const uncoveredContent = check.uncoveredParts.filter((part) => sources.contentParts.has(part));
    // The line a signature names is found in the document's own parts: one it does not cover
    // could have had that line moved onto another field, so it fills none.
    const fills = check.status.kind === "intact" && reading.fieldId !== null && uncoveredContent.length === 0;
    if (check.status.kind === "intact" && uncoveredContent.length > 0) {
      warn({
        code: "word-signature-uncovered-parts",
        message:
          `The Word signature in ${reading.part} does not cover ${uncoveredContent.join(", ")}, ` +
          `which the document was imported from; a change there would not break it` +
          (reading.fieldId === null ? "" : `, so its field is left empty`),
      });
    }
    evidence.push({ ...reading, status: check.status, uncoveredParts: check.uncoveredParts, fileHash });
    // A broken or unchecked signature is not a pass, and a filled field would print as signed.
    if (reading.fieldId === null) continue;
    if (!fills) {
      emptiedFields.add(reading.fieldId);
      continue;
    }
    const picture = signatureImage === null ? null : printableDrawing(signatureImage);
    const dated = reading.signedAt === null ? {} : { signedAt: reading.signedAt };
    if (picture !== null) fieldValues[reading.fieldId] = { kind: "image", src: picture, ...dated };
    else if (reading.signerText !== null) fieldValues[reading.fieldId] = { kind: "text", text: reading.signerText, ...dated };
    else emptiedFields.add(reading.fieldId);
    if (signatureImage !== null && picture === null) {
      warn({
        code: "word-signature-image-not-printable",
        message:
          `The Word signature in ${reading.part} has a picture a record can't print (only a PNG or JPEG up to ${MAX_DRAWING_BYTES} bytes prints); ` +
          (reading.signerText === null ? "nothing was typed either, so its field is left empty" : "its field shows what the signer typed instead"),
      });
    } else if (signatureImage === null && reading.signerText === null) {
      warn({
        code: "word-signature-nothing-to-show",
        message: `The Word signature in ${reading.part} has no picture and nothing typed, so its field is left empty`,
      });
    }
  }
  // Another signature on the same line may still fill it.
  for (const fieldId of Object.keys(fieldValues)) emptiedFields.delete(fieldId);
  return { signatures: evidence, fieldValues, emptiedFields };
}

/** `image`, base64, as a drawing a record prints: a PNG or JPEG, told apart by its opening bytes. */
function printableDrawing(image: string): string | null {
  return safeDrawingUrl(`data:image/png;base64,${image}`) ?? safeDrawingUrl(`data:image/jpeg;base64,${image}`);
}
