/**
 * Each Word signature in an imported file as evidence: read, checked against
 * the file, and tied to the file's bytes by their hash.
 */

import { hashArtifact, type DocxDiagnostic, type WordSignatureEvidence } from "@scrivr/core";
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

/** The file's signatures, in the order its origin lists them; none for a file nobody signed. */
export async function wordSignatureEvidence(sources: WordSignatureEvidenceSources): Promise<WordSignatureEvidence[]> {
  const { pkg, warn } = sources;
  const { signatures, signatureParts } = readWordSignatures({
    readText: (path) => pkg.readText(path),
    fieldIdsBySignatureLine: sources.fieldIdsBySignatureLine,
    warn,
  });
  if (signatures.length === 0) return [];
  // Only a signed file is hashed: the hash ties evidence to its bytes, and an unsigned file has none.
  const fileHash = await hashArtifact(sources.bytes);
  const signed = { parts: pkg.list(), readBytes: (path: string) => pkg.readBytes(path), readText: (path: string) => pkg.readText(path) };

  const evidence: WordSignatureEvidence[] = [];
  for (const reading of signatures) {
    const check = await checkWordSignature(reading.part, signed, signatureParts);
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
  }
  return evidence;
}
