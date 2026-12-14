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
 * test: the narrower range is inner. Records on one range were stacked by a
 * sync, so the later one is inner, and the greater id settles the rest: the
 * answer never depends on the order records are given in.
 */
function isInnerThan(a: TrackedChange, b: TrackedChange): boolean {
  const width = (a.to - a.from) - (b.to - b.from);
  if (width !== 0) return width < 0;
  if (a.dataTracked.createdAt !== b.dataTracked.createdAt) return a.dataTracked.createdAt > b.dataTracked.createdAt;
  return a.id > b.id;
}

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

/** Inserted text: not moved content (`moveId`, `moveNodeId`), drawn as a move, nor an object, which is framed. */
const isInsertedText = (record: TrackedChange) =>
  (record.dataTracked.operation === CHANGE_OPERATION.insert || record.dataTracked.operation === CHANGE_OPERATION.move) &&
  record.type !== "mark-change" &&
  !record.dataTracked.moveNodeId && !record.dataTracked.moveId &&
  !(record.type === "node-change" && record.node.isLeaf);

/**
 * Every pending insertion's tint, innermost first, so the first that covers a
 * letter is the one it is coloured by: the change `changeCovering` names for
 * that letter among insertions. A removal over an added letter is struck
 * apart from its underline, so it has no say here. The painter fills each
 * letter from the first entry and the next can't paint over it.
 */
export function insertionTints(pending: readonly TrackedChange[], view: ReplacementView = "paired"): Tint[] {
  const shownBy = primaries(pending, view);
  return pending
    .filter(isInsertedText)
    .sort((a, b) => (isInnerThan(a, b) ? -1 : isInnerThan(b, a) ? 1 : 0))
    .map((record) => ({ record, change: shownBy.get(record) ?? record }));
}

/**
 * The change the letter at `pos` is coloured by: null where no insertion
 * covers it, or where it is part of a row added or removed, whose box shows
 * it. The painter's rule, read without a canvas; the canvas test holds the
 * painter to it.
 */
export function tintAt(pending: readonly TrackedChange[], pos: number, view: ReplacementView = "paired"): TrackedChange | null {
  const change = insertionTints(pending, view).find(({ record }) => record.from <= pos && record.to >= pos + 1)?.change;
  return change && !isRowAddedOrRemoved(change) ? change : null;
}
