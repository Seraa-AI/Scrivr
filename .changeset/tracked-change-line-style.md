---
"@scrivr/core": patch
---

A tracked line break is marked where the break is. Before, the first letters of its line were washed instead, as though they were the change. A change on a line that holds no text, such as an empty paragraph, is underlined or struck too, so an addition there is told from a removal.

An extension can declare a document attribute as `bookkeeping` in `addDocAttrs` (`DocAttributeSpec`): a seal leaves it out of the content and its hash, and undo in a shared document doesn't take it back. `isBookkeepingAttr(schema, name)` tells which are. `GlyphEntry` gains an optional `isLineBreak`.

`renderTrackedInsert`, `renderTrackedDelete`, `renderTrackedRow` and `renderTrackedObject` take an optional line style, `dash`, for their underline, strike or frame. Solid by default, as before. Their lines are drawn in the full colour rather than let through, and an underline is one stroke along its letters. A removed table row is now struck through its middle, as removed text and objects are, instead of drawn with a dashed frame, so a dashed frame no longer means a removed row.
