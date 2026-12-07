import type { Node } from "prosemirror-model";
import { DEFAULT_FONT_PX, cssLengthToPx, cssPrimaryFamily } from "../../model/cssValues";
import { elementTextAlign } from "../../model/htmlElements";
import { textblockIndent } from "../../model/textblockIndent";

/** The text-block attributes an element's own style, or its `align`, states: paragraph, heading, div. */
export function blockStyleAttrs(el: HTMLElement) {
  const indentLeft = Math.max(0, cssLengthToPx(el.style.marginLeft, DEFAULT_FONT_PX) ?? 0);
  const indentRight = Math.max(0, cssLengthToPx(el.style.marginRight, DEFAULT_FONT_PX) ?? 0);
  const textIndent = cssLengthToPx(el.style.textIndent, DEFAULT_FONT_PX) ?? 0;
  return {
    align: elementTextAlign(el) ?? "left",
    indent: 0,
    indentLeft,
    indentRight,
    // A first line hangs no further than the margin it hangs from.
    textIndent: Math.max(-indentLeft, textIndent),
    fontFamily: cssPrimaryFamily(el.style.fontFamily),
    nodeId: el.getAttribute("data-node-id") ?? null,
  };
}

/** A text block's indents as CSS declarations, the ones it sets. */
export function indentStyles(node: Node): string[] {
  const { left, right, firstLine } = textblockIndent(node);
  return [
    ...(left ? [`margin-left:${left}px`] : []),
    ...(right ? [`margin-right:${right}px`] : []),
    ...(firstLine ? [`text-indent:${firstLine}px`] : []),
  ];
}
