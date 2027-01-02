---
"@scrivr/core": patch
"@scrivr/ai": patch
---

A section's `columns` setting now lays its text out in columns. Text fills the first column to the foot of the page, goes on in the next, then on the next page, and a continuous section break changes the number of columns part-way down a page, so a full-width title can stand over two columns. Set it with `setSectionSettings(sectionId, { columns })`, with `FINAL_SECTION_ID` for the last section. A section has as many columns as it says, up to 45 and as long as the gaps leave them any width. As in Word, a floating image is placed from its paragraph's column and wraps the text of any column it reaches, and a line taller than the page starts a page of its own. Columns print to PDF as they are drawn. A document without pages stays in one column. Unlike Word, the columns above a continuous break are not balanced to one height: the first fills first.

The Up and Down keys follow the text from the foot of one column to the top of the next. An image dragged to another column is anchored to a paragraph there and lands where it was dropped, and the sourced-block bar and the AI suggestion stripe stand beside each column a block is in.

`LayoutPage.regions` (type `ContentRegion`) gives the spaces a page's blocks fill, in reading order, and `LayoutBlock.regionIndex` says which one a block is in; both are absent on a page that is one full-width space. `LayoutPage.blocks` is in reading order, which in columns is not top to bottom, and a block in two parts may have both on one page. `CharacterMap.registerRegions` and `regionOfLine` give the same to an overlay. An image's custom `x` is measured from the left edge of its paragraph's column. `getNodeRects` gives one rect per column, and `getRangeViewportRects` gives its rects in reading order. In `ExclusionManager.getAvailableSegments` a `side: "full"` rect takes the whole line it overlaps, even when it is narrower than the content.

Also fixed: a deletion that left a paragraph split across pages could paint its last line twice; the first paragraph of a page after a page break and a continuous section break lost its space before while a long document loaded; and a list indented deeper than a narrow space allows keeps its levels apart, leaving a quarter inch for text rather than an inch.
