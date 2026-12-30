/**
 * Each Word signature in an imported file: read, checked against the file,
 * tied to the file's bytes by their hash, and, when it holds, the value it
 * gives the field whose signature line it signed.
 */

import {
  MAX_DRAWING_BYTES,
  contentHashOf,
  hashArtifact,
  safeDrawingUrl,
  type DocxDiagnostic,
  type FieldValue,
  type WordSignatureEvidence,
  type WordSignatureStatus,
} from "@scrivr/core";
import type { Node as PmNode } from "@scrivr/core/pm";
import { relatedParts, type DocxPackageReader } from "../opc";
import { readWordSignatures, type WordSignatureReading } from "./read";
import { checkWordSignature } from "./verify";

type Warn = (diagnostic: Omit<DocxDiagnostic, "level">) => void;

/** What the package calls its main document, in the transitional form Word writes and the strict one. */
const MAIN_DOCUMENT_RELATIONSHIPS = [
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument",
];
/** The part the import reads as the main document, whatever the package names. */
const IMPORTED_DOCUMENT = "word/document.xml";

export interface WordSignatureEvidenceSources {
  readonly bytes: Uint8Array;
  /** The document as the import returns it. */
  readonly doc: PmNode;
  readonly pkg: DocxPackageReader;
  /** Field ids by their signature line's GUID, in upper case (`importedSignatureLines`). */
  readonly fieldIdsBySignatureLine: ReadonlyMap<string, string>;
  /** The parts the import built the document from, so a signature that leaves one out is reported. */
  readonly contentParts: ReadonlySet<string>;
  readonly warn: Warn;
}

export interface WordSignatureImport {
  /** The file's signatures, in the order its origin lists them; none for a file nobody signed. */
  readonly signatures: WordSignatureEvidence[];
  /** The value each intact signature gives the field whose line it signed. */
  readonly fieldValues: Record<string, FieldValue>;
  /**
   * The fields a signature names but leaves empty (broken, unchecked, not
   * covering the document, with nothing to show, or on a line signed twice):
   * text typed into one in Word must not stand in for the signature, or the
   * field would print as signed.
   */
  readonly emptiedFields: ReadonlySet<string>;
}

/** The file's signatures as evidence, and the fields the intact ones fill. */
export async function importWordSignatures(sources: WordSignatureEvidenceSources): Promise<WordSignatureImport> {
  const { pkg, warn } = sources;
  const { signatures, signatureParts } = readWordSignatures({
    pkg,
    fieldIdsBySignatureLine: sources.fieldIdsBySignatureLine,
    warn,
  });
  if (signatures.length === 0) return { signatures: [], fieldValues: {}, emptiedFields: new Set() };
  // Only a signed file is hashed: the hashes tie evidence to its bytes and content, and an unsigned file has none.
  const [fileHash, contentHash] = await Promise.all([hashArtifact(sources.bytes), contentHashOf(sources.doc)]);
  const evidence: WordSignatureEvidence[] = [];
  const fields = new FieldsSigned(warn);
  // A signer is shown the document the package names: were that another part, no signature is about this one.
  const otherDocuments = MAIN_DOCUMENT_RELATIONSHIPS.flatMap((type) => relatedParts((path) => pkg.readText(path), "", type).parts).filter(
    (part) => part.toLowerCase() !== IMPORTED_DOCUMENT,
  );
  for (const { element, signatureImage, ...reading } of signatures) {
    const { status, uncoveredParts } = await checkWordSignature(element, pkg, signatureParts);
    const uncoveredContent = uncoveredParts.filter((part) => sources.contentParts.has(part));
    const coversDocument = uncoveredContent.length === 0 && otherDocuments.length === 0;
    evidence.push({ ...reading, status, uncoveredParts, coversDocument, fileHash, contentHash });

    // The line a signature names is found in the document's own parts: one it does not cover
    // could have had that line moved onto another field, so it fills none.
    const holds = status.kind === "intact" && coversDocument;
    if (!holds) {
      const { code, why } = shortfall(status, uncoveredContent, otherDocuments);
      warn({ code, message: `The Word signature in ${reading.part} ${why}${reading.fieldId === null ? "" : "; its field is left empty"}` });
    }
    if (reading.fieldId !== null) fields.sign(reading.fieldId, holds ? shownValue({ ...reading, signatureImage }, warn) : null);
  }
  return { signatures: evidence, ...fields.result() };
}

/** Why a signature is no pass, as its warning says it. */
function shortfall(status: WordSignatureStatus, uncoveredContent: readonly string[], otherDocuments: readonly string[]): { code: string; why: string } {
  if (status.kind === "broken") return { code: "word-signature-broken", why: `is broken: ${status.reason}` };
  if (status.kind === "unchecked") return { code: "word-signature-unchecked", why: `was not checked: ${status.reason}` };
  const why =
    otherDocuments.length > 0
      ? `is about ${otherDocuments.join(", ")}, which the package names as its document, not ${IMPORTED_DOCUMENT}, which was imported`
      : `does not cover ${uncoveredContent.join(", ")}, which the document was imported from, and a change there would not break it`;
  return { code: "word-signature-uncovered-parts", why };
}

/** What a signature shows in its field: the signer's picture when a record can print it, else their typed text, else nothing. */
function shownValue({ part, signatureImage, signerText, signedAt }: Omit<WordSignatureReading, "element">, warn: Warn): FieldValue | null {
  const picture = signatureImage === null ? null : printableDrawing(signatureImage);
  if (signatureImage !== null && picture === null) {
    warn({
      code: "word-signature-image-not-printable",
      message:
        `The Word signature in ${part} has a picture a record can't print (only a PNG or JPEG up to ${MAX_DRAWING_BYTES} bytes prints); ` +
        (signerText === null ? "nothing was typed either, so its field is left empty" : "its field shows what the signer typed instead"),
    });
  } else if (signatureImage === null && signerText === null) {
    warn({
      code: "word-signature-nothing-to-show",
      message: `The Word signature in ${part} has no picture and nothing typed, so its field is left empty`,
    });
  }
  if (picture === null && signerText === null) return null;
  if (signedAt === null) {
    warn({
      code: "word-signature-undated",
      message: `The Word signature in ${part} states no time it was signed, so its field is filled without one; a certificate needs one`,
    });
  }
  const dated = signedAt === null ? {} : { signedAt };
  if (picture !== null) return { kind: "image", src: picture, ...dated };
  return signerText === null ? null : { kind: "text", text: signerText, ...dated };
}

/** The value each signed field ends with. Two signatures that hold on one line fill it with neither: anyone can add the second. */
class FieldsSigned {
  private readonly values = new Map<string, FieldValue | null>();
  private readonly signedTwice = new Set<string>();

  constructor(private readonly warn: Warn) {}

  sign(fieldId: string, value: FieldValue | null): void {
    if (this.signedTwice.has(fieldId)) return;
    if (value === null) {
      if (!this.values.has(fieldId)) this.values.set(fieldId, null);
    } else if (this.values.get(fieldId)) {
      this.signedTwice.add(fieldId);
      this.values.set(fieldId, null);
      this.warn({
        code: "word-signature-line-signed-twice",
        message: `More than one intact Word signature is on the signature line of field ${fieldId}, so it is left empty; which one counts is yours to decide from wordSignatures`,
      });
    } else this.values.set(fieldId, value);
  }

  result(): Pick<WordSignatureImport, "fieldValues" | "emptiedFields"> {
    const filled = [...this.values].flatMap(([id, value]): [string, FieldValue][] => (value === null ? [] : [[id, value]]));
    return {
      fieldValues: Object.fromEntries(filled),
      emptiedFields: new Set([...this.values].filter(([, value]) => value === null).map(([id]) => id)),
    };
  }
}

/** `image`, base64, as a drawing a record prints: a PNG or JPEG, told apart by its opening bytes. */
function printableDrawing(image: string): string | null {
  return safeDrawingUrl(`data:image/png;base64,${image}`) ?? safeDrawingUrl(`data:image/jpeg;base64,${image}`);
}
