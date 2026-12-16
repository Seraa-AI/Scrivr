---
"@scrivr/core": patch
---

A paragraph that wraps around floats is laid out one page at a time, as Word lays it: each page's lines are broken against that page's floats, from where the page before left off. A line with a larger run in it is no longer cut short at the foot of a page, and a page no longer ends with empty space a paragraph left before going on to the next.

A paragraph whose own floating image leaves it no line on the page now moves to the next page with the image, whatever the image's wrap. Before, the text went on alone and the image stayed behind. When the image fills the page, the paragraph's first line goes below it, past the foot, rather than leaving empty pages.
