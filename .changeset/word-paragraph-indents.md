---
"@scrivr/core": patch
"@scrivr/docx": patch
"@scrivr/plugins": patch
"@scrivr/html": patch
"@scrivr/export-semantic": patch
---

Paragraph indents are lengths, as Word sets them, and lay out as Word lays them out. Paragraphs and headings carry `indentLeft` and `indentRight` in px, and a negative `textIndent` hangs the first line; any of them may take the text into the margin, as in Word. A list item's `ownIndent` (`{ left?, hanging? }`) replaces its level's indent, each length on its own, as a direct indent on a numbered paragraph does in Word; a negative `hanging` sets the number in past the text. `textblockIndent(node)` and `itemIndent(item)` read them.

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
