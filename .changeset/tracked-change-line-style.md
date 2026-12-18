---
"@scrivr/core": patch
---

`renderTrackedInsert`, `renderTrackedDelete`, `renderTrackedRow` and `renderTrackedObject` take an optional line style, `dash`, for their underline, strike or frame. Solid by default, as before. A removed table row is now struck through its middle, as removed text and objects are, instead of drawn with a dashed frame, so a dashed line only ever means the author's line style.
