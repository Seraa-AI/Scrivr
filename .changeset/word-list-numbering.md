---
"@scrivr/core": patch
"@scrivr/docx": patch
---

Lists are numbered as Word numbers them. An ordered list can carry its own numbering (each level's format, text such as `%1.%2.%3`, start, restart and indent) and the sequence it counts in, so lists anywhere in a document count together, as Word's do. DOCX import reads Word's numbering whole and export writes it back, one numbering definition per sequence. Word's hidden counter paragraphs count and take no space. Editing keeps lists that count apart from merging, and `restartNumbering`, `continueNumbering` and `setListNumbering` are Word's Restart at 1, Continue numbering and a sequence's look. `resolveListNumbering(doc)` gives every item's marker as Word draws it.

Two public types change: `WrapperLayout.enter` takes the node's position as a third argument and a wrapper may declare `fromDocument`; `DocxNumberingLevel.format` is any Word `w:numFmt`, not only the four built-in formats. Markdown serialization knows the document it writes from (`getMarkdownSerializer()` returns a `DocumentMarkdownSerializer`), and a `CopyHtmlTransform` is told the copied document and ranges.
