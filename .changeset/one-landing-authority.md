---
"@scrivr/core": patch
---

Layout decides where a block's lines go in one place. Pagination puts each block where that decision put it, and the float solver asks it where a block ends, so the two no longer disagree. A paragraph wrapped beside a float that goes on to the next page now starts that page at its top. Before, a fraction of a pixel could carry the space at the foot of the page before onto it.

A change to the document's paragraph spacing (`defaultParagraphSpacing`) lays every paragraph out again. Before, the next layout kept the lines and spacing measured under the old setting.

`DocumentLayout.resumption` and the entries of `PageLayoutOptions.measureCache` are the engine's own: pass them back as they are. Their fields changed.
