---
"@scrivr/docx": patch
"@scrivr/core": patch
"@scrivr/export-pdf": patch
---

An intact Word signature now fills its field in `importDocx`'s `fieldValues`: the signer's signed picture when it is a PNG or JPEG, else what they typed, dated by the signature's own time (`word-signature-undated` when it states none). A field whose signature is broken, unchecked or leaves the document uncovered is left empty, even of text typed into it in Word, and so is one whose line holds two intact signatures (`word-signature-line-signed-twice`).

`createSnapshot` takes `evidence`, the import's `documentId` and `wordSignatures`, and keeps it on the snapshot as plain JSON, outside `contentHash`. Each signature carries the `contentHash` of the document it came with, and any other content is refused as `evidence-of-other-content`; the empty line an editor keeps after a last heading, list or table is not a change. `importDocx` now repairs a table with short rows or a merge that starts nowhere, as an editor does on opening it, and `@scrivr/core` exports `normalizeTablesDoc`. `exportCompletionCertificate` prints the evidence after *Verified at issue*. `@scrivr/core` gains the types `ImportedFileEvidence`, `SealedEvidence`, `SealedWordSignature` and `SealedWordSignatureCertificate`. See the Fields and Certificate guides.

**Breaking:** `SealRefusal` gains the reason `evidence-of-other-content`, which an exhaustive switch must handle, and `CertificateLabels` gains required labels for the Word signatures section, which a full translation written as a literal must add. Spreading `DEFAULT_CERTIFICATE_LABELS` needs no change, nor does the `labels` option, where every label is optional.
