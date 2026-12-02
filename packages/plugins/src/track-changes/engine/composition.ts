import { EditorState, type Node, type Transaction } from "@scrivr/core/pm";
import { findChanges } from "../findChanges";
import { getBlockInlineTrackedData, markRecords, ownerOf, replaceMarkRecords, sameOwner, type Owner } from "../helpers";
import { mergeTrackedMarks } from "../lib/mergeTrackedMarks";
import type { TrackedAttrs } from "../types";

type TrackedRecord = Partial<TrackedAttrs>;

/** Every record id a document carries, on node attrs or marks. */
function recordIds(doc: Node) {
  const ids = new Set<string>();
  doc.descendants(node => {
    for (const record of [...(getBlockInlineTrackedData(node) ?? []), ...node.marks.flatMap(markRecords)]) {
      if (record.id) ids.add(record.id);
    }
  });
  return ids;
}

/**
 * What encloses `pos`, not counting a node starting there: the innermost
 * pending creation, and the innermost deletion this gesture wrote.
 */
function enclosingActs(doc: Node, pos: number, writtenNow: (record: TrackedRecord) => boolean) {
  const $pos = doc.resolve(pos);
  let creation: TrackedRecord | undefined;
  let deletion: TrackedRecord | undefined;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const records = getBlockInlineTrackedData($pos.node(depth)) ?? [];
    creation ??= records.find(record => record.id && record.operation === "insert" && record.status === "pending");
    deletion ??= records.find(record =>
      record.operation === "delete" && record.status === "pending" && !record.moveNodeId && writtenNow(record));
  }
  return { creation, deletion };
}

/**
 * Links each record the gesture wrote to the acts it is part of, decided at the
 * place it landed: one step can write records in several places — a deletion
 * running out of a new paragraph into the next — and only those inside a
 * creation belong to it.
 *
 * An edit inside a creation folds into it or depends on its existence. A
 * deletion inside a node the same author deleted in this gesture is part of
 * that deletion. A record its writer already folded into a creation it built is
 * left alone.
 *
 * Then merges what it stamped with its neighbours. Typing tries that merge
 * before the stamp, and it fails against a neighbour already stamped: without
 * this, a word typed inside a suggested block is one change per key. Merging
 * renames the records it fuses, so a record something still names is left
 * alone: `namedOutside` holds ids kept outside the document, such as a pending
 * cut's.
 */
export function composeGestureRecords(tr: Transaction, before: Node, namedOutside: Iterable<string> = []): void {
  const existing = recordIds(before);
  const writtenNow = (record: TrackedRecord) => !!record.id && !existing.has(record.id);
  type Acts = ReturnType<typeof enclosingActs>;
  const composed = (record: TrackedRecord, { creation, deletion }: Acts): TrackedRecord => {
    if (!writtenNow(record)) return record;
    let next = record;
    if (deletion?.id && record.operation === "delete" && !record.moveNodeId && sameOwner(deletion, record)) {
      next = { ...next, deletionId: deletion.id };
    }
    // A writer that built a creation has already said which one this belongs to.
    const foldedElsewhere = !!record.creationId && record.creationId !== record.id;
    const id = creation?.creationId ?? creation?.id;
    if (creation && id && !foldedElsewhere) {
      next = sameOwner(creation, record) && !creation.foldingClosed
        ? { ...next, creationId: id }
        : { ...next, dependsOn: [...new Set([...(record.dependsOn ?? []), id])] };
    }
    return next;
  };
  const composeAll = (records: TrackedRecord[], acts: Acts) => {
    const next = records.map(record => composed(record, acts));
    return next.some((record, i) => record !== records[i]) ? next : records;
  };

  const stamped: Array<{ from: number; to: number; owner: Owner }> = [];
  tr.doc.descendants((node, pos) => {
    const records = getBlockInlineTrackedData(node) ?? [];
    const marked = node.marks.filter(mark => markRecords(mark).length);
    if (!records.some(writtenNow) && !marked.some(mark => markRecords(mark).some(writtenNow))) return;
    const acts = enclosingActs(tr.doc, pos, writtenNow);
    if (!acts.creation && !acts.deletion) return;

    const nextRecords = composeAll(records, acts);
    if (!node.isText && nextRecords !== records) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, dataTracked: nextRecords }, node.marks);
    }
    for (const mark of marked) {
      const entries = markRecords(mark);
      const next = composeAll(entries, acts);
      if (next === entries) continue;
      replaceMarkRecords(tr, pos, node, mark, next);
      const writer = next.find(writtenNow);
      if (writer?.authorID) stamped.push({ from: pos, to: pos + node.nodeSize, owner: ownerOf(writer.authorID, writer.operationId) });
    }
  });
  if (!stamped.length) return;
  const named = namedIds(tr.doc, namedOutside);
  const holdsNamedRecord = (node: Node | null) =>
    !!node?.marks.some(mark => markRecords(mark).some(record => !!record.id && named.has(record.id)));
  // Restamping changes marks only, so these positions still hold.
  for (const { from, to, owner } of stamped) {
    for (const pos of [from, to]) {
      const $pos = tr.doc.resolve(pos);
      if (holdsNamedRecord($pos.nodeBefore) || holdsNamedRecord($pos.nodeAfter)) continue;
      mergeTrackedMarks(pos, tr.doc, tr, tr.doc.type.schema, owner);
    }
  }
}

/**
 * The record ids something still names: another record, through `creationId`
 * or `continuesId`, or `namedOutside`. (A `deletionId` names a block's
 * record, which this merge never renames.)
 */
function namedIds(doc: Node, namedOutside: Iterable<string>): Set<string> {
  const ids = new Set(namedOutside);
  doc.descendants(node => {
    for (const record of [...(getBlockInlineTrackedData(node) ?? []), ...node.marks.flatMap(markRecords)]) {
      if (record.creationId && record.creationId !== record.id) ids.add(record.creationId);
      if (record.continuesId) ids.add(record.continuesId);
    }
  });
  return ids;
}

/**
 * Once separate work has depended on a creation, its creator's later edits stop
 * folding into it. Persisted so that reviewing that work does not reopen it.
 */
export function closeDependentCreations(tr: Transaction): void {
  const changes = findChanges(EditorState.create({ doc: tr.doc })).pending;
  const closed = new Set<string>();
  for (const change of changes) {
    for (const id of change.dataTracked.dependsOn ?? []) closed.add(id);
    if (change.type !== "node-change" || change.dataTracked.operation !== "insert") continue;
    if (changes.some(other => other.id !== change.id && other.from >= change.from && other.to <= change.to &&
      !sameOwner(other.dataTracked, change.dataTracked))) closed.add(change.dataTracked.creationId ?? change.id);
  }
  if (!closed.size) return;
  const needsClosing = (record: TrackedRecord) =>
    !record.foldingClosed && closed.has(record.creationId ?? record.id ?? "");
  const close = (record: TrackedRecord): TrackedRecord =>
    needsClosing(record) ? { ...record, foldingClosed: true } : record;
  tr.doc.descendants((node, pos) => {
    const records = getBlockInlineTrackedData(node) ?? [];
    if (!node.isText && records.some(needsClosing)) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, dataTracked: records.map(close) }, node.marks);
    }
    for (const mark of node.marks) {
      const entries = markRecords(mark);
      if (entries.some(needsClosing)) replaceMarkRecords(tr, pos, node, mark, entries.map(close));
    }
  });
}
