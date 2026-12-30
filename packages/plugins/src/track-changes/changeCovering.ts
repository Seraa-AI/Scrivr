import { changeActs } from "./reviewPlan";
import { CHANGE_OPERATION } from "./types";
import type { ReplacementView, TrackedChange } from "./types";

/** A suggestion held under another change: the holder is on the text, and shows it. */
export const isHeld = (change: TrackedChange) => change.type === "mark-change" && change.within !== undefined;

/** A table row someone added or removed, marked as a row rather than as loose words in its cells. */
export const isRowAddedOrRemoved = (change: TrackedChange) =>
  change.type === "node-change" && change.node.type.name === "tableRow" &&
  (change.dataTracked.operation === CHANGE_OPERATION.insert || change.dataTracked.operation === CHANGE_OPERATION.delete);

/**
 * Is `a` the inner of the two? An order on every record, not a containment
 * test: the narrower range is inner. On one range, a formatting change yields
 * to the text it formats, so the text keeps its card. Otherwise records on one
 * range were stacked by a sync, so the later one is inner, and the greater id
 * settles the rest: the answer never depends on the order records are given in.
 *
 * "Later" is the `createdAt` the record holds now. A record without one,
 * which a stored document can carry, counts as 0, the oldest;
 * `fixInconsistentChanges` stamps one on it at the next edit, and from then
 * on that is its time.
 */
function isInnerThan(a: TrackedChange, b: TrackedChange): boolean {
  const width = (a.to - a.from) - (b.to - b.from);
  if (width !== 0) return width < 0;
  const formatting = Number(a.type === "mark-change") - Number(b.type === "mark-change");
  if (formatting !== 0) return formatting < 0;
  const age = createdAtOf(a) - createdAtOf(b);
  if (age !== 0) return age > 0;
  return a.id > b.id;
}

/** When a record was made, 0 for one a stored document holds without a time, though its type says it has one. */
export function createdAtOf({ dataTracked }: TrackedChange): number {
  const createdAt: unknown = dataTracked.createdAt;
  return typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : 0;
}

/** `items`, innermost record first, by `isInnerThan`. */
export const innermostFirst = <T,>(items: readonly T[], recordOf: (item: T) => TrackedChange): T[] =>
  [...items].sort((a, b) => (isInnerThan(recordOf(a), recordOf(b)) ? -1 : isInnerThan(recordOf(b), recordOf(a)) ? 1 : 0));

/** The change an act is shown by, for each of its records. */
function primaries(records: readonly TrackedChange[], view: ReplacementView): Map<TrackedChange, TrackedChange> {
  const byRecord = new Map<TrackedChange, TrackedChange>();
  for (const act of changeActs(records, view)) for (const record of act.records) byRecord.set(record, act.primary);
  return byRecord;
}

/**
 * The change that covers `from`–`to`: the act owning the innermost record
 * there, shown by its primary. Inside a row someone added, that is the row,
 * whose words are part of adding it; an edit someone else made inside the
 * row is its own act and is itself.
 */
export function changeCovering(
  records: readonly TrackedChange[],
  from: number,
  to: number,
  view: ReplacementView = "paired",
): TrackedChange | undefined {
  let innermost: TrackedChange | undefined;
  for (const record of records) {
    if (record.from > from || record.to < to || isHeld(record)) continue;
    if (!innermost || isInnerThan(record, innermost)) innermost = record;
  }
  if (!innermost) return undefined;
  return primaries(records, view).get(innermost) ?? innermost;
}

/** An insertion record and the change its letters are coloured by. */
export interface Tint {
  record: TrackedChange;
  change: TrackedChange;
}

/**
 * Inserted content, leaves included, but not moved content (`moveId`,
 * `moveNodeId`), which is drawn as a move. The painter skips a leaf's tint
 * where it frames the leaf instead; a line break has no frame, so it keeps it.
 */
const isInsertion = (record: TrackedChange) =>
  (record.dataTracked.operation === CHANGE_OPERATION.insert || record.dataTracked.operation === CHANGE_OPERATION.move) &&
  record.type !== "mark-change" &&
  !record.dataTracked.moveNodeId && !record.dataTracked.moveId;

/**
 * Every pending insertion's tint, innermost first, so the first that covers a
 * letter is the one it is coloured by: the change `changeCovering` names for
 * that letter among insertions. A removal over an added letter is struck
 * apart from its underline, so it has no say here. The painter fills each
 * letter from the first entry and the next can't paint over it.
 */
export function insertionTints(pending: readonly TrackedChange[], view: ReplacementView = "paired"): Tint[] {
  const shownBy = primaries(pending, view);
  return innermostFirst(pending.filter(isInsertion), (record) => record)
    .map((record) => ({ record, change: shownBy.get(record) ?? record }));
}
