import { NodeSelection, Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import type { Mark, MarkType, Node as PmNode } from "prosemirror-model";
import { pastFloats } from "../../layout/AnchoredObjects";
import { CARET_MOVE_META, findWordBoundary, type CaretMove } from "../../SelectionController";
import { COLLAB_SYNC_META } from "./UniqueId";
import { fieldRangeAt, fieldRuns, fieldSpans, fieldsAround, type FieldSpan } from "./fieldRange";
import { splitItemOrBlock } from "./List";

/**
 * Where a caret at a field's edge can stand, left to right: in the field that
 * ends there, outside (`null`), in the field that starts there. All are one
 * position in the document; the marks the next typed text takes tell them apart.
 */
type Stop = FieldSpan | null;

const fieldRangeType = (state: EditorState): MarkType | undefined => state.schema.marks["fieldRange"];

/** The stops at a field's edge; empty where no field starts or ends. */
function stopsAt(doc: PmNode, pos: number, type: MarkType): Stop[] {
  const runs = fieldsAround(doc, pos, type);
  const ending = runs.find((run) => run.to === pos);
  const starting = runs.find((run) => run.from === pos);
  if (!ending && !starting) return [];
  return [...(ending ? [ending] : []), null, ...(starting ? [starting] : [])];
}

const marksAtCaret = (state: EditorState): readonly Mark[] => state.storedMarks ?? state.selection.$from.marks();

/** The text field the caret or the selected text is in. */
export function currentField(state: EditorState, type: MarkType): FieldSpan | null {
  const { selection, doc } = state;
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) return null;
  const { from, to, empty } = selection;
  const around = fieldsAround(doc, from, type).filter((run) => run.from <= from && to <= run.to);
  if (!empty) return around[0] ?? null;
  const mark = type.isInSet(marksAtCaret(state));
  return (mark && around.find((run) => run.id === (mark.attrs["nodeId"] ?? ""))) ?? null;
}

/** Whether a field shows its prompt, to be taken whole; one struck out reads as the text it was. */
const isPrompt = (run: FieldSpan): boolean => run.mark.attrs["placeholder"] === true && !run.struck;

const isWhole = ({ selection }: EditorState, run: FieldSpan): boolean =>
  !selection.empty && selection.from === run.from && selection.to === run.to;

/** Put the caret at `pos` on `stop`'s side of the edge; a prompt is taken whole, as Word takes it. */
function standAt(state: EditorState, pos: number, stop: Stop, type: MarkType): Transaction {
  const { tr, doc } = state;
  if (stop && isPrompt(stop)) return tr.setSelection(TextSelection.create(doc, stop.from, stop.to));
  const staying = state.selection.empty && state.selection.from === pos;
  if (!staying) tr.setSelection(TextSelection.create(doc, pos));
  const $pos = doc.resolve(pos);
  // At a field's first letter, typing takes that letter's formatting.
  if (stop?.from === pos && $pos.nodeAfter) return tr.setStoredMarks($pos.nodeAfter.marks);
  const marks = staying ? marksAtCaret(state) : $pos.marks();
  return tr.setStoredMarks(stop ? stop.mark.addToSet(marks) : type.removeFromSet(marks));
}

/** Left (`-1`) or Right (`1`) from a prompt taken whole: the caret stands beside the field. */
export const leavePrompt =
  (dir: -1 | 1): Command =>
  (state, dispatch) => {
    const type = fieldRangeType(state);
    const field = type ? currentField(state, type) : null;
    if (!type || !field || !isPrompt(field) || !isWhole(state, field)) return false;
    dispatch?.(standAt(state, dir < 0 ? field.from : field.to, null, type).scrollIntoView());
    return true;
  };

/**
 * Left (`-1`) or Right (`1`) across a field's edge: one press steps in or out
 * without passing a letter, as in Word, so a line can go on after the field.
 */
export const stepAcrossFieldEdge =
  (dir: -1 | 1): Command =>
  (state, dispatch) => {
    const type = fieldRangeType(state);
    const { selection, doc } = state;
    if (!type || !(selection instanceof TextSelection) || !selection.empty) return false;
    const field = currentField(state, type);
    // A float takes no stop of its own, so the edge past one is met here too.
    for (const pos of new Set([selection.from, pastFloats(doc, selection.from, dir)])) {
      const stops = stopsAt(doc, pos, type);
      const here = stops.findIndex((stop) => stop?.id === field?.id);
      const next = stops[here + dir];
      if (here < 0 || next === undefined) continue;
      dispatch?.(standAt(state, pos, next, type).scrollIntoView());
      return true;
    }
    return false;
  };

/** The field the caret is in, or the selected box; null outside one. */
function fieldAtSelection(state: EditorState, type: MarkType): { from: number; to: number } | null {
  const { selection } = state;
  if (selection instanceof NodeSelection) return selection.node.type.name === "field" ? selection : null;
  return currentField(state, type);
}

/** Step out of a field, from anywhere in it: the caret stands right after it, and what is typed next is plain text. */
export const exitFieldRange: Command = (state, dispatch) => {
  const type = fieldRangeType(state);
  const field = type ? fieldAtSelection(state, type) : null;
  if (!type || !field) return false;
  dispatch?.(standAt(state, field.to, null, type).scrollIntoView());
  return true;
};

/**
 * Enter leaves a field: the line breaks after it, and the new paragraph is an
 * ordinary one. Before the field's first letter it breaks there, as anywhere.
 */
export const breakAfterField: Command = (state, dispatch) => {
  const type = fieldRangeType(state);
  if (!type) return false;
  const { selection } = state;
  const split = splitItemOrBlock(state.schema);
  const field = fieldAtSelection(state, type);
  if (field) {
    if (selection.empty && field.from === selection.from) return false;
    return split(state.apply(standAt(state, field.to, null, type)), dispatch);
  }
  // Text selected from inside a field to beyond it is replaced by the break.
  if (selection.empty || !type.isInSet(selection.$from.marks())) return false;
  return split(
    state,
    dispatch && ((tr) => dispatch(tr.setStoredMarks(type.removeFromSet(tr.storedMarks ?? tr.selection.$from.marks())))),
  );
};

/** Backspace or Delete on an empty field, its prompt selected, removes the field. */
export const removeEmptyField: Command = (state, dispatch) => {
  const type = fieldRangeType(state);
  const field = type ? currentField(state, type) : null;
  if (!field || !isPrompt(field) || !isWhole(state, field)) return false;
  dispatch?.(state.tr.delete(field.from, field.to).scrollIntoView());
  return true;
};

/**
 * Backspace (`-1`) or Delete (`1`) beside a box or an empty field selects it
 * first, as Word does a content control; the next press removes it. A signer's
 * box is never lost to one keystroke meant for the letter beside it.
 */
export const selectFieldBeside =
  (side: -1 | 1): Command =>
  (state, dispatch) => {
    const { selection, doc, tr } = state;
    if (!selection.empty) return false;
    const $pos = selection.$from;
    const node = side < 0 ? $pos.nodeBefore : $pos.nodeAfter;
    if (node?.type.name === "field") {
      dispatch?.(tr.setSelection(NodeSelection.create(doc, side < 0 ? $pos.pos - node.nodeSize : $pos.pos)));
      return true;
    }
    const type = fieldRangeType(state);
    const beside = type && fieldsAround(doc, $pos.pos, type).find((run) => (side < 0 ? run.to : run.from) === $pos.pos);
    if (!type || !beside || !isPrompt(beside)) return false;
    dispatch?.(standAt(state, $pos.pos, beside, type));
    return true;
  };

/**
 * Option+Backspace (`-1`) or Option+Delete (`1`) stops at a box or an empty
 * field the word would reach past, leaving it for the next press to select.
 */
export const deleteWordUpToField =
  (side: -1 | 1): Command =>
  (state, dispatch) => {
    const type = fieldRangeType(state);
    const { selection, doc } = state;
    if (!type || !(selection instanceof TextSelection) || !selection.empty) return false;
    const pos = pastFloats(doc, selection.from, side);
    const reach = findWordBoundary(doc, pos, side);
    const edges = fieldsAround(doc, pos, type)
      .filter(isPrompt)
      .map((run) => (side < 0 ? run.to : run.from));
    doc.nodesBetween(Math.min(pos, reach), Math.max(pos, reach), (node, at) => {
      if (node.type.name === "field") edges.push(side < 0 ? at + node.nodeSize : at);
    });
    const met = edges.filter((edge) => (side < 0 ? edge > reach && edge <= pos : edge < reach && edge >= pos));
    if (met.length === 0) return false;
    const edge = side < 0 ? Math.max(...met) : Math.min(...met);
    if (edge === pos) return selectFieldBeside(side)(state.apply(state.tr.setSelection(TextSelection.create(doc, pos))), dispatch);
    dispatch?.(state.tr.delete(Math.min(edge, pos), Math.max(edge, pos)).scrollIntoView());
    return true;
  };

/** What an author fills, in reading order: text fields, and the boxes `isFillable` picks. */
function fillableFields(doc: PmNode, type: MarkType, isFillable: (box: PmNode) => boolean): Array<{ from: number; to: number; box: boolean }> {
  const found: Array<{ from: number; to: number; box: boolean }> = [];
  doc.descendants((node, pos) => {
    if (node.inlineContent) {
      for (const { from, to, struck } of fieldRuns(node, pos + 1, type)) if (!struck) found.push({ from, to, box: false });
    }
    if (node.type.name === "field" && isFillable(node)) found.push({ from: pos, to: pos + node.nodeSize, box: true });
    return true;
  });
  return found.sort((a, b) => a.from - b.from);
}

/** The cell around `pos`, whose own Tab goes on to the next, or null. */
function cellAround(doc: PmNode, pos: number): { from: number; to: number } | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.spec.isolating) return { from: $pos.start(depth), to: $pos.end(depth) };
  }
  return null;
}

/**
 * Tab (`1`) or Shift-Tab (`-1`) in a field goes to the next or previous one
 * the author fills, selected whole. Tab steps out after the last. In a table
 * cell only the cell's own fields count, and past them the table has the key.
 */
export const goToField =
  (dir: -1 | 1, isFillable: (box: PmNode) => boolean): Command =>
  (state, dispatch) => {
    const type = fieldRangeType(state);
    const field = type ? fieldAtSelection(state, type) : null;
    if (!type || !field) return false;
    const { doc, tr } = state;
    const cell = cellAround(doc, field.from);
    const fields = fillableFields(doc, type, isFillable).filter((f) => !cell || (f.from >= cell.from && f.to <= cell.to));
    const target = dir > 0 ? fields.find((f) => f.from >= field.to) : fields.findLast((f) => f.to <= field.from);
    if (!target) return dir > 0 && !cell && exitFieldRange(state, dispatch);
    const selection = target.box ? NodeSelection.create(doc, target.from) : TextSelection.create(doc, target.from, target.to);
    dispatch?.(tr.setSelection(selection).scrollIntoView());
    return true;
  };

/** The stop a key that moved the caret lands on: the first it meets, or outside at the end of a line or the document. */
const arrivalStop = (stops: Stop[], move: CaretMove): Stop => {
  switch (move) {
    case "forward":
      return stops[0] ?? null;
    case "backward":
      return stops.at(-1) ?? null;
    case "lineOrDocEnd":
      return null;
  }
};

const CARET_MOVES: Record<CaretMove, true> = { forward: true, backward: true, lineOrDocEnd: true };
const isCaretMove = (value: unknown): value is CaretMove => typeof value === "string" && Object.hasOwn(CARET_MOVES, value);

/** The stop the caret belongs at after `transactions` left it at a field's edge, `inside` a field or not. */
function stopAfter(transactions: readonly Transaction[], oldState: EditorState, newState: EditorState, stops: Stop[], type: MarkType): Stop {
  const inside = currentField(newState, type);
  const move = transactions.map((tr): unknown => tr.getMeta(CARET_MOVE_META)).find(isCaretMove);
  if (move) return arrivalStop(stops, move);
  if (!transactions.some((tr) => tr.docChanged)) return inside;

  const { selection, doc } = oldState;
  const was = selection.empty ? currentField(oldState, type) : fieldRangeAt(doc, selection.from, type);
  // A field without an id gets one with the edit, so it is not known by it.
  if (was) return stops.find((stop) => stop?.id === was.id) ?? (was.id === "" ? inside : null);
  // Outside it stays outside, unless the edit was to the field's own text.
  const remote = transactions.some((tr) => tr.getMeta(COLLAB_SYNC_META));
  return inside && !remote && !hadSameText(doc, inside, newState.doc, type) ? inside : null;
}

/** Whether `field` read the same in `before` as it does in `after`. */
const hadSameText = (before: PmNode, field: FieldSpan, after: PmNode, type: MarkType): boolean =>
  (fieldSpans(before, type).get(field.id) ?? []).some(
    (run) => before.textBetween(run.from, run.to) === after.textBetween(field.from, field.to),
  );

/**
 * Keeps the caret on the right side of a field's edge. Left alone it takes the
 * field's mark at the field's end, and at its start when it opens a paragraph.
 */
export const fieldCaretPlugin = (type: MarkType): Plugin =>
  new Plugin({
    key: new PluginKey("fieldCaret"),
    appendTransaction(transactions, oldState, newState) {
      const { selection, doc, storedMarks } = newState;
      if (!(selection instanceof TextSelection) || !selection.empty || storedMarks) return null;
      const pos = selection.from;
      const inside = currentField(newState, type);
      // A prompt is taken whole, as Word selects it on click.
      if (inside && isPrompt(inside) && pos > inside.from && pos < inside.to) return standAt(newState, pos, inside, type);
      const stops = stopsAt(doc, pos, type);
      if (stops.length === 0) return null;
      const stop = stopAfter(transactions, oldState, newState, stops, type);
      if (stop?.id === inside?.id && !(stop && isPrompt(stop))) return null;
      return standAt(newState, pos, stop, type);
    },
  });
