import { Mark, type Node as PMNode, type Transaction } from "@scrivr/core/pm";

import { getBlockInlineTrackedData } from "../helpers";
import { CHANGE_OPERATION, type TrackedAttrs } from "../types";
import { landing, type RoundReplay } from "./replayBridge";
import { untrackedWriting } from "./roundText";

/**
 * Takes the reader's insertion records off what an edit tracking doesn't
 * record wrote inside the reader's text in the same round. The replay writes
 * the reader's text back with that writing in it and records it whole; here
 * the writing gets back the insertion records it came with, if any. `roundDoc`
 * is the document the round ended in, `replay` the round fully replayed.
 */
export function keepUntrackedWriting(round: RoundReplay, roundDoc: PMNode, replay: Transaction): void {
  const spans = untrackedWriting(round.dispatched, round.recorded);
  if (spans.length === 0) return;
  const insertion = roundDoc.type.schema.marks["trackedInsert"];
  // Only marks and attributes change from here on, so no position moves.
  const landed = landing(round, round.dispatched.length - 1, replay);
  for (const span of spans) {
    roundDoc.nodesBetween(span.from, span.to, (node, pos) => {
      const from = Math.max(pos, span.from);
      const to = Math.min(pos + node.nodeSize, span.to);
      const whole = from === pos && to === pos + node.nodeSize;
      const at = landed.map(from, 1);
      if (node.isInline && insertion) {
        const end = landed.map(to, -1);
        const marksOf = ({ marks }: PMNode) => marks.filter(({ type }) => type === insertion);
        const own = marksOf(node);
        let changed = false;
        replay.doc.nodesBetween(at, end, (copy) => {
          if (copy.isInline && !Mark.sameSet(marksOf(copy), own)) changed = true;
        });
        if (changed) {
          replay.removeMark(at, end, insertion);
          for (const mark of own) replay.addMark(at, end, mark);
        }
      }
      // A block this writing broke in two is the reader's only when its first half is.
      const itsOwn = from === pos && (whole || insertionsOf(replay.doc.resolve(at).nodeBefore).length === 0);
      const copy = itsOwn && !node.isText && "dataTracked" in node.attrs ? replay.doc.nodeAt(at) : null;
      const own = insertionsOf(node);
      if (copy && !sameRecords(insertionsOf(copy), own)) {
        const records = [...own, ...recordsOn(copy).filter((record) => !isInsertion(record))];
        replay.setNodeAttribute(at, "dataTracked", records.length > 0 ? records : null);
      }
    });
  }
}

type NodeRecord = Partial<TrackedAttrs>;

const recordsOn = (block: PMNode | null): NodeRecord[] => (block && getBlockInlineTrackedData(block)) ?? [];
const isInsertion = ({ operation }: NodeRecord) => operation === CHANGE_OPERATION.insert;
const insertionsOf = (block: PMNode | null) => recordsOn(block).filter(isInsertion);
const sameRecords = (a: readonly NodeRecord[], b: readonly NodeRecord[]) =>
  a.length === b.length && a.every(({ id }, i) => id === b[i]?.id);
