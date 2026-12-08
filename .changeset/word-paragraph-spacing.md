---
"@scrivr/core": patch
"@scrivr/docx": patch
"@scrivr/export-pdf": patch
"@scrivr/html": patch
---

Paragraphs and headings are spaced as Word spaces them, measured against Word for Mac (the probes are in `packages/docx/src/import/spacingProbes/`).

- **Line spacing:** `lineSpacing` is Word's model: `{ rule: "auto", value }` is a multiple of the font's single line, `{ rule: "exact" | "atLeast", value }` a length in px. A single line is the face's own ascent + descent + line gap from its `hhea` table, read as the face installs, so a registered font lines up with Word to the fraction of a pixel. A font Scrivr has no file for uses canvas ascent + descent.
- **Space before and after:** `spaceBefore` and `spaceAfter`, in px. The larger of after and before wins between two paragraphs. A paragraph with `contextualSpacing` drops its own space next to one of the same Word style (`paragraphStyle`). At a page top, a paragraph's own space before is kept at the start of the document and after a page break, kept in part after a section break, and dropped after an overflow.
- **DOCX:** import resolves `w:spacing` and `w:contextualSpacing` per attribute through the document defaults, a table's style, the paragraph's style and its own, with HTML autospacing (14pt, none at a table cell's top and bottom) and space set in lines (hundredths of 12pt). Export writes them back, with the paragraph's Word style as `w:pStyle`. A document's own default paragraph spacing is kept as `defaultParagraphSpacing` and written as `w:pPrDefault`.
- **HTML:** copy writes spacing as CSS plus `data-` attributes paste reads back exactly. Paste reads another page's `line-height` and vertical margins as CSS means them, and Word's HTML as Word means it. The paste cleaner no longer strips them.
- **Editing:** the `Spacing` extension adds `setLineSpacing`, `setParagraphSpacing`, `toggleSpaceBefore` and `toggleSpaceAfter` (Word's Add/Remove Space Before/After Paragraph), and line spacing presets 1.0 / 1.15 / 1.5 / 2.0 for the toolbar. Enter carries a paragraph's spacing, and clear formatting takes it back to the document's.

What changes for documents already in use:

- A paragraph with no `lineSpacing` keeps Scrivr's own line, so saved documents do not move. At a page top, a space that only a block style gives is still dropped.
- DOCX import keeps font sizes exactly as Word sets them (11pt is 14.67px). It used to round them to a whole pixel and report it.
- A blank paragraph is as tall as its paragraph mark's font: imported paragraphs and headings carry the mark's face in `fontFamily` and its size in a new `fontSize`. Export writes a block's own font onto its runs, where Word reads it, and onto its paragraph mark; "font not written" is no longer reported.
- Runs in a paragraph that names no style take the default paragraph style's formatting, as Word's do.
- PDF export no longer fails with "Font request changed during PDF layout" when every run names its own font and that font is still installing.

New public API:

- `paragraphSpacing`, `documentParagraphSpacing`, `readVerticalMetrics`, `verticalMetricsAt`, `docxSpacingAttrs`, `DOCX_DEFAULT_PARAGRAPH_STYLE` and `WORD_AUTOSPACING`; the types `ParagraphSpacing`, `LineSpacing`, `LineSpacingRule`, `DocumentParagraphSpacing` and `VerticalMetrics`.
- The `Spacing` extension, in `StarterKit` unless `spacing: false`, with the `spacing` commands.
- Paragraph and heading attrs `spaceBefore`, `spaceAfter`, `lineSpacing`, `contextualSpacing`, `paragraphStyle` and `fontSize`; the doc attr `defaultParagraphSpacing`.
- `FontMetrics.face`; an `install` option on `TextMeasurerOptions`; `lineSpacing` on `BlockStyle`.
- DOCX: `DocxSpacing` and the `spacing` and `mark` fields of `DocxParagraphAttrs`; `styleId` on the import model's table; `styles.paragraphDefaults` on the import context and `styles.setParagraphDefaults` on the export context.
