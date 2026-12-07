---
"@scrivr/docx": patch
"@scrivr/core": patch
---

A `.docx` now carries a document id, so a host can match a file that comes back (from a drive, or signed in Word) to its own record before importing it. `exportDocx` takes `documentId`, writes it as the custom document property `ScrivrDocumentId`, and returns it as `result.documentId`; without one it writes a new UUID. The new `readDocumentId(bytes)` reads it without importing, and `importDocx` returns it as `documentId`. A file without an id gives `null`. Desktop Word keeps the property through editing and saving, and a LibreOffice conversion keeps it. An export refuses an id that is not a string, is blank, or holds characters a `.docx` cannot store. The `exportDocx` command takes `documentId` too.

A host's own `onFinalize` packager is handed the id as `ctx.documentId` (new on `DocxContext` in `@scrivr/core`), and writes it with the exported `DOCUMENT_ID_PROPERTY` and `CUSTOM_PROPERTIES_PART`. When the file it makes doesn't carry the id, `documentId` is `null` and the export warns `document-id-not-written`.

Because an export without `documentId` makes a new id each time, two such exports of the same document are no longer byte-identical; pass the same `documentId` to get identical bytes.
