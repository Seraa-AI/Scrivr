import { Mark, type Node as PMNode, type Transaction } from "@scrivr/core/pm";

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
        const recordsOf = ({ marks }: PMNode) => marks.filter(({ type }) => type === insertion);
        const own = recordsOf(node);
        let changed = false;
        replay.doc.nodesBetween(at, end, (copy) => {
          if (copy.isInline && !Mark.sameSet(recordsOf(copy), own)) changed = true;
        });
        if (changed) {
          replay.removeMark(at, end, insertion);
          for (const mark of own) replay.addMark(at, end, mark);
        }
      }
      if (whole && !node.isText && "dataTracked" in node.attrs) {
        const copy = replay.doc.nodeAt(at);
        if (copy && copy.attrs["dataTracked"] !== node.attrs["dataTracked"]) {
          replay.setNodeAttribute(at, "dataTracked", node.attrs["dataTracked"]);
        }
      }
    });
  }
}
