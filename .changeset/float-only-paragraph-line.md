---
"@scrivr/core": patch
---

A paragraph or heading that holds only floating objects now takes a line, as Word gives it: the height of its paragraph mark's font, with its own spacing. It used to take none, so everything below moved up a line and into the object's wrap. On an imported cover page that put the address beside the logo instead of under it. The same goes for a line that holds only floating objects before or after a line break. A paragraph whose mark Word hides still takes no space. PDF export lays out the same lines.

DOCX import gives such a paragraph or heading its mark's font, and hides such a paragraph when its mark is hidden, as it already did for an empty one. That hidden mark also survives DOCX export and HTML copy and paste.

Editing follows Word too. A floating object takes no caret stop. The arrow keys, and `editor.selection.moveLeft` and `moveRight`, step over it instead of selecting it. Backspace and Delete act past it, as they would with no float there, so they delete the character beyond it, join the paragraph, outdent a list item or select a field, and leave the float in place. That happens on a keypress in the editor; the `deleteBackward` and `deleteForward` commands, and a keymap a host runs itself, are unchanged. Moving and deleting by word, and selecting a word with a double-click, see straight through a float: it neither splits a word nor counts as one. Deleting a word takes a float inside it, as Word does, but leaves one beside the caret, through `editor.selection` as through the keys. A line break reads as a space between words, and another inline image or field as one punctuation mark, so a word no longer stops a character short past one. A position between blocks has no word. `Editor.moveNode` and `moveAndUpdateNode` move only the node, so dragging an image, floating or inline, out of the paragraph it was alone in leaves that paragraph behind.

Left or Right from a selected node, without Shift, puts the caret on that side of it, outside a selected rule or table, from the keys and from `editor.selection` alike.

A list item that opens with a hidden paragraph holding a floating object keeps the object in Markdown and HTML, and draws no bullet or number for it.
