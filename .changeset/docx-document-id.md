---
"@scrivr/docx": patch
"@scrivr/core": patch
---

A `.docx` now carries a document id, so a host can match a file that comes back (from a drive, or signed in Word) to its own record before importing it. `exportDocx` takes `documentId`, writes it as the custom document property `ScrivrDocumentId`, and returns it as `result.documentId`; without one it writes a new UUID. The new `readDocumentId(bytes)` reads it without importing, and `importDocx` returns it as `documentId`. A file without an id gives `null`; one whose id is there but damaged gives `null` too, and `importDocx` warns `document-id-unreadable`. The id is written in the escaped form Word reads (`_x000D_` for a carriage return), so it comes back from Word as given. An export refuses an id that is not a string, is blank, or holds characters a `.docx` cannot store. The `exportDocx` and `importDocxFromFile` commands hand their result, with its id, to a new `onExported` / `onImported` callback, on the call or the extension's options; `DocxExport`'s new `documentId` option, a function asked at each export, gives the toolbar button the host's id. An import of any file whose custom properties hold others warns `custom-properties-not-kept`, naming them, since an export writes the id alone. `DOCUMENT_ID_PROPERTY` and `CUSTOM_PROPERTIES_PART` name the property and its part. `DOCUMENT_ID_UNREADABLE`, `CUSTOM_PROPERTIES_NOT_KEPT` and `DOCUMENT_ID_NOT_WRITTEN` name the three diagnostic codes, for an app to match on.

A host's own `onFinalize` packager is handed the id as `ctx.documentId` (new on `DocxContext` in `@scrivr/core`), and writes it with the new `customPropertiesPart(documentId)`: the part, its relationship and its content-type override. When the file it makes doesn't carry the id, or doesn't declare the part's content type, `documentId` is `null` and the export warns `document-id-not-written`.

**Breaking:** `DocxContext.documentId`, `DocxExportResult.documentId` and `DocxImportResult.documentId` are new required fields. Code that builds one of them as an object literal, as a handler test often does, needs to add `documentId`.

Because an export without `documentId` makes a new id each time, two such exports of the same document are no longer byte-identical; pass the same `documentId` to get identical bytes.
