---
"@scrivr/core": patch
---

A long paged document with images is laid out the same while it streams in as when it is laid out whole. Text and tables beside an image wrap it and move clear of it wherever the streaming cutoff falls, and an image that reaches back over text laid out earlier re-wraps that text; before, text could be drawn under an image until something else laid the document out again. An image whose own wrap pushes its paragraph onto the next page is placed from the top of that page, as Word places it, rather than at the height it had on the page before. The page the first 100 blocks end on is repainted when the rest of it arrives. Documents where images reach back over one another or carry a table to another page, and documents without pages, can still differ.
