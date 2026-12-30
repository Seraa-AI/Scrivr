/**
 * What a `.docx` signed in Word says about its signatures, as `importDocx`
 * reads it. Plain data: reading and checking it is `@scrivr/docx`'s, and
 * whether the signer's certificate is trusted is the host's call.
 */

/** The signer's certificate as the file carries it. */
export interface WordSignatureCertificate {
  /** The subject's distinguished name, most specific first (RFC 4514), e.g. `CN=Ann Lee,O=Acme`. */
  readonly subject: string;
  /** The issuer's distinguished name, in the same form. */
  readonly issuer: string;
  /** The serial number in upper-case hex, without the zero byte DER pads a positive number with. */
  readonly serialNumber: string;
  /** Start of the validity period, as an ISO timestamp. */
  readonly notBefore: string;
  /** End of the validity period, as an ISO timestamp. */
  readonly notAfter: string;
  /** The certificate's DER bytes, so a host can judge trust itself. */
  readonly der: Uint8Array;
}

/**
 * Whether the signature still matches the file. `"intact"` means the parts it
 * covers are unchanged and it verifies against the certificate in the file;
 * it says nothing of whether that certificate is to be trusted, nor of the
 * parts it does not cover (`coversDocument`, `uncoveredParts`). `"unchecked"`
 * is never a pass: it means Scrivr did not check, and `reason` says why.
 */
export type WordSignatureStatus =
  | { readonly kind: "intact" }
  | { readonly kind: "broken"; readonly reason: string }
  | { readonly kind: "unchecked"; readonly reason: string };

/** One Word signature in an imported file. */
export interface WordSignatureEvidence {
  /** The package part the signature is stored in, e.g. `_xmlsignatures/sig1.xml`. */
  readonly part: string;
  /**
   * The field whose signature line was signed, or `null` for a signature on
   * no Scrivr field, such as one added from File > Info.
   */
  readonly fieldId: string | null;
  /**
   * When the signing program says it was signed, as an ISO timestamp in UTC;
   * `null` when the file states no real time. Not a trusted timestamp.
   */
  readonly signedAt: string | null;
  /** What the signer typed on the signature line, or `null`. */
  readonly signerText: string | null;
  /**
   * The signer's certificate, or `null` when the file carries none that can
   * be read. Only an `"intact"` signature is known to be this one's: under
   * any other status it is just the first the file lists.
   */
  readonly certificate: WordSignatureCertificate | null;
  readonly status: WordSignatureStatus;
  /**
   * Whether the signature covers everything the document was imported from:
   * it signs `word/document.xml` as the file's document and covers every part
   * and relationship read, and none the document names is missing. When it
   * does not, the text or pictures imported may not be what was
   * signed, even under an `"intact"` signature.
   */
  readonly coversDocument: boolean;
  /**
   * The package parts the signature does not cover, sorted: a change to one
   * would not break it. A relationships part is listed too when the import
   * reads from it anything but the relationships signed, the ones to the
   * signatures aside. The signature's own parts and `[Content_Types].xml` are
   * not listed. When Scrivr can't read which parts it covers, as for an
   * `"unchecked"` signature it stopped reading, every part is listed.
   */
  readonly uncoveredParts: readonly string[];
  /** `hashArtifact` of the imported bytes, naming the exact file this evidence came from. */
  readonly fileHash: string;
  /**
   * `contentHashOf` the document as imported, so `createSnapshot` can tell
   * whether what is sealed is still what this signature came with. The empty
   * line an editor keeps after a last heading, list or table is not a change.
   */
  readonly contentHash: string;
}

/** What an imported file showed, as `importDocx` returns it: the input to `createSnapshot`'s `evidence`. */
export interface ImportedFileEvidence {
  /** The document id the file carried (`importDocx`'s `documentId`), or `null`. */
  readonly documentId: string | null;
  readonly wordSignatures: readonly WordSignatureEvidence[];
}

/** A signer's certificate as a snapshot keeps it: the DER bytes as base64, so it survives `JSON.stringify`. */
export interface SealedWordSignatureCertificate extends Omit<WordSignatureCertificate, "der"> {
  /** The certificate's DER bytes, base64-encoded. */
  readonly der: string;
}

/** One Word signature as a snapshot keeps it. */
export interface SealedWordSignature extends Omit<WordSignatureEvidence, "certificate"> {
  readonly certificate: SealedWordSignatureCertificate | null;
}

/**
 * What an imported file showed, as a snapshot keeps it beside `fields`:
 * plain JSON, so a stored snapshot reads back the same with `JSON.parse`.
 */
export interface SealedEvidence {
  readonly documentId: string | null;
  readonly wordSignatures: readonly SealedWordSignature[];
}

/**
 * `evidence` as a snapshot keeps it: a copy, so a later change to what was
 * given changes nothing sealed. Throws when a certificate's `der` is not
 * bytes, as after a trip through JSON: the bytes it held can't be known.
 */
export function sealEvidence(evidence: ImportedFileEvidence): SealedEvidence {
  return {
    documentId: evidence.documentId,
    wordSignatures: evidence.wordSignatures.map((signature) => ({
      ...signature,
      status: { ...signature.status },
      uncoveredParts: [...signature.uncoveredParts],
      certificate: signature.certificate === null ? null : { ...signature.certificate, der: base64(signature.certificate.der) },
    })),
  };
}

function base64(bytes: unknown): string {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("A Word signature's certificate der is not bytes: pass the evidence as importDocx returned it, not read back from JSON");
  }
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
