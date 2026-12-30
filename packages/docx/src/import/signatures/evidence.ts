/**
 * Each Word signature in an imported file as evidence: read, checked against
 * the file, and tied to the file's bytes by their hash.
 */

import { hashArtifact, type DocxDiagnostic, type WordSignatureEvidence } from "@scrivr/core";
import { relatedParts, type DocxPackageReader } from "../opc";
import { readWordSignatures } from "./read";
import { checkWordSignature } from "./verify";

/** What the package calls its main document, in the transitional form Word writes and the strict one. */
const MAIN_DOCUMENT_RELATIONSHIPS = [
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
];
/** The part the import reads as the main document, whatever the package names. */
const IMPORTED_DOCUMENT = "word/document.xml";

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
    pkg,
    fieldIdsBySignatureLine: sources.fieldIdsBySignatureLine,
    warn,
  });
  if (signatures.length === 0) return [];
  // Only a signed file is hashed: the hash ties evidence to its bytes, and an unsigned file has none.
  const fileHash = await hashArtifact(sources.bytes);
  const evidence: WordSignatureEvidence[] = [];
  // A signer is shown the document the package names: were that another part, no signature is about this one.
  const otherDocuments = MAIN_DOCUMENT_RELATIONSHIPS.flatMap((type) => relatedParts((path) => pkg.readText(path), "", type).parts).filter(
    (part) => part.toLowerCase() !== IMPORTED_DOCUMENT,
  );
  for (const { element, ...reading } of signatures) {
    const { status, uncoveredParts } = await checkWordSignature(element, pkg, signatureParts);
    if (status.kind === "broken") {
      warn({ code: "word-signature-broken", message: `The Word signature in ${reading.part} is broken: ${status.reason}` });
    } else if (status.kind === "unchecked") {
      warn({ code: "word-signature-unchecked", message: `The Word signature in ${reading.part} was not checked: ${status.reason}` });
    }
    const uncoveredContent = uncoveredParts.filter((part) => sources.contentParts.has(part));
    const coversDocument = uncoveredContent.length === 0 && otherDocuments.length === 0;
    // Only an intact signature misleads by what it leaves out: any other is warned about above.
    if (status.kind === "intact" && !coversDocument) {
      const why =
        otherDocuments.length > 0
          ? `is about ${otherDocuments.join(", ")}, which the package names as its document, not ${IMPORTED_DOCUMENT}, which was imported`
          : `does not cover ${uncoveredContent.join(", ")}, which the document was imported from; a change there would not break it`;
      warn({ code: "word-signature-uncovered-parts", message: `The Word signature in ${reading.part} ${why}` });
    }
    evidence.push({ ...reading, status, uncoveredParts, coversDocument, fileHash });
  }
  return evidence;
}
