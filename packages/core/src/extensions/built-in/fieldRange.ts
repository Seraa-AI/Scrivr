import { Plugin, PluginKey, type Command, type Transaction } from "prosemirror-state";
import type { Mark, MarkType, Node as PmNode } from "prosemirror-model";
import { Mapping } from "prosemirror-transform";
import { isHistoryTransaction } from "prosemirror-history";
import { COLLAB_SYNC_META, NORMALIZATION_META } from "./UniqueId";
import { fieldRoleColor } from "./fieldKinds";
import type { MarkDecorator } from "../types";
import type { PdfMarkHandler } from "../../exports/pdf";

/** What an author fills in as text: free text, or a date written as text. */
export type FieldRangeKind = "text" | "date";

export interface InsertFieldRangeOptions {
  kind: FieldRangeKind;
  /** Shown until the author types — Word's placeholder text. */
  prompt: string;
}

/** One field's text, as it lies in the document. */
export interface FieldSpan {
  id: string;
  from: number;
  to: number;
  mark: Mark;
  /** All of it is a deletion a reviewer has yet to decide. */
  struck: boolean;
  /** All of it is an addition a reviewer has yet to decide. */
  added: boolean;
}

/** A field's id, or `""` for one just pasted or loaded without: the next edit to touch it gives it one. */
export const idOf = (mark: Mark): string => {
  const id = mark.attrs["nodeId"];
  return typeof id === "string" ? id : "";
};

const carries = (node: PmNode, markName: string): boolean => node.marks.some((mark) => mark.type.name === markName);

/** Whether a reviewer has yet to decide the deletion of this text or box. */
export const isStruck = (node: PmNode): boolean =>
  carries(node, "trackedDelete") ||
  [node.attrs["dataTracked"]].flat().some(
    (record: unknown) =>
      typeof record === "object" && record !== null &&
      "operation" in record && record.operation === "delete" &&
      "status" in record && record.status === "pending",
  );

/** The fields' contiguous runs of inline content in one textblock whose content starts at `start`, in order. */
export function fieldRuns(block: PmNode, start: number, type: MarkType): FieldSpan[] {
  const runs: FieldSpan[] = [];
  block.forEach((child, offset) => {
    const mark = type.isInSet(child.marks);
    if (!mark) return;
    const id = idOf(mark);
    const from = start + offset;
    const struck = isStruck(child);
    const added = carries(child, "trackedInsert");
    const last = runs.at(-1);
    // Without an id, the same mark is what makes two pieces one field.
    if (last?.id === id && last.to === from && (id !== "" || last.mark.eq(mark))) {
      last.to = from + child.nodeSize;
      last.struck &&= struck;
      last.added &&= added;
    } else runs.push({ id, from, to: from + child.nodeSize, mark, struck, added });
  });
  return runs;
}

/**
 * Each field's contiguous runs of inline content — text and the line breaks
 * inside it — by id. Two runs under one id are a copy; under `""` they are
 * fields still without one.
 */
export function fieldSpans(doc: PmNode, type: MarkType): Map<string, FieldSpan[]> {
  const spans = new Map<string, FieldSpan[]>();
  doc.descendants((node, pos) => {
    if (!node.inlineContent) return true;
    for (const run of fieldRuns(node, pos + 1, type)) spans.set(run.id, [...(spans.get(run.id) ?? []), run]);
    return false;
  });
  return spans;
}

/** The fields in the textblock at `pos`. */
export function fieldsAround(doc: PmNode, pos: number, type: MarkType): FieldSpan[] {
  const $pos = doc.resolve(pos);
  return $pos.parent.inlineContent ? fieldRuns($pos.parent, $pos.start(), type) : [];
}

/** The run of one field's text the character at `pos` is in, or null when it is in none. */
export const fieldRangeAt = (doc: PmNode, pos: number, type: MarkType): FieldSpan | null =>
  fieldsAround(doc, pos, type).find((run) => pos >= run.from && pos < run.to) ?? null;

/** Whether any step touched text carrying a field, before or after. */
function touchesField(transactions: readonly Transaction[], type: MarkType): boolean {
  return transactions.some((tr) =>
    tr.steps.some((step, i) => {
      const before = tr.docs[i]!;
      const after = i + 1 < tr.docs.length ? tr.docs[i + 1]! : tr.doc;
      let touched = false;
      step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
        const clamp = (doc: PmNode, pos: number) => Math.max(0, Math.min(doc.content.size, pos));
        touched ||=
          before.rangeHasMark(clamp(before, oldStart - 1), clamp(before, oldEnd + 1), type) ||
          after.rangeHasMark(clamp(after, newStart - 1), clamp(after, newEnd + 1), type);
      });
      return touched;
    }),
  );
}

/**
 * A field whose value was edited away entirely — and nothing around it — gets
 * its placeholder back. Deleting the placeholder itself removes the field.
 */
function restorePlaceholders(
  tr: Transaction,
  before: Map<string, FieldSpan[]>,
  after: Map<string, FieldSpan[]>,
  mapping: Mapping,
  reviewed: boolean,
  type: MarkType,
): void {
  for (const [id, runs] of before) {
    if (id === "" || after.has(id)) continue;
    const { from, to, mark, struck } = runs[0]!;
    if (mark.attrs["placeholder"] === true) continue;
    const start = mapping.mapResult(from, -1);
    const end = mapping.mapResult(to, 1);
    if (start.deletedBefore || end.deletedAfter) continue;
    const prompt = String(mark.attrs["prompt"]);
    const at = tr.mapping.map(start.pos);
    tr.insertText(prompt, at, at);
    tr.addMark(at, at + prompt.length, type.create({ ...mark.attrs, placeholder: true }));
    // A reviewer accepted the loss of the value, so its prompt is not proposed anew.
    if (reviewed && struck) tr.setMeta(NORMALIZATION_META, true);
  }
}

/**
 * Keeps a field coherent through edits, as Word keeps a content control:
 * typed-over placeholder text becomes the value, emptied text becomes the
 * placeholder again, and a copy is a new field with an id of its own.
 */
function normalizeFields(
  transactions: readonly Transaction[],
  oldDoc: PmNode,
  newDoc: PmNode,
  type: MarkType,
  newTr: () => Transaction,
): Transaction | null {
  if (!touchesField(transactions, type)) return null;
  const mapping = new Mapping();
  for (const t of transactions) mapping.appendMapping(t.mapping);
  const before = fieldSpans(oldDoc, type);
  const after = fieldSpans(newDoc, type);
  const tr = newTr();
  const edited: Array<{ origin: FieldSpan; run: FieldSpan }> = [];

  for (const [id, runs] of after) {
    // The run holding the original's first character keeps the id.
    const origin = id === "" ? undefined : before.get(id)?.[0];
    const home = origin ? mapping.map(origin.from, -1) : runs[0]!.from;
    const keeper = runs.find((r) => r.from <= home && home < r.to) ?? runs[0]!;
    for (const run of runs) {
      const placeholder =
        run.mark.attrs["placeholder"] === true && newDoc.textBetween(run.from, run.to) === run.mark.attrs["prompt"];
      const nodeId = run === keeper && id !== "" ? id : (idOfReplacement(run, after) ?? crypto.randomUUID());
      if (nodeId === id && placeholder === run.mark.attrs["placeholder"]) continue;
      tr.addMark(run.from, run.to, type.create({ ...run.mark.attrs, nodeId, placeholder }));
    }
    if (origin?.mark.attrs["placeholder"] === true && runs.length === 1) {
      edited.push({ origin, run: keeper });
    }
  }
  // Marks first: they move nothing, so every run is still where it was found.
  for (const { origin, run } of edited) replacePlaceholder(tr, origin, run, mapping, type);
  const authored = transactions.some((t) => t.docChanged && !t.getMeta(NORMALIZATION_META));
  const first = transactions[0]!;
  const root: Transaction = first.getMeta("appendedTransaction") ?? first;
  // A review changes the document only through what it appends. Upkeep after an
  // author's edit empties no field: the edit itself was answered already.
  const reviewed = !authored && !root.docChanged;
  if (authored || reviewed) restorePlaceholders(tr, before, after, mapping, reviewed, type);
  return tr.docChanged ? tr : null;
}

/**
 * The id a struck value without one shares: that of the value suggested in its
 * place, right beside it. The two are one field until a reviewer decides.
 */
function idOfReplacement(run: FieldSpan, spans: Map<string, FieldSpan[]>): string | undefined {
  if (run.id !== "" || !run.struck) return undefined;
  const { kind, prompt } = run.mark.attrs;
  return [...spans.values()].flat().find(
    ({ id, from, to, mark, added }) =>
      added && id !== "" && (to === run.from || from === run.to) && mark.attrs["kind"] === kind && mark.attrs["prompt"] === prompt,
  )?.id;
}

/**
 * An edit to a placeholder replaces all of it, as in Word: what was typed
 * becomes the value, and deleting only part of it leaves the prompt.
 */
function replacePlaceholder(tr: Transaction, origin: FieldSpan, run: FieldSpan, mapping: Mapping, type: MarkType): void {
  // Where each character of the prompt the edit left standing now is.
  const kept: number[] = [];
  for (let pos = origin.from; pos < origin.to; pos++) {
    const result = mapping.mapResult(pos, 1);
    if (!result.deletedAfter) kept.push(result.pos);
  }
  const typedNothing = kept.length === run.to - run.from;
  if (typedNothing && kept.length === origin.to - origin.from) return;
  if (typedNothing) {
    const prompt = String(run.mark.attrs["prompt"]);
    const from = tr.mapping.map(run.from);
    tr.insertText(prompt, from, tr.mapping.map(run.to));
    tr.addMark(from, from + prompt.length, type.create({ ...run.mark.attrs, placeholder: true }));
    return;
  }
  for (const pos of kept.reverse()) tr.delete(tr.mapping.map(pos), tr.mapping.map(pos + 1));
}

export const fieldRangePluginKey = new PluginKey("fieldRange");

export function fieldRangePlugin(type: MarkType): Plugin {
  return new Plugin({
    key: fieldRangePluginKey,
    appendTransaction(transactions, oldState, newState) {
      // A collaborator's edit was normalized by its author already.
      if (transactions.some((t) => t.getMeta(COLLAB_SYNC_META))) return null;
      if (!transactions.some((t) => t.docChanged)) return null;
      // Undo and redo bring back a document that was coherent already.
      if (transactions.some(isHistoryTransaction)) return null;
      return normalizeFields(transactions, oldState.doc, newState.doc, type, () => newState.tr);
    },
  });
}

/** Insert a placeholder at the caret, or turn the selected text into a filled field. */
export function insertFieldRange({ kind, prompt }: InsertFieldRangeOptions): Command {
  return (state, dispatch) => {
    const type = state.schema.marks["fieldRange"];
    if (!type || prompt.length === 0) return false;
    const { from, to, empty } = state.selection;
    if (!state.selection.$from.sameParent(state.selection.$to)) return false;
    if (!dispatch) return true;
    const mark = (placeholder: boolean) =>
      type.create({ nodeId: crypto.randomUUID(), kind, prompt, placeholder });
    const tr = state.tr;
    if (empty) {
      tr.insertText(prompt, from, to).addMark(from, from + prompt.length, mark(true));
    } else {
      tr.addMark(from, to, mark(false));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/**
 * A prompt still showing is a blank, drawn in quiet ink like every field: its
 * text faint (a colour the author chose still wins), over a dotted rule in the
 * colour of a field the author fills. Filled, the text is the document's own.
 */
export const fieldRangeDecorator: MarkDecorator = {
  decorateDefaultFill(rect, theme) {
    return rect.markAttrs["placeholder"] === true ? theme.imagePlaceholderText : undefined;
  },
  decoratePost(ctx, rect) {
    if (rect.markAttrs["placeholder"] !== true) return;
    ctx.save();
    ctx.strokeStyle = fieldRoleColor(null);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(rect.x, rect.y + 2);
    ctx.lineTo(rect.x + rect.width, rect.y + 2);
    ctx.stroke();
    ctx.restore();
  },
};

export const fieldRangePdf: PdfMarkHandler = (mark, ctx) =>
  mark.attrs["placeholder"] === true
    ? { defaultColor: ctx.theme.imagePlaceholderText, underline: true, underlineColor: fieldRoleColor(null) }
    : {};
