---
"@scrivr/docx": minor
---

A `.docx` now carries a document id, so a host can match a file that comes back (from a drive, or signed in Word) to its own record before importing it. `exportDocx` takes `documentId`, writes it as the custom document property `ScrivrDocumentId`, and returns it as `result.documentId`; without one it writes a new UUID. The new `readDocumentId(bytes)` reads it without importing, and `importDocx` returns it as `documentId`. A file without an id gives `null`. Desktop Word keeps the property through editing and saving, and so does LibreOffice. An export refuses a blank id or one with characters a `.docx` cannot store. When an `onFinalize` packager leaves the id out, `documentId` is `null` and the export warns `document-id-not-written`.

Because an export without `documentId` makes a new id each time, two such exports of the same document are no longer byte-identical; pass the same `documentId` to get identical bytes.
