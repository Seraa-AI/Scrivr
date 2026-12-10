import type { Node } from "prosemirror-model";

/** Word's default tab stop when a document sets none: half an inch (720 twips). */
export const WORD_DEFAULT_TAB_STOP = 48;

/** How far apart a document's default tab stops are, in px, counted from the content edge. */
export function defaultTabStop(doc: Node): number {
  const value = doc.attrs["defaultTabStop"];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : WORD_DEFAULT_TAB_STOP;
}
