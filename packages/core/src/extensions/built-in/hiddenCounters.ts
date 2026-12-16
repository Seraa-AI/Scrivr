/**
 * How editing treats a hidden counter: a blank paragraph whose mark is
 * hidden, which Word counts and draws nothing for. The caret never rests in
 * one, and neither Backspace nor Delete consumes one: they join past it.
 */
import { Fragment, type NodeType, type ResolvedPos } from "prosemirror-model";
import { Plugin, Selection, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import { liftListItem } from "prosemirror-schema-list";
import { isHiddenParagraph, opensHidden } from "../../model/hiddenParagraph";
import { listKind } from "../../model/lists";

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
      // Measured from where the caret was, the old head, not the old
      // selection's start: a leftward selection's head is its left end, and a
      // selected node's is its right one.
      const dir = selection.from < old.selection.head ? -1 : 1;
      const past = pastHidden(selection.$from, dir) ?? pastHidden(selection.$from, dir < 0 ? 1 : -1);
      return past ? state.tr.setSelection(past) : null;
    },
  });
}

/** Whether `$pos` is in a hidden counter: a hidden paragraph leading an item of an ordered list, which counts. */
function inCounter($pos: ResolvedPos): boolean {
  if (!isHiddenParagraph($pos.parent) || $pos.depth < 3) return false;
  const itemDepth = $pos.depth - 1;
  return $pos.index(itemDepth) === 0 && listKind($pos.node(itemDepth - 1)) === "ordered";
}

/** Whether the textblock `$pos` is in is the first child of a list item. */
function leadsItem($pos: ResolvedPos, itemType: NodeType): boolean {
  return $pos.depth >= 2 && $pos.node($pos.depth - 1).type === itemType && $pos.index($pos.depth - 1) === 0;
}

/** Where a joined line is cut from, and what its item held after it, which stays where Word counts it. */
interface LineCut {
  from: number;
  to: number;
  rest: { content: Fragment; at: number } | null;
}

/**
 * Where the line whose text starts at `$line` is cut from when it joins the
 * text before it. When the line leads the item right after a counter, the
 * whole item goes, and what it held after the line moves to the end of the
 * counter's item. Anywhere else the line goes with each list or item around it
 * that holds nothing else. Null where that would leave an item without its
 * first line.
 */
function lineCut($line: ResolvedPos, itemType: NodeType): LineCut | null {
  if (leadsItem($line, itemType)) {
    const itemDepth = $line.depth - 1;
    const index = $line.index(itemDepth - 1);
    if (index > 0 && opensHidden($line.node(itemDepth - 1).child(index - 1))) {
      const rest = $line.node(itemDepth).content.cut($line.parent.nodeSize);
      const from = $line.before(itemDepth);
      return { from, to: $line.after(itemDepth), rest: rest.size > 0 ? { content: rest, at: from - 1 } : null };
    }
  }
  let depth = $line.depth;
  while (depth > 1) {
    const enclosing = $line.node(depth - 1);
    if (enclosing.childCount !== 1 || (enclosing.type !== itemType && listKind(enclosing) === null)) break;
    depth--;
  }
  const outermost = $line.node(depth - 1);
  if (outermost.type === itemType && $line.index(depth - 1) === 0 && outermost.childCount > 1) return null;
  return { from: $line.before(depth), to: $line.after(depth), rest: null };
}

/** Where the region `$pos` is in starts: its innermost isolating ancestor, such as a table cell, or the document. */
function regionStart($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.spec.isolating) return $pos.start(depth);
  }
  return 0;
}

/**
 * Joins the line whose text starts at `$line` onto the visible text that ends
 * at `$target`, before it. A hidden counter between them stays, so the
 * numbering after it still matches Word's. False where the line cannot go:
 * across a region's edge, as no join crosses into or out of a table cell, or
 * into a block that cannot hold its content.
 */
function joinLine(
  state: EditorState,
  $line: ResolvedPos,
  $target: ResolvedPos,
  itemType: NodeType,
  dispatch: ((tr: Transaction) => void) | undefined,
): boolean {
  const cut = lineCut($line, itemType);
  if (!cut || regionStart($line) !== regionStart($target)) return false;
  const content = $line.parent.content;
  if (!$target.parent.canReplace($target.index(), $target.index(), content)) return false;
  if (dispatch) {
    const tr = state.tr.delete(cut.from, cut.to);
    if (cut.rest) tr.insert(cut.rest.at, cut.rest.content);
    tr.insert($target.pos, content);
    tr.setSelection(TextSelection.create(tr.doc, $target.pos));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Backspace at the start of a line just after a hidden counter joins the line
 * onto the visible text before the counters. A line leading an item that
 * cannot join, or has nothing visible before it, comes out of its list, as
 * Word takes its number away. Anywhere else Backspace does nothing: it is
 * handled either way, so the default join never consumes the counter.
 */
export function joinPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.depth < 1) return false;
    const before = Selection.findFrom(state.doc.resolve($from.before()), -1, true);
    if (!before || !inCounter(before.$from)) return false;
    const target = pastHidden($from, -1);
    if (target && joinLine(state, $from, target.$from, itemType, dispatch)) return true;
    if (leadsItem($from, itemType)) liftListItem(itemType)(state, dispatch);
    return true;
  };
}

/**
 * Delete at the end of a line just before a hidden counter joins the next
 * visible line onto it, the counter staying between. Where the next line
 * cannot come, Delete does nothing: it is handled either way, so the default
 * join never consumes the counter.
 */
export function joinNextPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size || $from.depth < 1) return false;
    const after = Selection.findFrom(state.doc.resolve($from.after()), 1, true);
    if (!after || !inCounter(after.$from)) return false;
    const next = pastHidden(after.$from, 1);
    if (next) joinLine(state, next.$from, $from, itemType, dispatch);
    return true;
  };
}
