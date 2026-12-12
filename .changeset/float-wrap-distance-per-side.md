---
"@scrivr/core": patch
"@scrivr/docx": patch
---

A floating image keeps a wrap distance on each side, as Word does. An image's `margin` may now be one number for every side, as before, or `{ top, right, bottom, left }`. Documents and anchored objects that set one number lay out exactly as they did. A new image now takes Word's default, none above or below and 0.125" (12px) beside, so text sits closer above and below it than the old 12px on every side.

`AnchoredPlacement.margin`, `RegionFloat.margin` and the image node's `margin` attribute are now `number | WrapDistance`. Code that reads one as a number should call `wrapDistanceOf(...)`, new in `@scrivr/core`, and use the side it needs.

DOCX import reads `distT`, `distR`, `distB` and `distL` off a floating drawing, as Word reads them: a side the file leaves out takes Word's default (none above or below, 0.125" beside), and a negative one is 0. Export writes each side back. A logo Word places with no distance below now lets the line under it run full width, where the text used to keep wrapping beside it for 12px below the logo. HTML copy and paste keep the four sides as `data-margin="top right bottom left"`.
