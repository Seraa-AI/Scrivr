/**
 * How editing treats a hidden counter: an empty paragraph whose mark is
 * hidden, which Word counts and draws nothing for. The caret never rests in
 * one, and Backspace never consumes one.
 */
import type { NodeType, ResolvedPos } from "prosemirror-model";
import { Plugin, Selection, TextSelection, type Command } from "prosemirror-state";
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
 * Backspace at the start of an item just after a hidden counter joins its
 * text onto the visible text before the counter, and the counter stays, so
 * the numbering after it still matches Word's.
 */
export function joinPastHiddenCounter(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.depth < 2) return false;
    const itemDepth = $from.depth - 1;
    if ($from.node(itemDepth).type !== itemType || $from.index(itemDepth) !== 0) return false;
    const listDepth = itemDepth - 1;
    const index = $from.index(listDepth);
    const previous = index > 0 ? $from.node(listDepth).child(index - 1) : null;
    if (!previous?.firstChild || !isHiddenParagraph(previous.firstChild)) return false;
    const target = pastHidden($from, -1);
    if (!target || !(target instanceof TextSelection) || target.from >= $from.pos) return false;
    if (dispatch) {
      const item = $from.node(itemDepth);
      const rest = item.content.cut($from.parent.nodeSize);
      const counterEnd = $from.before(itemDepth) - 1;
      // The item goes; what it held after its text follows the counter, where
      // Word counts it, and its text joins the visible line before.
      const tr = state.tr.delete($from.before(itemDepth), $from.after(itemDepth));
      if (rest.size > 0) tr.insert(counterEnd, rest);
      tr.insert(target.from, $from.parent.content);
      tr.setSelection(TextSelection.create(tr.doc, target.from));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
