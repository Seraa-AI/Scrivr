/**
 * How editing treats a list's sequence: two lists that count apart are never
 * merged into one, whichever edit would join them.
 */
import type { Node, NodeType, ResolvedPos } from "prosemirror-model";
import { Plugin, type Command, type Transaction } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import { liftListItem } from "prosemirror-schema-list";
import { COLLAB_SYNC_META } from "./UniqueId";
import { itemLevelOffset } from "./listLevels";
import {
  listNumberingOf,
  listSequenceOf,
  resolveListNumbering,
  restartAtOf,
  type ListLevelNumbering,
  type ListNumbering,
} from "./listNumbering";

const isOrderedList = (node: Node): boolean => node.type.name === "orderedList";

/** Whether two ordered lists may become one: they count in one sequence, from one level, and look alike. */
export function countTogether(a: Node, b: Node): boolean {
  return listSequenceOf(a) === listSequenceOf(b)
    && a.attrs["numberingLevel"] === b.attrs["numberingLevel"]
    && JSON.stringify(listNumberingOf(a)) === JSON.stringify(listNumberingOf(b));
}

/** The innermost ordered list around `$pos`, and its depth. */
function orderedListAround($pos: ResolvedPos): { node: Node; depth: number } | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (isOrderedList(node)) return { node, depth };
  }
  return null;
}

/** Where an edit merged a list that counts apart into the one before it. */
interface Merge {
  /** In the document after the edits: inside the item, or between the items, where the lists met. */
  pos: number;
  /** The depth of the merged list. */
  depth: number;
  /** The second list's attributes, which its items take back. */
  attrs: Node["attrs"];
}

/** The merges `transactions` made, mapped to the document after all of them. */
function mergesIn(transactions: readonly Transaction[]): Merge[] {
  const merges: Merge[] = [];
  transactions.forEach((tr, t) => {
    tr.steps.forEach((step, s) => {
      if (!(step instanceof ReplaceStep) || step.from === step.to) return;
      const before = tr.docs[s];
      if (!before) return;
      const toEnd = (pos: number, assoc: -1 | 1) => {
        let mapped = step.getMap().map(pos, assoc);
        for (const later of tr.steps.slice(s + 1)) mapped = later.getMap().map(mapped, assoc);
        for (const next of transactions.slice(t + 1)) mapped = next.mapping.map(mapped, assoc);
        return mapped;
      };
      const first = orderedListAround(before.resolve(step.from));
      const second = orderedListAround(before.resolve(step.to));
      if (!first || !second || first.depth !== second.depth || first.node === second.node) return;
      if (countTogether(first.node, second.node)) return;
      merges.push({ pos: toEnd(step.from, -1), depth: first.depth, attrs: second.node.attrs });
    });
  });
  return merges;
}

/**
 * Splits a list merged at `merge` back into two, after the item the lists met
 * in: the items that came from the second list take its attributes again.
 */
function splitMerge(tr: Transaction, merge: Merge, orderedList: NodeType): void {
  const $pos = tr.doc.resolve(tr.mapping.map(merge.pos, -1));
  if ($pos.depth < merge.depth || !isOrderedList($pos.node(merge.depth))) return;
  const at = $pos.depth === merge.depth ? $pos.pos : $pos.after(merge.depth + 1);
  if (at <= $pos.start(merge.depth) || at >= $pos.end(merge.depth)) return;
  tr.split(at, 1, [{ type: orderedList, attrs: merge.attrs }]);
}

/**
 * Keeps lists that count apart apart. ProseMirror joins two adjacent lists of
 * one type on Backspace, Delete, or a deletion or replacement across them;
 * where the two count apart, the merged list is split again where they met,
 * and the second list's items keep their own count. Items pasted into a list
 * join it, as in Google Docs: the paste has fitted them before any step.
 */
export function keepSequencesApart(orderedList: NodeType): Plugin {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (transactions.some((tr) => tr.docChanged && tr.getMeta(COLLAB_SYNC_META))) return null;
      const merges = mergesIn(transactions);
      if (merges.length === 0) return null;
      const tr = state.tr;
      for (const merge of merges) splitMerge(tr, merge, orderedList);
      return tr.docChanged ? tr : null;
    },
  });
}

/**
 * Backspace at the start of a list just below one it counts apart from takes
 * the item out of its list, as at the top of any list, instead of joining the
 * two lists.
 */
export function liftAtSequenceBoundary(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0 || $from.depth < 3) return false;
    const itemDepth = $from.depth - 1;
    const listDepth = itemDepth - 1;
    if ($from.node(itemDepth).type !== itemType || $from.index(itemDepth) !== 0 || $from.index(listDepth) !== 0) return false;
    const list = $from.node(listDepth);
    const index = $from.index(listDepth - 1);
    const above = index > 0 ? $from.node(listDepth - 1).child(index - 1) : null;
    if (!isOrderedList(list) || !above || !isOrderedList(above) || countTogether(above, list)) return false;
    return liftListItem(itemType)(state, dispatch);
  };
}

/** The ordered list item the caret is in, and the list holding it. */
function orderedItemAt($pos: ResolvedPos): { list: Node; listPos: number; index: number; itemPos: number } | null {
  for (let depth = $pos.depth - 1; depth > 0; depth--) {
    const list = $pos.node(depth);
    if (!isOrderedList(list)) continue;
    const index = $pos.index(depth);
    return { list, listPos: $pos.before(depth), index, itemPos: $pos.posAtIndex(index, depth) };
  }
  return null;
}

/**
 * Word's "Restart at 1": the count starts over at the caret's item, at its
 * own level, and the lists after it count on from there. The list splits
 * before the item where it is not the first. A list without a sequence,
 * which counts on its own, starts again at 1.
 */
export const restartNumbering: Command = (state, dispatch) => {
  const at = orderedItemAt(state.selection.$from);
  if (!at) return false;
  if (!dispatch) return true;
  const tr = state.tr;
  let listPos = at.listPos;
  if (at.index > 0) {
    // The split closes the list before the item and opens the new one there.
    tr.split(at.itemPos, 1);
    listPos = at.itemPos + 1;
  }
  const list = tr.doc.nodeAt(listPos);
  if (!list) return false;
  if (listSequenceOf(list) === null) {
    tr.setNodeMarkup(listPos, undefined, { ...list.attrs, order: 1 });
  } else {
    const level = resolveListNumbering(state.doc).get(at.itemPos)?.level ?? 0;
    const start = listNumberingOf(list)?.levels[level]?.start ?? 1;
    const restartAt = Array.from({ length: level + 1 }, (_, l) => (l === level ? start : null));
    tr.setNodeMarkup(listPos, undefined, { ...list.attrs, restartAt });
  }
  dispatch(tr.scrollIntoView());
  return true;
};

/**
 * Word's "Continue numbering": a restarted list stops restarting; any other
 * counts on from the nearest list before it that looks the same, joining its
 * sequence. A list before it without a sequence is given one, which both share.
 */
export const continueNumbering: Command = (state, dispatch) => {
  const at = orderedItemAt(state.selection.$from);
  if (!at) return false;
  if (restartAtOf(at.list).size > 0) {
    if (dispatch) dispatch(state.tr.setNodeMarkup(at.listPos, undefined, { ...at.list.attrs, restartAt: null }));
    return true;
  }
  const look = JSON.stringify(listNumberingOf(at.list));
  const alike: { node: Node; pos: number }[] = [];
  state.doc.nodesBetween(0, at.listPos, (node, pos) => {
    const ends = pos + node.nodeSize <= at.listPos;
    if (ends && isOrderedList(node) && JSON.stringify(listNumberingOf(node)) === look) alike.push({ node, pos });
    return true;
  });
  const before = alike.at(-1);
  if (!before) return false;
  const sequence = listSequenceOf(before.node);
  if (sequence !== null && sequence === listSequenceOf(at.list)) return false;
  if (!dispatch) return true;
  const tr = state.tr;
  const shared = sequence ?? `list-${crypto.randomUUID()}`;
  // A list counts its sequence from the level its own items sit at.
  const resolved = resolveListNumbering(state.doc);
  const ownLevel = (list: { node: Node; pos: number }) => {
    const first = list.node.firstChild;
    return (resolved.get(list.pos + 1)?.level ?? 0) - (first ? itemLevelOffset(first) : 0);
  };
  if (sequence === null) {
    tr.setNodeMarkup(before.pos, undefined, { ...before.node.attrs, sequence: shared, numberingLevel: ownLevel(before) });
  }
  tr.setNodeMarkup(at.listPos, undefined, {
    ...at.list.attrs,
    sequence: shared,
    numbering: before.node.attrs["numbering"],
    numberingLevel: sequence === null ? ownLevel({ node: at.list, pos: at.listPos }) : before.node.attrs["numberingLevel"],
    restartAt: null,
  });
  dispatch(tr.scrollIntoView());
  return true;
};

/** A level as a person changed it: the Word format it was read from goes once it differs from the level it was. */
function withoutStaleSource(level: ListLevelNumbering | null, was: ListLevelNumbering | null): ListLevelNumbering | null {
  if (!level?.source) return level;
  const { source, ...drawn } = level;
  const unchanged = was !== null && JSON.stringify({ ...was, source: undefined }) === JSON.stringify({ ...drawn, source: undefined });
  return unchanged && was.source !== undefined ? { ...drawn, source } : drawn;
}

/**
 * How the numbers of the caret's sequence look, set on every list of the
 * sequence in one change, so none keeps the old look. A list without a
 * sequence is given one of its own.
 */
export function setListNumbering(numbering: ListNumbering): Command {
  return (state, dispatch) => {
    const at = orderedItemAt(state.selection.$from);
    if (!at) return false;
    if (!dispatch) return true;
    const was = listNumberingOf(at.list);
    const next: ListNumbering = {
      levels: numbering.levels.map((level, index) => withoutStaleSource(level, was?.levels[index] ?? null)),
    };
    const sequence = listSequenceOf(at.list);
    const tr = state.tr;
    if (sequence === null) {
      const first = at.list.firstChild;
      const ownLevel = (resolveListNumbering(state.doc).get(at.listPos + 1)?.level ?? 0) - (first ? itemLevelOffset(first) : 0);
      tr.setNodeMarkup(at.listPos, undefined, {
        ...at.list.attrs,
        sequence: `list-${crypto.randomUUID()}`,
        numberingLevel: ownLevel,
        numbering: next,
      });
    } else {
      state.doc.descendants((node, pos) => {
        if (isOrderedList(node) && listSequenceOf(node) === sequence) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, numbering: next });
        }
        return true;
      });
    }
    dispatch(tr);
    return true;
  };
}
