---
"@scrivr/core": patch
"@scrivr/docx": patch
"@scrivr/plugins": patch
"@scrivr/html": patch
---

Paragraph indents are lengths, as Word sets them. Paragraphs and headings carry `indentLeft` and `indentRight` in px, and a negative `textIndent` hangs the first line. A list item's `indent` (`{ left?, hanging? }`) replaces its level's indent, each length on its own, as a direct indent on a numbered paragraph does in Word. `textblockIndent(node)` and `itemIndent(item)` read them.

DOCX import resolves each paragraph's indent the way Word does, measured against Word: document defaults, then the style chain, then the numbering level, then the paragraph's own `w:ind`, each length on its own. Export writes `w:ind` back, an item's own indent and a paragraph inside an item included. Copy and paste and `importHtml` keep indents exactly, no longer rounded to 24px steps.

What changes for documents already in use:

- A saved document's step `indent` (0–8) still draws where it did: it is read as 24px a step. Increase Indent and Decrease Indent now set `indentLeft`, to the next or previous 24px step from any length, and clear the step.
- DOCX export writes the indents it used to report as not written.
- Track changes names a left or right indent change, and reads a step indent as the length it draws at.

New public API: `textblockIndent`, `TextblockIndent`, `itemIndent`, `ItemIndent`, `DocxIndent`, `DocxParagraphAttrs.indent` and `DocxListItem.indent`.
