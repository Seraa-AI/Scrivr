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
}
