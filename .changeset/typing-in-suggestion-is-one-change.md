---
"@scrivr/plugins": patch
---

A word typed inside a suggested block is one change, as it is in any other paragraph. Each key used to be recorded as its own change: it was merged with the key before it before it was linked to the block, and the key before was already linked, so the merge was refused. Rejecting someone's suggested paragraph then listed every key typed in it as a separate dependent change. The same split happened to the block's own author typing in it.
