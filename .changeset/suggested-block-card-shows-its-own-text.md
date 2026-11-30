---
"@scrivr/plugins": patch
---

A suggested block's card shows only what accepting it adds. `changePreviewText` used to read every inserted word inside the block, so someone else's typing showed as part of the block's addition, though it has its own card and stays pending when the block is accepted. The block's author's own later typing still shows, since it is part of the same addition.
