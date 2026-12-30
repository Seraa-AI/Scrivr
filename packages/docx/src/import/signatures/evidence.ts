/**
 * Each Word signature in an imported file as evidence: read, checked against
 * the file, and tied to the file's bytes by their hash.
 */

import { hashArtifact, type DocxDiagnostic, type WordSignatureEvidence } from "@scrivr/core";
import type { DocumentContent } from "../contentReads";
import type { DocxPackageReader } from "../opc";
import { readWordSignatures } from "./read";
import { checkWordSignature, inProse, signedFile } from "./verify";

/** The part the import reads as the main document, whatever the package names. */
const IMPORTED_DOCUMENT = "word/document.xml";

export interface WordSignatureEvidenceSources {
  readonly bytes: Uint8Array;
  readonly pkg: DocxPackageReader;
  /** Field ids by their signature line's GUID, in upper case (`importedSignatureLines`). */
  readonly fieldIdsBySignatureLine: ReadonlyMap<string, string>;
  /** What the import built the document from, so a signature that leaves any of it out is reported. */
  readonly content: DocumentContent;
  readonly warn: (diagnostic: Omit<DocxDiagnostic, "level">) => void;
}

/** The file's signatures, in the order its origin lists them; none for a file nobody signed. */
export async function wordSignatureEvidence(sources: WordSignatureEvidenceSources): Promise<WordSignatureEvidence[]> {
  const { pkg, warn } = sources;
  const { signatures, signatureParts } = readWordSignatures({
    pkg,
    fieldIdsBySignatureLine: sources.fieldIdsBySignatureLine,
    warn,
  });
  if (signatures.length === 0) return [];
  // Only a signed file is hashed: the hash ties evidence to its bytes, and an unsigned file has none.
  const fileHash = await hashArtifact(sources.bytes);
  const evidence: WordSignatureEvidence[] = [];
  // A part the document was built from is never one of the signatures' own, whatever it also passes as.
  const file = signedFile(pkg, new Set([...signatureParts].filter((part) => !sources.content.parts.has(part))));
  for (const [index, { element, ...reading }] of signatures.entries()) {
    const { status, uncoveredParts, certificate, documentPart } = await checkWordSignature(element, file, index);
    if (status.kind === "broken") {
      const unread = certificate === null ? "; no certificate it carries can be read" : "";
      warn({ code: "word-signature-broken", message: `The Word signature in ${reading.part} is broken: ${status.reason}${unread}` });
    } else if (status.kind === "unchecked") {
      warn({ code: "word-signature-unchecked", message: `The Word signature in ${reading.part} was not checked: ${status.reason}` });
    }
    const gap = coverageGap(pkg, sources.content, uncoveredParts, documentPart);
    // Only an intact signature misleads by what it leaves out: any other is warned about above.
    if (status.kind === "intact" && gap !== null) {
      warn({ code: "word-signature-uncovered-parts", message: `The Word signature in ${reading.part} ${gap}` });
    }
    evidence.push({ ...reading, certificate, status, uncoveredParts, coversDocument: gap === null, fileHash });
  }
  return evidence;
}

/** What a signature leaves out of the document as it was imported, or `null` when it covers it all. */
function coverageGap(pkg: DocxPackageReader, content: DocumentContent, uncoveredParts: readonly string[], documentPart: string | null): string | null {
  // A signer is shown the document the package names: were that another part, the signature is not about this one.
  if (documentPart === null) return "does not sign which part of the file is its document";
  if (documentPart !== pkg.entryOf(IMPORTED_DOCUMENT)) return `is about ${documentPart}, not ${IMPORTED_DOCUMENT}, which was imported`;
  const uncovered = uncoveredParts.filter((part) => content.parts.has(part));
  if (uncovered.length > 0) return `does not cover ${inProse(uncovered)}, which the document was imported from; a change there would not break it`;
  if (content.missing.length > 0) return `does not show what became of ${inProse(content.missing)}: the document names it, and the file does not hold it`;
  return null;
}
