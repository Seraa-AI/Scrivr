import type { Node } from "prosemirror-model";
import { floats } from "../layout/AnchoredObjects";

/** Nothing, or only floating objects: the paragraph's line is then its mark's. */
export function isBlankContent(content: readonly Node[]): boolean {
  return content.every(floats);
}

/**
 * Word hides a blank paragraph whose mark is hidden: it takes no space and
 * holds nothing to edit, and in a list it still counts. Floats in it stay
 * anchored there. One with text shows: Word would join it to the next
 * paragraph, which the editor does not.
 */
export function isHiddenParagraph(node: Node): boolean {
  return node.attrs["hiddenMark"] === true && node.isTextblock && isBlankContent(node.content.content);
}

/** A list item that opens with a hidden paragraph draws no bullet or number; in a numbered list it still counts. */
export function opensHidden(item: Node): boolean {
  const first = item.firstChild;
  return first !== null && isHiddenParagraph(first);
}

/** An item whose hidden opening paragraph holds nothing, not even a float: exports drop that paragraph. */
export function opensEmptyHidden(item: Node): boolean {
  const first = item.firstChild;
  return first !== null && isHiddenParagraph(first) && first.childCount === 0;
}
