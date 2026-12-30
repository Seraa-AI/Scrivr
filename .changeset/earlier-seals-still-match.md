---
"@scrivr/core": patch
---

A document sealed by an earlier release still matches its seal. The page settings a document can now carry changed the hash of every document, set or not, so `matchesSnapshot` was false for an untouched sealed room and `watchRevision` reported it through `onStaleEdits`. A seal now leaves page settings out while a document sets none.

An extension that adds a document attribute once documents may be sealed can declare it `omittedWhenUnset` in `addDocAttrs`, for the same reason.
