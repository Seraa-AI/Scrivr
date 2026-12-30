---
"@scrivr/docx": patch
"@scrivr/core": patch
---

`importDocx` now checks each Word signature against the file it came in. A signature's `status` is `"intact"` when every part its manifest names still matches its digest and content type, the signature line, signer's text and time it reports are inside what it signs, and the signature verifies against the signer's certificate, `"broken"` with a reason naming what changed (warned as `word-signature-broken`), or `"unchecked"` with a reason when Scrivr can't check it, such as one that uses an algorithm or transform it does not run (warned as `word-signature-unchecked`). Scrivr runs C14N 1.0, Office's relationship transform, SHA-1 and SHA-2 digests, and RSA PKCS #1 v1.5 signatures, on Web Crypto. Each signature also lists `uncoveredParts`, the parts it does not cover, with any relationships part the import reads something unsigned from, and says in `coversDocument` whether it covers every part the document was imported from; an intact signature that does not is warned as `word-signature-uncovered-parts`. `WordSignatureEvidence` in `@scrivr/core` gains `uncoveredParts` and `coversDocument`.
