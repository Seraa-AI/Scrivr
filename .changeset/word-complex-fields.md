---
"@scrivr/core": patch
"@scrivr/docx": patch
"@scrivr/plugins": patch
---

DOCX import reads Word's complex fields, the runs between a `w:fldChar` `begin` and its `end` with the instruction in `w:instrText`, as one field, the same as a `w:fldSimple`. A footer's `Page {PAGE} of {NUMPAGES}` now imports as live page numbers instead of the numbers Word last showed, frozen on every page.

A field nothing builds keeps the result Word last showed (a cross-reference's "4.2.1", a table of contents' entries), as Word itself shows it until the field is updated, and the report lists it as changed: `"REF" field kept as its last result`. It used to be dropped with its text. A HYPERLINK field's result is linked to the target it names, as a `w:hyperlink` is. A field nested in another's instruction gives that instruction the text it shows, and a field that runs on past its paragraph keeps its text.

What changes for documents already in use:

- An unknown field no longer fails an import under `unsupported: "throw"`, since its text is kept; the `unsupported-docx-field` diagnostic is gone.
- A simple field's inner runs, its last result, are kept where nothing builds the field; they used to be dropped.

New public API: `DocxFieldInline.result`, and a `target` attr on the import model's `hyperlink` mark, for a link that names its URL itself.
