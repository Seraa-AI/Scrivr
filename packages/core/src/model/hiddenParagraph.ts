import type { Node } from "prosemirror-model";

/**
 * Word hides an empty paragraph whose mark is hidden: it takes no space and
 * holds nothing to edit, and in a list it still counts. One with text shows:
 * Word would join it to the next paragraph, which the editor does not.
 */
export function isHiddenParagraph(node: Node): boolean {
  return node.attrs["hiddenMark"] === true && node.isTextblock && node.content.size === 0;
}

/** A list item that opens with a hidden paragraph draws no bullet or number; in a numbered list it still counts. */
export function opensHidden(item: Node): boolean {
  const first = item.firstChild;
  return first !== null && isHiddenParagraph(first);
}
