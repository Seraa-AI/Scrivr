---
"@scrivr/docx": patch
"@scrivr/core": patch
---

`importDocx` now returns `wordSignatures`: each signature made in desktop Word, tied to the field whose signature line was signed, with the signer's typed text, Word's signing time (UTC), the signer's certificate (subject, issuer, serial number, validity and DER bytes) and `fileHash`, the hash of the imported bytes. A signature on no field comes back with `fieldId: null` and the warning `word-signature-not-on-field`; one whose part can't be read is left out with `word-signature-unreadable`. Signatures are not verified yet: every status is `"unchecked"`.

`@scrivr/core` gains the `WordSignatureEvidence`, `WordSignatureCertificate` and `WordSignatureStatus` types, and `DocxSdtInline` gains `signatureLineId`, the id of a Word signature line inside a content control.
