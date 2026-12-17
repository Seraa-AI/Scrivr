---
"@scrivr/plugins": patch
---

Turning a paragraph into a heading while suggesting reads as the heading change alone again. A paragraph's `hiddenMark`, which a heading doesn't have, was listed as a second change ("hiddenMark: No → default") on the review card, and an AI suggestion that proposed a heading level could not be accepted. An attribute only one of the two types has now counts as changed only when it held something. A host calling `changedAttrKeys` or `describeAttrChanges` directly gets that key, and its "default" line, no more.
