/**
 * How editing treats a list's sequence: two lists that count apart are never
 * merged into one, whichever edit would join them.
 */
import type { Node, NodeType, ResolvedPos } from "prosemirror-model";
import { Plugin, type Command, type Transaction } from "prosemirror-state";
import { ReplaceAroundStep, ReplaceStep } from "prosemirror-transform";
import { liftListItem } from "prosemirror-schema-list";
import { COLLAB_SYNC_META } from "./UniqueId";
import { itemLevelOffset, listStart } from "./listLevels";
import { listKind } from "../../model/lists";
import { nodeLayout } from "../../layout/BlockRegistry";
import {
  listCountAt,
  listNumberingOf,
  listSequenceOf,
  numberingLevelOf,
  resolveListNumbering,
  restartAtOf,
  type ListLevelNumbering,
  type ListNumbering,
} from "./listNumbering";

const isOrderedList = (node: Node): boolean => node.type.name === "orderedList";

/**
 * Whether two adjacent ordered lists may become one: they count in one
 * sequence, from one level, and look alike, so no item's number changes.
 */
export function mayMerge(a: Node, b: Node): boolean {
  return listSequenceOf(a) === listSequenceOf(b)
    && numberingLevelOf(a) === numberingLevelOf(b)
    && JSON.stringify(listNumberingOf(a)) === JSON.stringify(listNumberingOf(b));
}

/**
 * The shallowest two ordered lists a step from `$from` to `$to` joins that
 * may not merge. A step closes what lies between its ends and joins what is
 * left open on both sides, depth by depth, so lists that may merge at one
 * depth can hold, deeper, lists that may not.
 */
function listsJoinedApart($from: ResolvedPos, $to: ResolvedPos): { second: Node; depth: number } | null {
  for (let depth = $from.sharedDepth($to.pos) + 1; depth <= Math.min($from.depth, $to.depth); depth++) {
    const first = $from.node(depth);
    const second = $to.node(depth);
    if (first !== second && isOrderedList(first) && isOrderedList(second) && !mayMerge(first, second)) return { second, depth };
  }
  return null;
}

/** Where an edit merged a list that counts apart into the one before it. */
interface Merge {
  /** In the document after the edits: inside the item, or between the items, where the second list's rest begins. */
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
      // A deletion can join lists through either kind of replacing step.
      if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep) || step.from === step.to) return;
      const before = tr.docs[s];
      if (!before) return;
      const toEnd = (pos: number, assoc: -1 | 1) => {
        let mapped = step.getMap().map(pos, assoc);
        for (const later of tr.steps.slice(s + 1)) mapped = later.getMap().map(mapped, assoc);
        for (const next of transactions.slice(t + 1)) mapped = next.mapping.map(mapped, assoc);
        return mapped;
      };
      const joined = listsJoinedApart(before.resolve(step.from), before.resolve(step.to));
      if (!joined) return;
      // The second list's rest begins where what the step put in ends.
      merges.push({ pos: toEnd(step.to, 1), depth: joined.depth, attrs: joined.second.attrs });
    });
  });
  return merges;
}

/**
 * Splits a list merged at `merge` back into two, after the item holding where
 * the second list's rest begins: those items take its attributes again.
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
      // A peer's change was kept apart where it was made; splitting it here too would split it twice.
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
    if (!isOrderedList(list) || !above || !isOrderedList(above) || mayMerge(above, list)) return false;
    return liftListItem(itemType)(state, dispatch);
  };
}

/**
 * The ordered list item the caret is in, and its list: the innermost list
 * around the caret, so a bullet list nested in a numbered item has none, and
 * none past a table cell, which starts its lists over.
 */
function orderedItemAt($pos: ResolvedPos): { list: Node; listPos: number; depth: number; index: number; itemPos: number } | null {
  for (let depth = $pos.depth - 1; depth > 0; depth--) {
    const list = $pos.node(depth);
    if (nodeLayout(list.type).kind === "composite") return null;
    if (listKind(list) === null) continue;
    if (!isOrderedList(list)) return null;
    const index = $pos.index(depth);
    return { list, listPos: $pos.before(depth), depth, index, itemPos: $pos.posAtIndex(index, depth) };
  }
  return null;
}

/** The level a list's own items sit at: in its sequence, or, for one that counts on its own, its depth. */
function ownLevelOf(doc: Node, listPos: number): number {
  const count = listCountAt(doc, listPos);
  if (count) return count.level;
  const first = doc.nodeAt(listPos)?.firstChild;
  return (resolveListNumbering(doc).get(listPos + 1)?.level ?? 0) - (first ? itemLevelOffset(first) : 0);
}

/** A restart of `level` at `start`, as a list holds it. */
const restartingAt = (level: number, start: number): (number | null)[] =>
  Array.from({ length: level + 1 }, (_, l) => (l === level ? start : null));

/**
 * Word's "Restart at 1": the count starts over at the caret's item, at its
 * own level, and the lists after it count on from there. The list splits
 * before the item where it is not the first. A list that counts on its own
 * starts again at 1.
 */
export const restartNumbering: Command = (state, dispatch) => {
  const at = orderedItemAt(state.selection.$from);
  if (!at) return false;
  if (!dispatch) return true;
  const count = listCountAt(state.doc, at.listPos);
  const level = resolveListNumbering(state.doc).get(at.itemPos)?.level ?? 0;
  const tr = state.tr;
  let listPos = at.listPos;
  if (at.index > 0) {
    tr.split(at.itemPos, 1);
    // The new list opens one past the split.
    listPos = at.itemPos + 1;
  }
  const list = tr.doc.nodeAt(listPos);
  if (!list) return false;
  const restart = count
    ? { restartAt: restartingAt(level, count.numbering?.levels[level]?.start ?? 1) }
    : { order: 1 };
  dispatch(tr.setNodeMarkup(listPos, undefined, { ...list.attrs, ...restart }).scrollIntoView());
  return true;
};

/**
 * Word's "Continue numbering": a restarted list stops restarting; any other
 * counts on from the nearest list before it, at its own depth, that looks the
 * same, joining its sequence, and the lists after it in its old sequence come
 * along. A list before it that counts on its own is given a sequence both
 * share, starting where it started. A list that counts on in the item it is
 * nested in has nothing to continue.
 */
export const continueNumbering: Command = (state, dispatch) => {
  const at = orderedItemAt(state.selection.$from);
  if (!at) return false;
  const { doc } = state;
  if (restartAtOf(at.list).size > 0) {
    if (dispatch) dispatch(state.tr.setNodeMarkup(at.listPos, undefined, { ...at.list.attrs, restartAt: null }));
    return true;
  }
  const count = listCountAt(doc, at.listPos);
  if (count && listSequenceOf(at.list) === null) return false;
  const look = (listPos: number) => JSON.stringify(listCountAt(doc, listPos)?.numbering ?? null);
  const alike: { node: Node; pos: number }[] = [];
  doc.nodesBetween(0, at.listPos, (node, pos) => {
    const ends = pos + node.nodeSize <= at.listPos;
    if (ends && isOrderedList(node) && doc.resolve(pos).depth === at.depth - 1 && look(pos) === look(at.listPos)) {
      alike.push({ node, pos });
    }
    return true;
  });
  const before = alike.at(-1);
  if (!before) return false;
  const beforeCount = listCountAt(doc, before.pos);
  if (beforeCount && count && beforeCount.sequence === count.sequence) return false;
  if (!dispatch) return true;
  const tr = state.tr;
  const shared = beforeCount?.sequence ?? `list-${crypto.randomUUID()}`;
  const level = beforeCount ? beforeCount.level : ownLevelOf(doc, before.pos);
  if (!beforeCount) {
    const start = listStart(before.node);
    tr.setNodeMarkup(before.pos, undefined, {
      ...before.node.attrs,
      sequence: shared,
      numberingLevel: level,
      restartAt: start === 1 ? null : restartingAt(level, start),
    });
  }
  const numbering = beforeCount?.numbering ?? null;
  tr.setNodeMarkup(at.listPos, undefined, { ...at.list.attrs, sequence: shared, numbering, numberingLevel: level, restartAt: null });
  // The lists after it that counted with it come along, as its numbering's
  // paragraphs do in Word.
  const was = listSequenceOf(at.list);
  if (was !== null) {
    doc.nodesBetween(at.listPos + at.list.nodeSize, doc.content.size, (node, pos) => {
      if (isOrderedList(node) && listSequenceOf(node) === was) tr.setNodeMarkup(pos, undefined, { ...node.attrs, sequence: shared, numbering });
      return true;
    });
  }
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
 * How the numbers of the sequence the caret's list counts in look, set on
 * every list of the sequence in one change, so none keeps the old look. A
 * list that counts on its own is given a sequence of its own.
 */
export function setListNumbering(numbering: ListNumbering): Command {
  return (state, dispatch) => {
    const at = orderedItemAt(state.selection.$from);
    if (!at) return false;
    if (!dispatch) return true;
    const count = listCountAt(state.doc, at.listPos);
    const was = count?.numbering ?? null;
    const next: ListNumbering = {
      levels: numbering.levels.map((level, index) => withoutStaleSource(level, was?.levels[index] ?? null)),
    };
    const tr = state.tr;
    if (!count) {
      tr.setNodeMarkup(at.listPos, undefined, {
        ...at.list.attrs,
        sequence: `list-${crypto.randomUUID()}`,
        numberingLevel: ownLevelOf(state.doc, at.listPos),
        numbering: next,
      });
    } else {
      state.doc.descendants((node, pos) => {
        if (isOrderedList(node) && listSequenceOf(node) === count.sequence) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, numbering: next });
        }
        return true;
      });
    }
    dispatch(tr);
    return true;
  };
}
