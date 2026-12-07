/**
 * How editing treats a hidden counter: an empty paragraph whose mark is
 * hidden, which Word counts and draws nothing for. The caret never rests in
 * one, and Backspace never consumes one.
 */
import { Fragment, type NodeType, type ResolvedPos } from "prosemirror-model";
import { liftListItem } from "prosemirror-schema-list";
import { listKind } from "../../model/lists";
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

/** Whether `$pos` is in a hidden counter: a hidden paragraph leading an item of an ordered list, which counts. */
function inCounter($pos: ResolvedPos): boolean {
  if (!isHiddenParagraph($pos.parent) || $pos.depth < 3) return false;
  const itemDepth = $pos.depth - 1;
  return $pos.index(itemDepth) === 0 && $pos.node(itemDepth - 1).type.name === "orderedList";
}

/**
 * What goes with the line whose text starts at `$line` when it joins the
 * text before it. An item that leads with it after a counter goes whole, and
 * what it held after its text follows the counter, where Word counts it.
 * Anywhere else the line goes with each list or item around it that holds
 * nothing else. Null where that would leave an item without its first line.
 */
function joinedLine($line: ResolvedPos, itemType: NodeType): { from: number; to: number; rest: Fragment; restAt: number } | null {
  const itemDepth = $line.depth - 1;
  if (itemDepth >= 2 && $line.node(itemDepth).type === itemType && $line.index(itemDepth) === 0) {
    const listDepth = itemDepth - 1;
    const index = $line.index(listDepth);
    const previous = index > 0 ? $line.node(listDepth).child(index - 1) : null;
    if (previous?.firstChild && isHiddenParagraph(previous.firstChild)) {
      return {
        from: $line.before(itemDepth),
        to: $line.after(itemDepth),
        rest: $line.node(itemDepth).content.cut($line.parent.nodeSize),
        restAt: $line.before(itemDepth) - 1,
      };
    }
  }
  let depth = $line.depth;
  while (depth > 1) {
    const holder = $line.node(depth - 1);
    if (holder.childCount !== 1 || (holder.type !== itemType && listKind(holder) === null)) break;
    depth--;
  }
  const holder = $line.node(depth - 1);
  if (holder.type === itemType && $line.index(depth - 1) === 0 && holder.childCount > 1) return null;
  return { from: $line.before(depth), to: $line.after(depth), rest: Fragment.empty, restAt: 0 };
}

/**
 * Joins the line whose text starts at `$line` onto the visible text that ends
 * at `target`, before it. A hidden counter between them stays, so the
 * numbering after it still matches Word's. False where the line cannot go.
 */
function joinLine(
  state: EditorState,
  $line: ResolvedPos,
  target: number,
  itemType: NodeType,
  dispatch: ((tr: Transaction) => void) | undefined,
): boolean {
  const joined = joinedLine($line, itemType);
  if (!joined || target >= joined.from) return false;
  if (dispatch) {
    const tr = state.tr.delete(joined.from, joined.to);
    if (joined.rest.size > 0) tr.insert(joined.restAt, joined.rest);
    tr.insert(target, $line.parent.content);
    tr.setSelection(TextSelection.create(tr.doc, target));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Backspace at the start of a line just after a hidden counter joins the line
 * onto the visible text before the counters; with none before them, a line
 * leading an item comes out of its list. A join never consumes a counter:
 * where none of this can be done, Backspace does nothing.
 */
export function joinPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.depth < 1) return false;
    const before = Selection.findFrom(state.doc.resolve($from.before()), -1, true);
    if (!before || !inCounter(before.$from)) return false;
    const target = pastHidden($from, -1);
    if (target) joinLine(state, $from, target.from, itemType, dispatch);
    else if ($from.node($from.depth - 1).type === itemType) liftListItem(itemType)(state, dispatch);
    return true;
  };
}

/**
 * Delete at the end of a line just before a hidden counter joins the next
 * visible line onto it, the counter staying between. A join never consumes a
 * counter: where the next line cannot come, Delete does nothing.
 */
export function joinNextPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size || $from.depth < 1) return false;
    const after = Selection.findFrom(state.doc.resolve($from.after()), 1, true);
    if (!after || !inCounter(after.$from)) return false;
    const next = pastHidden(after.$from, 1);
    if (next) joinLine(state, next.$from, $from.pos, itemType, dispatch);
    return true;
  };
}
