---
"@scrivr/core": patch
---

Floating images that can't stack below one another no longer send their paragraph to the next page. As in Word, the image stays on its paragraph's page, over the one above if it must. Before, the paragraph could move on and come back without one of its images, which was then painted a page away from its text.

Streamed layout now matches the whole layout when an image moved a paragraph on to a page, or sat on the page where a chunk stopped. Before, a chunk could append beside such an image, or lay that paragraph out again from the wrong place, and place its images differently from the whole document.
