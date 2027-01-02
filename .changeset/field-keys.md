---
"@scrivr/core": patch
"@scrivr/plugins": patch
---

Fields work from the keyboard, in the body and in headers and footers. Enter in a text field leaves it: the line breaks after the field and the new paragraph is an ordinary one, where it used to become part of the field. Left and Right step in and out at a field's edges, so a line can go on after a field that ends it; Escape steps out from anywhere in it, and Home and End go outside one that starts or ends the line. Tab and Shift+Tab go between the fields the author fills, and Space ticks the author's checkbox. Backspace or Delete beside an empty field selects it and the next press removes it, where the prompt used to come back every time. Option+Backspace stops at a box or an empty field, and no longer takes a signer's box in one press. A field the caret is in shows a thin frame, and one just inserted is selected, ready to be typed over. A pasted field works as the one it was copied from, and keys pressed while composing with an input method are left to it.

Accepting the deletion of a field's value in suggesting mode no longer leaves its prompt behind as a new suggestion, and Backspace and Delete there go past a struck field instead of stopping at it. Undo takes back an inserted field whole, where it could leave a prompt that no further undo removed.

For extension authors: in an editable editor, a key bound in both `addKeymap` and `addInputHandlers` now runs its keymap command first, and its input handler only when every command declines. An input handler for Enter, or for Backspace or Delete in text, therefore no longer runs: bind it in `addKeymap` with a higher `keymapPriority`. The `InputHandler` and `EditorNavigator` types are exported. The `exitFieldRange` command steps out from anywhere in a field, or from a selected box, and no longer only at the field's end. An `EditorSurface` of your own that can hold fields needs the plugins `fieldEditingPlugins(schema)` returns.
