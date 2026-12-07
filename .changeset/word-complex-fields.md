---
"@scrivr/core": patch
"@scrivr/docx": patch
"@scrivr/plugins": patch
---

DOCX import reads Word's complex fields, the runs from a `w:fldChar` `begin` to its `end` with the instruction in `w:instrText`, as one field, the same as a `w:fldSimple`. A footer's `Page {PAGE} of {NUMPAGES}` now imports as live page numbers instead of the numbers Word last showed, frozen on every page.

A field nothing builds shows the result Word last showed (a cross-reference's "4.2.1", a table of contents' entries), in that result's own formatting, as Word shows it until the field is updated, and the report lists it as changed: `"REF" field kept as its last result`. Before, a complex field's result came through as plain text with no report entry, and a simple field's was dropped. A HYPERLINK field's result is linked to the target it names, as a `w:hyperlink` is. A field nested in another's instruction gives that instruction the text it shows. A field that runs on past its paragraph keeps its text and is reported. Anything in a field's instruction that is not its instruction, which Word does not show either, is reported dropped.

What changes for documents already in use:

- An unknown field no longer fails an import under `unsupported: "throw"`: a field with a result keeps it, and one with nothing to show is reported dropped. The `unsupported-docx-field` diagnostic is gone.
- A simple field's inner runs, its last result, are kept where nothing builds the field; they used to be dropped.

New public API: `DocxFieldInline.result`; `fieldArguments(instr)` and `fieldKeyword(instr)`, which read a field instruction as Word does, for field handlers; and a `target` attr on the import model's `hyperlink` mark, for a link that names its URL itself.
