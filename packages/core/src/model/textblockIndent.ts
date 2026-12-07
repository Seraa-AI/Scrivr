import type { Node } from "prosemirror-model";

/** Width of one step of the legacy `indent` attr, which saved documents may still carry. */
export const INDENT_STEP = 24;

/** A text block's own indents in px, as Word sets them: `firstLine` is from `left`, and negative hangs. */
export interface TextblockIndent {
  left: number;
  right: number;
  firstLine: number;
}

const lengthAttr = (node: Node, name: string): number => {
  const value = node.attrs[name];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
};

/**
 * The indents a text block sets for itself. The one reader of its indent
 * attrs: a saved document's step `indent` is folded into `left`, so it draws
 * where it always did. A first line hangs no further than `left`, so it never
 * leaves the block's container.
 */
export function textblockIndent(node: Node): TextblockIndent {
  const left = Math.max(0, lengthAttr(node, "indentLeft")) + Math.max(0, lengthAttr(node, "indent")) * INDENT_STEP;
  return {
    left,
    right: Math.max(0, lengthAttr(node, "indentRight")),
    firstLine: Math.max(-left, lengthAttr(node, "textIndent")),
  };
}
