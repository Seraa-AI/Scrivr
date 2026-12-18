---
"@scrivr/plugins": patch
---

Text typed inside another author's suggestion is drawn in its own author's colour, in a paragraph, a table cell, and a row someone else added. Before, it took the colour of the suggestion around it, so a reviewer couldn't see who wrote it.

Each author has one colour for everything they add or remove, from a palette of 17 that stay clearly apart from each other, from moves, and from the formatting and conflict ambers. An author's colour comes from the document's authors and when each first suggested, so it is the same on every client and after a reload, and an author who joins later never changes anyone else's. Past 17 authors, their lines are dashed, then dotted. A conflict is marked in amber only where the two changes overlap. No API changes.
