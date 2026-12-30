---
"@scrivr/core": patch
"@scrivr/ai": patch
---

A section's `columns` setting now lays its text out in columns. Text fills the first column to the foot of the page, goes on in the next, then on the next page, and a continuous section break changes the number of columns part-way down a page, so a full-width title can stand over two columns. Set it with `setSectionSettings`, on `doc.attrs.finalSection` for the last section. As in Word, a section has as many columns as it says, up to 45, a floating image is placed from its paragraph's column and wraps the text of any column it reaches, and a line taller than the page starts a page of its own. Columns print to PDF as they are drawn. A document without pages stays in one column.

The Up and Down keys follow the text from the foot of one column to the top of the next. An image dragged to another column is anchored to a paragraph there and lands where it was dropped, and the sourced-block bar and the AI suggestion stripe stand beside each column a block is in.

`LayoutPage.regions` (type `ContentRegion`) gives the spaces a page's blocks fill, in reading order, and `LayoutBlock.regionIndex` says which one a block is in; both are absent on a page that is one full-width space. `LayoutPage.blocks` is in reading order, which in columns is not top to bottom, and a block in two parts may have both on one page. `CharacterMap.registerRegions` and `regionOfLine` give the same to an overlay. An image's custom `x` is measured from the left edge of its paragraph's column. `getNodeRects` gives one rect per column.
