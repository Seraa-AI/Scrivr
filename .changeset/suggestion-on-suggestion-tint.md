---
"@scrivr/plugins": patch
---

Text typed inside another author's suggestion is drawn in its own author's colour, in a paragraph, a table cell, and a row someone else added. Before, it took the colour of the suggestion around it, so a reviewer couldn't see who wrote it.

Each author has one colour for everything they add or remove, as in Word, so deletions are no longer red: a deletion is told by its strike and an addition by its underline. The colours are a palette of 17 that stay clearly apart from each other, from moves, and from the formatting and conflict ambers. Past 17 authors, lines are dashed, then dotted.

An author's colour is the same on every client and after a reload, and stays while they have changes in the document, whoever joins later and whatever is accepted or rejected. To keep it, the document gains an attribute, `suggestionAuthors`: the authors in the order they were given their colours. It is written only when a decision or an edit would otherwise change someone's colour, and cleared with the last pending change.

A conflict is marked in amber only where one author's insertion and another's deletion overlap.
