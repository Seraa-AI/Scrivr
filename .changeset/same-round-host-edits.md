---
"@scrivr/plugins": patch
---

Track changes records an edit where it landed when a plugin ordered before TrackChanges edits the document in the same dispatch. Before, a host edit in front of the reader's shifted the reader's edit onto text they never touched: typing `x` into `start` while a plugin inserted `Z` at the front gave `Zsxxart`, with the `t` lost and nothing recorded. Now each transaction of a dispatch is replayed at the place the rest of the dispatch moved it to, list moves included. A host insertion where the reader deleted text goes after the struck text. Text written and taken out within one dispatch, such as a character a plugin strips as it is typed or the letters an autocorrect replaces, is never recorded, so Reject all gives back only what was there before.
