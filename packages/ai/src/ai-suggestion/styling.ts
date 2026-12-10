/**
 * A suggestion's proposed styling, read back: what to hand the agent rule on
 * Apply, and whether the block still holds what the proposal was made against.
 */
import type { Node as PmNode } from "@scrivr/core/pm";
import { changedAttrKeys, pickAgentAttrs, withStepIndentFolded } from "@scrivr/plugins";

/**
 * Proposed styling in the agent's terms, which `agentBlockMarkup` takes. A
 * suggestion stores every attribute the change touches in the node's own
 * terms, as a tracked change records it, so a card reads it the way
 * TrackChanges will: a paragraph's `level` is `null` there and 0 for the
 * agent, and an attribute only the old type has (a paragraph's `hiddenMark`)
 * goes with the type, not by the agent's hand.
 */
export function agentAttrsOf(proposed: Record<string, unknown>): Record<string, unknown> {
  const level = proposed["level"] === null ? 0 : proposed["level"];
  return { ...pickAgentAttrs(proposed), ...(level === undefined ? {} : { level }) };
}

/**
 * The block still has the styling its proposal was computed against. Applying
 * over a value the reader set since would undo their change without asking.
 * Compared as a reviewer compares attrs, a step indent as the length it draws
 * at, so staleness and the proposal agree on what counts as a change.
 */
export function stylingHolds(node: PmNode, accepted: Record<string, unknown>): boolean {
  const drawn = withStepIndentFolded(node.attrs);
  const live = Object.fromEntries(Object.keys(accepted).map((key) => [key, drawn[key]]));
  return changedAttrKeys(accepted, live).length === 0;
}
