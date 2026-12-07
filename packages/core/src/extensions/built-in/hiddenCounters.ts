/**
 * How editing treats a hidden counter: an empty paragraph whose mark is
 * hidden, which Word counts and draws nothing for. The caret never rests in
 * one, and Backspace never consumes one.
 */
import type { NodeType, ResolvedPos } from "prosemirror-model";
import { Plugin, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import { isHiddenParagraph } from "../../model/hiddenParagraph";

/** The nearest place for the caret outside the hidden paragraph `$pos` is in, going `dir`, or null. */
function pastHidden($pos: ResolvedPos, dir: -1 | 1): Selection | null {
  const doc = $pos.doc;
  let $at = doc.resolve(dir < 0 ? $pos.before() : $pos.after());
  for (;;) {
    const found = Selection.findFrom($at, dir, true);
    if (!found || !isHiddenParagraph(found.$from.parent)) return found;
    $at = doc.resolve(dir < 0 ? found.$from.before() : found.$from.after());
  }
}

/** Moves a caret that lands in a hidden counter on past it, the way it was going. */
export function skipHiddenCounters(): Plugin {
  return new Plugin({
    appendTransaction(transactions, old, state) {
      const { selection } = state;
      if (!transactions.some((tr) => tr.selectionSet) || !selection.empty) return null;
      if (!isHiddenParagraph(selection.$from.parent)) return null;
      const dir = selection.from < old.selection.from ? -1 : 1;
      const past = pastHidden(selection.$from, dir) ?? pastHidden(selection.$from, dir < 0 ? 1 : -1);
      return past ? state.tr.setSelection(past) : null;
    },
  });
}

/**
 * Joins the item whose first text starts at `$start` onto the visible text
 * before the hidden counter just above it. The item goes; what it held after
 * its text follows the counter, where Word counts it; the counter stays, so
 * the numbering after it still matches Word's. False where the item does not
 * follow a hidden counter.
 */
function joinAcrossCounter(
  state: EditorState,
  $start: ResolvedPos,
  itemType: NodeType,
  dispatch: ((tr: Transaction) => void) | undefined,
): boolean {
  if ($start.parentOffset !== 0 || !$start.parent.isTextblock || $start.depth < 2) return false;
  const itemDepth = $start.depth - 1;
  if ($start.node(itemDepth).type !== itemType || $start.index(itemDepth) !== 0) return false;
  const listDepth = itemDepth - 1;
  const index = $start.index(listDepth);
  const previous = index > 0 ? $start.node(listDepth).child(index - 1) : null;
  if (!previous?.firstChild || !isHiddenParagraph(previous.firstChild)) return false;
  const target = pastHidden($start, -1);
  if (!target || !(target instanceof TextSelection) || target.from >= $start.pos) return false;
  if (dispatch) {
    const item = $start.node(itemDepth);
    const rest = item.content.cut($start.parent.nodeSize);
    const counterEnd = $start.before(itemDepth) - 1;
    const tr = state.tr.delete($start.before(itemDepth), $start.after(itemDepth));
    if (rest.size > 0) tr.insert(counterEnd, rest);
    tr.insert(target.from, $start.parent.content);
    tr.setSelection(TextSelection.create(tr.doc, target.from));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** Whether `$pos` is in a hidden counter: a hidden paragraph leading an item of an ordered list, which counts. */
function inCounter($pos: ResolvedPos): boolean {
  if (!isHiddenParagraph($pos.parent) || $pos.depth < 3) return false;
  const itemDepth = $pos.depth - 1;
  return $pos.index(itemDepth) === 0 && $pos.node(itemDepth - 1).type.name === "orderedList";
}

/**
 * Backspace at the start of a line just after a hidden counter joins the
 * line past the counter where it is the next item of the counter's list, and
 * otherwise does nothing: a join never consumes a counter.
 */
export function joinPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.depth < 1) return false;
    const before = Selection.findFrom(state.doc.resolve($from.before()), -1, true);
    if (!before || !inCounter(before.$from)) return false;
    joinAcrossCounter(state, $from, itemType, dispatch);
    return true;
  };
}

/**
 * Delete at the end of a line just before a hidden counter joins the next
 * visible line onto it where that is the item after the counters, as
 * Backspace there would, and otherwise does nothing: a join never consumes a
 * counter.
 */
export function joinNextPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size || $from.depth < 1) return false;
    const after = Selection.findFrom(state.doc.resolve($from.after()), 1, true);
    if (!after || !inCounter(after.$from)) return false;
    const visible = pastHidden(after.$from, 1);
    if (visible) joinAcrossCounter(state, visible.$from, itemType, dispatch);
    return true;
  };
}
