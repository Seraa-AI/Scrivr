---
"@scrivr/docx": patch
"@scrivr/core": patch
"@scrivr/export-pdf": patch
---

An intact Word signature now fills its field in `importDocx`'s `fieldValues`: the signer's signed picture when it is a PNG or JPEG, else what they typed, dated by Word's signing time. A field whose signature is broken, unchecked or leaves the document uncovered is left empty, even of text typed into it in Word. `createSnapshot` takes that import's `evidence` and keeps it on the snapshot as plain JSON, outside `contentHash`. `exportCompletionCertificate` prints it after *Verified at issue*. See the Fields and Certificate guides.
