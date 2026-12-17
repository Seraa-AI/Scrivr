---
"@scrivr/core": patch
---

A paragraph that wraps around floats is laid out one page at a time, as Word lays it: each page's lines are broken against that page's floats, from where the page before left off. A float on the next page no longer changes where this page's lines break, and a page no longer ends with empty space a paragraph left before going on to the next.

A paragraph whose own floating image leaves it no line on the page now moves to the next page with the image, whatever the image's wrap. Before, the text went on alone and the image stayed behind. When the image fills the page, the paragraph's first line starts at the foot of the page, below it, as Word sets it.

Every floating image now stays on the page of its paragraph's text, however the paragraph was moved on: by its own image, by a second image of its own, or by another paragraph's image that leaves it no line. An image in front of or behind the text is placed from where its paragraph's text starts and never moves the text. Before, an image could be painted a page away from its paragraph.

Streamed layout keeps every floating image, placed once, when a paragraph took one on to a later page. Before, a restart could drop it or place it twice.

`ExclusionManager` gains `revision`, and `layoutBlock` and `LineBreaker.breakIntoLines` take `resumeAt`, the doc position to resume a paragraph's lines from. A word that steps down past several floats now leaves one empty spacer line before it, not one per float.
