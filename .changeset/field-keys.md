---
"@scrivr/core": patch
---

Fields work from the keyboard. Enter in a text field leaves it: the line breaks after the field and the new paragraph is an ordinary one, where it used to become part of the field. Left and Right step in and out at a field's edges, so a line can go on after a field that ends it; Escape steps out from anywhere in it, and Home and End go outside one that starts or ends the line. Tab and Shift+Tab go between the fields the author fills, and Space ticks the author's checkbox. Backspace or Delete beside an empty field selects it and the next press removes it, where the prompt used to come back every time; Option+Backspace no longer takes a signer's box in one press. A field the caret is in shows a thin frame, and one just inserted is selected, ready to be typed over.

For extension authors: a key bound in both `addKeymap` and `addInputHandlers` now runs its keymap command first, and its input handler when the command does not apply. The `exitFieldRange` command steps out from anywhere in a field, or from a selected box, and no longer only at the field's end. Accepting the deletion of a field's value in suggesting mode no longer leaves its prompt behind as a new suggestion.
