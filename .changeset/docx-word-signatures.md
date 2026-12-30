---
"@scrivr/docx": patch
"@scrivr/core": patch
---

`importDocx` now returns `wordSignatures`: each signature in Office's format, tied to the field whose signature line was signed, with the signer's typed text, Word's signing time (UTC), the signer's certificate (subject, issuer, serial number, validity and DER bytes) and `fileHash`, the hash of the imported bytes. A signature on no field comes back with `fieldId: null` and the warning `word-signature-not-on-field`; one whose part can't be read is left out with `word-signature-unreadable`. The same warning reports a damaged relationship to a signature (no `Id` or `Target`, an `Id` shared with another, or a relationships part that won't parse) and a signature part nothing in the package points to. Two fields sharing one signature line are warned as `field-signature-line-shared`. Signatures are not verified yet: every status is `"unchecked"`. `@scrivr/docx` re-exports the evidence types.

`@scrivr/core` gains the `WordSignatureEvidence`, `WordSignatureCertificate` and `WordSignatureStatus` types, and `DocxSdtInline` gains the required field `signatureLineId` (`string | null`), the id of a Word signature line inside a content control; code that builds its own `DocxSdtInline` must set it.

**Breaking:** `DocxImportResult` gains the required field `wordSignatures`; code that builds its own `DocxImportResult`, such as a test fixture, must set it.
