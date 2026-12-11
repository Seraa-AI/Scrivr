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
 * Whether the signature still matches the file. `"unchecked"` is never a
 * pass: it means Scrivr did not check, and `reason` says why.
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
  /** When Word says it was signed, as an ISO timestamp in UTC; `null` when the file does not say. */
  readonly signedAt: string | null;
  /** What the signer typed on the signature line, or `null`. */
  readonly signerText: string | null;
  /** The signer's certificate, or `null` when the file carries none that can be read. */
  readonly certificate: WordSignatureCertificate | null;
  readonly status: WordSignatureStatus;
  /**
   * The package parts the signature does not cover, sorted: a change to one
   * would not break it. A relationships part it signs only some
   * relationships of is listed too. The signature's own parts and
   * `[Content_Types].xml` are not listed. When Scrivr can't read which parts it covers, as for an
   * `"unchecked"` signature it stopped reading, every part is listed.
   */
  readonly uncoveredParts: readonly string[];
  /** `hashArtifact` of the imported bytes, naming the exact file this evidence came from. */
  readonly fileHash: string;
}
