# @scrivr/html

## 1.0.29

### Patch Changes

- Updated dependencies [d79f5f5]
- Updated dependencies [24b2eeb]
- Updated dependencies [5c08230]
- Updated dependencies [840f526]
- Updated dependencies [d24e0e3]
- Updated dependencies [62f1e3c]
- Updated dependencies [af91fcb]
- Updated dependencies [104847d]
- Updated dependencies [f060609]
  - @scrivr/core@1.0.29

## 1.0.28

### Patch Changes

- Updated dependencies [208c060]
  - @scrivr/core@1.0.28

## 1.0.27

### Patch Changes

- f3d4186: Dependency updates, including the ones that fix known security advisories. `@scrivr/docx` moves to `fast-xml-parser` 5 and `@scrivr/html` to `happy-dom` 21. `@scrivr/core` no longer depends on `@floating-ui/dom`, which it did not use.

  Importing a Word file keeps text that looks like a number as it was written: `007` came in as `7` and `1.50` as `1.5`. Numeric character references such as `&#8217;` are read as the character they stand for, and an error for a file that cannot be read no longer quotes the file's text. A file with elements after the end of its root element is refused instead of losing them. Exporting leaves out characters that XML does not allow, which made the file unreadable.

  `@scrivr/core` pins two ProseMirror packages whose newest releases change behavior. With `prosemirror-history` 1.5.2, redoing an alignment or heading moved the selection to the next paragraph. With `prosemirror-markdown` 1.14, bold text that also has a color, font, link or underline and ends in a space was written as literal asterisks. A new install of an earlier Scrivr release could already pick these up. Import ProseMirror from `@scrivr/core/pm`: a second copy of `prosemirror-history` in your app does not see the editor's history.

  Markdown export writes the space at the end of struck text outside the `~~`, so it is read back as struck text.

- 0f6de16: Paragraph indents are lengths, as Word sets them, and lay out as Word lays them out. Paragraphs and headings carry `indentLeft` and `indentRight` in px, and a negative `textIndent` hangs the first line; any of them may take the text into the margin, as in Word. A list item's `ownIndent` (`{ left?, hanging? }`) replaces its level's indent, each length on its own, as a direct indent on a numbered paragraph does in Word; a negative `hanging` sets the number in past the text. `textblockIndent(node)` and `itemIndent(item)` read them.

  Lists place their numbers and bullets as Word does, measured against Word:

  - A number that reaches its text sends the text on to the next default tab stop, counted from the content edge. The document's default tab stop is the `defaultTabStop` doc attr (Word's half inch when unset), read with `defaultTabStop(doc)`.
  - A numbered paragraph's own first-line indent moves its number, as in Word.
  - A bullet list carries its Word numbering, so each level sits where Word puts it. A level the numbering leaves undefined draws no bullet, as Word draws no number.

  DOCX import resolves each paragraph's indent the way Word does: document defaults, then the style chain, then the numbering level, then the paragraph's own `w:ind`, each length on its own. It also reads `w:defaultTabStop`, and a bullet level's indent, glyph and glyph font. Export writes all of it back. Copy and paste and `importHtml` keep indents exactly, no longer rounded to 24px steps.

  What changes for documents already in use:

  - A saved document's step `indent` (0–8) still draws where it did: it is read as 24px a step. Increase Indent and Decrease Indent now set `indentLeft`, to the next or previous 24px step from any length, and clear the step.
  - A number wider than its hang now sends its text to the next default tab stop, where it used to start the text where the number ended.
  - A first-line indent on a list item's first paragraph now moves the number with the text, where it used to move only the text.
  - DOCX export writes the indents it used to report as not written.
  - Track changes names a left or right indent change, and reads a step indent as the length it draws at.
  - Tab, Shift-Tab and Backspace that change a list item's level clear the item's own indent and its first paragraph's left and first-line indents, as Word's list level change does, so the item moves to its new level's place. Its right indent stays.
  - Paste keeps a paragraph's left and right margins as its indent, from Scrivr, Word and Google Docs alike; only top and bottom margins are dropped.
  - Every indent stays within Word's range, 22 inches either way, however it was set.

  New public API:

  - Readers: `textblockIndent`, `TextblockIndent`, `itemIndent`, `ItemIndent`, `defaultTabStop`, `WORD_DEFAULT_TAB_STOP`.
  - Node attrs: `indentLeft` and `indentRight` on paragraph and heading; `listItem`'s `ownIndent`; `bulletList`'s `numbering`; the Document extension's `defaultTabStop` doc attr, read with `defaultTabStop(doc)`. The node attrs are declared in `NodeAttributes`, whose list entries now use the real node names (`bulletList`, `orderedList`, `listItem`) instead of `bullet_list` / `ordered_list`.
  - DOCX: `DocxIndent` (also from `@scrivr/docx`, with `DocxListItem`), `DocxParagraphAttrs.indent`, `DocxListItem.ownIndent`, `DocxNumberingLevel.font`.
  - Two new required members, for anyone who builds a DOCX context by hand: `DocxImportContext.settings` and `DocxContext.settings.setDefaultTabStop`.
  - Agents read and set `indentLeft`, `indentRight` and a signed `textIndent`: the semantic view shows a saved step `indent` as the `indentLeft` it draws at, and `applyRichDiffAsSuggestion` / `pickAgentAttrs` no longer accept the step.

- 43a9be2: Paragraphs and headings are spaced as Word spaces them, measured against Word for Mac (the probes are in `packages/docx/src/import/spacingProbes/`).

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

- Updated dependencies [74015db]
- Updated dependencies [f3d4186]
- Updated dependencies [ddbd203]
- Updated dependencies [18478ed]
- Updated dependencies [cbadac7]
- Updated dependencies [424e813]
- Updated dependencies [dea14d6]
- Updated dependencies [867d7e2]
- Updated dependencies [cbadac7]
- Updated dependencies [54b21ca]
- Updated dependencies [3e2de7c]
- Updated dependencies [23519e8]
- Updated dependencies [0f6de16]
- Updated dependencies [43a9be2]
  - @scrivr/core@1.0.27

## 1.0.26

### Patch Changes

- de92dc4: New `@scrivr/html` package: `importHtml(editor, html)` loads a whole document from HTML, in the browser or on the server, and resolves to `{ doc, diagnostics }` (`const { doc, diagnostics } = await importHtml(editor, html)`). Its types are exported: `HtmlImportResult`, `HtmlImportDiagnostic`, `HtmlDiagnosticCode` and `ImportHtml`. Browser bundlers resolve an entry that uses the page's `DOMParser`; Node resolves one that uses happy-dom, so happy-dom never reaches a browser bundle. `HtmlImport` adds an `importHtmlFromFile` command and toolbar item, like `DocxImport`.

  - Blocks keep the `data-node-id` the HTML gives them; a repeated id goes to the first block that carries it.
  - `<style>` rules apply (type, `#id`, `.class`, compounds and comma lists) with the browser's precedence, `!important` included. Styles inherit as in CSS: the page's text styles reach the text without overriding what an element states or sets by default — its `align`, `<font>`'s attributes, a link's colour, a heading's size — and a block's alignment reaches the blocks and loose text inside it.
  - One bad piece never fails the import. `diagnostics` reports the style properties, elements and selectors the HTML used that the document could not carry, counted, judged by what the schema's own parse rules take — a shorthand longhand by longhand, a value by whether a rule accepts it.

  `@scrivr/core`:

  - `applyImportedDocument` moves here so both importers share it (`@scrivr/docx` still exports it), as does `pickFile(accept)`, the file picker both import extensions use.
  - Parse rules no longer use `instanceof Element` / `HTMLElement`, which threw on a server. `isHtmlElement`, a shape check for any DOM, `HTML_BLOCK_TAGS`, `HTML_IGNORED_TAGS`, `isHtmlBlock`, `htmlAlign`, `htmlShows` (whether HTML puts anything on the page), `isReadableTextAlign` and the `TextAlign` type are exported.
  - Paste and import read more of what HTML says: CSS lengths in any unit for font size (`1.5em` was 1.5px) and, on import, for indents; `text-align: start/end` (stored raw before); `<font color face size>`; a `<div>` of inline content (a field included) as a paragraph with its alignment, while a div that shows nothing adds nothing; `color`/`font-size`/`font-family: initial` reset an inherited colour, size or family, `font-weight`/`font-style: normal` undo bold or italic, on the tag itself or around it (Google Docs' `<b style="font-weight:normal">` wrapper adds no bold), weights up to 1000 count, `align` on a paragraph, heading or div applies with HTML's values (`middle` centres) while `text-align` takes CSS's (`-webkit-center` centres) and, as in a browser, beats `align` only with a value it can read (`inherit` included), a CSS-wide keyword is no longer stored as a colour, size or family, and a font size of zero or less is dropped. On import, a span's visible background is a highlight — paste still cleans a source page's backgrounds away.

- Updated dependencies [7c8da5f]
- Updated dependencies [ff75a67]
- Updated dependencies [7c8da5f]
- Updated dependencies [f7a8c9e]
- Updated dependencies [7c8da5f]
- Updated dependencies [de92dc4]
- Updated dependencies [92a41b7]
- Updated dependencies [03281da]
  - @scrivr/core@1.0.26
