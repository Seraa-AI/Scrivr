---
"@scrivr/plugins": patch
---

Text typed inside another author's suggestion is drawn in its own author's colour, in a paragraph, a table cell, and a row someone else added. Before, it took the colour of the suggestion around it, so a reviewer couldn't see who wrote it. An added letter is now coloured by the innermost insertion over it, the change the popover names there when only insertions cover it; where two cover the same range, the later wins, then the one with the greater id. Text in a row someone added or removed is still shown by the row's box, and a row drawn without one, such as a row in a nested table, keeps its underline.

The first author stays green; later authors are drawn in blue, purple, cyan, magenta and olive. The old greens sat close together, and the second matched a move. Each colour is now clearly apart from the others, from a move, and from the reds and amber used for removal and formatting. No API changes.
