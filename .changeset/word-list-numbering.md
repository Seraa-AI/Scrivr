---
"@scrivr/core": patch
"@scrivr/docx": patch
"@scrivr/export-semantic": patch
---

Lists are numbered as Word numbers them. An ordered list can carry its own numbering (each level's format, text such as `%1.%2.%3`, start, restart and indent) and the sequence it counts in, so lists anywhere in a document count together, as Word's do. DOCX import reads Word's numbering whole, lists in table cells and content controls included, and export writes it back, one numbering definition per sequence. Word's hidden counter paragraphs count and take no space. Editing keeps lists that count apart from merging, and `restartNumbering`, `continueNumbering` and `setListNumbering` are Word's Restart at 1, Continue numbering and a sequence's look. `resolveListNumbering(doc)` gives every item's marker as Word draws it; canvas, PDF, DOCX, markdown, semantic text and copied HTML all read it.

What changes for documents already in use:

- A level a numbering does not define now draws no number, as in Word; it used to draw the built-in look.
- An empty paragraph whose mark is hidden takes no space in any list, its bullet or number hidden with it, and is left out of markdown and hidden in copied HTML. Pasted HTML marks a paragraph hidden only when it is empty.
- Each ordered list that counts on its own is written to Word with its own numbering definition, so a list that resumes after another no longer counts on from it.
- A copied `<ol>` starts at the number its first copied item is drawn with, and each copied item at its list's own level carries the number it is drawn with. A copied item keeps its Tab indent when pasted back into Scrivr.
- Backspace or Delete beside a hidden counter joins the text past it, never into or out of a table cell, and the counter keeps counting. Where Backspace cannot join a line that leads its item, because nothing visible comes before it or the join would cross a cell or land where the line cannot go, the item comes out of its list, as Word takes its number away. Delete never takes an item out of its list.

New in the public surface: `resolveListNumbering`, `ListNumbering`, `ListLevelNumbering`, `ResolvedListItem`, `NumberFormat`, `isNumberFormat`, `CopiedRange`, `DocumentMarkdownSerializer` and `markdownDocumentOf`. Types that change: `WrapperLayout.enter` takes the node's position as a third argument and a wrapper may declare `fromDocument`; `BlockLayoutOptions.unit` is a `UnitItem`, now exported, which also carries its `documentScope`; `DocxNumberingLevel.format` is any Word `w:numFmt`, not only the four built-in formats. `DocxParagraphAttrs` gains `hiddenMark`, a list `DocxBlock` gains `numbering`, `sequence`, `numberingLevel` and `restartAt`, and `DocxContext.numbering.getOrCreate` takes a `sequence` and `restartAt`. `getMarkdownSerializer()` returns a `DocumentMarkdownSerializer`, which tells markdown rules the document they write from, and a `CopyHtmlTransform` is told the copied document, ranges and span.
