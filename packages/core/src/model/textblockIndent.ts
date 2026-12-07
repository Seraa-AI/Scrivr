import type { Node } from "prosemirror-model";

/** One indent step, 24px: Increase and Decrease Indent's step, and the unit of the legacy `indent` attr saved documents still carry. */
export const INDENT_STEP = 24;

/**
 * The furthest an indent reaches either way, in px: Word's 22 inches. Word
 * keeps indents in 16-bit twips, so one set further in a file wraps round to
 * the other side.
 */
export const WORD_INDENT_RANGE = 2112;

/** A length within Word's range of indents. */
export const boundedIndent = (px: number): number => Math.max(-WORD_INDENT_RANGE, Math.min(WORD_INDENT_RANGE, px));

/** A text block's own indents in px, as Word sets them: `firstLine` is from `left`, and negative hangs. */
export interface TextblockIndent {
  left: number;
  right: number;
  firstLine: number;
}

/** Anything carrying a text block's attrs: a node, or the attrs a change records. */
type HasAttrs = Pick<Node, "attrs"> | { readonly attrs: Readonly<Record<string, unknown>> };

const lengthAttr = (node: HasAttrs, name: string): number => {
  const value = node.attrs[name];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
};

/**
 * The indents a text block sets for itself. The one reader of its indent
 * attrs: a saved document's step `indent` is folded into `left`, so it draws
 * where it always did. Any of them may take the text into the margin, as in
 * Word, within Word's range.
 */
export function textblockIndent(node: HasAttrs): TextblockIndent {
  return {
    left: boundedIndent(lengthAttr(node, "indentLeft") + Math.max(0, lengthAttr(node, "indent")) * INDENT_STEP),
    right: boundedIndent(lengthAttr(node, "indentRight")),
    firstLine: boundedIndent(lengthAttr(node, "textIndent")),
  };
}
