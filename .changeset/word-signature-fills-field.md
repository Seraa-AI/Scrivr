---
"@scrivr/docx": patch
"@scrivr/core": patch
"@scrivr/export-pdf": patch
---

An intact Word signature now fills its field: `importDocx`'s `fieldValues` holds the signer's picture when it is a signed PNG or JPEG, else what they typed, with `signedAt` from Word's signing time. A broken or unchecked signature leaves its field empty. With no typed text and no printable picture the field stays empty and the import warns `word-signature-image-not-printable`. `createSnapshot` takes `evidence` (`{ documentId, wordSignatures }` from `importDocx`) and keeps it on the snapshot as `evidence`, plain JSON with each certificate's DER as base64, outside `contentHash`; new types `ImportedFileEvidence`, `SealedEvidence`, `SealedWordSignature` and `SealedWordSignatureCertificate`. `exportCompletionCertificate` prints it after *Verified at issue*: the file's document id when it is not the record's, the imported file's hash, and each Word signature's field, status, certificate subject and issuer, and uncovered parts, under new labels in `CertificateLabels`.
