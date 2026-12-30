# @scrivr/export-docx

## 1.0.29

### Patch Changes

- 840f526: A floating image keeps a wrap distance on each side, as Word does. An image's `margin` may now be one number for every side, as before, or `{ top, right, bottom, left }`. Documents and anchored objects that set one number lay out exactly as they did. A new image now takes Word's default, none above or below and 0.125" (12px) beside, so text sits closer above and below it than the old 12px on every side.

  `AnchoredPlacement.margin`, `RegionFloat.margin` and the image node's `margin` attribute are now `number | WrapDistance`. Code that reads one as a number should call `wrapDistanceOf(...)`, new in `@scrivr/core`, and use the side it needs.

  DOCX import reads `distT`, `distR`, `distB` and `distL` off a floating drawing, as Word reads them: a side the file leaves out takes Word's default (none above or below, 0.125" beside), and a negative one is 0. Export writes each side back. A logo Word places with no distance below now lets the line under it run full width, where the text used to keep wrapping beside it for 12px below the logo. HTML copy and paste keep the four sides as `data-margin="top right bottom left"`.

- af91fcb: A document carries its own page. `doc.attrs.pageSettings` holds its size, margins and page-number start, stored on the document as its headers and footers are: it travels with the document, reaches every collaborator, undoes like any edit, and wins over the page the editor is configured with. `editor.commands.setPageSettings(patch)` changes it, keeping any field or margin the patch leaves out, as one undo step (`pageNumberStart: null` counts from 1 again; a change that changes nothing writes nothing); `editor.commands.resetPageSettings()` returns the document to its editor's page. A new document takes its editor's page when it is created, and a shared document the page of the editor that creates its room. A loaded document that sets none stays as it is, and a pageless editor gives a new document none. A page with negative margins, no room between its margins, or a side longer than Word's 22" is not used.

  `editor.pageConfig` — on `ServerEditor` too, and on `IBaseEditor` — is the page the document is laid out on: the editor's, with the document's size and margins over it. A pageless editor keeps its own height. It stays one object while the page is unchanged in value. A fit zoom fits again, and the pages on screen move, when the document changes its page. `isPageSettings`, `pageSettingsOf`, `shownPageNumber` and the `PageSettings`, `PageSettingsPatch` and `DocxSectionPage` types are new exports.

  Headers and footers sit in the margins as Word places them: the body starts below the top margin, or below the header when it reaches further, and ends above the bottom margin, or above the footer. A footer keeps its distance from the bottom edge wherever the body ends. A page without a header or footer keeps its margin, as does a document with no header or footer at all, where an empty band was reserved; a footer used to add to the bottom margin whenever the first page had none. A band that sets no distance from the edge sits at Word's 0.5in, where it sat at the page margin, so opening an empty header moves nothing. No gap is added between a band's content and the body unless the band sets its own `margin`: layout reserves no room for the editing ribbon, which is drawn over the page beside the band, as Word's tab is, so the page no longer moves for it and a printed PDF carries no gap for it. `HeaderFooterOptions.activeEditingGap` is ignored; it, `DEFAULT_ACTIVE_EDITING_GAP` and `isHeaderFooterOptions` are deprecated.

  Page numbers start at the document's `pageNumberStart`. A header or footer's page number shows it, on screen and in PDF, and its width is reserved for the numbers the pages show. Odd and even pages follow it, as in Word, both for what a page shows and for which band opens on a double-click. `SlotContext` gains `shownPageNumber`, and `bandContentOnPage(layout, page, kind)` says where a band's content sits, for UI drawn beside it; the editing ribbon now uses it, sitting on the body's side of the band's content, never over the band. A click in the bottom margin above a short footer reaches the footer, as one in the top margin reaches the header.

  An editor keeps one version of each extension. A configured or extended copy that keeps its name (`Extension.isVersionOf`) replaces the other where it first stood, and the one the caller lists wins over the one a kit holds, in either order: `[Pagination.configure(x), StarterKit]` and `[StarterKit, Pagination.configure(x)]` both use the caller's. `StarterKit.configure({ pagination })` registers a Pagination holding that page. Unrelated extensions that share a name still clash.

  DOCX import reads the last section's page size, margins and `w:pgNumType w:start`, lengths with a unit (`2.54cm`) included, with Word's defaults for what it leaves out or cannot read; a landscape page's size is taken as given. It reports a length it cannot read, a gutter, a fixed top or bottom margin (kept as a minimum), page numbers in another format, the page of any earlier section, and a page it cannot use. Imported headers and footers keep the section's distance from the edge. Export writes the document's page — its editor's for a document that sets none — its page-number start, and the bands' distance from the edge, the page margin for a band that sets none; Word keeps one distance a section, so bands at different distances are reported.

  **Breaking:**

  - `LayoutCoordinatorOptions.pageConfig` is now `pageConfigFor(doc)`.
  - `IBaseEditor` requires `pageConfig`; `DocxContext` requires `section` (`setPage`, and `page`, Word's default page until one is set), and `DocxImportContext.section` requires `page`. Code that builds one of these by hand must add them.
  - `ResolvedHeaderFooter` requires `shownPageNumber` and no longer has `defaultMarginTop`/`defaultMarginBottom`; `SlotLayout` requires `gap`.
  - `ChromeContribution.replacesTopMargin` and `replacesBottomMargin` are now `inTopMargin` and `inBottomMargin`: a band in the margin, measured from the page edge. The body starts at the larger of the band and the margin, and a page the band reports 0 for keeps its margin.
  - `editor.pageConfig` is no longer fixed at construction: it follows the document's page, so read it when you need it rather than keeping it.
  - A copy of an extension listed beside a kit that holds it replaces the kit's, instead of both registering and warning.
  - A header or footer that sets no distance from the edge sits 0.5in from it, where it sat at the page margin; on export, `w:header`/`w:footer` are written the same way.
  - A header or footer that sets no `margin` leaves no gap before the body, where it reserved `activeEditingGap` (28px by default); the option is ignored. `resolveChrome` no longer takes it.
  - DOCX export writes the document's page, or its editor's page (A4 by default), where it always wrote US Letter.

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

- 3e2de7c: DOCX import reads Word's complex fields, the runs from a `w:fldChar` `begin` to its `end` with the instruction in `w:instrText`, as one field, the same as a `w:fldSimple`. A footer's `Page {PAGE} of {NUMPAGES}` now imports as live page numbers instead of the numbers Word last showed, frozen on every page.

  A field nothing builds shows the result Word last showed (a cross-reference's "4.2.1", a table of contents' entries), in that result's own formatting, as Word shows it until the field is updated, and the report lists it as changed: `"REF" field kept as its last result`. Before, a complex field's result came through as plain text with no report entry, and a simple field's was dropped. A HYPERLINK field's result is linked to the target it names, as a `w:hyperlink` is. A field nested in another's instruction gives that instruction the text it shows. A field that runs on past its paragraph keeps its text and is reported. Anything in a field's instruction that is not its instruction, which Word does not show either, is reported dropped.

  What changes for documents already in use:

  - An unknown field no longer fails an import under `unsupported: "throw"`: a field with a result keeps it, and one with nothing to show is reported dropped. The `unsupported-docx-field` diagnostic is gone.
  - A simple field's inner runs, its last result, are kept where nothing builds the field; they used to be dropped.

  New public API: `DocxFieldInline.result`; `fieldArguments(instr)` and `fieldKeyword(instr)`, which read a field instruction as Word does, for field handlers; and a `target` attr on the import model's `hyperlink` mark, for a link that names its URL itself.

- 23519e8: Lists are numbered as Word numbers them. An ordered list can carry its own numbering (each level's format, text such as `%1.%2.%3`, start, restart and indent) and the sequence it counts in, so lists anywhere in a document count together, as Word's do. DOCX import reads Word's numbering whole, lists in table cells and content controls included, and export writes it back, one numbering definition per sequence. Word's hidden counter paragraphs count and take no space. Editing keeps lists that count apart from merging, and `restartNumbering`, `continueNumbering` and `setListNumbering` are Word's Restart at 1, Continue numbering and a sequence's look. `resolveListNumbering(doc)` gives every item's marker as Word draws it; canvas, PDF, DOCX, markdown, semantic text and copied HTML all read it.

  What changes for documents already in use:

  - A level a numbering does not define now draws no number, as in Word; it used to draw the built-in look.
  - An empty paragraph whose mark is hidden takes no space in any list, its bullet or number hidden with it, and is left out of markdown and hidden in copied HTML. Pasted HTML marks a paragraph hidden only when it is empty.
  - Each ordered list that counts on its own is written to Word with its own numbering definition, so a list that resumes after another no longer counts on from it.
  - A copied `<ol>` starts at the number its first copied item is drawn with, and each copied item at its list's own level carries the number it is drawn with. A copied item keeps its Tab indent when pasted back into Scrivr.
  - Backspace or Delete beside a hidden counter joins the text past it, never into or out of a table cell, and the counter keeps counting. Where Backspace cannot join a line that leads its item, because nothing visible comes before it or the join would cross a cell or land where the line cannot go, the item comes out of its list, as Word takes its number away. Delete never takes an item out of its list.

  New in the public surface: `resolveListNumbering`, `ListNumbering`, `ListLevelNumbering`, `ResolvedListItem`, `NumberFormat`, `isNumberFormat`, `CopiedRange`, `DocumentMarkdownSerializer` and `markdownDocumentOf`. Types that change: `WrapperLayout.enter` takes the node's position as a third argument and a wrapper may declare `fromDocument`; `BlockLayoutOptions.unit` is a `UnitItem`, now exported, which also carries its `documentScope`; `DocxNumberingLevel.format` is any Word `w:numFmt`, not only the four built-in formats. `DocxParagraphAttrs` gains `hiddenMark`, a list `DocxBlock` gains `numbering`, `sequence`, `numberingLevel` and `restartAt`, and `DocxContext.numbering.getOrCreate` takes a `sequence` and `restartAt`. `getMarkdownSerializer()` returns a `DocumentMarkdownSerializer`, which tells markdown rules the document they write from, and a `CopyHtmlTransform` is told the copied document, ranges and span.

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

- 7c8da5f: The built-in extensions report what their DOCX handlers could not carry across, so a report names the loss and the extension behind it.

  - **Export.**
    - Paragraph and Heading report an indent, a first-line or hanging indent, or a font they do not write.
    - Image reports alt text, a stacking order and an inline image's vertical alignment it does not write. It drops an image with no src (`"no src"`) or whose bytes could not be read (`"image bytes unavailable"`).
    - Color drops a colour DOCX cannot express (`"not a color DOCX can write"`) and a mark with no colour.
    - FontFamily drops a mark naming no font. FontSize notes a size that Word's half points round, and drops a mark with no size.
    - Highlight notes an unreadable colour written as yellow. Link notes a title it does not write, once per link.
    - Color and Highlight note a translucent colour blended onto white, since DOCX has no alpha — though not the highlight's own colour, which the canvas draws the same way.
    - Table notes a cell background it blends onto white because it is translucent, or does not write because it is not a colour.
    - SourcedBlock notes a source link too long for Word's 255-character tag.
  - **Import.**
    - Underline notes a style other than single (`"double" underline imported as single`) and an underline colour it does not keep; the parser now keeps an underline's `w:val` and `w:color` so it can.
    - FontSize notes a size rounded to a whole pixel and drops one that is not a size.
    - Highlight notes a colour it cannot keep when the editor has one highlight colour (not its own colour, so a round trip notes nothing), and a shading pattern drawn as its fill alone. Shading with no fill (or `auto`) and a clear pattern is no background, kept.
    - FontFamily notes a run that names several faces, of which the editor keeps one (`"one font kept of several named"`). It drops a theme font as `"theme font not resolved"` and an `rFonts` with no Latin face as `"no Latin font named"`.
    - Link drops a hyperlink with no usable target as `"no usable target"`, or `"the schema has no link mark"` — once per link, however many runs it spans.
    - Image drops one it cannot find as `"image part not found"`, one with no reference as `"no image reference"`, or `"media option is drop"` under that option.
    - A paragraph handler that leaves out formatting or inline objects it was handed — a code block keeping only text — has them moved from kept to dropped by the converter, as `LEFT_OUT` (exported). Formatting that carried nothing ("no formatting" values) and the paragraph style's own formatting are not charged.
  - A smart tag's text is imported; it was dropped.
  - A list's numbering format is read for each level, so a bullet level inside a numbered list stays bullets, and List reports a format it draws differently from Word's built-in style for that depth (`"upperRoman" numbering drawn as decimal`). `DocxBlock`'s list gains `level` and `format`.
  - A page break inside an inline content control no longer fails the import: a line break stands in, and the page break is reported dropped.
  - List import keeps every paragraph: a run whose first paragraph sits deeper than the ones after it lost those after it, silently — Scrivr's own export of an item started deeper with a nested list among them. A nested list is placed one level below its list, as the editor draws it.
  - Headings Word numbers through their style — its built-in "1 Heading 1 / 1.1 Heading 2" — import as numbered list items, numbered as Word numbers them:
    - A paragraph's own `numId` and `ilvl` each win over its style's, and each is inherited through `basedOn` on its own; a paragraph with no style takes the default paragraph style's. `DocxParagraphAttrs.numbering` therefore carries either half alone.
    - A level nothing names is the one `numbering.xml` links to the style.
    - Numbering counts on across the paragraphs between items, and a level restarts under each new item of a shallower one, so sections separated by body text number 1, 2, 3 rather than 1, 1, 1.
    - Where Word draws no number, nothing is numbered: `numId` 0, and a `numId` the document does not define, reported as a dropped `w:numPr`. A level formatted `none` is drawn without a number but still counts, so the levels under it restart.
    - DOCX export gives a list nested under one of another kind its own numbering, starting at the list's own first number at the level its items sit at, so an ordered list under a bullet list restarts in Word as on screen, and its `order` comes back on import. `ctx.numbering.getOrCreate` takes the `level` its `start` applies to.

- ff75a67: `importDocx` and `exportDocx` now return a `report` next to `diagnostics`: what the conversion kept, dropped and changed, so an app can tell a user what their file lost.

  - **`report.counts`** has a total for each kind of content (`paragraph`, `hardBreak`, `image`, and on import Word's run properties such as `b`). **`report.entries`** lists each distinct drop and change with its reason, its `count`, and its `owner`. The owner is the extension that recorded it, `"overrides"` for a handler passed in the call, or `null` when nothing handled the content. Identical drops share one entry, so a property Word sets on every run is one line, not thousands. Existing result fields are unchanged.
  - **The converter records outcomes, even when a handler says nothing.** Each item handed to a handler counts as kept when the handler returns content, and dropped (`"handler returned nothing"`) when it returns nothing. Content with no handler is dropped with `"no handler"`. A top-level Word element the parser cannot read is dropped with `"no parser"`. When an item is lost, everything inside it is counted as dropped with it, so the report never claims text that is not in the output: a Word table imported without the table extension reports its paragraphs and text lost, not just one table. The content of a block nothing imports is only counted, so no handler runs on content that is thrown away. A link, or an inline content control, counts once however many runs it spans: kept if any run under it lands, dropped once if none does. A header or footer nothing reads, or whose part cannot be read, is dropped as `w:hdr` / `w:ftr` with a warning, one per part; two warning codes are new, `header-footer-unread` and `header-footer-part-unreadable`. Elements the parser skips inside a paragraph or run are not counted in `report.entries`; `importDocx(..., { trackUnread: true })` lists them in `report.unread`.
  - **`@scrivr/docx` exports the report's vocabulary**: `NO_HANDLER`, `NO_PARSER`, `HANDLER_RETURNED_NOTHING`, `PART_UNREADABLE`, `WRAPPER_DECLINED`, `OVERRIDES_OWNER`, `insideDropped(kind)` and `noSchemaNode(name)`, so an app matches entries on these rather than on copied strings.
  - **`DocxContext` and `DocxImportContext` gain a required `report`** (`kept`, `dropped`, `changed`). A handler uses it to add what the converter cannot see, such as `changed("paragraph", "spacing ignored")`. When a handler reports `kept` or `dropped` for the kind it was handed, its account replaces the converter's, and an item it reports kept keeps its content even when it returns nothing. A `kept` count that is not a whole number is ignored with a `report-invalid-count` warning, rather than failing the conversion. A context built by hand must now provide `report`. A context the converter did not make itself — a copy of one, say — gets a `report-unbound` warning, because the converter cannot collect its report.
  - **Word's "no formatting" values are counted as kept.** `w:color="auto"`, `w:highlight="none"`, shading with no fill (or `auto`) and no pattern, or a clear one, and a `w:rFonts` carrying only a script hint build no mark and lose nothing, so the Color, Highlight and FontFamily import handlers report them kept. A theme font (`w:asciiTheme`) is still dropped, because it is not resolved yet.
  - **A paragraph style named after a built-in object property no longer breaks an import.** A style id such as `constructor` or `toString` used to resolve to `Object`'s own method and crash the import with `node.forEach is not a function`. Every handler lookup on both sides now reads only the handlers that were registered.
  - **`IBaseEditor.getFormatContributions()`** returns each extension's export and import contributions together with the extension's name. It is new on the interface, so a hand-written `IBaseEditor` implementation must add it. `getExportContributions()` and `getImportContributions()` are unchanged.
  - `@scrivr/docx` exports the `WalkerHandlers`, `WalkerHandlerOwners` and `HandlerOwner` types that `walkDocument` takes.
  - The report's types are exported: `DocxReport`, `DocxReportCount`, `DocxReportEntry` and `DocxReporter` (from `@scrivr/core`, re-exported by `@scrivr/docx`), and `FormatContribution` (`@scrivr/core`), what `getFormatContributions()` returns.
  - **`normalizeDrawNumber`** is exported from `@scrivr/core`. It rounds to three decimals and turns `-0` into `0`. It is the rule Scrivr's PDF and DOCX snapshot tests use, exported so other snapshot logs can share it.

- 7c8da5f: `importDocx` can report the Word XML it never read, and stops warning about properties it drops on purpose.

  - **`importDocx(editor, bytes, { trackUnread: true })`** adds `report.unread`: what the import did not read in the body, every header and footer the document references (whether or not an extension walks them), footnotes, endnotes, comments, styles, numbering and settings. Each entry is a `DocxUnreadElement` with its `part`, its `path` from the part's root (`w:document/w:body/w:p/w:pPr/w:ind`), an `outcome` and a `count`:

    - `unread`: never looked at.
    - `examined`: its name was seen, but nothing in it was read. An element whose name is all it says, such as `<w:noBreakHyphen/>`, is examined unless the import handles it.
    - `ignored`: dropped on purpose, on the import's reviewed list.

    Only the top of a skipped subtree is listed. It is an inventory of the XML, so it also lists what `report.entries` already drops. Off by default, because every element is watched while it is on; with it off, the report has no `unread`. The imported document, and whether the import succeeds, are the same either way: a part opened only to list it that is cut short is a `docx-part-unreadable` warning, and a header or footer that cannot be parsed is reported unreadable rather than failing the import.

  - **One reviewed list decides what is dropped on purpose**, each entry with its reason. A run property on it raises no `unsupported-mark` warning, a body element on it is skipped without an `unsupported-docx-element` warning, and the page-break and rule detectors look past it. It adds `w:szCs` (the size of complex-script text), the largest source of noise. Bookmarks and comment ranges are on it as known gaps; `w:spacing`, `w:position`, `w:vertAlign` and `w:w` are marked as known gaps rather than intended drops. Dropped run properties are still counted in `report.counts`.
  - `@scrivr/core` and `@scrivr/docx` export the `DocxUnreadElement` type.

- 7c8da5f: A heading can be a list item, as in Word: the bullet and numbered-list commands on a heading make it a list item that stays a heading, where before they silently did nothing. A list item may now start with any block in the `listItemLead` content group, which Paragraph and Heading join; DOCX export numbers a heading in a list and import brings it back as one. A new list item still starts with a paragraph, whatever order the extensions are registered in.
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

## 1.0.25

### Patch Changes

- Updated dependencies [29af9a4]
- Updated dependencies [29af9a4]
- Updated dependencies [a6b92e1]
  - @scrivr/core@1.0.25

## 1.0.24

### Patch Changes

- fd2b37d: DOCX export now writes one wrapper element around consecutive runs that share a wrapping mark, as Word does. For example, a link over bold and plain text is now one `<w:hyperlink>`, not two. `DocxRunWrapper` receives all the runs (`runs: readonly XmlNode[]`) and may return several nodes. DOCX import now lets several extensions claim the same element: a later `blocks`, `inlines` or `marks` handler that returns `null` falls through to an earlier one instead of hiding it. A mark with a wrapper and no run-properties handler exports without an `unsupported-mark` warning. A line break inside a wrapping mark joins its stretch, so a link or field across a break is one element.
- fd2b37d: A dropdown's choices are `{ id, label }` (`FieldChoice`, validated by `FieldChoiceSchema`): the id is what Word stores as `w:value`, the label what it shows as `w:displayText`, and both survive a round trip. `insertField` refuses choices that share an id. `SignerFieldDescriptor` carries a dropdown's `options`, so a signing host can ask for one. `DocxSdtInline.listItems` is `DocxSdtListItem[]`, keeping both halves of a `w:listItem`. `@scrivr/core` now depends on `zod`.
- fd2b37d: Fields now go through DOCX, Markdown and semantic export:

  - **DOCX:** each field is a Word content control whose tag carries its id, kind, who fills it, and its role, so it comes back as the same field. A signature is Word's own signature line, which Word can sign. A checkbox is Word's checkbox, and text, initials and date fields are Word text and date controls.
  - **Import:** inline content controls are now parsed rather than silently dropped. Their text is kept even when no extension claims them; Word's prompt in an unfilled one is not, since it is not the document's text. A line break keeps the marks of its run, so a break inside a field or a link stays inside it.
  - **Markdown:** a field is written as its caption, where before `getMarkdown()` threw on a document containing fields.
  - **Semantic export:** a block field is its own `fieldBlock` unit.

  Every field control is named on its Word tab — a checkbox as "Checkbox · client". Every story part's root — the body, each header and footer — declares the same namespaces (`WORD_PART_NAMESPACES`) and marks Word 2010's checkbox as ignorable, as Word does, so an older Word can read past it.

- fd2b37d: Fields come in more kinds, and hosts can add their own. Name, email, title, company, number and dropdown join signature, initials, date, text and checkbox. A dropdown carries its choices and exports to Word as a dropdown list. `Field.configure({ kinds })` registers a kind with a label, a box size and a `control` (signature line, checkbox, date, dropdown or text), which decides how it draws, toggles, prints and exports. A new guide, "Fields", explains how fields work and how to add a kind.
- fd2b37d: - `createSnapshot` checks every part of the document, not only its body. A prompt still showing or a suggestion still pending in a header or footer refuses the seal, and a signer field there refuses it with `fields-outside-body`, since the signing view completes fields in the body only.
  - `createSnapshot` rejects, rather than refuses, when a host check throws or a header or footer holds content the editor's schema cannot read.
  - `importDocx` returns `fieldValues`: what signers entered into fields' controls in Word, by field id, kept out of the document. A value takes the type its field's kind declares, and only a ticked box counts as an answer. A drawing in a signature control raises `field-drawing-not-imported` instead of vanishing.
  - `FieldCompletion` takes `onFieldRequestError`, called when the host's request fails. Tab and Shift+Tab no longer cycle forever: past either end, focus goes on to the page's next control, and pressing elsewhere on the page lets focus go.
- fd2b37d: `createSnapshot` refuses with `unfilled-fields` while text the author fills still shows its prompt — a signer would agree to a blank — and with `unidentified-fields` for a signer field with no id or role, or another field's id, which nobody could complete. Typing at the edge of a prompt, or deleting part of it, replaces the whole prompt as in Word, so a prompt is never counted as filled; a line break inside a text field keeps it one field, in the editor and through DOCX. A field is now set in the face of the text around it, keeping its authored size, so an executed PDF prints its value in that face; values were dropped from PDFs exported with a font provider.
- Updated dependencies [3da6dba]
- Updated dependencies [3da6dba]
- Updated dependencies [0b97d54]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
  - @scrivr/core@1.0.24

## 1.0.23

### Patch Changes

- 189b6fa: Marks change the font only through the font modifiers their extensions
  declare (`addFontModifiers`), and plain-text paste builds the schema's default
  block. Bold, italic, font size and font family look, measure and report as
  before.

  - A mark from any extension that declares a font modifier is measured, asked
    for before layout, and reported by `getActiveFontFamily` and
    `getActiveFontSize` in the font it declares.
  - `collectFontRequests` and `prepareDocumentFonts` take the editor's
    `fontModifiers` and `fontConfig`, so a heading's text and a marked run are
    installed before first paint in the face they are drawn in.
    `IBaseEditor.getFontModifiers()` and `getBlockStyles()` are new;
    `applyPageFont` is exported.
  - A `fontSize` mark that is not a finite size of at least 1px, or a
    `fontFamily` mark with an empty family, leaves the run in its block's font.
  - A heading `level` stored as text ("2") is styled and drawn as that level.
  - Headers and footers are styled by the editor's block styles, with a
    paragraph's spacing dropped as before, so any block an extension styles
    looks the same in a header as in the body.
  - Plain-text paste and pasted-block merging use the schema's default
    textblock, `paragraph` in every built-in schema.

  **Breaking:**

  - `resolveFont` no longer has a built-in fallback for `bold`, `italic`,
    `fontSize` and `fontFamily`: pass the editor's font modifiers.
  - `defaultFontConfig` holds only `paragraph`; heading styles come from
    `Heading.addBlockStyles()`.
  - `prepareDocumentFonts(doc, provider, constraints?)` is now
    `prepareDocumentFonts(doc, provider, { fontModifiers?, fontConfig?, constraints? })`.
  - `chromeFontConfig` (plugins, internal) is replaced by `chromeFontConfigOf`,
    and `ResolvedHeaderFooter` carries the band's `fontConfig`.
  - `IBaseEditor.getFontModifiers()` and `getBlockStyles()` are required: an
    editor double must provide them.

- 544d74e: Lists follow Word's levels and numbering.

  - **Tab takes an item deeper, as in Word, and only that item.** Each Tab
    goes one level further, past the item above, up to level 9 (Tab there is
    consumed without a change); the items after it, and any list nested in it,
    keep their levels. Shift-Tab
    brings it back a level, then lifts it out as before, and so does Backspace
    at the start of an item below the top level, which no longer joins it into
    the item above. Backspace at the start of a line just below a list joins it
    onto the list's last text, as Word does, instead of wrapping it into the list
    as an item. In Suggesting mode a Tab is one change on that item ("List
    indent: 0 → 1"), which rejecting takes back; moving a list item you added is
    part of that proposal and records no change of its own.
  - `listItem` gains `levelOffset` (default 0): how many levels deeper the item
    sits than its list. Layout, markers, PDF and DOCX `ilvl` all read it, and an
    ordered list numbers by level, as Word counts: an item follows the last item
    at its level, and a shallower item restarts the deeper ones.
  - **DOCX import keeps an item that skips a level** at its level, with
    `levelOffset`, instead of hanging it under an empty item that drew a stray
    bullet. `DocxListItem` gains `levelOffset` and `DocxBlock`'s list gains
    `start` (both optional).
  - **Each list restarts in Word.** DOCX export gives every top-level list its
    own numbering (`numId`) over one shared definition, with level 0's
    `startOverride` set to its `order`, so separate lists no longer continue
    each other and a list starting at 3 starts at 3. `DocxContext.numbering.getOrCreate`
    gains `instance` and `start` (both optional).
  - **DOCX import reads where a list starts** (`w:start`, `startOverride`) into
    `order`, and reads `numId` 0, Word's "no numbering", as a plain paragraph.

- ba07451: Lists lay out, print and export like Word's.

  - **Nested lists and multi-block items are drawn.** Layout used to lay out
    only each list item's first paragraph, so an item nested with Tab, a second
    paragraph in an item (which Backspace at the start of an item makes), and any
    text in them vanished from the canvas and the PDF while staying in the
    document. Every block of an item is now laid out, with the number on its
    first block — as in Word, even when that paragraph holds only a floating
    image, which then keeps one line for its number. A heading or code block in
    an item keeps its own style and painter; a table in an item is indented with
    it.
  - **Word's geometry.** Each level's text sits half an inch further in than
    the level above (the first level half an inch from the margin, where it was a
    quarter inch), and the marker hangs a quarter inch before the text,
    left-aligned. The text is never drawn over the number. Existing lists move a
    quarter inch to the right.
  - **Lists inside table cells are drawn.** A list in a cell (pasting one
    there makes one) used to lay out as one empty line, its text never painted
    on canvas or in PDF. A cell now lays out its blocks as the page body does:
    numbered, nested, indented and spaced, the number and the first word kept
    inside even a narrow cell, and a table nested in a cell shows its rows and
    its bottom border.
    A block that holds other blocks but is not a list or a table — a custom
    container, say — lays out the blocks it holds instead of one empty line
    (and still takes a line when it holds none), unless its node spec declares
    `layout: { kind: "block" }`, which keeps its own box and the painter it
    registered.
  - **No block is indented past an inch from the right margin.** Any block's
    indent — a deeply nested list, or a paragraph's own `indent` — leaves at
    least an inch of the line for its text.
  - **Markers by depth.** Bullets cycle •, ◦, ▪; ordered levels number
    1. / a. / i., each nested list counting from its own start. Lists nested
       past nine levels stay at the ninth. A list's start is kept within
       0–32767 on the page, in copied HTML and in markdown.
  - **Numbers stay right while editing.** A renumbered item is laid out
    afresh, so Tab, Shift-Tab and joining items never leave an old number on
    screen.
  - **Bullets are drawn as shapes**, on the canvas and in the PDF alike, so a
    second- or third-level bullet no longer prints as `?` with a standard PDF
    font. Numbers are drawn in the face and size of the item's first text, past
    any image that opens the line, on the canvas and in the PDF. Lists in
    headers and footers draw their numbers again. In the PDF a block's number
    is drawn once, after its handler, so a custom PDF handler that never calls
    `draw.lines` keeps it.
  - **DOCX levels match the screen.** Numbering has nine levels with the same
    formats, glyphs and indents the editor draws; an item's further blocks
    export as Word's unnumbered continuation paragraphs, a table in an item with
    `w:tblInd` and a width that fits the rest of the column, and a sourced block
    indented with them; list properties are written in schema order.

  **API changes**

  - `@scrivr/core` exports `isListType`, moved here from track changes and
    now what the list extension, Clear formatting, the semantic exporter and
    track changes ask.
  - `ListItemStrategy` is removed, and blocks are no longer relabelled
    `blockType: "list_item"`. Core draws a block's list marker itself, over
    whatever painter draws the block, through the new `paintBlock` export —
    use it in any loop that paints laid-out blocks. **Migration:** a painter
    registered under `list_item` is never called now; register it under the
    node type (`paragraph`, …) instead.
  - `isListType` holds only for a node whose content allows list items and
    nothing else.
  - `nodeLayout` now defaults an undeclared node whose content is blocks to
    `{ kind: "transparent" }`: its blocks lay out in its place.
    `DEFAULT_NODE_LAYOUT` (`{ kind: "block" }`) is the default for undeclared
    nodes that hold inline content or nothing. **Migration:** a container node
    that holds blocks must declare `layout: { kind: "block" }` to keep its
    registered painter; left undeclared, its painter is never called.
  - `AvailableSegment.indentFrom` (new) records where a first line started
    before its indent moved it.
  - `LineBreaker.breakIntoLines` takes `firstLineMayStayEmpty` (new: a first
    word that fits only the next line leaves the first line empty, as a list
    number's push does) and `firstLineIndent` (new: how far the provider's first
    line is indented, for a line a float starts some way in, so a float's
    narrowing is told apart from the indent's).
  - Up and Down step over a line that holds no text: a number left alone on
    its line, and the gap a full-width image leaves in any paragraph, on the
    same page or across one.
  - `DocxContext.textWidthTwips` (new, required): the width of the exported
    section's text column. Code that builds a `DocxContext` by hand must now
    set it; contexts from `@scrivr/docx` have it.
  - `DocxNumberingLevel.format` accepts `"lowerLetter"` and `"lowerRoman"`, and
    takes optional `left` / `hanging` indents in twips.

- Updated dependencies [31a013e]
- Updated dependencies [4657757]
- Updated dependencies [288119e]
- Updated dependencies [e40e3d9]
- Updated dependencies [a9e05e0]
- Updated dependencies [5603fff]
- Updated dependencies [aec0e05]
- Updated dependencies [189b6fa]
- Updated dependencies [6330e0a]
- Updated dependencies [f72a5b3]
- Updated dependencies [5287a8d]
- Updated dependencies [544d74e]
- Updated dependencies [fb180bb]
- Updated dependencies [3d45744]
- Updated dependencies [07b6e41]
- Updated dependencies [f72a5b3]
- Updated dependencies [01cc927]
- Updated dependencies [31a013e]
- Updated dependencies [7aca935]
- Updated dependencies [a395c98]
- Updated dependencies [ba07451]
- Updated dependencies [22fb8f1]
  - @scrivr/core@1.0.23

## 1.0.22

### Patch Changes

- 9d4077c: `importDocx` returns a doc whose blocks have ids.

  `UniqueId` fires on transactions, and the importer never dispatches one — so
  every block came back `nodeId: null`, 618 of them in one contract. The
  docstring's `editor.setContent(doc.toJSON())` would have put the doc through a
  transaction and minted them, but a server caller that wants the parsed node and
  its diagnostics has no reason to guess the ids depend on doing so.

  The failure is silent and deferred: id-less content stores fine, and the ids get
  minted later, per load, wherever the doc is next materialised — so two reads of
  one unchanged document disagree about what its blocks are called, and a review
  of an imported contract reports stale sections against a document nothing has
  changed.

  Assignment is conditioned on the editor carrying `UniqueId` rather than on a new
  option. The promise is that an import holds what an editor session would, and a
  session built without `UniqueId` mints no ids when a person types into it
  either. It runs after the `onImportComplete` hooks, so a contribution's own
  blocks are addressable too.

- 0332bcc: Per-editor state belongs to the editor, not to a configured extension.

  Six extensions kept per-editor state in a map keyed by their own options object.
  Options identify a _configured extension_, and one of those can serve several
  editors — configure once, mount twice is the ordinary split-view shape. So the
  second editor overwrote the first's entry, a seeding hook reset it on every
  construction, and teardown nulled it for everyone.

  `Collaboration` stored its Y binding that way, read by undo, redo and three
  keymap handlers: undo in one pane drove the other pane's history, building a
  second pane left the first with no binding at all, and closing either pane
  disarmed its sibling. The binding moves into `collaborationRegistry`, which was
  already keyed by the editor and already documented as such.

  `PdfExport`, `DocxExport`, `DocxImport` and `SemanticExport` each stored _the
  editor itself_ the same way — so `exportPdf` in one pane saved the other pane's
  document, and `importDocxFromFile` **wrote** into it. All four now read
  `this.editor()`, which resolves per editor, so the map, the `InstanceState`
  type, the seeding plugin and the registration hook all delete. `PdfExport` needs an
  editor with a layout pipeline, which is now a runtime check on what the export
  actually calls — so any `IEditor` qualifies, not only the concrete browser
  `Editor` the old view-only hook required.

  `Image` held the same map with nothing reading it — its `onViewReady` already
  returned the cleanup it needed. Removed.

  `CollabState` gains a required `binding`, which a host names as
  `CollabState["binding"]`. Teardown now deletes the editor's registry entry
  instead of mutating a shared one.

  Two behaviour changes worth knowing. These commands reach their editor through
  `this.editor()`, which throws when an `ExtensionManager` was built without one,
  where the old lookup returned `undefined` and the command returned `false` — no
  production path builds an editorless manager, so this is latent rather than
  something that happens today. And `exportPdf` now warns on the path it refuses,
  the way `exportDocx` and `exportSemantic` already did, instead of returning
  `false` silently.

- Updated dependencies [aa8529f]
- Updated dependencies [297dba9]
- Updated dependencies [24eccf9]
- Updated dependencies [d4fc43d]
- Updated dependencies [80b90e0]
- Updated dependencies [0332bcc]
- Updated dependencies [654c043]
- Updated dependencies [24abe2c]
- Updated dependencies [297dba9]
- Updated dependencies [490abaf]
- Updated dependencies [8098340]
- Updated dependencies [bb357f6]
  - @scrivr/core@1.0.22

## 1.0.21

### Patch Changes

- b356735: Inline atoms carry the face they were measured in, and a shortfall names a face

  An inline atom — a page-number token, a date — is sized against a font, and the
  span recorded none. So a PDF handler painting one had to name a family: header
  and footer tokens were drawn in `10px sans-serif` while the canvas drew them in
  the surrounding run's resolved face at the run's size, and the box around them
  was reserved against a third. An object span now carries its face and
  resolution as a text span does, and the atom's context hands the handler a
  `PdfFontHandle` carrying it. This was the last path choosing a face by name.

  **Breaking: `FontShortfall.resolved` is a `FontKey`, not a family name.**
  An inventory holding one weight of a family answers a request for bold with its
  regular, and Scrivr does not synthesize the difference — a browser's synthetic
  bold widens each glyph's advance while a PDF's stroked equivalent does not, so
  faking it would put canvas and PDF back into disagreement about where every
  following character sits. Reporting the family alone could not distinguish "a
  different typeface" from "bold was lost"; `resolved.weight` and
  `resolved.style` now can. `shortfall.resolved` becomes `shortfall.resolved.family`.

  DOCX import diagnostics name the face rather than the family, so a substituted
  bold reads "Inter Bold" rather than "Inter".

- ca32553: Import hyperlinks from DOCX.

  `Link` declared how a link is written to a .docx but not how one is read back,
  so nothing claimed the hyperlink the parser produced. Every link in an imported
  document arrived as ordinary text — a file round-tripped through Word came back
  with all of its links flattened, and the only trace was a diagnostic no UI
  shows.

  `Link.addImports()` now claims it, resolving the relationship through the
  part's own rels so a link in a header resolves against that header. A target
  and a `w:anchor` are joined the way Word resolves them (`target#anchor`), an
  anchor alone becomes a fragment, and a relationship that does not resolve falls
  back to the anchor rather than losing both. Targets pass `safeUrl`: a .docx is
  untrusted input and its rels are an ingestion path like paste. A link that
  cannot be kept is reported rather than silently dropped.

  **Behaviour change for `importDocx`.** An unclaimed hyperlink previously
  produced an `unsupported-mark` diagnostic, and that code is in the fatal set —
  so `{ unsupported: "throw" }` rejected _any_ document containing a link.
  Such documents now import. A link whose target is unusable still reports
  `unsupported-mark`, so the policy keeps its meaning for real losses.

  An extension that already registered its own `hyperlink` mark transform now
  collides with the built-in and depends on registration order; an explicit
  `importDocx(…, { overrides })` still takes precedence.

- b356735: **Breaking: `IBaseEditor` gains a required `fonts` member.** A consumer with its
  own `IBaseEditor` or `IEditor` implementation must add it; `null` is the value
  for an editor with no inventory.

  An editor can be told which fonts it has.

  `new Editor({ fonts })` takes a `FontProvider`: an inventory of font resources
  the application supplies, a default it owns, and the answers to the question
  "what is this text actually set in". `DefaultFontProvider` covers the common
  case; the interface behind it is for an application with its own font library.

  A resource is bytes somebody owns, reached through `bytes()` so it can come
  from a bundler asset, a CDN, an object store or a buffer built at runtime.
  Registering a catalogue costs nothing — only the faces a document resolves to
  are fetched, so a package can hand over hundreds of descriptors.

  Resolution answers before anything is measured, and says how it got there:
  `requested`, `substituted`, `default` or `generic`, and whether the answer is
  `portable` — false for a face this environment happens to have but nobody can
  hand to an export. A consumer states what it needs rather than remembering a
  rule: `resolve(request)` on screen, `resolve(request, { portable: true,
embeddable: true })` for an export, which is how the two lanes can reach
  different answers without either one guessing.

  DOCX import is the first consumer. A document states the faces it was written
  in, and an import now reports the ones this editor cannot honour instead of
  discovering it later from the geometry. An editor without a provider reports
  nothing — there is nobody to ask, and inventing an answer is the guess this
  lane exists to remove.

  Nothing renders differently yet. Layout does not read resolutions, and the PDF
  exporter still derives its own; that is the next phase.

- b356735: Fit a run to its measured width only when the same face measured it

  Character spacing was applied to every text span, including the path where no
  `FontProvider` is supplied. There the layout was measured in whatever the
  browser made of a family name and is painted in a standard face, so the width
  difference is a different typeface rather than two engines disagreeing —
  closing it letterspaced the text by up to 15% of the em. Only the path that
  reuses the screen's layout, where the same bytes measured and paint, may fit a
  run; and the adjustment is refused outright past a couple of percent, since a
  gap that wide means the premise is false.

  The export asked for every face the _session_ had resolved rather than the ones
  the document uses. A family applied and then removed was still fetched,
  embedded into the file, reported to `onFontShortfall`, and could force the whole
  document to be typeset again. Both the export and `Editor.fontSubstitutions`
  now read one walk of the laid-out spans.

  Two resource-less answers no longer count as agreement: neither side named a
  face, so the screen measured a host font and the file would paint a standard
  one. That case lays out again, as it did before.

  An inline image no longer interns a font resolution — it has fixed dimensions
  and is not set in a face, so resolving one reported a substitution for a
  typeface nothing was drawn in. Atoms sized from a font, such as page-number
  tokens, still carry theirs.

  Also: the font path refuses a partial layout, as the other path already did;
  `TextMeasureContext`, `TextMeasurerOptions`, `FontKey`, `FontSynthesis` and
  `FontResolutionId` are exported from the barrels that already expose types
  built on them; and the op-log gate records pushed text state, which is why the
  letterspacing above changed every baseline's rendering without moving a
  snapshot.

- b356735: A resolution records what the chosen face does not supply

  Finding the closest physical face and deciding how to make it satisfy an
  appearance it was not designed for are two different jobs, and they had been
  fused. The layout resolver spelled the resource's own weight and slant into the
  string it measured with — the decision "do not synthesize", written into the
  resolution layer — so no renderer could see that anything was missing, and
  reporting had to reconstruct the gap by diffing the request against the
  resource.

  `FontResolution.synthesis` now records it as `{ weight?: { from, to }, style?:
{ from, to } }`, present only when a resource answered. `FontShortfall` carries
  it through, so a DOCX import diagnostic says "No bold face is available, and
  neither is synthesized" rather than only naming the face it settled on.

  No rendering change: the canvas renderer still declines to fake a weight,
  because a browser's synthetic bold widens each glyph's advance and a PDF's
  stroked equivalent does not. That stays true until both lanes position glyphs
  from the same measurements.

- 76de760: **Breaking for callers that apply an imported document themselves:** headers
  and footers now survive the step that lands a DOCX in an editor.

  Importing is two steps, and the second one lost them. `importDocx` reconstructs
  the header/footer policy from the section's references and returns it on
  `doc.attrs`; putting that document into an editor replaced only the content, so
  every attribute the import had settled — the chrome, the final section's
  settings — was parsed correctly and then dropped. A file's headers survived
  every step but the last.

  `applyImportedDocument(editor, doc)` is now exported, and the
  `importDocxFromFile` command uses it. Callers who apply an imported document
  themselves should use it rather than replacing the content directly, which is
  where the attributes go missing.

- b15c7ea: The List extension reads the lists it writes.

  OOXML has no list element — a list is a run of paragraphs sharing a `<w:numPr>`
  — and reassembling that nesting lived in `@scrivr/docx` rather than on the
  extension that declares `bulletList`, `orderedList` and `listItem`. The walker
  went further than not moving it: a registered `list` handler was skipped
  outright, so the extension could not have owned this even by declaring it.

  `List.addImports()` owns it now, reading each item's children through
  `ctx.walkBlocks` so whatever owns a paragraph or a table inside a list item
  still renders it. Lists were the last node handler living outside its
  extension.

  **Behaviour change for a kit without lists.** Such a document lost its list
  content before and still does, but the diagnostic changes from
  `schema-missing-list` to `unsupported-block`, which is in the fatal set — so
  `importDocx(…, { unsupported: "throw" })` now rejects a file whose lists cannot
  be modelled instead of accepting it with the content quietly gone.

- 76de760: Importing a DOCX into a document with track changes on no longer rewrites it as one giant edit.

  A load is not an authored edit, but nothing said so. Track changes saw the
  whole outgoing document deleted and the whole incoming one inserted, marked
  both, and produced content a `doc` node cannot hold. `applyImportedDocument`
  now marks the transaction as a load, on both the generic `initialContent` key
  and Track Changes' own skip action.

  Track changes also reads that marker off a transaction a plugin appended in
  response to the load — pagination and collaboration bookkeeping both append
  one. It was looking for ProseMirror's original under `appendTransaction`;
  the key is `appendedTransaction`, so it had never found one, and four
  conditions that consult it had never fired.

- 3aa2340: **Breaking for what a DOCX import produces:** the formatting a document states
  in its styles is now imported, not just what its runs repeat.

  Word records most formatting once, in a style, and says nothing on the runs
  that use it. The importer read only `<w:rPr>`, so everything an author set
  through a style was lost. In the agreement this was built against, the
  document's own typeface — Aptos at 10.5pt — is declared solely in the `Normal`
  style and not one of its 596 runs repeats it.

  `ctx.styles` on the import context resolves a style through `docDefaults` and
  its whole `basedOn` ancestry; direct run properties layer over the result, so a
  run that states something still wins. It fills the slot the context's own
  documentation had reserved for it.

  `ctx.styles.raw(styleId)` hands back the style element for properties no
  generic reader can interpret — a table style's `<w:tblStylePr w:type="band1Horz">`
  means nothing without knowing which rows band — so the extension that owns the
  node reads them itself, the same division `walkBlocks` already uses for content.

  Also: a page-number field now carries the run's marks. It was created without
  them, so it stood in the editor's default face beside footer text that did not.

- 94eef45: Four ways a document could come out of an export as something other than itself.

  **A font used only in a header was never embedded.** The exporter collected
  faces from body blocks and table cells, so a face appearing only in a header or
  footer fell back to a standard PDF font — WinAnsi only, so anything outside
  that range printed as `?` — and because it was never requested, no shortfall
  was reported either. The image lane already walked chrome; the font lane did
  not, and both read one primitive now.

  **An edit during export could change what was exported.** Preparing fonts is
  asynchronous and the editor kept accepting edits. The font answers came from
  the layout captured before the await; the re-typeset path read the document
  back after it. A late edit naming a new face threw `Font request changed during
PDF layout`; a text-only edit quietly exported a revision nobody asked for. The
  document is captured with its layout now and the export works from that
  snapshot.

  **A DOCX run could not refuse its style's formatting.** `<w:b w:val="false"/>`
  is Word saying "not bold here", and the importer dropped it — which read as
  silence once styles could supply bold, so the style won and the text imported
  bold. Italic and underline took the same path. The cancellation is carried
  through parsing and resolved where editor marks are made.

  **Image fetching is now bounded.** A document names its own image URLs, so
  exporting one made this process request them — with no destination check, no
  timeout, no size cap, and redirects followed blindly. On a server that is an
  SSRF: an untrusted document could reach loopback, a private range, or a cloud
  metadata endpoint.

  The built-in resolver now refuses anything that is not a public http(s)
  address, re-checks on every redirect, and caps the wait, the size and the
  number of hops. **This is a behaviour change**: if your images live on an
  internal host, pass `resolveImage` to keep fetching them —

  ```ts
  editor.commands.exportPdf({ resolveImage: async (src) => myFetcher(src) });
  ```

  `resolveImage` replaces the policy entirely, so it is also the way to be
  stricter than the default when the documents are untrusted. `onImageRefused`
  reports what was turned away, since a refusal otherwise looks exactly like a
  broken link.

- ff3ce5c: **Upgrading from 1.0.20 — every breaking change in one place.**

  This release rebuilt the font lane and moved PDF export onto a contract that
  core owns, so more of the public surface moved than in any release so far. Each
  change has its own note below with the reasoning; this is the checklist. All of
  it ships as `patch` under the beta release policy — the version number does not
  warn you, so this does.

  **If you register fonts**

  - `IBaseEditor` gains a required `fonts` member. A custom editor implementation
    has to supply one.
  - A `FontResource` must now declare `embedding: { allowed: true }` to be
    embeddable. Omitting it reads as _unknown_ permission, not permission, and
    `embedFaces` throws naming the family rather than silently substituting.
  - Faces must be registered as `.ttf` or `.otf`. A `.woff`/`.woff2` is refused:
    it measured and shaped correctly but went into `FontFile2` as a container,
    which readers render as dots or silently substitute.
  - `Editor.fontFamilies` is `readonly FontFamilyOption[]`, not `string[]`.
  - `FontShortfall.resolved` is a `FontKey`, not a family name.
  - A CSS font-family list is no longer treated as a single family name.

  **If you wrote a PDF mark handler**

  - `PdfSpanStyle` changed shape: colours are CSS strings rather than pdf-lib
    triples, and `font` is gone — a face belongs to layout, not to a mark.
  - `PdfMarkHandler` receives `PdfMarkContext`, which exposes only `theme`,
    instead of the full `PdfContext`. A mark returns style data; it never draws.
  - Both types now live in `@scrivr/core` and remain importable from either
    package.

  **If you wrote a PDF node handler**

  - It receives `PdfNodeContext`, not `PdfContext`: `doc`, `page`, `fonts` and
    `images` are not on that type. Paint through `ctx.draw.*` and render children
    through `ctx.blocks()`. Raw pdf-lib access stays on lifecycle hooks
    (`onBeforeExport` / `onAfterExport`) and on chrome handlers, which still
    receive the full `PdfContext`.
  - `PdfContext` gains a required `blocks` member, so anything declaring its own
    structural `PdfContext` shape must add it.
  - `ctx.draw.image(image, rect)` becomes
    `ctx.draw.image({ x, y, width, height, image: { src } })`, and
    `ctx.draw.imagePlaceholder(box, theme)` loses its second argument.
  - `PdfDrawSurface` gained members — additive to call, breaking to _implement_.

  **If you call `exportToPdf`**

  - `PdfExportOptions.fontResolver` is removed; the font provider resolves bytes.
  - Image URLs are now fetched under a policy: only public http(s) destinations,
    re-checked on every redirect, with caps on wait, size and hops. **If your
    images live on an internal host, pass `resolveImage`** to keep fetching them.
    It replaces the policy entirely, so it is equally how to be stricter when the
    documents are untrusted; `onImageRefused` reports what was turned away.

  **If you import DOCX**

  - Formatting a document states in its _styles_ is now imported, not just what
    its runs repeat. Documents that previously imported unstyled will change
    appearance — this is the fix, but it does change output.
  - `<w:b w:val="false"/>` and friends now cancel formatting a style supplies,
    where they were previously dropped.
  - Apply an imported document with `applyImportedDocument(editor, doc)`.
    Replacing the content directly drops `doc.attrs`, which is where headers,
    footers and section settings live.

  **Rendering differences you may notice**

  - Highlight uses one colour for canvas and PDF; an alpha in a highlight colour
    becomes its opacity rather than being flattened and dimmed twice.
  - Two PDF greys are now exactly `#9ca3af` instead of hand-transcribed
    approximations.
  - A horizontal rule prints in `#999999`, the print-ready grey
    `defaultPdfTheme.hrColor` always declared, rather than the lighter `#cbd5e1`
    the canvas uses — the handler used to hold that slate as a literal and read
    no theme at all. Pass `exportPdf({ theme: { hrColor: "#cbd5e1" } })` to keep
    the previous ink.
  - Text is no longer reduced to WinAnsi when it will be drawn in an embedded
    font, so scripts outside that repertoire survive the export.

- a6e9938: Copy a table, and get a table back. Pasting one used to keep the rows and cells
  and drop everything that made it a particular table: `colspan` and `rowspan`
  collapsed to single cells, column widths, alignment, and cell shading were all
  discarded, and a Word table's merges arrived as ragged rows. Scrivr's own copies
  came back the same way, so a table could not survive a round trip through the
  editor that produced it.

  Table markup now translates in both directions. `gridSpan`, column widths,
  horizontal and vertical alignment, and cell fill are read on paste and written
  on copy, so a table pasted from Word or Google Docs keeps its shape, and one
  copied out of Scrivr arrives in them as the table it was — bar `hMerge`, which
  neither Word nor HTML states separately from a span, and cell alignment, which
  round-trips through the clipboard but is not yet honoured by layout, PDF, or
  DOCX.

  Vertical merges needed the translation to happen before parsing. HTML omits the
  cells a `rowspan` covers, while the schema keeps a real cell per row — and once
  ProseMirror has read the markup, a covered row is merely short, with no way to
  tell which columns it is short by. Pasted markup is therefore rewritten into one
  cell per row first, and collapsed back to `rowspan` on the way out.

  - **`@scrivr/core`** — new extension hook `addPasteHtmlTransforms()`, for
    rewriting pasted HTML before it is parsed. The existing `addPasteTransforms()`
    runs on the parsed slice, which is too late for markup whose meaning lives in
    the tree shape. `PasteHtmlTransform` is exported alongside `PasteTransform`.
  - **`@scrivr/core`** — a table cell's `background-color` survives paste. Pasted
    styles are stripped of incidental background colours, which was right for text
    spans and wrong for a cell, whose fill is document content.
  - **`@scrivr/core`** — a cell's fill is only ever painted, so only a colour is
    accepted into the model: `url(...)`, `var(...)`, and other non-colour values
    are dropped rather than stored.
  - **`@scrivr/core`** — the integrity pass now stores the `gridSpan` readers
    already derive, so a fractional span becomes its floor rather than 1. Every
    reader now derives it in one place, so the layout, the exporters, and the
    table map can no longer disagree about what a malformed span means.
  - **`@scrivr/core`** — cell shading is exported to PDF, which drew borders and
    text but never a fill.
  - **`@scrivr/core`** — cell shading survives DOCX export whatever spelling the
    browser gave it. Only six hex digits were accepted, while Chrome's CSSOM
    hands back `rgb(...)`, so a pasted fill was kept on screen and dropped from
    the file.

  - **`@scrivr/core`** — vertical merges are bounded by the rows their row group
    actually has, independently of the column allocation limit, so a merge longer
    than 64 rows survives a copy. Span attributes are read the way HTML parses a
    non-negative integer, so `rowspan="1e3"` is one row rather than the whole
    group.
  - **`@scrivr/core`** — one parser now says what a CSS colour means, wherever a
    colour crosses a boundary. It resolves named colours, `hsl()`, space-separated
    syntax and alpha without a DOM, so a document exported on a server means the
    same thing as one exported in a browser.
  - **`@scrivr/core`** — a cell fill is validated once, where every lane reads it,
    rather than only on the paste path. A fill arriving from DOCX import, collab
    or `setContent` can no longer reach the canvas as an unpaintable value, which
    used to leave the previous cell's colour on the brush and paint two cells the
    same.
  - **`@scrivr/core`** — text colour survives DOCX export whatever its spelling.
    `cssColorToDocxHex` read hex and comma-form `rgb()` only, so a `color: red`
    mark — the literal a paste keeps — was dropped with a diagnostic while a cell
    filled `red` exported correctly in the same document.
  - **`@scrivr/export-pdf`** — a text colour that is not hex no longer exports as
    black, and no longer crashes the export. `parseHexColor("red")` produced `NaN`
    channels, which pdf-lib throws on; both PDF colour helpers now read the same
    literals the rest of the editor does. `parseHexColor` is deprecated in favour
    of `parseCssColor`.
  - **`@scrivr/docx`** — a cell span a file claims is bounded on import, as it
    already was on paste. A `<w:gridSpan w:val="100000"/>` would otherwise become
    a real cell in every row of the document when the grid was padded.
  - **`@scrivr/core`** — a translucent colour is composited onto the page for
    formats that have no alpha, instead of being written at full strength. A 40%
    yellow highlight exports as the colour a reader sees.

- f2d7bbe: **A table's DOCX import moves to the extension that owns tables**

  Turning a parsed `<w:tbl>` into nodes was built into `@scrivr/docx`, while
  writing one lived on the Table extension. Both directions describe the same
  thing — what a table _is_ — so splitting them meant no single place answered the
  question, and an extension that could not read a file into the nodes it defines
  looked like a feature that was never built.

  `Table.addImports()` now contributes the block handler, next to the
  `addExports()` it already had. Parsing the OOXML into an intermediate block
  stays in `@scrivr/docx`, as it does for every other node.

  - **`@scrivr/core`** — `DocxImportContext` gains `walkBlocks(blocks)`, which
    transforms nested blocks through the same handlers as the body. A contribution
    owning a container node needs it: a table's cells hold ordinary blocks, and
    each of those belongs to whichever extension owns it, not to the table. This
    is what kept tables in the package before — the recursion needed the handler
    set, and a block transform had no way to ask for it.
  - **`@scrivr/docx`** — a table in a file opened by an editor without the Table
    extension is now reported as an unclaimed block (`unsupported-block`) and
    dropped, the same as any other block nothing has registered for. It previously
    reported `schema-missing-table` from the package's own table reader.

    This changes what `unsupported: "throw"` does with such a file. A table the
    document will not contain is content the file had and the import lost, so a
    caller who asked to be told now is: the import rejects instead of quietly
    dropping the table. Enabling the Table extension, or the default `"drop"`
    policy, imports exactly as before.

  - **`@scrivr/docx`** — `buildListNode` reads its items through the same
    `walkBlocks`, so one rule states how a container's children are read.

- Updated dependencies [b356735]
- Updated dependencies [434a6b3]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [b356735]
- Updated dependencies [ca32553]
- Updated dependencies [d04f392]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [7e40b87]
- Updated dependencies [b15c7ea]
- Updated dependencies [bc7987e]
- Updated dependencies [b356735]
- Updated dependencies [3aa2340]
- Updated dependencies [e2caf29]
- Updated dependencies [ddedb24]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [ddedb24]
- Updated dependencies [94eef45]
- Updated dependencies [ff3ce5c]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [a6e9938]
- Updated dependencies [f2d7bbe]
  - @scrivr/core@1.0.21

## 1.0.20

### Patch Changes

- Updated dependencies [58c97b9]
- Updated dependencies [5d962d5]
- Updated dependencies [6ae5713]
- Updated dependencies [0136058]
- Updated dependencies [5d962d5]
- Updated dependencies [32ad7e7]
  - @scrivr/core@1.0.20

## 1.0.19

### Patch Changes

- 15dbf0c: **`@scrivr/core/pm` — one ProseMirror instance for the whole stack**

  `@scrivr/core` now publishes a `./pm` subpath that re-exports the ProseMirror surface Scrivr is
  built on: `prosemirror-model`, `-state`, `-transform`, `-commands`, `-keymap`, `-history`,
  `-inputrules`, `-schema-list`, `-markdown`.

  Extensions and downstream packages import from `@scrivr/core/pm` instead of the `prosemirror-*`
  packages directly, so they run against the same instance as the engine — the `instanceof` checks
  on `Node`, `Slice`, `Selection` and `Plugin` that the engine relies on can no longer be broken by
  a duplicate copy of `prosemirror-model` in the dependency tree. `prosemirror-view` is
  deliberately absent: there is no `EditorView` in Scrivr, so view-only hooks never run.

  - **`@scrivr/core`** — new `./pm` entry point (ESM + CJS + types). No change to the main barrel.
  - **`@scrivr/ai`, `@scrivr/docx`, `@scrivr/export-pdf`, `@scrivr/export-semantic`,
    `@scrivr/plugins`** — source imports moved to `@scrivr/core/pm`; direct `prosemirror-*`
    dependencies and peer ranges dropped. `@scrivr/ai` no longer declares any peer dependencies;
    `@scrivr/plugins` keeps `prosemirror-model`/`-state` peers only because `y-prosemirror` requires
    them, not for its own code.
  - **`@scrivr/export-markdown`** — dropped an unused `prosemirror-markdown` dependency.
  - **`@scrivr/export`, `@scrivr/react`** — version alignment only.

- fc33e99: **Hyperlinks survive DOCX export**

  A document exported to Word lost every hyperlink. The text came through, the
  link did not, and the export logged an `unsupported-mark` warning that no UI
  surfaces — so the first sign of it was a Word file where nothing was clickable.

  - **`@scrivr/core`** — new `DocxRunWrapper` contribution kind, and
    `DocxHandlers.markWrappers`. `DocxMarkHandler` contributes run _properties_,
    which is all bold or colour need; OOXML expresses a hyperlink as a
    `<w:hyperlink>` element wrapping the runs and carrying a relationship id, so
    no run property can produce one. That is why `Link` had no export handler at
    all rather than a broken one.
  - **`@scrivr/core`** — `Link` now contributes both halves: the wrapper that
    registers the relationship through the existing `ctx.rels.addHyperlink()`,
    and Word's built-in Hyperlink character style so the link looks like one. A
    link with no usable href stays styled text rather than emitting a `r:id` for
    a relationship that was never registered, which produces a file Word refuses
    to open.
  - **`@scrivr/docx`** — the walker applies wrapping marks around the run it just
    built, in the order the marks appear on the text, so two wrapping marks nest
    predictably.

- 87198ec: **Sourced Blocks**

  A new end-to-end system for embedding, tracking, and updating content blocks (such as clauses or definitions) that originate from an external library or provider.

  - **`SourcedBlock` Extension (`@scrivr/core`)** — A generic node wrapper that retains source metadata (`instanceId`, `kind`, `resourceId`, `versionId`, and `baseHash`). It leverages a new `insertSourcedBlock` command to seamlessly request and insert content from registered `SourceProvider` implementations.
  - **Divergence Detection (`@scrivr/core`)** — A built-in plugin hashes block content and compares it against the `baseHash` to detect if the local content has drifted from the source. Diverged blocks are visually indicated using a new `divergedGutter` theme property.
  - **Node Actions (`@scrivr/core`)** — Includes built-in Node Actions for Sourced Blocks, providing "Update to Latest", "Discard Local Edits" and "Detach from Library" capabilities based on user permissions.
  - **`layout` node spec declaration (`@scrivr/core`)** — Nodes now declare how they participate in layout, independent of what they mean in the document tree: `{ kind: "block" }` (the default — the node occupies its own box) or `{ kind: "transparent" }` (the node stays in the tree but contributes no box; its children lay out into the enclosing flow). Previously layout participation was inferred from the node's name — lists and tables expanded, everything else was assumed to be a text block — so a structural node like `sourcedBlock` laid out as a single empty line and never painted its content. The painter for a `block` node still comes from `addLayoutHandlers()`; folding the strategy into this declaration, and turning the text-block fallback into an error for undeclared nodes, is the next step.
  - **`addPasteTransforms()` (`@scrivr/core`)** — New extension seam for rewriting pasted content before it enters the document, applied by `PasteTransformer` to every clipboard flavour. This is the engine's equivalent of ProseMirror's `transformPasted` view prop, which never fires because Scrivr has no `EditorView`. Sourced blocks use it to re-mint `instanceId` so a pasted block is a second instance rather than a duplicate identity.
  - **DOCX Interoperability (`@scrivr/docx`)** — Sourced Blocks seamlessly round-trip through MS Word using `<w:sdt>` (Structured Document Tag) content controls. Source metadata is encoded in the `w:tag` attribute, meaning blocks retain their provenance even after being edited in Word. Provenance that would exceed the 255-character OOXML limit for `w:tag` is dropped with an export diagnostic rather than producing a file Word rejects.
  - **Semantic Mapping (`@scrivr/core`)** — Ensures Sourced Blocks preserve their boundaries and metadata when processed for semantic analysis.

- 1b42472: **Paste improvements**

  `@scrivr/core`

  - **Slice-accurate paste.** Copying now records the slice's open depths on the clipboard HTML (`data-pm-slice`, ProseMirror's own convention), and pasting rebuilds that slice exactly. Copy/paste inside the editor round-trips, including whitespace, which is document content in an internal slice but collapsible markup in foreign HTML.
  - **Inline HTML no longer splits the paragraph.** `fromHtml` previously forced `openStart: 0`, so pasting an inline fragment mid-sentence broke the paragraph into three. Openness is now derived from the pasted content: a default-attr paragraph merges into the cursor's block (matching Word/Docs), while anything carrying its own identity — a heading, a list, an aligned paragraph — stays a separate block and keeps its attrs.
  - **Paste without formatting (`Mod-Shift-v`).** Inserts the clipboard's text form only, skipping both HTML and markdown inference.
  - **Multi-line plain text becomes paragraphs** instead of one paragraph holding newline characters the canvas cannot render.
  - **Image paste.** A screenshot or image file on the clipboard is inserted as an image node, sized to its natural dimensions and scaled to fit the page. The default embeds an inline `data:` URL; the new `uploadPastedImage` editor option takes the bytes and returns a URL instead. Ignored when the clipboard also carries HTML, so a web-page image copy is not inserted twice.
  - **Word/Outlook lists.** Word emits lists as `mso-list`-tagged paragraphs whose bullet is literal text; these are now rebuilt into real `bulletList`/`orderedList` nodes, nesting included, with the marker glyphs dropped.
  - **Image placement survives an HTML round-trip.** `wrapMode`, `xAlign`, `x`, `yOffset`, `zIndex`, `margin`, and `verticalAlign` now serialize to and parse from `data-*` attributes; copying a floating image previously pasted it back as inline. One declaration drives both directions.
  - **`safeImageUrl`** — image `src` now accepts inline base64 `data:` URLs for raster types (png, jpeg, gif, webp, bmp, avif). `image/svg+xml` stays rejected, since SVG can carry script. Link `href` keeps the stricter `safeUrl` gate. This is what lets a pasted screenshot, and an image imported from a `.docx`, survive ingestion.
  - New public exports: `serializeSelectionToHtml`, `serializeSelectionToText`, `SLICE_DATA_ATTR`, `safeImageUrl`, `PasteOptions`, `PasteTransformerOptions`.

  `@scrivr/docx`

  - Adds a chain round-trip test covering images in all five wrap modes across export → import → clipboard copy → paste.

  Other packages are version-only (lockstep).

- e2431a2: **Section substrate**

  `@scrivr/core` gains the boundary-derived section model that per-section
  columns, page chrome, and page geometry will build on
  (`docs/sections-roadmap.md` step 1).

  - **`sectionBreak`** — a block atom carrying the settings of the section it
    terminates, mirroring DOCX's paragraph-level `sectPr` ownership. The body
    tree stays flat.
  - **`doc.attrs.finalSection`** — settings for the trailing section, which has
    no terminating break.
  - **`deriveSections(doc)`** — projects the boundaries into `{ id, from, to,
breakPos, settings }` ranges. Pure, mints no ids, and never persists
    positions, so it is safe on the read path.
  - **Commands** — `insertSectionBreak`, `setSectionSettings`,
    `removeSectionBreak`. Inserting copies the current section's settings to both
    halves; removing merges forward, which is Word's behavior and also what a raw
    deletion of the node produces.
  - **Layout** — a `continuous` break has no flow effect, `nextPage` starts the
    next page, and `evenPage`/`oddPage` skip a page when the next one has the
    wrong parity. Documents with no section break are unchanged.

  Also in `@scrivr/core`: pasted content now goes through `recloneDocumentIds`,
  so a clipboard paste no longer duplicates the source nodes' persistent
  structural ids into the destination document.

  All other `@scrivr/*` packages bump for lockstep version alignment only — no
  code changes in them.

- 4c0b3f4: **Sourced blocks: the host's half**

  Sourced blocks shipped with the document half reachable and the host half not.
  A host could register providers and insert blocks, but the reconciler the
  design hands it — read the provenance out of a document, compare a hash, see
  which instances have drifted — was never exported, and the provider callback
  for drift never fired.

  - **`@scrivr/core`** — `collectSourcedBlocks`, `computeBlockHash`,
    `sourcedBlockDivergenceKey` and `NORMALIZER_VERSION` are now exported, along
    with the provider contract a host implements against: `SourceProvider`,
    `SourceContent`, `SourceSearchResult`, `SourceCapability`,
    `SourcedBlockEvent`, `SourcedBlockChangedEvent`, `SourcedBlockOptions`,
    `SourcedBlockRecord`, `SourcedBlockDivergenceState`. Reconciliation stays the
    host's to trigger (there is no safe trigger under collaborative editing);
    core supplies the pure parts.
  - **`@scrivr/core`** — `SourceProvider.onInstanceChanged` now fires. It reports
    both facts and says which is which: `modified` is the document's, computed by
    hashing content against the base it was inserted with; `outdated` is the
    library's, and the editor only relays what the host told it. Nothing fires
    for the state a document already had when it opened.
  - **`@scrivr/core`** — new `setSourcedBlocksOutdated({ instanceIds, outdated })`
    command and an `outdated` attr on the node. A library check answers for many
    instances at once, so the command takes a list and writes one transaction:
    one undo step, one repaint. Storing it as an attr rather than plugin state
    means one peer can run the check and every collaborator sees the result, and
    it survives a reload.

- c8952d7: Extension bundles now compose instead of forwarding by hand, and keybinding
  precedence is explicit.

  `@scrivr/core`

  - **`addExtensions()`** — an extension may declare the sub-extensions it is
    composed of. `ExtensionManager` flattens them into its own list before any
    resolution phase, so every hook a member declares is collected exactly as if
    the consumer had listed it directly. `StarterKit` uses this and drops from 944
    lines to ~180: it previously re-implemented the manager's merge for **24 of
    27** contribution hooks, which meant each new seam had to be re-plumbed
    through the kit or it silently vanished for everyone using the default. Four
    hooks were already being dropped that way (`addCloneHandlers`, `addDocAttrs`,
    `addPageChrome`, `addSurfaceOwner`).
  - **`keymapPriority` + the `KeymapPriority` ladder** (`table` 400 → `codeBlock`
    300 → `list` 200 → `default` 100). Colliding keybindings now **chain** instead
    of last-wins: a command returning `false` means "not applicable here" and
    delegates to the next binding for that key. Priority decides who gets first
    refusal, which is how `Tab` can be cell navigation, code indentation, or list
    indentation depending on context. Previously bundles hand-chained this
    themselves and two independent extensions binding one key silently lost one of
    them.
  - Keymap precedence is deliberately **not** the extension list's order. That
    order already decides the schema's default block type — ProseMirror fills
    `block+` with the first registered block node — and one list cannot encode two
    orderings. `StarterKit`'s list now carries a single constraint (Paragraph
    first) and is otherwise free to reorder.
  - `findExtension()` returns the **last** match rather than the first, so
    `[StarterKit, Heading.configure({ levels: [1] })]` resolves to the caller's
    Heading rather than the kit's copy — consistent with how every other
    contribution resolves.
  - `Extension.configure()` accepts an optional argument, and `Extension.children()`
    / `flattenExtensions()` are exported for bundle authors.

  Behaviour change worth noting: an extension that previously _replaced_ a
  built-in keybinding by being registered later now chains behind it, and will not
  run if the built-in handles the key. Raise its `keymapPriority` to restore
  first refusal.

  The other packages carry a version-only bump (lockstep group).

- Updated dependencies [15dbf0c]
- Updated dependencies [fc33e99]
- Updated dependencies [87198ec]
- Updated dependencies [81f1b00]
- Updated dependencies [1b42472]
- Updated dependencies [e2431a2]
- Updated dependencies [4c0b3f4]
- Updated dependencies [c8952d7]
  - @scrivr/core@1.0.19

## 1.0.18

### Patch Changes

- 287c6c0: **BREAKING (`@scrivr/plugins`):** the AI toolkit and AI-suggestion overlay have
  moved out of `@scrivr/plugins` into a new package, **`@scrivr/ai`**. There are no
  compatibility re-exports (pre-1.x hard move).

  `@scrivr/ai` (new)

  - Home of the AI layer: `AiToolkit` / `AiToolkitAPI` / `getAiToolkit`,
    `GhostText`, `AiCaret`, and the AI-suggestion overlay (`AiSuggestion`,
    `computeAiSuggestion`, `showAiSuggestion` / `applyAiSuggestion` /
    `rejectAiSuggestion`, `subscribeToAiSuggestions`, `createSuggestionPopover`,
    the op render helpers, and their types).
  - Depends on `@scrivr/core` and `@scrivr/plugins`; it consumes the tracked-merge
    engine from `@scrivr/plugins`' public API.

  Migration: `import { AiToolkit, getAiToolkit, AiSuggestion, … } from "@scrivr/ai"`
  instead of `"@scrivr/plugins"`.

  `@scrivr/plugins`

  - No longer re-exports `ai-toolkit` / `ai-suggestion`.
  - The tracked-merge engine stays here and is the seam `@scrivr/ai` builds on.
    Widened the public surface with the primitives that layer needs:
    `pairReplacements` / `PairedDiffOp` and the tracked-attrs builders
    (`addTrackIdIfDoesntExist`, `createNewPendingAttrs`, `createNewInsertAttrs`,
    `createNewDeleteAttrs`).
  - Cycle fix: `applyDiffAsSuggestion` and `CitationHighlight` now import
    `findNodeById` from `@scrivr/core` (its canonical home) instead of through the
    moved `ai-toolkit`.

  `@scrivr/react`

  - The AI hooks/components (`useAiSuggestionPopover`, `useAiSuggestionCards`,
    `AiSuggestionCards`) import from `@scrivr/ai`. `@scrivr/ai` is a new optional
    peer dependency, mirroring `@scrivr/plugins`.

  Behaviour is unchanged — this is a mechanical package extraction.

- ff38bc1: **`@scrivr/core`:** namespace the `CellSelection` JSON id to `"scrivr:cell"`.

  Consumers of the same prosemirror-state instance share its selection JSON id
  registry, and `CellSelection` claimed the bare `"cell"` — the same id
  prosemirror-tables (which Tiptap ships) uses. An app running Tiptap alongside
  Scrivr threw `Duplicate use of selection JSON ID cell` at import time, whichever
  loaded second.

  `CellSelection` now registers under `"scrivr:cell"`, which cannot collide with
  theirs, and its `toJSON` emits the same namespaced id from a shared constant so
  the two can't drift. Duplicate Scrivr registrations still fail fast because two
  different `CellSelection` classes sharing one JSON id are not runtime-compatible.

  **Behavior change:** a persisted selection serialized before this release
  carries `"type": "cell"` and is no longer supported. Passing it to
  `Selection.fromJSON` throws because Scrivr no longer registers that id. The
  document itself is unaffected, and applications normally persist document JSON
  rather than transient editor selections.

  The other packages carry a version-only bump (lockstep group).

- da917c2: **`@scrivr/core`:** document clone mode.

  Create an editor with `clone` to deep-copy its initial document into a fresh id
  space: every node AND mark that carries a `nodeId` is re-minted, and the old→new
  mapping is exposed via `editor.cloneIdMap` so references held outside the doc
  (comment stores, citation indexes, semantic chunk tables) can be remapped onto
  the clone. The source content is never mutated.

  ```ts
  const editor = new ServerEditor({ content, clone: true });
  editor.cloneIdMap; // ReadonlyMap<oldId, newId> | null
  ```

  Available on both `ServerEditor` (headless) and the browser `Editor` — the logic
  lives in the shared `BaseEditor`. The underlying primitive,
  `recloneDocumentIds(doc, opts?) → { doc, idMap }`, is exported for callers that
  want to re-key a document without an editor.

  - **Schema-driven, custom nodes/marks included.** Any node (block or inline) or
    mark whose spec declares a `nodeId` attr is re-keyed — no per-type wiring.
  - **Typed lookup.** `cloneIdMap.getByType(oldId, typeName, kind?)` resolves the
    exact node, mark, or extension-owned id space when different types reuse the
    same source string; ordinary `get(oldId)` remains available for globally
    unique ids.
  - **Caller control.** `RecloneOptions` lets you restrict which types re-key
    (`shouldReclone`, so the map holds exactly what you chose) and set the new id
    values (`generate`). Pass them via `clone: { … }`.
  - **Tracked changes.** Change ids and their `referenceId`, `moveNodeId`, and
    `groupId` links are re-keyed together when the TrackChanges extension is in
    use, so a source and its clone can safely coexist.
  - **Extension hook.** Extensions can implement `addCloneHandlers()` to re-key
    their own id spaces or rewrite `nodeId` references during a clone, using the
    accumulated old→new map. Runs after the core re-key.

  Clone is a pure re-key: only non-null ids change; nulls are left as-is. Other
  custom id spaces pass through unless their owning extension contributes a clone
  handler. Clone is an explicit write, so it mints ids —
  distinct from the load-time read path, which never fabricates them.

  The other packages carry a version-only bump (lockstep group).

- 90e96e9: Substrate for node-level incremental re-embedding (freshness engine).

  `@scrivr/export-semantic` — new change-detection helpers so a consumer can
  re-embed only what changed between document versions instead of the whole doc:

  - `unitEmbeddingInput(unit)` — the canonical string to embed (`breadcrumb + text`),
    one source of truth for both embedding and hashing.
  - `unitContentHash(unit)` — deterministic hash of that input. Identical hash ⇒
    the vector is unchanged ⇒ skip re-embed. Formatting-only edits (bold, color,
    alignment) don't change it; a text or breadcrumb change does.
  - `diffSemanticUnits(prev, next)` — matches units by stable anchor id and returns
    `{ added, removed, changed, unchanged }`. Editing one paragraph marks exactly
    one unit changed.
  - `unitRichHash(unit)` — a formatting-aware companion hash (`type` + `breadcrumb` +
    `text` + `spans` + `attrs`). Unlike `unitContentHash` it DOES change on a
    formatting-only edit (bold, color, alignment), so it's the detector for the
    upcoming rich AI-edit loop, not embedding freshness.

  `@scrivr/core` — collab-safe stable ids. `UniqueId` now stamps a `nodeId` only on
  LOCAL edits; a remote Yjs apply (tagged `COLLAB_SYNC_META` by the collaboration
  binding) is skipped, so a block's id is assigned once by its author and synced
  rather than re-stamped with a divergent uuid on every receiving client. Also
  exports `fnv1aHex` + `stableStringify`, the shared hash + canonical serializer used
  by the document fingerprint and the per-unit hashes (no parallel copies).

  `@scrivr/plugins` — the Yjs binding marks remote applies with `COLLAB_SYNC_META`.

- de5fff9: Leaf-based rich semantic editing — an AI agent can now read a document with its
  formatting and write inline edits back that land as tracked-change suggestions,
  without churning the parts it didn't touch. The editable surface is the **leaf
  textblock addressed by its stable `nodeId`**; structure (lists, tables) stays
  read-only context. Replaces the earlier flattened-string merge that turned a
  verbatim echo of a list into hundreds of spurious changes.

  `@scrivr/ai`

  - `getRichBlocks(editor)` — the read half: semantic units where container units
    (lists, tables) expose their editable leaves as nested `parts`, each a
    paragraph/heading/codeBlock addressed by `nodeId`. The agent sees the grouping;
    every leaf is individually editable.
  - `applyRichEdit(editor, edit, { asSuggestion })` — the write half: resolves the
    target leaf by `nodeId`, auto-diffs against a per-leaf rich hash as a stale
    guard, and applies via the track-changes engine. When a whole **container**
    unit (list/table) is passed, its editable `parts` are diffed leaf-by-leaf and
    only the changed leaves are applied — the container is never sent to the
    leaf-only merge. Targets that no longer exist are reported via `notFound`; a
    rich edit resolving to a non-textblock is rejected, never flat-edited.
  - **zod schemas are first-class public API.** `RichSemanticEditSchema` plus the
    reused primitives (`InlineSpanSchema`, `InlineMarkSchema`) let any consumer
    `safeParse` untrusted agent output into validated, typed edits before it can
    touch the document. The structural-edit union is specced for later phases.

  `@scrivr/export-semantic`

  - Container units now carry `parts: SemanticPart[]` — the editable leaves inside
    a list or table, each with `nodeId` / `type` / `breadcrumb` / `text` / `spans`
    / `attrs`. A unit has EITHER `spans` (it is a leaf) OR `parts` (it is a
    container). The flat `text` projection for embedding is unchanged; `parts` is
    the universal edit surface. Table `cells` geometry stays read-only.
  - New `semanticPartRichHash(part)` — the formatting-aware hash for a single
    editable leaf, the freshness base for per-leaf auto-diff. `unitRichHash` now
    folds in a container's `parts`, so a formatting-only edit to a nested leaf is
    observable at the container level (previously invisible).

  `@scrivr/plugins`

  - Track-changes: `applyRichDiffAsSuggestion` now operates on a **single leaf
    textblock** — one text derivation over the leaf's real doc positions (no
    recursion into containers, no synthetic newline separators, no cross-package
    lockstep). Guards against non-textblock targets. Exported from the package's
    public API for `@scrivr/ai` to build on. `applyDiffAsSuggestion` imports
    `findNodeById` from `@scrivr/core` (canonical home).
  - An **attrs-only** rich edit no longer clears the author's pending inline text
    suggestion — only an edit carrying `spans` supersedes prior inline intent — so
    changing a block attr (e.g. alignment) preserves an in-flight text suggestion.

  `@scrivr/core`

  - `spansToFragment(spans, schema, opts)` reconstructs a ProseMirror inline
    fragment from agent-emitted `InlineSpan[]`, with `sameMark` / `resolveInlineMark`
    — the primitive that turns validated agent spans into real inline content.
  - `exports/semantic` gains the `SemanticPart` type and the `parts?` field on
    `SemanticUnit`.

  The other packages carry a version-only bump (lockstep group).

- d677454: `@scrivr/plugins`

  - Track-changes engine: `mergeTrackedMarks` now fuses adjacent **formatting**
    marks (bold/highlight/color/…), not only tracked insert/delete text. A run of
    the same mark with the same author, operation and status collapses to one
    tracking id — the grouping typed text already got, now for formatting. Marks
    with different own attrs (e.g. two colors) never merge. `trackTransaction`
    invokes the merge after `AddMarkStep`/`RemoveMarkStep` at both boundaries.

    Fixes a live-editing bug: bolding two adjacent words (or applying a mark in
    several steps over a run) previously produced one tracked change per segment
    instead of a single reviewable change.

- Updated dependencies [287c6c0]
- Updated dependencies [ff38bc1]
- Updated dependencies [da917c2]
- Updated dependencies [90e96e9]
- Updated dependencies [de5fff9]
- Updated dependencies [d677454]
  - @scrivr/core@1.0.18

## 1.0.17

### Patch Changes

- aea772a: `@scrivr/export-semantic` — new `semantic` export lane that emits AI-ready
  `SemanticUnit[]` for RAG pipelines. `toSemanticUnits(editor)` walks the document
  tree headless (ServerEditor, from `contentJSON`) and produces ordered units
  carrying structure, stable identity (`nodeId`, with a deterministic positional
  fallback), and heading breadcrumb. Ships a `SemanticExport` extension — add it to
  the editor and call `editor.commands.exportSemantic()` (downloads a `.json`, or
  pass `{ onExport: units => … }` to receive the data headlessly), mirroring
  `DocxExport` / `PdfExport`.

  `@scrivr/core` — `IBaseEditor` now declares `getMarkdownSerializer()` (both
  `Editor` and `ServerEditor` already implement it) so headless export lanes can
  serialize arbitrary node groups.

  Lossless formatting on `SemanticUnit` (markdown can't express alignment/color/font):

  - `attrs` — the block's non-default styling (`align`, `indent`, `fontFamily`, list
    start, …), with identity/level bookkeeping stripped.
  - `spans` — inline formatting runs (`InlineSpan`), each carrying its marks + attrs
    (bold, italic, color, highlight, fontSize, link, …). Reconstructs `text` exactly.
  - Both also on `TableCell`; both emitted only when non-empty. Tracked-change marks
    are review metadata (surfaced in `changes`) and are excluded from `spans`; the
    TrackChanges extension registers a `trackedInsert` seam handler so it is kept in
    text but not treated as formatting.
  - `view: "proposed"` states the text contract explicitly (pending inserts included,
    pending deletes excluded into `changes`). `markdown` is a lossy convenience
    projection and is omitted when a unit has `changes`, so its redline rendering
    never contradicts the proposed `text`. Grouping's "short lede" test uses
    mark-aware length; `spans` are emitted only when they reconstruct the final text.

  `@scrivr/core` — adds the canonical `semantic` handler types (`SemanticUnit`,
  `TableCells`, `SemanticNodeHandler`, `SemanticMarkHandler`, `UnitCtx`) and, via
  the per-extension `addExports().semantic` seam, node handlers for paragraph,
  heading, list, table (structured cells with gridSpan/vMerge), codeBlock,
  horizontalRule, pageBreak, and image. Unregistered nodes degrade to a visible
  `type:"unknown"` unit rather than being dropped.

  `@scrivr/plugins` — TrackChanges contributes a `semantic` mark handler so
  suggested-deletion text is excluded from unit text (not embedded) while inserted
  text is kept.

  Deterministic block identity (fixes non-deterministic chunk ids):

  - `UniqueId` now ships in `@scrivr/core` and is bundled in **StarterKit** (opt
    out with `StarterKit.configure({ uniqueId: false })`), so stable, persisted
    block `nodeId`s are the default with or without the AI toolkit. It also now
    preserves pending `storedMarks` when it stamps, so mark inheritance across an
    Enter split is unaffected. `@scrivr/plugins` re-exports `UniqueId` /
    `findNodeById` from core for back-compat.
  - `ServerEditor` no longer fabricates block ids on load. A headless read/emit
    surface must be deterministic: it preserves persisted `nodeId`s and never
    stamps random ones, so loading the same `contentJSON` twice yields the same
    ids (previously every load churned ids, breaking chunk identity and causing
    duplicate chunk sets). The interactive `Editor` still assigns ids on load, and
    `normalizeDocument({ assignIds })` remains available for explicit assign passes.

- Updated dependencies [aea772a]
  - @scrivr/core@1.0.17

## 1.0.16

### Patch Changes

- 2e01d56: `@scrivr/plugins` — page headers and footers now export to DOCX, including images.

  Headers and footers set in the editor now appear in the exported Word document as
  real `<w:hdr>` / `<w:ftr>` parts referenced from the section. Different-first-page
  is supported (`<w:titlePg/>` + a first-page part), page-number / total-pages /
  date tokens export as live Word field codes (`PAGE`, `NUMPAGES`, `DATE`), and
  images placed in a header or footer export with their bytes and a part-scoped
  relationship (`word/_rels/header1.xml.rels`).

  `@scrivr/core` — paragraph and heading exports now emit `<w:jc>` for the `align`
  attribute, so centered / right-aligned / justified text keeps its alignment in
  Word (previously dropped to left). `prepareDocxImages(ctx, doc)` is exported so
  contributions that render their own sub-documents can pull images through the
  same fetch/media path as the body.

  `@scrivr/core` / `@scrivr/docx` — the DOCX export context gained reusable
  capabilities the HeaderFooter contribution is the first to use: `ctx.walkContent`
  (render a sub-document through the same node/mark handlers as the body) and
  `ctx.parts.add({ kind, build })` (register an extra OOXML part; relationships
  allocated inside `build` are scoped to that part's own `.rels`). Footnotes,
  comments, and text boxes can reuse the same seam.

- 11dfd4d: `@scrivr/plugins` — page headers and footers now import from DOCX, completing the round-trip.

  A `.docx` with headers/footers (exported by Scrivr, or any document using the
  `<w:fldSimple>` field form) now reconstructs its chrome on import: header/footer
  text, page-number / total-pages / date tokens, images, first-page, and odd/even
  slots all land back on the document's `headerFooter` policy. Activation follows
  Word — first-page chrome is gated on `<w:titlePg>` and even-page chrome on
  `<w:evenAndOddHeaders>`, not on the mere presence of a reference.

  Odd/even headers and footers are now a first-class rendered feature:
  `differentOddEven` + `evenPageHeader` / `evenPageFooter` render distinct even-page
  chrome (previously reserved), so imported even-page content is displayed, not just
  stored.

  `@scrivr/core` / `@scrivr/docx` — the DOCX import context gained the inverse of
  the export-side part seam: `ctx.section` exposes the `<w:sectPr>` header/footer
  references (previously dropped), and `ctx.walkPart(relId)` reads a header/footer
  part and walks its content back through the same node/mark handlers as the body,
  with relationships resolved against the part's own `word/_rels/{part}.rels`. A new
  `field` inline kind carries `<w:fldSimple>` fields through Stage 1 so extensions
  can map them back to nodes. The older `<w:fldChar>` run-sequence field form is not
  yet parsed.

- 8bf11bb: `@scrivr/core` — DOCX export: tables now fill the page width.

  A table exported to DOCX previously used its raw grid pixel widths, so Word
  rendered it much smaller than the page even though the canvas fits the table to
  the content area. Tables now export at 100% of the text area (`<w:tblW>` percent
  width, with the grid preserved as column proportions), matching what you see in
  the editor.

- 56aae1c: `@scrivr/core` — Table cell selection, built on a real `CellSelection`.

  You can now **drag across table cells to select a rectangle**, **Shift-click a
  second cell to extend the selection**, and **Backspace/Delete or type to clear
  the selected cells**. Copy/cut round-trips the selection to an HTML `<table>`
  (with `colspan`/`rowspan` for merged cells) plus tab/newline text, so it pastes
  into Docs/Word/Notion as a grid. Because the cell selection is now a real
  ProseMirror selection, undo, collaboration, and clipboard all work without any
  special cases.

  Selecting **across a table boundary** now matches Word/Google Docs: a drag that
  runs from body text through a table selects the leading text, the **whole table**
  (every cell washed), and the trailing text as one continuous selection — pointer
  drag and Shift+Arrow behave identically at the boundary. Clicking inside a cell
  places the caret exactly where you click (it no longer jumps to a neighbouring
  cell near a cell edge or in padding). **Double-click selects the word and
  triple-click the cell's text** — only a drag or Shift-click selects whole cells.

  Under the hood this replaces the Phase-6 plugin shadow (a stored range + a
  collapsed caret) with a `CellSelection` registered entirely through the selection
  seam — a behavior, a hit tester, and a gesture. A text selection defers the
  interior of any node that opts into painting its own wash
  (`NodeSpec.selectionWash`), and untrusted serialized selections validate and
  degrade to a caret instead of throwing.

- 890638d: `@scrivr/core` — unified selection system: one canonical ProseMirror selection
  with an extension-owned behavior/geometry/gesture seam.

  - **Cleaner mouse selection.** Selecting across multiple lines or block atoms
    (image, horizontal rule, page break) now paints continuous Word/Docs-style
    bands — first line to the margin, middle lines full width, last line to the
    selection end — instead of ragged per-glyph fills that left gaps.
  - **`editor.getSelectionDescriptor()`** — a kind-tagged, capability-carrying view
    of the active selection (`kind`, `empty`, `surfaceId`, and a
    `SelectionCapabilities` bag). UI reads this instead of `instanceof`-ing the
    ProseMirror selection.
  - **Extension seams** so an extension can own a selection kind on its own terms
    without patching the renderer or pointer controller:
    - `addSelectionBehavior()` — describe + geometry (paint primitives) for a
      selection kind, with a required default fallback for unregistered kinds.
    - `addHitTester()` / `addSelectionGesture()` — turn a pointer position into a
      semantic target and own the resulting drag.

  The canvas renderer now paints selection geometry primitives type-blind, and the
  pointer controller delegates gestures to registered providers — the same seam a
  table cell selection or a custom node plugs into. No app-facing behavior changes
  for text or image selection beyond the band-rendering improvement.

- Updated dependencies [2e01d56]
- Updated dependencies [11dfd4d]
- Updated dependencies [8bf11bb]
- Updated dependencies [56aae1c]
- Updated dependencies [890638d]
  - @scrivr/core@1.0.16

## 1.0.15

### Patch Changes

- dd224ef: `@scrivr/core` — the render flush now scrolls the cursor into view only when a
  transaction intended it.

  Every transaction converges on `viewDispatch` → `scheduleFlush`, whose rAF
  previously called `scrollCursorIntoView()` unconditionally. That meant any
  programmatic or remote transaction — a collaborator's edit, an AI overlay, or a
  citation highlight — yanked the viewport back to the local caret. Most visibly,
  `revealCitation` set its highlight (via `applyTransaction`) and then scrolled the
  cited range into view, only for the next frame's flush to scroll back to the
  cursor.

  Local edits and commands still scroll the caret into view as before. External
  transactions (those dispatched through `applyTransaction`: Y.js, AI toolkit/
  suggestions, header/footer, citation highlights, imports) now scroll only when
  they explicitly called `tr.scrollIntoView()`. So `revealCitation` and
  `scrollRangeIntoView` land on the cited passage and stay there.

- 4cd72e5: `@scrivr/core` — persist block ids on the horizontal rule, page break, and
  table node families.

  `horizontalRule`, `pageBreak`, `table`, `tableRow`, `tableCell`, and
  `tableHeader` now declare a `nodeId` attribute and round-trip it through HTML as
  `data-node-id` (parse + serialize), matching the paragraph/heading/codeBlock/
  list/image nodes. Previously these block families dropped their id at parse, so
  a copy/paste or HTML re-import lost the stable id that comment anchors, AI block
  targeting, and citation reveal rely on. `assignBlockIds` already populates any
  block node whose schema declares the attr, so ids are assigned automatically —
  no other wiring changed.

- 87515de: `@scrivr/core` — Tables Phase 5: cell-editing semantics for the opt-in Table
  extension (`StarterKit.configure({ table: true })`).

  - **Tab / Shift-Tab** move between cells; Tab past the last cell appends a row
    and lands the caret in its first cell.
  - **Backspace / Delete** never escape a cell boundary — a Backspace at the start
    of a cell (or Delete at its end) is swallowed instead of merging cells or
    deleting the table, while ordinary in-cell deletion falls through to the
    normal handler. Boundary detection walks the full path from the cell down, so
    a Backspace inside a nested list at the cell's top outdents. On a multi-cell
    selection they clear the selected cells in one undoable step.

  Cross-cell selection geometry lives in `table/cellSelection.ts`: a `CellRange`
  is derived on demand from a text selection that spans cells, with a partially
  covered merged cell normalized in whole.

  Keys are wired through `Table.addKeymap()` and chained in `StarterKit` (the
  canvas input path dispatches through the merged extension keymap, not
  ProseMirror plugin key props); each guard returns false when it doesn't apply so
  the chain falls through to List/CodeBlock Tab and the base Backspace/Delete.

  Paste distribution into a cell rectangle is deferred to Phase 7 (its seam is the
  paste transformer, and it needs the cross-cell drag selection Phase 6 adds).

- Updated dependencies [dd224ef]
- Updated dependencies [4cd72e5]
- Updated dependencies [87515de]
  - @scrivr/core@1.0.15

## 1.0.14

### Patch Changes

- ab64370: `@scrivr/plugins` — `getAiToolkit()` now works on a headless `ServerEditor`.

  The toolkit was registered in the extension's `onViewReady` hook and the registry
  plus `getAiToolkit()` were keyed on the browser-only `IEditor`, so `ServerEditor`
  (an `IBaseEditor`) neither received a toolkit instance nor type-checked at the
  call site — `getBlocks()` and the rest of the read/stream/suggestion API were
  unreachable server-side. Every `AiToolkitAPI` method only touches `IBaseEditor`
  surface (`getState` / `applyTransaction` / `getMarkdown` / `schema`), so the API
  is now created in `onEditorReady` (fires in both `Editor` and `ServerEditor`) and
  the registry + accessor are typed to `IBaseEditor`. Only the overlay-painting
  sub-extensions (GhostText / AiCaret / AiSuggestion) remain wired in `onViewReady`.

- dd92049: `@scrivr/plugins` — new `CitationHighlight` extension.

  Paints translucent highlight rects over document ranges referenced by an
  external citation (e.g. an AI answer citing a passage). The highlight is
  ephemeral view state: nothing is written into the document, nothing syncs to
  collaborators, and undo history is untouched. Ranges live in ProseMirror
  plugin state, remap through every edit (text typed at a boundary stays
  outside the highlight), and a citation whose text is deleted disappears.

  Commands `setCitationHighlights(citations)` / `addCitationHighlight(citation)`
  / `citeSelection()` / `citeNode(nodeId)` / `removeCitationHighlight(id)` /
  `clearCitationHighlights()` work headlessly on `ServerEditor`. `citeSelection`
  with a caret cites the enclosing block; `citeNode` cites the block stamped
  with a UniqueId nodeId (the AI-answer flow, paired with the `revealCitedNode`
  helper). Painting
  reuses the core `renderSelection` two-pass renderer via
  `addOverlayRenderHandler`, so multi-line, multi-page, and empty-paragraph
  ranges render like native selection. Highlight color is configurable via
  `CitationHighlight.configure({ color })`. `revealCitation(editor, citation)`
  upserts one highlight and scrolls it into view — the "click a citation chip,
  jump to the passage" affordance. The extension registers Cite/Uncite toolbar
  items (group `"citation"`) for data-driven toolbars.

  `@scrivr/core` — new `Editor.scrollRangeIntoView(from, to?)` on `IEditor`.

  Scrolls an arbitrary doc range into view: centered when it fits the
  viewport, top-pinned when taller, no-op when already visible. Completes a
  partial streamed layout first when the target lies beyond the laid-out
  region, and virtualized pages paint automatically after the jump. The
  existing cursor scroll (`scrollCursorIntoView`) now shares the same
  page-to-container coordinate conversion.

- Updated dependencies [ab64370]
- Updated dependencies [dd92049]
  - @scrivr/core@1.0.14

## 1.0.13

### Patch Changes

- 741709c: `@scrivr/core` — `ensureFullLayout()` no longer inherits a truncated tail (fixes
  PDF export still dropping the end of large documents, the residual from 1.0.12).

  It seeded the re-layout with the partial layout, so pagination's
  early-termination copied that partial's downstream pages — which end at the
  streamed block cutoff (the tail was never laid out). A mid-document cache miss
  (e.g. a `tableRow`, whose measurement bypasses the cache) followed by cached
  paragraphs was enough to trigger the copy, producing a "complete" layout that
  was actually cut off at the partial boundary. It also forced `layoutIsPartial =
false`, so `exportToPdf`'s partial-layout guard could never fire.

  `ensureFullLayout` now lays out from scratch (no `previousLayout`), making the
  early-termination guard unsatisfiable, and reads `isPartial` back instead of
  forcing it false (restoring the export guard as a real backstop). The
  `measureCache` still speeds per-block measurement.

  Regression test: a 300-paragraph doc with a mid-document table lays out all
  blocks after `ensureFullLayout` (truncated to the 100-block partial before).

  Other packages: lockstep version bump, no behavior change.

- Updated dependencies [741709c]
  - @scrivr/core@1.0.13

## 1.0.12

### Patch Changes

- 80e1e65: `@scrivr/core` — an anchored object no longer paints over a preceding paragraph
  that splits across a natural page boundary.

  Root cause (the natural-split sibling of the explicit-page-break fix): Stage 4
  paginates at the line level — a line that would cross a page bottom moves whole
  to the next page, leaving an unused sub-line gap. Stage 2's continuous
  `globalY` ignored those gaps, so an anchored object whose anchor sits after a
  paragraph that splits was placed from a coordinate that ran ahead of where
  Stage 4 actually puts the surrounding lines — the float landed a page early /
  too high and overlapped the paragraph's tail.

  Fix: `assignGlobalY` and `restampGlobalYFrom` now advance through each flow with
  a shared `advanceFlowGlobalY` helper that models the page-bottom gaps, reusing
  the same `fitLinesInCapacity` primitive `paginateFlow` uses so the line-fit
  decision can't diverge. With `globalY` reflecting true paginated positions,
  Stage 3's page derivation, anchor-push, and exclusion zones agree with Stage 4
  for every wrap mode — the model invariant ("no content after an anchored object
  renders on an earlier page than the object") now holds for natural splits too.

  Regression test: a top-bottom float after a paragraph that splits 4 + 1 at a
  non-line-aligned page boundary stays below the tail (fails before, passes now).
  Full core suite green (1173 tests) — no pagination/streaming/cache regressions.
  The demo's "Top and bottom" intro is restored to its full multi-line form,
  which now paginates correctly.

  Other packages: lockstep version bump, no behavior change.

- d91051d: `@scrivr/core` — an anchored object after an explicit page break now stays on
  the same page as its anchor instead of being left behind on the previous page.

  Root cause: a `pageBreak` flow has height 0, so Stage 2 (`assignGlobalY`) gave
  it no contribution to the continuous `globalY`. Stage 3 then derived the
  anchor's page from that continuous coordinate — which still pointed at the
  pre-break page — so an image anchored after the break was placed there, while
  Stage 4 force-advanced the anchor text to the next page. The float and its
  anchor split across pages (the "behind"/"front"/"square" image stranded on the
  prior page, with text wrapping the wrong page).

  Fix at the Stage 2/3 seam: `assignGlobalY` (and `restampGlobalYFrom`, used by
  the anchor-push and wrap-zone reflow) now advance `globalY` to the next page's
  content top when they cross a forced page break. With `globalY` reflecting the
  real vertical position, Stage 3's page derivation, anchor-push, and exclusion
  zones all agree with Stage 4's pagination — the model invariant ("no content
  after an anchored object renders on an earlier page than the object") holds by
  construction for the explicit-page-break case.

  Regression test: a square float anchored after a `pageBreak` lands on page 2
  with its anchor (fails before, passes now).

  Remaining known limitation: a float can still desync from its anchor when the
  _preceding paragraph_ splits across a natural page boundary (no explicit
  break) — a separate Stage 3/Stage 4 case tracked for later.

  Other packages: lockstep version bump, no behavior change.

- 8ba5a90: `@scrivr/core` — defensive clamp so `AnchoredObjectPlacement.page` never
  exceeds `layout.pages.length`.

  Under extreme inputs (huge image height + dense float packing + extreme
  `yOffset`), the anchored-object solver picks `placement.page` based on
  geometry before pagination finalizes the page count. If no flow content
  lands on that geometry-derived page, the page list truncates but the
  placement keeps the higher index — and downstream consumers (PDF export
  indexed by page, hit-testing reaching for `CharacterMap` on a
  non-existent page) reference a page that doesn't exist.

  `runPipeline` now calls `clampPlacementsToPages(mergedPlacements,
pages.length)` on the **final** layout (non-partial branch) so every
  placement that survives into `layout.anchoredObjects` satisfies
  `placement.page <= layout.pages.length`. Partial layouts are
  intentionally left un-clamped: they get carried forward to the next
  streaming chunk as `previousLayout?.anchoredObjects`, and clamping there
  would permanently lose a placement's original page when a later chunk
  grows the layout back. View consumers reading a partial layout during
  streaming may briefly observe `placement.page > pages.length`; the
  window closes when the next chunk arrives.

  The clamp leaves `placement.y` untouched — the float was already
  painting off the bottom of its intended page; the visual is no worse,
  but every loop that iterates pages can now trust the index. Common
  case stays allocation-free (returns the input reference when no
  clamping is needed).

  `clampPlacementsToPages` is `@internal` — used by `runPipeline`
  finalization, not part of the `@scrivr/core` public API. The package
  barrel does not re-export it.

  Tests: 5 new cases in `PageLayout.test.ts` cover the clamp, the
  `y`-preservation contract, the allocation-free no-op path, the empty
  input, and the `pageCount === 0` guard.

  Other packages: lockstep version bump, no behavior change.

- 5fb5ddd: `@scrivr/core` — fix text-selection drag getting stuck at the source page
  when the cursor crosses into a page whose CharacterMap has not been
  populated yet.

  `PointerController.handlePointerMove` calls
  `editor.charMap.posAtCoords(x, y, page)` on every frame of a text-select
  drag. `posAtCoords` is page-scoped: on a destination page whose glyphs
  have not been registered (the common case during the first drag into an
  off-cursor page), `nearestLine` returns `undefined`, the lookup falls
  through to `0`, and `setSelection(anchor, 0)` collapses the selection to
  the document start — visually appearing as "drag stuck at the source
  page" because the destination half never receives a valid head.

  The anchored-object drag handler in the same controller already mitigates
  this: it calls `editor.ensurePagePopulated(hit.page)` before resolving
  `posAtCoords` (see `resolveDragTargetDocPos`). Text drag now does the
  same. The selection head now updates correctly as the pointer enters
  each new page during a drag.

  In the same fix, mid-drag pointermoves whose `hitTest` result lands in
  the inter-page gap (`hit.gap === true`) are now skipped instead of
  re-running `posAtCoords` with `docY` clamped to the source-page bottom.
  Without this, every gap-traversal frame would re-collapse the selection
  head to end-of-source-page on the way down. The last valid selection now
  sticks until the pointer enters real page content again.

  Tests: three new cases in `PointerController.test.ts` cover (a) the
  `ensurePagePopulated` call during a cross-page drag, (b) the gap-skip
  behavior, and (c) the end-to-end selection-head update when dragging
  into page 2.

  Other packages: lockstep version bump, no behavior change.

- 758dd29: `@scrivr/core` — expose `cursorManager: CursorManager` on the `IEditor`
  interface so extensions running in `onViewReady` can reset the blink
  cycle and read the current blink phase with full typing instead of
  ad-hoc structural mirrors.

  `ServerEditor` still does not implement this surface — blink is a
  view-layer concern and only `Editor` (browser) carries a `CursorManager`.
  The `IBaseEditor` interface is unchanged.

  `@scrivr/plugins` — `HeaderFooter` no longer carries the `CursorManagerLike`
  structural-typing workaround. The `isCursorManagerLike` runtime guard
  and `getCursorManager` / `isCursorVisible` helpers are gone; call sites
  now read `editor.cursorManager` directly. No behavior change — the
  blink reset on every header keystroke and the cursor-visibility gate
  on the overlay handler fire identically. Just the wrong-shape failure
  class (a rename of `CursorManager.resetSilent` would have silently
  broken header blink behavior) is removed.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: `@scrivr/core` + `@scrivr/docx` — DOCX export and import for tables, so the
  table extension round-trips through Word the same way it already does through
  PDF.

  Export is extension-owned: `Table.addExports()` now contributes `docx` node
  handlers (`table` / `tableRow` / `tableCell` / `tableHeader`) alongside the
  existing `pdf` handler, keeping `@scrivr/docx` free of table-specific
  knowledge. The walker dispatches them like any other node — a `table` becomes
  `<w:tbl>` with `<w:tblPr>` (single-line borders matching the canvas grid) +
  `<w:tblGrid>` (column widths px→twips), each row a `<w:tr>` (with
  `<w:tblHeader/>` when `repeatHeader` is set), each cell a `<w:tc>` carrying
  `<w:gridSpan>`, `<w:vMerge>`, and `<w:shd w:fill>` for the background.

  Import mirrors the list precedent — nested structural blocks are
  package-handled (not extension-dispatched) so the recursion has the full
  handler set. `parser.ts` claims `<w:tbl>` into a new `DocxBlock` table shape
  (grid twips→px, rows, cells with gridSpan/vMerge/background); `transform.ts`'s
  `buildTableNode` builds the `table` node, reconstructing a `<w:tblHeader/>` row
  as `repeatHeader` + `tableHeader` cells so header semantics survive the trip.

  A table imported into a schema without the table nodes warns
  (`schema-missing-table`) and drops, the same non-fatal way a list does when
  `bulletList`/`listItem` are absent.

  Tests: round-trip coverage in `@scrivr/docx` (rows/cells/text, grid widths,
  header row + background, and the emitted OOXML elements). The pre-existing
  "unsupported element" policy tests move from `<w:tbl>` (now supported) to
  `<w:sdt>`.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: `@scrivr/core` — anchored floats no longer paint over text at their top edge.

  The line-space exclusion probe in `LineBreaker` sampled each prospective line
  with a 1px height (`lineY..lineY+1`). A line whose top sat just above a float's
  exclusion zone but whose body extended into it was therefore read as
  non-overlapping and laid out full-width, so text — or a heading directly above
  the float — painted under the float's top edge.

  The four probes now pass the line's real height (the starting word's font
  metrics, or an inline object's height), and the `BlockLayout` first-line-indent
  wrapper forwards that height instead of replacing it with 1. Every line that
  actually overlaps a float now wraps out of its column.

  Two regression tests cover it: a square float whose zone top falls mid-line,
  and a top-bottom float reserving its full vertical band — both overlap at the
  old 1px probe and are clean now.

  Known limitation (unchanged): a float still desyncs from its anchor across an
  explicit page break or a paragraph that splits across a page boundary; that's a
  separate Stage 3/Stage 4 placement issue tracked for a later fix.

  Other packages: lockstep version bump, no behavior change.

- ff43b26: `@scrivr/plugins` — fix heading/paragraph (and every other extension
  command) inside header and footer editing surfaces.

  Header/footer surfaces previously built their own restricted `Schema`
  instance by copying the host editor's node specs into a fresh
  `new Schema(...)`. `Heading.addKeymap()` and `addCommands()` capture
  the host schema's `NodeType` at extension-resolve time and pass it to
  `setBlockType()`. When the user pressed `Mod-Alt-1` (or invoked
  `setHeading1` via a toolbar) inside a header, the keymap fired with a
  host-schema `NodeType` against a surface state built from a _different_
  `Schema` instance; ProseMirror's `canChangeType` rejected the mismatch
  and the command silently returned `false`. The user saw nothing happen.

  Surfaces now share `editor.schema` directly — same `Schema` instance,
  same `NodeType` identity — so heading↔paragraph conversion, list
  toggles, marks, and every other extension command work in headers and
  footers exactly as they do in the body.

  The "no tables, no page breaks in header/footer" restriction moves
  from a rebuilt schema to a `filterTransaction` ProseMirror plugin on
  the surface (`createBlockedNodeFilter`). The plugin walks the resulting
  doc and rejects any transaction that introduces `table`, `tableRow`,
  `tableCell`, or `pageBreak`. Same enforcement guarantee, applied at
  the transaction layer instead of the schema layer, with one
  mechanism covering paste, command insertions, and external dispatches.

  **Public API surface:** `buildRestrictedSchema` is no longer exported
  from `@scrivr/plugins` (the function is gone). The blocklist is
  exposed as `HEADER_FOOTER_BLOCKED_NODES: ReadonlySet<string>` for
  consumers that want to inspect or extend it.

  Other packages: lockstep version bump, no behavior change.

- c18ea0b: `@scrivr/plugins` — the Collaboration extension now connects on a headless
  `ServerEditor`.

  Provider/binding setup lived in `onViewReady`, which only fires in the browser
  `Editor` — so a `ServerEditor` (no view) never created its Y binding or provider
  and never joined the document. Setup moves to `onEditorReady`, which fires in
  both environments; `YBinding` already depends only on `IBaseEditor`, so it works
  unchanged. The two `setReady` calls (layout/paint suppression during Y.js sync)
  are view-only and are now guarded — they no-op headless, where there is no paint
  to suppress. `collaborationRegistry` is keyed by `IBaseEditor` so server-side
  collab registers there too.

  A side benefit: collaboration now wires up in `onEditorReady`, which always runs
  before `CollaborationCursor`'s `onViewReady`, so the cursor extension can rely on
  the provider already being registered.

  Test: a `ServerEditor` configured with Collaboration registers its provider and
  Y.Doc on construction (fails on the old `onViewReady` path).

  Other packages: lockstep version bump, no behavior change.

- be79212: `@scrivr/core` + `@scrivr/export-pdf` — PDF export of large documents no longer
  truncates.

  Large documents stream their layout: first paint lays out an initial chunk and
  idle callbacks complete the rest. `exportToPdf` read `editor.layout.pages`
  before the stream finished (and in a server/node context the idle callbacks may
  never fire), so the exported PDF contained only the first chunk's pages.

  `@scrivr/core` adds `IEditor.ensureFullLayout()`, which cancels pending idle
  layout work and runs the full pipeline synchronously with no block cutoff.
  `exportToPdf` now calls it before reading the layout and throws a clear error if
  the layout is still partial (e.g. an older core without the method).

  Tests: `Editor.ensureFullLayout` synchronously completes a streamed 160-block
  layout; `buildPdf`/`exportToPdf` cover the paged-layout path.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: Table fit/hit-test fixes, and a **breaking** `buildPdf` signature change.

  **`@scrivr/export-pdf` — BREAKING:** `buildPdf(layout, options?, editor?)` is now
  `buildPdf(layout, editor, options?)` with `editor` **required**. PDF handlers for
  extension nodes (e.g. `table`) are contributed through
  `editor.getExportContributions()`, so calling `buildPdf` without an editor
  silently dropped those blocks (blank table rows). Making the editor required
  removes that footgun at the type level. The editor only needs the
  `getExportContributions` surface, so a `ServerEditor` is sufficient for
  server-side/test use. `exportToPdf(editor, options?)` is unchanged. Migration:
  `buildPdf(layout)` → `buildPdf(layout, editor)`; `buildPdf(layout, opts)` →
  `buildPdf(layout, editor, opts)`. A block whose node type still has no handler is
  skipped with a one-time `console.warn` instead of failing silently.

  **`@scrivr/core` — table column fit:** `TableLayoutEngine` now scales the
  `table.grid` widths to fill the available content width (Word/Docs behaviour), so
  a grid whose sum exceeds the page no longer overflows the margin, and a narrow
  grid stretches to fill. `availableWidth` is threaded into the engine.

  **`@scrivr/core` — table cursor navigation:** Home/End and vertical line
  navigation (`lineStartPos`/`lineEndPos`/`posAbove`/`posBelow`) now resolve the
  line in 2D (x and y). Previously they used a y-only lookup that, in a table row
  where cells share a y band, could resolve the first cell's line instead of the
  cell the cursor is in. The y-only `lineAtCoords` helper is removed; all
  point-based lookups use the unified 2D resolver.

  Other packages: lockstep version bump, no behavior change.

- 7b54708: `@scrivr/core` — Table Phase 3: structural row/column commands, mapped to Word.

  The Table extension (opt-in via `StarterKit.configure({ table: true })`) now
  exposes the structural editing commands on top of the existing
  `insertTable`/`deleteTable`:

  - `addRowBefore` / `addRowAfter` — insert an empty row above/below the
    selected cell's row. Inserting a row through a vertical merge extends the
    merge (a `continue` cell is added) instead of splitting it.
  - `deleteRow` — remove the selected row. Deleting the top row of a vertical
    merge promotes the continuation below to the new master so the merge
    survives one row shorter. Deleting the last remaining row removes the whole
    table (an empty table is invalid).
  - `addColumnBefore` / `addColumnAfter` — insert an empty column left/right of
    the selected cell and extend `table.grid`. Inserting through a horizontal
    `gridSpan` grows that cell's span rather than adding a stray cell.
  - `deleteColumn` — remove the selected column and shrink `table.grid`. A cell
    whose span covers the deleted column shrinks by one; deleting the last
    column removes the table.

  When deleting the last row or column would remove a table that is the entire
  document, the table is replaced with an empty paragraph so the document stays
  valid rather than empty. A selection resting in a vertical-merge continuation
  cell resolves to its master cell, so the commands operate on the right cell.

  - `goToNextCell` / `goToPreviousCell` — move the selection between cells in
    document order. Binding these to `Tab`/`Shift-Tab` (with new-row-on-overflow)
    is the editing-guards plugin's job in a later phase.

  Edits are fine-grained `setNodeMarkup` / `insert` / `delete` steps against the
  live document, so cells untouched by a command keep their `Node` identity and
  the measurement cache stays warm. `tableIntegrityPlugin` continues to repair
  any residual structural drift after each command.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: `@scrivr/core` — Table Phase 4: real cell layout, rendering, cursor, and PDF
  parity. Tables (opt-in via `StarterKit.configure({ table: true })`) are now a
  usable feature, not a placeholder.

  - **Layout** — `TableLayoutEngine` lays out each cell's child blocks inside its
    column box (width from the table's `grid`, minus padding) by reusing
    `layoutBlock`, and sizes each row to its tallest cell. Cell `x` is absolute,
    cell/child `y` is relative to the row top, so the layout stays
    position-independent and reuses across page placements. Table rows are
    re-measured fresh (bypass the block measure cache) so cell span positions stay
    correct.
  - **Rendering** — `TableRowStrategy` paints cell borders/backgrounds and the
    cell text (reusing the body-text `drawBlock` path), with the top border
    suppressed for `vMerge` continuations so a vertical merge reads as one cell.
  - **Cursor** — `populateCharMap` descends into cells, so clicking a cell places
    the caret inside it and typing works like any other block.
  - **PDF parity** — table rows export to PDF. The handler is owned by the Table
    extension (`addExports({ pdf: { nodes: { tableRow } } })`) using a structural
    PDF-context shape, so core stays free of `pdf-lib`.

  Demo: tables are enabled in the playground (`apps/docs`).

  Other packages: lockstep version bump, no behavior change.

- Updated dependencies [80e1e65]
- Updated dependencies [d91051d]
- Updated dependencies [8ba5a90]
- Updated dependencies [5fb5ddd]
- Updated dependencies [758dd29]
- Updated dependencies [1e76d7c]
- Updated dependencies [1e76d7c]
- Updated dependencies [ff43b26]
- Updated dependencies [c18ea0b]
- Updated dependencies [be79212]
- Updated dependencies [1e76d7c]
- Updated dependencies [7b54708]
- Updated dependencies [1e76d7c]
  - @scrivr/core@1.0.12

## 1.0.11

### Patch Changes

- ec550ce: `@scrivr/docx` — lock the DOCX export base contract AND ship the
  semantic-core default handlers. Replaces the type-only skeleton with a
  real, deterministic pipeline that produces a Word-openable `.docx` out of
  the box. Built so feature PRs (lists, tables, images, hyperlinks,
  track-changes) can add handlers without renegotiating the contract.

  The default handlers cover the StarterKit semantic primitives — paragraph,
  heading (with auto-registered Heading1-6 paragraph styles), hardBreak,
  pageBreak, horizontalRule, codeBlock, and the basic marks (bold, italic,
  underline, strikethrough, code, color, highlight, fontSize, fontFamily).
  Without them an unconfigured editor would export an empty body that Word
  rejects, so they're part of the base, not deferred.

  A new `DocxExport` extension contributes `editor.commands.exportDocx()` +
  an "⬇ DOCX" toolbar button, mirroring the `PdfExport` pattern.

  The base PR ships the pieces that are expensive to change later:

  **Contract (locked)**

  - `DocxNodeHandler(node, children, ctx, meta)` — walker owns recursion and
    passes already-composed child XML in; handlers wrap or position it.
  - `DocxMarkHandler(props, mark, ctx) → DocxRunProps` — marks accumulate
    into a run-property bag, never wrap XML, so `bold(italic(...))` cannot
    produce nested `<w:r>` (invalid OOXML).
  - `DocxRunProps` reserves `trackedInsert`/`trackedDelete` fields. The
    walker intentionally does NOT emit `<w:ins>`/`<w:del>` — track-changes
    XML lands in a dedicated feature PR with author/date/comment-range
    semantics.
  - `DocxExportResult { bytes, diagnostics }` from `exportDocx()` — DOCX
    is inherently lossy, so the API surfaces fidelity warnings from day
    one. `exportDocxBytes()` is the ergonomic alias.
  - `DocxExportError` carries `diagnostics` so fatal failures preserve the
    warnings that preceded them.
  - `options.unsupported: "drop" | "placeholder" | "throw"` and
    `options.fidelity: "strict" | "compatible" | "best-effort"` — value
    types locked even though only `"drop"` and `"compatible"` are honored
    by the base walker (feature PRs branch on these without touching the
    contract).

  **Pipeline**

  - `collect → createContext → onBeforeExport → walk → onBuildTreeComplete
→ finalize / default packager → zip`.
  - Handler layering: built-in defaults → extension `addExports().docx`
    contributions → per-call `options.overrides`.
  - `walkDocument` skips the implicit root, returns body XML; default
    packager wraps it in `<w:document>/<w:body>` plus a US-Letter sectPr.
  - `createDocxContext` exposes producer registries (`styles.getOrCreate`,
    `numbering.getOrCreate`, `rels.addImage/addHyperlink`, `media.add`,
    `diagnostics.warn/error`, `shared.getOrInit`) backed by an internal
    `DocxBuildState` the OPC builder walks.
  - `buildDocxPackage` emits all required OPC parts:
    `[Content_Types].xml`, `_rels/.rels`, `word/document.xml`,
    `word/_rels/document.xml.rels`, `word/styles.xml`, `word/numbering.xml`,
    `word/settings.xml`, plus media parts and extension content-type
    defaults per unique extension.
  - Internal document rels use stable named IDs (`rIdStyles`,
    `rIdNumbering`, `rIdSettings`) so they never collide with user-allocated
    `rId{n}` IDs.

  **Serializer**

  - `xml(name, attrs?, children?)` builder + `serializeXml(root, opts?)`
    with alphabetical attribute ordering for golden-test stability and
    proper XML escaping for both text and attribute values.
  - `xml:space="preserve"` is automatically applied to text runs with edge
    whitespace.

  **Mark merging**

  - `<w:rPr>` children emitted in OOXML spec order (`rStyle`, `rFonts`,
    `b`, `i`, `strike`, `color`, `sz`, `highlight`, `u`).
  - Run-prop conversion: `fontSize` (px) → half-points (×1.5), `color`
    strips leading `#`, `code` mark sets Courier New `rFonts` when no
    explicit `fontFamily`.

  **ZIP**

  - `fflate` (`zipSync`) — small (~8KB), zero deps, browser + Node compatible.
  - `mtime` pinned to the ZIP epoch so identical input produces identical
    bytes (deterministic for content-addressable storage and golden tests).

  **Word compatibility**

  - The walker's "drop" policy now wraps orphan inline children of a
    dropped textblock in `<w:p>` — bare `<w:r>` as a direct child of
    `<w:body>` is invalid OOXML and Word refuses to open the file.
  - `buildDocumentRoot` injects an empty `<w:p/>` when the walked body
    is empty (same reason — Word rejects empty bodies).

  **Tests**

  - 51 unit tests across `xml`, `walker`, `package`, `defaults`,
    `exportDocx`. Walker tests drive a real `ServerEditor` + StarterKit
    schema (no fake nodes / fixtures) — exercises text emission,
    whitespace preservation, mark merging into a single run, missing-mark
    warnings, all three unsupported policies, font-size unit conversion,
    and the reserved track-changes fields (verifies no `<w:ins>`/`<w:del>`
    emission yet).
  - End-to-end test exports a `ServerEditor` doc, unzips the bytes, and
    asserts every required OPC part is present and well-formed.

  Other packages: lockstep version bump, no behavior change.

- ec550ce: DOCX image export — `image` node now exports to `<w:drawing>` with all five
  Scrivr wrap modes mapped to the corresponding OOXML wrap elements. Embedded
  as binary parts under `word/media/`, referenced by document-level rels.

  **Where it lives**

  - `packages/core/src/extensions/built-in/Image.docx.ts` — the extension owns
    its DOCX export shape. Uses LOCAL structural type stand-ins (no runtime
    imports of `@scrivr/docx`) so the dependency direction stays
    one-way (docx → core). The integration test in `@scrivr/docx`
    asserts the local types stay structurally compatible with `DocxContext`.
  - Image extension's `addExports()` returns `{ docx: imageDocxContribution }`.
    StarterKit got a new `addExports()` that aggregates sub-extension
    contributions (format-aware merge: `nodes`/`marks` combine, lifecycle
    hooks chain, `onFinalize` is last-writer-wins) — Image's docx
    contribution now propagates through StarterKit to the export pipeline.

  **Wrap-mode mapping (Scrivr → OOXML)**
  | Scrivr `wrapMode` | OOXML wrapper | Wrap element |
  |-------------------|---------------------|-------------------------------|
  | `inline` | `<wp:inline>` | (atom inside `<w:r>`) |
  | `square` | `<wp:anchor>` | `<wp:wrapSquare wrapText=…/>` |
  | `top-bottom` | `<wp:anchor>` | `<wp:wrapTopAndBottom/>` |
  | `behind` | `<wp:anchor behindDoc="1">` | `<wp:wrapNone/>` |
  | `front` | `<wp:anchor behindDoc="0">` | `<wp:wrapNone/>` |

  **Pipeline**

  - `onBeforeExport` walks the doc once, collects unique `image.src` values,
    fetches the bytes (data URLs decoded synchronously; http(s) via `fetch`),
    sniffs MIME from magic bytes (PNG / JPEG / GIF / WebP — fallback PNG),
    registers media + rel via `ctx.media.add` / `ctx.rels.addImage`, and
    stores `Map<src, ImageRecord>` under `ctx.shared["docx:images"]`.
  - Sync `image` node handler reads the precomputed record, picks
    `<wp:inline>` for `wrapMode: "inline"` and `<wp:anchor>` for the four
    float modes, with the right wrap element per mode.

  **Unit + position**

  - `pxToEmu(px)` = `round(px × 9525)` (1px @ 96 DPI = 9525 EMU).
  - Anchored position: `xAlign: left | center | right` → `<wp:align>`;
    literal `x` (px) → `<wp:posOffset>` in EMU relative to column; `yOffset`
    (px) → `<wp:posOffset>` relative to paragraph; `margin` (px) → all four
    `dist*` attrs.

  **Base contract tweak**

  - `DocxContext.editor: IBaseEditor` — lifecycle hooks like
    `onBeforeExport` need the doc to walk it for resource precomputation.
    Previously hooks only received `ctx` with no way back to the source.

  **Tests**

  - 8 integration tests across all 5 wrap modes, dedup by src,
    fetch-failure diagnostic, EMU conversion sanity. Mocked `fetch`
    serves a real 1×1 PNG so the bytes survive ZIP encode/decode.

  Other packages: lockstep version bump, no behavior change.

- 19b2879: `@scrivr/docx` — add DOCX import. The package now round-trips: import a
  `.docx` to a ProseMirror `Node` against the editor's schema, edit, and
  re-export with semantic fidelity for everything the playground exercises.

  Same architectural shape as the export side:

  **Contract types in core**

  - `@scrivr/core/exports/docx.ts` is the single source of truth for both
    directions. New: `DocxImports` (blocks/paragraphStyles/marks/inlines +
    lifecycle hooks), `DocxImportContext` (mirror of `DocxContext` with
    `resolveImage` / `resolveHyperlink` instead of `addImage` / `addHyperlink`),
    `DocxBlock` / `DocxInline` / `DocxMark` for the normalized intermediate
    model the parser emits.
  - `addImports()` extension lane added to `Extension`, collected by the
    manager alongside `addExports()`.

  **Two-stage pipeline**

  - **Stage 1 — parser** (`packages/docx/src/import/parser.ts`). OOXML-pure;
    no ProseMirror awareness. Emits `DocxImportModel { blocks: DocxBlock[] }`.
    Tolerates real Word output via allowlists for ignorable metadata
    (bookmarks, `proofErr`, comment markers, `smartTag`, permission ranges).
    Hyperlinks survive as `link` marks carrying relId/anchor/history;
    inline `<w:br w:type="page"/>` splits the surrounding paragraph;
    toggle rPr (b/i/u/strike/...) is normalized via `parseOnOff` so
    `<w:b w:val="false"/>` drops the mark instead of reaching Stage 2.
    Images deep-look for `<a:blip>` to tolerate non-standard drawingML
    nesting and preserve `relativeFrom` on positionH/positionV.
  - **List reconstruction** (between stages) — flat `numPr` paragraphs →
    nested `bulletList > listItem > paragraph` trees. Handles mixed nested
    lists (bullet outer, ordered inner): nested paragraphs with a different
    numId at `ilvl > 0` stay in the same run instead of splitting into
    separate top-level lists.
  - **Stage 2 — transform** (`transform.ts`). Dispatches via extension
    contributions plus per-call overrides. Three dispatch lanes mirror
    export: `blocks[block.type]`, `paragraphStyles[styleId]`,
    `marks[mark.kind]`, plus a new `inlines[inline.type]` lane for images.
    Handlers return real PM `Node` / `Mark` instances — no invented JSON
    shape to drift from ProseMirror.

  **Built-in import handlers (extension owns its import)**

  - Heading — paragraphStyles dispatch for `Heading1`/`Heading2`/`Heading3`.
  - Marks: bold, italic, underline, strikethrough, color, highlight
    (named `val` and hex shading), fontSize (half-points → px),
    fontFamily, link (relId → URL via `ctx.rels.resolveHyperlink`).
  - Image — five wrap modes (`inline` / `square` / `topAndBottom` /
    `behind` / `front`) with rel-resolved src.
  - HorizontalRule — Stage 1 detects Word's empty-paragraph-with-bottom-
    border convention and emits a `horizontalRule` block (matches the
    export side's output shape).
  - CodeBlock, PageBreak, Paragraph fallbacks live in the transform.

  **Media materialization** (`media.ts`)

  - `options.media`: `"data-url"` (default, base64 `data:` URL, works
    everywhere) / `"object-url"` (`URL.createObjectURL(blob)`, browser-only)
    / `"drop"` (emit no `src`, record a diagnostic — caller handles uploads).

  **Unsupported policy honored on both sides**

  - Parser emits `unsupported-docx-element` for any unmodeled body child
    (tables, sdt, etc.) with an explicit ignorable allowlist for harmless
    markup. Transform emits `unsupported-block` / `unsupported-mark` for
    unknown kinds. `importDocx` escalates to `DocxImportError` post-pipeline
    when `options.unsupported === "throw"`. Mirrors export-side semantics:
    any content loss is fatal under `throw`, silent (but diagnosed) under
    `drop`/`placeholder`.

  **`DocxImport` extension** (`packages/docx/src/import/DocxImport.ts`)

  - Toolbar button + file-picker flow. Opens a native `<input type="file">`,
    runs `importDocx`, replaces the editor's doc via
    `tr.replaceWith(0, doc.content.size, …)` — the same pattern the collab
    YBinding uses for hard resets. Browser-only; server callers continue
    to use `importDocx(editor, bytes)` directly.
  - Playground wires the icon (Lucide `FileUp`) into the toolbar `ICON_MAP`
    next to `⬇ DOCX` and registers the extension in both the collab and
    standalone extension lists.

  **Tests**

  - 33 import tests in `import.test.ts`. Round-trips through
    `exportDocxBytes`: build a known doc, serialize → bytes, parse bytes →
    PM `Node`, assert structure. Covers all built-in marks, headings, code
    blocks, page breaks, horizontal rule, bullet/ordered/nested/mixed-nested
    lists, all five image wrap modes (inline + four anchored), drop policy,
    extension dispatch.
  - 4 dedicated tests for code-review fixes: HR round-trip, mixed-nested
    list reconstruction, `unsupported-docx-element` diagnostic, `throw`
    policy escalation.
  - Full `@scrivr/docx` suite at 105 tests (export 72 + import 33).

  Other packages: lockstep version bump, no behavior change.

- 6f5fb5d: `@scrivr/docx` — replace the placeholder README with a proper one. Covers
  installation, in-editor usage via the `DocxImport` / `DocxExport` extensions,
  server-side usage via `importDocx` / `exportDocx` with `ServerEditor`, the
  shared option dials (`unsupported`, `fidelity`, `media`), and how custom
  extensions contribute their own DOCX handlers via `addImports` / `addExports`.

  No code changes — the placeholder text was a leftover from when the package
  was a type-only skeleton.

  Other packages: lockstep version bump, no behavior change.

- 8b3c741: `@scrivr/core` — new `editor.findExtension(name)` API and React
  ribbon sizes itself from `HeaderFooter.options.activeEditingGap`
  (no more parallel magic constant).

  **New public API:**

  ```ts
  const ext = editor.findExtension("headerFooter");
  if (ext) {
    // ext.options is typed as `object` (the manager has no compile-time
    // link from name → option shape); narrow with a runtime guard.
  }
  ```

  Returns the registered `Extension` instance or `null`. Mirrors the
  existing `ExtensionManager.findExtension(name)` it delegates to.
  Useful for cross-package consumers (React adapter hooks, future
  DevTools) that want to read another extension's configured options
  without coupling to its presence.

  **Ribbon now reads its size from the extension config:**

  `useHeaderFooterRibbon` (in `@scrivr/react`) now calls
  `editor.findExtension("headerFooter")` and reads
  `options.activeEditingGap`. The returned hook value exposes
  `ribbonHeight`, which `HeaderFooterRibbon.tsx` uses for both the
  ribbon's CSS `height` and its top offset. The previous hardcoded
  `28` is gone from the React side — the only remaining `28` is a
  defensive fallback for the case where the `HeaderFooter` extension
  is not registered at all (so `findExtension` returns null).

  Change `HeaderFooter.configure({ activeEditingGap: 40 })` and the
  extension's reserved gap _and_ the ribbon's height move together,
  no manual sync.

  Other packages: lockstep version bump, no behavior change.

- 8b3c741: `@scrivr/plugins` — `HeaderFooter` extension is now configurable with
  `activeEditingGap` so consumers can match the reserved gap to the
  height of their editing affordance.

  ```ts
  HeaderFooter.configure({ activeEditingGap: 28 }); // default — matches React HeaderFooterRibbon
  HeaderFooter.configure({ activeEditingGap: 40 }); // custom ribbon at a different height
  HeaderFooter.configure({ activeEditingGap: 0 }); // headless — no UI to reserve for
  ```

  The value acts as a floor on `slot.margin`: smaller user-set margins
  are clamped up at measure time so activating a surface does not push
  body content down. Margins larger than the gap are honored as-is.

  **Where the value lives.** Applied once at layout time inside
  `resolveChrome.measureSlot` and baked into `slot.reservedHeight` +
  `metrics.contentTop`. Every downstream consumer — canvas paint, PDF
  chrome render, anything reading `editor.layout` — reads the same
  baked value. The PDF render side is intentionally pure render and
  has no knob of its own; configuring this option at editor
  construction is the only place the gap is decided.

  **Dual-use editor limitation.** A single browser `Editor` used for
  both interactive editing and PDF export carries one value across
  both modes — the same layout drives both. Configure for the editing
  case (so the ribbon doesn't push content) and accept the same gap
  in the exported PDF. Consumers that need a ribbon-friendly editor
  _and_ a tight printed PDF should run PDF export against a separate
  `ServerEditor` constructed with `activeEditingGap: 0`, sharing the
  same doc JSON. A future per-export override would require a
  layout-pipeline primitive that accepts per-call chrome option
  overrides — deferred until a concrete consumer requests it.

  Default unchanged for React consumers — the `HeaderFooterRibbon`
  remains 28px tall, the extension defaults to 28, and the React
  hook offsets the ribbon by `-28`. All three locations are
  cross-referenced in code comments so a custom ribbon at a different
  height has clear instructions.

  Other packages: lockstep version bump, no behavior change.

- 8b3c741: `@scrivr/plugins` — header/footer ribbon no longer pushes body content
  down when activated.

  Previously the layout reserved the slot's configured `margin` (default
  12px) as the gap between header content and body. When the user clicked
  into the header, the React ribbon (28px tall) needed more room than the
  gap could fit — `policyWithLiveSurface` widened the margin to 28 on the
  fly, recomputing the band's reserved height and shifting body content
  down by ~16px. Clicking out reversed it. The shift was jarring.

  Fix — always reserve at least ribbon-height for the gap at measure time,
  inside `resolveChrome.measureSlot`. The body now sits at the same
  position whether or not a surface is active; the ribbon simply appears
  in space that was already there. The active-time clamp in
  `policyWithLiveSurface` is gone — the function only updates the live
  slot's content now.

  Behavior delta — a header/footer with `margin < 28` is silently floored
  to 28 at measure time (no API change; the stored value is preserved).
  Documents that already used `margin >= 28` are unaffected. The slight
  extra whitespace below tight headers is the cost of stable body
  positioning.

  Other packages: lockstep version bump, no behavior change.

- a749a3c: `@scrivr/core` — lift ingestion-time normalization from `ServerEditor`
  up to `BaseEditor` so the browser `Editor` benefits too.

  Previously `new Editor({ content: jsonFromAi })` only got URL safety
  on the initial doc; node-ID assignment and table repair waited for the
  first transaction to fire the `UniqueId` and `tableIntegrityPlugin`.
  A consumer who constructed an editor and immediately serialised
  without typing anything saw an un-normalized snapshot.

  Now `BaseEditor`'s constructor routes the initial doc through
  `normalizeDocument` — JSON, markdown, or extension-supplied default —
  so every initial state is URL-safe, table-repaired, and fully
  ID-stamped before the first transaction. `editor.lastNormalizeResult`
  exposes the same `{ doc, warnings, fingerprint, changed }` shape that
  `ServerEditor.setContent` already populated.

  `normalizeDocument(input, options)` also now accepts a parsed
  ProseMirror `Node` (not just JSON), so callers that already have a
  Node — including `BaseEditor`'s own constructor after the markdown
  parse — skip the wasted JSON round-trip.

  Behaviour delta — the browser `Editor` now also stamps node IDs and
  repairs tables on initial load. Symmetric with the server side; the
  in-editor plugins (`UniqueId`, `tableIntegrityPlugin`) still run on
  subsequent transactions and find no work to do because the constructor
  already handled it. Full suite green (core 1105/1105, plugins 328 + 5
  skipped, typecheck 13/13).

  Other packages: lockstep version bump, no behavior change.

- a749a3c: `@scrivr/core` — extract pure-function normalization primitives from the
  plugin layer in preparation for a public `normalizeDocument` entry point.

  **New core exports** (`@scrivr/core`):

  - `assignBlockIds(doc, { generate? })` — pure function that stamps a
    stable `nodeId` onto every block whose schema declares the attr but
    whose current value is `null`. Returns the same `Node` reference when
    nothing needed assignment (fast-path), so callers can detect a no-op
    cheaply. Mirrors the shape of `sanitizeDocUrls`.
  - `planBlockIdAssignments(doc, { generate? })` — sibling for
    transaction-grain callers. Returns one `{ pos, attrs }` entry per
    block that needs an ID, so the caller can emit one `setNodeMarkup`
    step per block instead of a whole-doc replace (better grain for
    history and collab).
  - `normalizeTablesDoc(doc, schema)` — doc-level wrapper around the
    existing `normalizeTables(state)` so table-integrity repair is
    reachable without materialising an `EditorState`. Same fast-path
    semantics.

  **`@scrivr/plugins`** — `UniqueId` plugin no longer carries its own
  walk. `appendTransaction` calls `planBlockIdAssignments(newState.doc)`
  and translates the result into `setNodeMarkup` steps. Single source of
  truth for the "which blocks need IDs?" predicate, so server-side and
  AI ingestion paths apply identical semantics to the live editor.

  Behaviour delta: none. All existing tests pass unchanged
  (core 1085/1085, plugins 328 + 5 skipped). Strictly a refactor that
  makes the upcoming `normalizeDocument` and `diffDocuments` public APIs
  possible without duplicating logic across packages.

  Other packages: lockstep version bump, no behavior change.

- a749a3c: `@scrivr/core` — ingestion-time `normalizeDocument` and `ServerEditor`
  wire-up.

  **New public API**

  ```ts
  import { normalizeDocument } from "@scrivr/core";

  const result = normalizeDocument(jsonFromAi, {
    schema: editor.manager.schema,
    // optional knobs
    mode: "repair", // or "strict" — strict throws on bounds breach
    assignIds: true, // default — stamp nodeId on blocks missing one
    generate: () => uuid(), // override the ID generator (deterministic in tests)
    maxNodes: 5000, // bounds check
    maxDepth: 50,
  });

  // result.doc         — normalized PM Node
  // result.warnings    — per-stage diagnostics (urls-sanitized, tables-normalized,
  //                       ids-assigned, bounds-exceeded)
  // result.fingerprint — FNV-1a 8-hex-char hash, deterministic per doc shape
  // result.changed     — true when normalization mutated the input
  ```

  Pipeline composes the existing primitives in one pass:

  1. `schema.nodeFromJSON(input)` — schema validation
  2. bounds check (maxNodes / maxDepth)
  3. `sanitizeDocUrls` — URL allow-list
  4. `normalizeTablesDoc` — table integrity (gridSpan / vMerge / grid)
  5. `assignBlockIds` — stable `nodeId` on every id-bearing block
  6. fingerprint over a deterministic stringification of `doc.toJSON()`

  Warnings are aggregate per stage (`{ code, message, count? }`) — enough
  for an AI server-side review pipeline to decide "did the model output
  something that needed repair?" without diffing two trees.

  **`ServerEditor.setContent` now routes through `normalizeDocument`**.
  The previous standalone `sanitizeDocUrls` call is gone; the same URL
  gate still runs as one stage of the new pipeline, plus table repair
  and ID assignment that previously only happened inside a live editor
  transaction. The result lives on `editor.lastNormalizeResult` for
  consumers that want to inspect warnings (e.g. reject AI output
  containing `urls-sanitized`).

  **Behaviour delta** — `ServerEditor.setContent` now also stamps node
  IDs and repairs tables on initial load instead of waiting for the
  first transaction. This brings server-side ingestion to parity with
  the live editor (where the `UniqueId` and table-integrity plugins
  were already doing it incrementally). Existing tests pass unchanged
  (core 1100/1100, plugins 328 + 5 skipped).

  Other packages: lockstep version bump, no behavior change.

- 65cafa2: `@scrivr/docx` — first public release. Dropped `private: true`, aligned
  version (`0.0.6` → `1.0.10`) with the lockstep version of the other
  `@scrivr/*` packages, and added the missing publish metadata (author,
  repository.directory, homepage, bugs, keywords, publishConfig). The
  package now joins the changeset `fixed` group so future releases keep
  all `@scrivr/*` packages in lockstep.

  Why now: the DOCX round-trip (export PR #92 + import PR #94) shipped two
  weeks ago and the demo has been exercising it. The package is ready to
  ship to npm; the previous independent `0.0.x` versioning track and
  `private: true` flag were holdovers from when only the skeleton existed.

  No code or behavior changes — purely packaging metadata.

  Other packages: lockstep version bump, no behavior change.

- Updated dependencies [ec550ce]
- Updated dependencies [ec550ce]
- Updated dependencies [19b2879]
- Updated dependencies [6f5fb5d]
- Updated dependencies [8b3c741]
- Updated dependencies [8b3c741]
- Updated dependencies [8b3c741]
- Updated dependencies [a749a3c]
- Updated dependencies [a749a3c]
- Updated dependencies [a749a3c]
- Updated dependencies [65cafa2]
- Updated dependencies [51c1d1f]
  - @scrivr/core@1.0.11

## 0.0.6

### Patch Changes

- 6d6f642: `@scrivr/core` — new `addPageConfig?(): PageConfig | undefined` extension
  lane. Extensions can now contribute page dimensions, margins, and the
  pageless toggle through the same first-class hook pattern used for nodes,
  marks, page chrome, etc. `ExtensionManager.buildPageConfig()` resolves the
  config by iterating the lane rather than looking extensions up by name —
  the manager no longer hardcodes `"pagination"` or `"starterKit"`.

  Behavior changes:

  - `Pagination` extension now implements `addPageConfig()` returning its
    configured `PageConfig` options.
  - `StarterKit` implements `addPageConfig()` reading its nested
    `pagination` option. Returns `undefined` when unset (so a downstream
    `Pagination.configure(...)` wins cleanly), the partial-merged config
    when set to an object, and `undefined` again when set to `false`.
  - Multi-provider warning fires when two extensions contribute non-undefined
    page configs — same pattern as the initial-doc lane.
  - The two `Extension.options` runtime predicates (`isPageConfig`,
    `readStarterKitPagination`) that existed to dodge `as` casts on
    `unknown` option lookups are gone — the typed lane removes the need.

  The `[StarterKit, Pagination.configure(usLetter)]` user pattern continues
  to resolve to `usLetter`. Bare `[StarterKit]` continues to render at
  `defaultPageConfig` via Editor's existing fallback chain.

  Future: when page config moves to `doc.attrs.pageSettings` (see
  `project_page_config_to_docattrs` memory — collaborative page settings,
  ruler-driven margin drags), the same `addPageConfig` lane stays in place
  and the extension just sources from `state.doc.attrs.pageSettings`
  instead of `this.options`. No manager-side rewiring needed.

  Other packages: lockstep version bump, no behavior change.

- 1db8abc: `@scrivr/core` — extension authors now get a `console.warn` whenever one
  extension silently overrides another's node, mark, keymap binding, command,
  input handler, markdown parser token, or markdown serializer rule (per kind
  or lane). Each warning names the previous and new contributor so accidental
  typos that shadow built-ins surface immediately. Doc attrs and surface owners
  remain `throw` on collision; the new warn lane covers everything else where
  override is sometimes intentional but always worth knowing about.

  Additionally:

  - New baseline warning when an extension overrides ProseMirror's required
    `doc` or `text` node — points at `addDocAttrs()` as the supported path for
    doc-level data.
  - New warning when more than one extension provides an initial document
    (e.g. `Collaboration` + `DefaultContent` stacking).
  - `buildSchemaFromPhase1` no longer mutates its input contributions object.
  - `Phase1SchemaContributions` now types `nodes` / `marks` as `NodeSpec` /
    `MarkSpec` instead of `object`, removing two `as` casts from the schema
    merge step.
  - `buildPageConfig` reads `Extension.options` via runtime predicates
    (`isPageConfig`, `readStarterKitPagination`) instead of unchecked `as`
    casts.

  Internal refactor: nodes, marks, keymap, commands, input handlers, markdown
  parser tokens, markdown serializer rules, and doc-attrs all share one
  `mergeContributions<T>()` helper with a `"warn"` / `"throw"` policy.

  Other packages: lockstep version bump, no behavior change.

- 2f74d3e: `@scrivr/core` — new first-class `HardBreak` extension, individually
  importable as `import { HardBreak } from "@scrivr/core"` and matching
  the shape of the other built-ins (Bold, Heading, HorizontalRule, etc.).

  Previously the `hardBreak` node lived bundled inside the `Document`
  extension and the `Shift-Enter` keymap was hardcoded in `BaseEditing`.
  That made it impossible to opt out cleanly, to swap in a different
  implementation, or to disable just the shortcut while keeping the node.

  The new extension owns:

  - The `hardBreak` inline-leaf node spec
  - The `Shift-Enter` keymap (gated by `shortcut: boolean` option)
  - The `insertHardBreak()` command (`editor.commands.insertHardBreak()`)
  - The markdown serializer rule (with trailing-break suppression — a
    trailing hardBreak no longer leaks a stray `\\\n` into the output)
  - The markdown PARSER token mapping (new — closes a long-standing
    asymmetry where the old `Document` extension serialized hard breaks
    but couldn't parse them back in, throwing `Token type "hardbreak"
not supported` on any markdown input containing one)

  `Document` shrinks to contributing only the baseline `text` markdown
  serializer rule (kept here because every doc has text nodes and
  prosemirror-markdown needs an explicit serializer for them).
  `BaseEditing` drops its Shift-Enter binding entirely — Backspace,
  Delete, Mod-a, and arrow navigation are still owned there.

  `StarterKit` gains a new option:

  ```ts
  StarterKit.configure({
    hardBreak: false, // drop entirely
  });

  StarterKit.configure({
    hardBreak: { shortcut: false }, // keep node + command, drop Shift-Enter
  });
  ```

  Default behavior is unchanged: `StarterKit` includes `HardBreak` with
  the Shift-Enter shortcut bound, so existing apps see no observable
  difference except that `ServerEditor({ content: "alpha\\\nbeta" })`
  now parses correctly instead of throwing.

  19 tests cover the extension surface (node shape, keymap presence /
  opt-out, command behaviour against a real `ServerEditor`, markdown
  parse + serialize + full roundtrip including the trailing-break edge
  case), regression guards proving `Document` and `BaseEditing` no
  longer own this responsibility, and `StarterKit` integration through
  all three option shapes (`undefined`, `false`, `{ shortcut: false }`).

  Other packages: lockstep version bump, no behavior change.

- 6c1945a: Collaborative headers & footers (Phase 5 of the header-footer plan).

  **`@scrivr/core`** — `ExtensionManager` exposes `getDocAttrNames()` and
  `getDocAttrOwners()`, sourced from the doc-attr ownership map already built
  during schema construction. `IBaseEditor` grows `getDocAttrNames(): string[]`
  so headless consumers (collab bindings, future audit tooling) can read the
  declared-attr whitelist without touching schema internals. `BaseEditor`
  implements the delegation, inherited by `Editor` and `ServerEditor`. Pure
  additive surface.

  **`@scrivr/plugins`** — `YBinding` now syncs `doc.attrs` across peers via a
  sibling `Y.Map("prose_doc_attrs")` keyed by attr name with `DocAttrEnvelope`
  values (`{ localSeq, value }`). Header/footer policy edits propagate between
  peers, late joiners adopt the room's current policy on `markSynced`, and
  the `Y.UndoManager` scope grows to cover the attrs map so Cmd-Z reverses a
  policy change like any other document edit. The whitelist comes from
  `editor.getDocAttrNames()` so only declared attrs cross the wire; undeclared
  keys and malformed envelopes are silently dropped. Yjs remains authoritative
  for conflict resolution — `localSeq` is a local dedup hint, not a tiebreaker.

  `HeaderFooterRibbon` placement fix (it now sits above the header band rather
  than overlapping the painted header content).

  **`@scrivr/react`** — `HeaderFooterRibbon` + `useHeaderFooterRibbon` updated
  to match the new ribbon-placement contract.

  **`@scrivr/export`, `@scrivr/export-pdf`, `@scrivr/export-docx`,
  `@scrivr/export-markdown`** — lockstep version bump only; no behavior change.

- 4c2dd5e: `@scrivr/core` — regression coverage for `PasteTransformer` and the
  markdown ingestion path against real-world hostile inputs. No
  functional changes; documents what the existing pipeline already does.

  `PasteTransformer.test.ts` gains five new describe-blocks asserting
  the cleaning contract on every output doc:

  - **drops script and style elements** — `<script>`, `<style>`, nested
    scripts inside divs
  - **strips event-handler attributes** — `onerror`, `onclick`,
    `onmouseover`, body-level `onload`
  - **rejects forbidden URL schemes** — `javascript:`, `data:text/html`,
    `vbscript:`, `file:`, plus obfuscation variants (mixed case,
    whitespace prefix, HTML-entity-encoded scheme)
  - **ignores embedded objects** — `iframe`, `object`, `embed`, `form`
  - **SVG content model** — `<svg><script>`, `<svg onload>`

  Plus a deeply-nested-wrappers case proving the cleaning walks through
  any depth.

  `parseMarkdown.test.ts` (new file) covers the markdown ingestion path
  the constructor uses when given `content: "..."`. With
  `MarkdownIt({ html: false })` raw HTML in markdown source survives as
  literal text — safe in every render target the framework supports
  (canvas paints glyphs, exports use textContent / structured writers,
  DOM renderers are required to use textContent per the security model).
  The structural and URL invariants are asserted; the literal-text
  behavior is documented as intentional.

  Each describe-block reads as a normal regression test for how the
  component behaves under hostile input — not as a labelled "security
  suite" that would advertise the threat surface or frame defenses as
  separable from the features they protect.

  Comment cleanup along the way: removed temporal references from
  `Document.ts` ("hardBreak lives in its own HardBreak extension as of
  the extraction PR") and `HardBreak.ts` ("Previously bundled inside
  the Document extension. Extracted so it...") that coupled the code
  to specific PR work.

  Other packages: lockstep version bump, no behavior change.

- fcd166b: **Popover UX — close on editor focus loss.** Floating menus (bubble menu,
  slash menu, link popover, image menu, floating block menu, AI suggestion
  popover, track-changes popover) now hide when the editor loses DOM focus
  to something that isn't the popover itself. Previously they stayed
  anchored to invisible selection state when the user clicked into a sidebar,
  the browser address bar, or another window — the classic "feels weird"
  artifact of subscribing only to PM state changes (DOM blur leaves the
  selection untouched).

  New `subscribeEditorFocusOutside(editor, onHide, { getPopoverElement? })`
  helper in `@scrivr/core/menus` is the shared signal source. Defers the
  hide one microtask so a click _into_ a popover (which blurs the editor
  then focuses an input inside) settles before the check runs.

  Popover detection, in priority:

  1. `getPopoverElement()` — accessor returning the popover's root DOM node.
     Each `createXMenu` controller now accepts this, and each React hook
     threads its `rootRef.current` through. Bulletproof for internal
     popovers — no marker attribute required.
  2. `[data-scrivr-popover="<menu-name>"]` ancestor — fallback for vanilla
     / third-party popovers that don't have a ref accessor. The seven React
     components ship with a named marker (`bubble-menu`, `link-popover`,
     etc.) as defense in depth and to keep DOM inspection self-documenting.

  Header/footer surfaces are intentionally excluded — they're a persistent
  editing mode, not a popover.

  **`cx` utility upgrade.** The class-name combiner in `@scrivr/react/utils`
  now accepts strings, numbers, falsy values, nested arrays, and conditional
  dictionaries in addition to the previous string-only positional form. The
  eight existing callers continue to work unchanged (they pass positional
  strings, which the new shape handles identically). New shapes available:

  ```ts
  cx("btn", isActive && "btn-active"); // already worked
  cx("btn", { "btn-active": isActive }); // NEW — conditional dict
  cx(["base", flagged && "flag"]); // NEW — nested arrays
  cx("col-", count); // NEW — numbers
  ```

  Return contract preserved: `string | undefined`. Tailwind utility-class
  conflicts are NOT auto-merged (pull in `tailwind-merge` for that).

  **React test runner bootstrap.** `@scrivr/react`'s `"test": "true"`
  placeholder is replaced with real vitest + a node-environment config.
  First occupant: 15 tests for the upgraded `cx` covering positional
  strings, conditional dicts, nested arrays, numbers, dedup order, and the
  documented Tailwind non-merge limitation. Removes one item from the
  stable-1.x roadmap's "React adapter has no regression tests" gap.

  Other packages: lockstep version bump, no behavior change.

- b61e408: `@scrivr/core` — central URL allow-list at the document boundary. PR 2
  of the pre-1.x security baseline (`SECURITY.md` shipped in PR 1).

  Adds `safeUrl(value)` in `@scrivr/core/model`. Returns the trimmed input
  when the value is safe to store, `null` when it isn't. Allow-list:
  `http`, `https`, `mailto`, `tel`, fragment-only (`#anchor`), and
  relative URLs. Everything else — `javascript:`, `data:`, `vbscript:`,
  `file:`, unknown custom schemes — returns `null`. Strips ASCII control
  characters before validating so the classic `"java\x00script:"`
  obfuscation can't slip past a naive prefix check. Trims whitespace.
  Case-insensitive scheme match per RFC 3986. Defensive against non-string
  input so callers reading from `unknown`-typed sources (collab apply,
  parseDOM attribute getters) can pass values through without their own
  type guard.

  Wired at every URL ingestion point in `Link` and `Image`:

  - `Link` parseDOM — `<a href="javascript:...">click</a>` → mark dropped,
    text preserved (returning `false` from `getAttrs` is the canonical
    "drop this match" signal)
  - `Link.setLink` command — prompt validated; unsafe input is a no-op
  - `Link.setLinkHref` command — returns `false` on unsafe href; safe
    href stored normalised
  - `Image` parseDOM — `<img src="javascript:...">` → node dropped entirely
  - `Image.insertImage` command — prompt validated; unsafe input is a no-op

  **JSON-load gate** — addresses the codex-flagged gap that parseDOM-only
  validation leaves: `schema.nodeFromJSON` bypasses parseDOM entirely, so
  a saved doc on disk with `link.attrs.href = "javascript:..."` would
  round-trip unchanged.

  New `sanitizeDocUrls(doc, schema)` walks a constructed PM doc and
  applies the same allow-list to URL-bearing attrs. Image with unsafe
  `src` → node dropped. Link mark with unsafe `href` → mark stripped,
  text and co-occurring marks preserved. Cheap idempotent fast-path: a
  clean doc returns the same `Node` reference, no allocation.

  Wired at both raw-JSON ingestion sites:

  - `BaseEditor` constructor — covers `content: json`, `content: "markdown"`,
    and extension-supplied `addInitialDoc()` (like `DefaultContent`) in
    one place
  - `ServerEditor.setContent(json)` — runtime doc replacement

  **Out of scope** (deliberate, separate PRs):

  - **Collab Y→PM apply** — `yXmlFragmentToProseMirrorRootNode` bypasses
    both parseDOM and constructor init. Adversarial-peer trust is already
    documented in `SECURITY.md` as an app-layer concern (auth, validation,
    potentially E2EE). A post-apply walker is a separate design.
  - **Hand-rolled raw-node transactions** (`editor.applyTransaction(tr.replaceWith(0, 5, rawNode))`)
    — covered if the node came through commands, not if hand-rolled. A
    doc-wide transaction filter would catch it but trades for per-keystroke
    overhead. Defer.

  **Bonus cleanup** (the user's no-`as` rule extends here):

  - New `getNodeAttrs<K>` / `getMarkAttrs<K>` typed accessors in
    `@scrivr/core/model`. Look up `NodeAttributes[K]` / `MarkAttributes[K]`
    augmentations to give extension authors typed `attrs.src` /
    `attrs.href` access. Single `as` lives inside the helper behind a
    runtime kind check — no scattered casts at usage sites.
  - Augmented `NodeAttributes.image` (existing `MarkAttributes.link` was
    already in place from a prior PR).
  - Removed 4 scattered `as` casts from `Link.ts` and `Image.ts`. Zero
    type assertions remain in either file.

  **Tests** (43 new):

  - 25 fuzz tests on `safeUrl` covering all the agreed obfuscation
    scenarios from the security baseline plan
  - 11 tests on `sanitizeDocUrls` covering helper behaviour + ServerEditor
    constructor + setContent integration
  - 7 integration tests on `Link` covering parseDOM rejection and command
    rejection

  All 12 monorepo typecheck tasks pass. All 11 test tasks pass.

  Other packages: lockstep version bump, no behavior change.

- 6d49fe0: **Repo:** add `SECURITY.md` — first PR of the pre-1.x security baseline.

  Establishes the disclosure surface and the trust model so external
  researchers know how to report vulnerabilities responsibly and app
  authors know where the framework's defended surface ends.

  Disclosure channel is GitHub Security Advisories (private, encrypted,
  CVE-integrated). Coordinated-disclosure window is 90 days. Acknowledge
  within 3 business days, substantive response within 10.

  Explicitly out-of-scope (so reporters don't burn time and app authors
  know to handle these at their layer):

  - **Extensions are trusted code** — same model as TipTap / ProseMirror /
    CodeMirror / Slate. No sandbox. Audit extensions like dependencies.
  - **Collaborative peers can mutate the document** — Scrivr enforces
    schema invariants but not authorisation. Adversarial-peer scenarios
    need app-level permissioning, validation, and potentially E2EE.
  - **AI prompt injection** — defended at the prompt layer + accept-time
    UX, not the suggestion overlay primitive.
  - **DoS via pathological input** — documented as recommended app-level
    limits today; hard guards in core planned for 1.1+.

  States the load-bearing invariant: **storage-safe forever**. Anything
  that enters the ProseMirror JSON document must be safe to render
  through any future surface (DOM a11y mirror, PDF, DOCX, exports).
  Validation happens at ingestion time, not render time.

  No code changes — lockstep patch bump only so the policy is visible
  in every published package's release notes.

  **Action required by the repo owner before this policy is real:** enable
  "Private vulnerability reporting" in repo Settings → Security → Code
  security and analysis. Without it the disclosure URL 404s for non-
  maintainers.

- Updated dependencies [6d6f642]
- Updated dependencies [1db8abc]
- Updated dependencies [2f74d3e]
- Updated dependencies [6c1945a]
- Updated dependencies [4c2dd5e]
- Updated dependencies [fcd166b]
- Updated dependencies [b61e408]
- Updated dependencies [6d49fe0]
  - @scrivr/core@1.0.10

## 0.0.5

### Patch Changes

- dd3f3d6: `@scrivr/plugins`: drop the hand-rolled `TestAiEditor` `IEditor` stub. The
  ai-suggestion test suites now drive a real headless `ServerEditor` (wrapped
  in a thin `AiTestEditor` subclass that adds test sugar — `showSuggestion`,
  `apply`, `reject`, `text`, `suggestionState`). The 110-LOC blob of
  `as never` view stubs (canvas, layout, surfaces, full SelectionController)
  is gone — the test driver is now a real editor with the actual minimal
  schema + `aiSuggestionPlugin` + `trackChangesPlugin` + `history()` wired
  through `ServerEditor`'s extension lifecycle.

  To make this possible, three public function signatures widen from
  `IEditor` to `IBaseEditor`:

  - `showAiSuggestion(editor: IBaseEditor, …)`
  - `applyAiSuggestion(editor: IBaseEditor, …)`
  - `rejectAiSuggestion(editor: IBaseEditor, …)`

  These functions only use `getState` + `applyTransaction` — both on
  `IBaseEditor`. Backwards-compatible: any existing caller passing a
  browser `Editor` still satisfies the broader requirement.

  `subscribeToAiSuggestions` also widens to `IBaseEditor`. Its internal
  `activate(blockId)` callback used to call `editor.selection.moveCursorTo`
  unconditionally; it now uses a type-predicate guard (`hasSelectionApi`)
  so view-bound editors keep moving the cursor while headless editors
  skip the no-op-on-headless cursor move. No `as` cast — the guard returns
  a TypeScript type predicate (`editor is IBaseEditor & Pick<IEditor,
"selection">`).

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- 0a17632: `@scrivr/core`: drop the static `model/schema.ts` `export const schema`
  and the `model/state.ts` (`createEditorState`, `createEditorStateFromJSON`)
  factories. Both were drifting out of sync with what the production editor
  actually builds — `Editor` and `ServerEditor` construct their schema
  dynamically from extensions (`StarterKit` adds `paragraph.dataTracked`,
  `paragraph.nodeId`, etc.; `TrackChanges` from `@scrivr/plugins` adds
  `trackedInsert` / `trackedDelete` marks) and the static schema couldn't
  keep up.

  **Stability note (beta `0.x`):** the removed surfaces below were technically
  reachable through `@scrivr/core` but were never part of the documented public
  API — `Editor` / `ServerEditor` / `StarterKit` (the documented entry points)
  do not consume them, and they had drifted out of sync with the runtime
  schema. They are removed as internal cleanup. Per the project's beta
  versioning rule (`feedback_changeset_patch_only`) the lockstep bump stays
  `patch`; any external consumer reaching past the documented surface should
  migrate as described below.

  Migration story:

  - The `schema` runtime value, `NodeTypeName` type, `MarkTypeName` type,
    `createEditorState`, `createEditorStateFromJSON`, and the
    `model/schema.ts` + `model/state.ts` modules themselves are removed from
    the package. The `EditorState` type re-export now comes from
    `prosemirror-state` directly. Build a live schema with
    `getSchema([StarterKit, …])` (or `buildStarterKitContext()` in tests) —
    that's what the production editor uses.
  - `model/commands.ts` had ~110 LOC of schema-using helpers (`toggleBold`,
    `toggleItalic`, `toggleUnderline`, `toggleStrikethrough`, `setFontSize`,
    `setFontFamily`, `setColor`, `applyUndo`, `applyRedo`, `splitBlock`,
    `applyToggleMark`) that were never imported in production — each
    extension already exposes its equivalent via `addCommands()` (Bold,
    Italic, FontSize, History, …). All removed. The surviving exports
    (`insertText`, `deleteSelection`, `deleteBackward`, `deleteForward`)
    power `InputBridge` / `PasteTransformer` / `BaseEditing` and don't
    reference any schema.
  - Test consumers of the static schema now build it locally per file via
    `buildStarterKitContext()` (existing helper) or `getSchema([StarterKit])`
    — same StarterKit-built source the runtime editor uses. The describes
    that need `schema` directly (e.g. for `align`-specific attrs) declare
    their own `const { schema } = buildStarterKitContext()` at the describe
    top.

  `@scrivr/plugins`:

  - ai-suggestion test fixture: the `AiTestEditor` (introduced in PR #81)
    now extends `ServerEditor` and wires the production `StarterKit` +
    `TrackChanges` extensions through it. The custom `nodeSpecs` /
    `markSpecs` / `TestSchemaExtension` blob is gone — the test driver runs
    on the same schema and plugins that production runs on.
  - `TrackChanges.onEditorReady` widens `editor: IEditor` to
    `editor: IBaseEditor` and uses a `hasOverlayApi(editor)` type-predicate
    guard to no-op overlay registration on headless editors. Browser-path
    behaviour is unchanged. Mirrors the existing guards in
    `HeaderFooterController` / `HeaderFooter` and the
    `subscribeToAiSuggestions` guard from PR #81. One of the seven
    extensions documented in `todo_extension_oneditorready_guard.md`.

  No runtime behaviour change in the browser path. Test surfaces reduced
  by 25 tests (8 from `state.test.ts`, 5 from dropped commands describes,
  12 from `schema.test.ts`) — coverage of the removed code is replaced by
  the production extensions' own tests.

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- ebd52d1: `@scrivr/core` + `@scrivr/plugins`: drop the `_`-prefix on the remaining
  underscore-tagged members — interface methods, cross-class internal API,
  and layout shape fields. Completes the underscore sweep started in the
  previous release.

  **Breaking** (BUT pre-1.0 / beta, no external consumers known beyond the
  in-repo plugins which migrate in this same PR):

  - `IBaseEditor._applyTransaction(tr)` → `IBaseEditor.applyTransaction(tr)`.
    The previous public `applyTransaction(tr)` wrapper that just delegated to
    `_applyTransaction` is removed — there's now a single canonical method.
    Plugins (`YBinding`, `AiToolkit`, `ai-suggestion`, `header-footer`) and
    app code that called `editor._applyTransaction(tr)` should call
    `editor.applyTransaction(tr)` — same behaviour, no underscore.
  - `SurfaceRegistry._setOwnerMediator()` → `setOwnerMediator()`. Still
    `@internal` — only called by `Editor` during construction.
  - `EditorSurface._committing` → `committing`. Still `@internal` — set by
    `SurfaceRegistry` during commit lifecycle, checked by
    `EditorSurface.dispatch()` to refuse re-entrant dispatch.
  - `DocumentLayout._chromePayloads` → `chromePayloads`. Layout shape field
    read by `TileManager` + written by `PageLayout` + `runMiniPipeline`.
  - Module-scope helpers in `PageLayout` (`_runPipelineDepth`,
    `_runPipelineBody`) and `OverlayRenderer` (`_activeDpr`,
    `_setActiveDpr`) lose their underscores.
  - `Paragraph` extension's module-local `_split` const renamed to
    `splitParagraph`.

  Unused-parameter underscores (`_pageNumber`, `_charMap`, `_event`, …) stay
  — that's TS/ESLint convention, not the same pattern.

  No runtime behaviour change. 1,260 / 1,260 tests pass.

- d85d4af: `@scrivr/core`: drop the `_`-prefix convention on internal class members and
  rely on TypeScript visibility modifiers (`private` / `protected`) instead.
  Touches `BaseEditor`, `Editor`, `ServerEditor`, `EditorSurface`,
  `SurfaceRegistry`, `SelectionController`, `LayoutCoordinator`, `TileManager`,
  `PointerController`, `InputBridge`, `CursorManager`.

  Notable renames:

  - `BaseEditor._state` → `BaseEditor.editorState` (root editor state, distinct
    from `EditorSurface`'s `editorState` and any layout `Flow*` concept).
  - `BaseEditor._readOnly` → `readOnlyValue` (backing field for `get readOnly()`).
  - `BaseEditor._applyState` / `_notifyListeners` / `_fireEditorReady` /
    `_dispatchToActive` / `_getActiveState` / `_buildCommands` → underscore
    dropped.
  - `Editor._onChange` → `onChangeHandler`, `_onFocusChange` →
    `onFocusChangeHandler` (avoid shadowing the constructor option names).
  - `Editor._viewDispatch` → `viewDispatch`, plus theme / debug / raf private
    fields stripped of their underscore.
  - `LayoutCoordinator._cursorPage` → `cursorPageValue` (backing for the
    public `get cursorPage()`); everything else dropped the underscore.
  - `EditorSurface._state` / `_isDirty` / `_listeners` → `editorState` / `dirty` /
    `listeners`.
  - `SurfaceRegistry._activeId` / `_activeSurface` → `activeIdValue` /
    `activeSurfaceValue` (backing fields for the public getters); other
    private fields dropped the underscore.

  Comment updates: "flow document" / "flow state" wording that was contrasting
  the root editor against active surfaces is rewritten to "root editor
  document" / "root editor state" so the same vocabulary doesn't blur with
  layout's `Flow*` types (`FlowBlock`, `FlowConfig`).

  **Public API is unchanged.** Interface members (`IBaseEditor._applyTransaction`,
  `IBaseEditor._setOwnerMediator`-style cross-class API), layout shape fields
  (`_chromePayloads`), and `EditorSurface._committing` remain `_`-prefixed —
  those are intentional "internal-ish public" signals and migrate separately.

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- d508775: **⚠️ Visual behaviour change for `@scrivr/react` menu components — see migration note below.**

  Make the React menu and popover components headless-friendly by removing baked-in visual inline styles, adding stable `data-*` state and part selectors, exposing per-part class name props for consumer styling, shipping an optional `@scrivr/react/styles.css` reference stylesheet that can be overridden by app CSS or Tailwind utilities, and exporting hooks for consumers who want to render fully custom UI.

  **Migration:** the previous inline styles are gone. Consumers who relied on the default look must either (a) import `@scrivr/react/styles.css`, or (b) provide their own styles via the new per-part class name props / `data-*` selectors. This bump is **patch** in keeping with Scrivr's beta-only patch policy (`feedback_changeset_patch_only`); semver discipline begins at the future deliberate 1.0 → 2.0 graduation, not here.

- 0a17632: `@scrivr/core`: split the extension lifecycle into engine + view phases.

  **Before:** every extension declared `onEditorReady(editor: IBaseEditor)`
  and either cast to `IEditor` (the documented workaround) or accepted
  `IEditor` directly (silently overriding the parameter type). The result
  was that view-only extensions (Image / TrackChanges / CollaborationCursor
  / AiCaret / GhostText / AiSuggestion / HeaderFooter / PdfExport / etc.)
  would crash at runtime when loaded into `ServerEditor` because the hook
  fired headlessly and reached for `addOverlayRenderHandler` / `redraw` /
  `selection` / `surfaces`.

  **Now:** two hooks, two phases:

  ```ts
  Extension.create({
    onEditorReady?(editor: IBaseEditor) {
      /* engine setup */
    },
    onViewReady?(editor: IEditor) {
      /* view setup  */
    },
  });
  ```

  - `onEditorReady` fires in **both** `Editor` and `ServerEditor` after the
    document engine is ready. Parameter is `IBaseEditor`; only engine APIs
    are reachable. Use for: collaboration document binding, plugin-state
    bootstrap, subscribers, export/markdown setup.
  - `onViewReady` fires **only in browser `Editor`**, after layout / input
    bridge / surfaces / overlay layer are initialised. Parameter is
    `IEditor`; full view surface is reachable. Use for: overlay handlers,
    redraw triggers, selection wiring, layout reads, `setReady`.

  Cleanup fns from both hooks collect in one `runtimeCleanup` array on
  `BaseEditor` and fire on `destroy()` in registration order.

  **Extensions migrated to `onViewReady`** (paint/view-only work that was
  crashing on `ServerEditor` and now simply doesn't run there):

  - `@scrivr/core`: `Image` (redraw on image load), `StarterKit`
    (aggregates Image's view-only setup).
  - `@scrivr/plugins`: `TrackChanges`, `CollaborationCursor`,
    `Collaboration`, `AiCaret`, `GhostText`, `AiSuggestion`, `AiToolkit`,
    `HeaderFooter`.
  - `@scrivr/export-pdf`: `PdfExport`.

  `HeaderFooter`'s and `TrackChanges`'s ad-hoc `isViewEditor` runtime
  guards are removed — the engine guarantees the hook only fires when the
  view is real.

  **Closes** `todo_extension_oneditorready_guard.md` (was tracking the 7
  extensions that crashed on `ServerEditor`; all migrated).

  **New tests:** `packages/core/src/extensions/lifecycle.test.ts` — 6 tests
  prove the contract:

  1. `ServerEditor` calls `onEditorReady` but not `onViewReady`.
  2. `Editor` calls both, in order (`editor` then `view`).
  3. Cleanup from both hooks runs on `destroy()`.
  4. `ServerEditor` only runs `onEditorReady` cleanup on `destroy()`.
  5. A view-only extension that uses `addOverlayRenderHandler` inside
     `onViewReady` loads in `ServerEditor` without crash (no guard, no
     cast — the hook never fires there).
  6. A mixed extension runs engine setup on server and view setup only in
     browser.

  **Plugin authors going forward:** if your extension touches `editor.layout`,
  `editor.addOverlayRenderHandler`, `editor.redraw`, `editor.selection`,
  `editor.surfaces`, or `editor.setReady`, put that work in `onViewReady`.
  If it only touches `editor.getState`, `editor.applyTransaction`,
  `editor.subscribe`, etc., keep it in `onEditorReady`.

  `onEditorReady` and `onViewReady` are both optional — declare neither,
  either, or both per your extension's needs.

  No runtime behaviour change in the browser path. Headless `ServerEditor`
  now loads every built-in / plugin extension without runtime errors;
  view-only setup is silently skipped.

  1,241 / 1,241 tests pass (1,235 baseline + 6 new lifecycle tests).

- 020e362: `@scrivr/core`:

  - New public type `TextMeasurerLike` — the four-method contract
    (`measureWidth`, `getFontMetrics`, `measureRun`, `invalidate`) that the
    layout pipeline consumes. Re-exported from the package entry. Layout +
    rendering signatures (`BlockLayoutOptions.measurer`,
    `BlockRenderContext.measurer`, `LayoutCoordinatorOptions.measurer`,
    `PageChromeMeasureInput.measurer`, `RenderPageOptions.measurer`,
    `MiniPipelineOptions.measurer`, `InlineStrategy.measure`, etc.) widen
    from concrete `TextMeasurer` to `TextMeasurerLike`. Backwards
    compatible — real `TextMeasurer` still satisfies the interface.
  - New `EditorOptions.textMeasurer?: TextMeasurerLike` injection point.
    Production code leaves it undefined and gets the existing DOM-canvas
    default; tests and custom runtimes pass a real `@napi-rs/canvas` or
    other backend.
  - New `TextMeasurerOptions.context?: TextMeasureContext` injection point
    on the `TextMeasurer` constructor. Same purpose: tests inject a real
    Skia ctx so widths and metrics come from a real backend.

  `@scrivr/plugins`:

  - `YBinding`'s constructor `editor` parameter widens from `IEditor` to
    `IBaseEditor`. The binding only uses base-editor APIs (`getState`,
    `subscribe`, `_applyTransaction`), so the narrower interface covers
    both browser `Editor` and headless `ServerEditor`. Backwards
    compatible — existing `IEditor` callers still satisfy `IBaseEditor`.
  - `tokenStrategies` (header-footer) re-types its measurer parameters as
    `TextMeasurerLike` instead of concrete `TextMeasurer`. No runtime
    change.

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- Updated dependencies [dd3f3d6]
- Updated dependencies [0a17632]
- Updated dependencies [ebd52d1]
- Updated dependencies [d85d4af]
- Updated dependencies [d508775]
- Updated dependencies [972dab2]
- Updated dependencies [0a17632]
- Updated dependencies [020e362]
- Updated dependencies [0dec8aa]
  - @scrivr/core@1.0.9

## 0.0.4

### Patch Changes

- Updated dependencies [bc1652d]
- Updated dependencies [40be274]
- Updated dependencies [dad19d0]
- Updated dependencies [bf33e14]
  - @scrivr/core@1.0.8

## 0.0.3

### Patch Changes

- Updated dependencies [b9d64c1]
- Updated dependencies [dc23d63]
- Updated dependencies [a958911]
- Updated dependencies [4d76706]
- Updated dependencies [85a8aea]
- Updated dependencies [10ea56e]
- Updated dependencies [12e8476]
- Updated dependencies [3e5ec8f]
- Updated dependencies [9be941a]
- Updated dependencies [331160e]
- Updated dependencies [0d419b7]
- Updated dependencies [0d419b7]
- Updated dependencies [349da18]
- Updated dependencies [aef1835]
- Updated dependencies [2189983]
  - @scrivr/core@1.0.7

## 0.0.2

### Patch Changes

- Updated dependencies [39e008c]
- Updated dependencies [36a7776]
- Updated dependencies [88016a6]
- Updated dependencies [ddd1448]
  - @scrivr/core@1.0.6

## 0.0.1

### Patch Changes

- 0f6d00a: Fix cross-page selection highlight and cursor fallback for float-only pages
- Updated dependencies [bf50408]
- Updated dependencies [f6950b5]
- Updated dependencies [0f6d00a]
- Updated dependencies [81970d5]
- Updated dependencies [ff7390f]
- Updated dependencies [a198d0f]
- Updated dependencies [8ccf3ea]
  - @scrivr/core@1.0.5
