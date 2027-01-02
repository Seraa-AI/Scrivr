import { NodeSelection, Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import type { Mark, MarkType, Node as PmNode } from "prosemirror-model";
import { chainCommands } from "prosemirror-commands";
import { splitListItem } from "prosemirror-schema-list";
import { CARET_MOVE_META, type CaretMove } from "../../SelectionController";
import { COLLAB_SYNC_META } from "./UniqueId";
import { fieldRuns, type FieldSpan } from "./fieldRange";
import { splitBlockInheritAttrs } from "./Paragraph";

/**
 * Where a caret at a field's edge can stand, left to right: in the field that
 * ends there, outside (`null`), in the field that starts there. All are one
 * position in the document; the marks the next typed text takes tell them apart.
 */
type Stop = FieldSpan | null;

const fieldRangeType = (state: EditorState): MarkType | undefined => state.schema.marks["fieldRange"];

const runsAround = (doc: PmNode, pos: number, type: MarkType): FieldSpan[] => {
  const $pos = doc.resolve(pos);
  return $pos.parent.inlineContent ? fieldRuns($pos.parent, $pos.start(), type) : [];
};

/** The stops at a field's edge; empty where no field starts or ends. */
function stopsAt(doc: PmNode, pos: number, type: MarkType): Stop[] {
  const runs = runsAround(doc, pos, type);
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
  const around = runsAround(doc, from, type).filter((run) => run.from <= from && to <= run.to);
  if (!empty) return around[0] ?? null;
  const id = type.isInSet(marksAtCaret(state))?.attrs["nodeId"];
  return around.find((run) => run.id === id) ?? null;
}

const isPrompt = (run: FieldSpan): boolean => run.mark.attrs["placeholder"] === true;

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

/**
 * Left (`-1`) or Right (`1`) across a field's edge: one press steps in or out
 * without passing a letter, as in Word, so a line can go on after the field.
 */
export const stepAcrossFieldEdge =
  (dir: -1 | 1): Command =>
  (state, dispatch) => {
    const type = fieldRangeType(state);
    if (!type || !(state.selection instanceof TextSelection)) return false;
    const field = currentField(state, type);
    if (field && isPrompt(field) && isWhole(state, field)) {
      dispatch?.(standAt(state, dir < 0 ? field.from : field.to, null, type).scrollIntoView());
      return true;
    }
    if (!state.selection.empty) return false;
    const pos = state.selection.from;
    const stops = stopsAt(state.doc, pos, type);
    const here = stops.findIndex((stop) => stop?.id === field?.id);
    const next = stops[here + dir];
    if (here < 0 || next === undefined) return false;
    dispatch?.(standAt(state, pos, next, type).scrollIntoView());
    return true;
  };

/** The position right after the field that holds the caret, or the selected box; null outside one. */
function endOfField(state: EditorState, type: MarkType): number | null {
  const { selection } = state;
  if (selection instanceof NodeSelection) return selection.node.type.name === "field" ? selection.to : null;
  return currentField(state, type)?.to ?? null;
}

/** Step out of a field, from anywhere in it: the caret stands right after it, and what is typed next is plain text. */
export const exitFieldRange: Command = (state, dispatch) => {
  const type = fieldRangeType(state);
  const end = type ? endOfField(state, type) : null;
  if (!type || end === null) return false;
  dispatch?.(standAt(state, end, null, type).scrollIntoView());
  return true;
};

/**
 * Enter leaves a field: the line breaks after it, and the new paragraph is an
 * ordinary one. Before the field's first letter it breaks there, as anywhere.
 */
export const breakAfterField: Command = (state, dispatch) => {
  const type = fieldRangeType(state);
  const end = type ? endOfField(state, type) : null;
  if (!type || end === null) return false;
  const { selection, schema } = state;
  if (selection.empty && currentField(state, type)?.from === selection.from) return false;
  const listItem = schema.nodes["listItem"];
  const split = listItem ? chainCommands(splitListItem(listItem), splitBlockInheritAttrs) : splitBlockInheritAttrs;
  return split(state.apply(standAt(state, end, null, type)), dispatch);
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
    const beside = type && runsAround(doc, $pos.pos, type).find((run) => (side < 0 ? run.to : run.from) === $pos.pos);
    if (!type || !beside || !isPrompt(beside)) return false;
    dispatch?.(standAt(state, $pos.pos, beside, type));
    return true;
  };

/** What an author fills, in reading order: text fields, and the boxes `isFillable` picks. */
function fillableFields(doc: PmNode, type: MarkType, isFillable: (box: PmNode) => boolean): Array<{ from: number; to: number; box: boolean }> {
  const found: Array<{ from: number; to: number; box: boolean }> = [];
  doc.descendants((node, pos) => {
    if (node.inlineContent) for (const { from, to } of fieldRuns(node, pos + 1, type)) found.push({ from, to, box: false });
    if (node.type.name === "field" && isFillable(node)) found.push({ from: pos, to: pos + node.nodeSize, box: true });
    return true;
  });
  return found.sort((a, b) => a.from - b.from);
}

/**
 * Tab (`1`) or Shift-Tab (`-1`) in a field goes to the next or previous one
 * the author fills, selected whole. Tab steps out after the last; Shift-Tab
 * stays on the first. Outside a field Tab keeps its own meaning.
 */
export const goToField =
  (dir: -1 | 1, isFillable: (box: PmNode) => boolean): Command =>
  (state, dispatch) => {
    const type = fieldRangeType(state);
    const end = type ? endOfField(state, type) : null;
    if (!type || end === null) return false;
    const start = state.selection instanceof NodeSelection ? state.selection.from : (currentField(state, type)?.from ?? end);
    const fields = fillableFields(state.doc, type, isFillable);
    const target = dir > 0 ? fields.find((f) => f.from >= end) : fields.findLast((f) => f.to <= start);
    if (!target) return dir > 0 ? exitFieldRange(state, dispatch) : true;
    const { doc, tr } = state;
    const selection = target.box ? NodeSelection.create(doc, target.from) : TextSelection.create(doc, target.from, target.to);
    dispatch?.(tr.setSelection(selection).scrollIntoView());
    return true;
  };

/** The stop a key that moved the caret lands on: the first one it meets, or outside at the end of a line. */
const arrivalStop = (stops: Stop[], move: CaretMove): Stop => {
  switch (move) {
    case "forward":
      return stops[0] ?? null;
    case "backward":
      return stops.at(-1) ?? null;
    case "edge":
      return null;
  }
};

const CARET_MOVES: readonly unknown[] = ["forward", "backward", "edge"] satisfies CaretMove[];
const isCaretMove = (value: unknown): value is CaretMove => CARET_MOVES.includes(value);

/**
 * Keeps the caret on the right side of a field's edge. Left alone it would
 * fall into the field whenever it touched one's end, or a paragraph's first.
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

      const stop = ((): Stop => {
        const move: unknown = transactions.map((tr) => tr.getMeta(CARET_MOVE_META)).find(isCaretMove);
        if (isCaretMove(move)) return arrivalStop(stops, move);
        if (!transactions.some((tr) => tr.docChanged)) return inside;
        const was = oldState.selection.empty ? currentField(oldState, type) : fieldOfSelected(oldState, type);
        if (was) return stops.find((s) => s?.id === was.id) ?? inside;
        // Outside it stays outside, unless the edit was to the field's own text.
        const remote = transactions.some((tr) => tr.getMeta(COLLAB_SYNC_META));
        return inside && !remote && !isUntouched(oldState.doc, inside, type) ? inside : null;
      })();

      if (stop?.id === inside?.id && !(stop && isPrompt(stop))) return null;
      return standAt(newState, pos, stop, type);
    },
  });

/** The field selected text starts in: what replaces it goes where its first letter was. */
function fieldOfSelected({ doc, selection }: EditorState, type: MarkType): FieldSpan | null {
  const { from } = selection;
  return runsAround(doc, from, type).find((run) => run.from <= from && from < run.to) ?? null;
}

/** Whether `field` held just as much text in `before`. */
function isUntouched(before: PmNode, field: FieldSpan, type: MarkType): boolean {
  let untouched = false;
  before.descendants((node, pos) => {
    if (!node.inlineContent) return true;
    untouched ||= fieldRuns(node, pos + 1, type).some((run) => run.id === field.id && run.to - run.from === field.to - field.from);
    return false;
  });
  return untouched;
}
