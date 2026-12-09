---
"@scrivr/plugins": patch
---

Track changes records an edit where it landed when a plugin ordered before TrackChanges edits the document in the same dispatch. Before, a host edit in front of the reader's shifted the reader's edit onto text they never touched: typing `x` into `start` while a plugin inserted `Z` at the front gave `Zsxxart`, with the `t` lost and nothing recorded. Now each transaction of a dispatch is replayed at the place the rest of the dispatch moved it to, list moves included, and anything a later transaction inserts at the edge of the reader's edit goes after it. A block pasted or moved to the end of the document stays in front of the paragraph TrailingNode adds after it.
