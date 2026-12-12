/**
 * A suggestion's proposed styling, read back: what to hand the agent rule on
 * Apply, and whether the block still holds what the proposal was made against.
 */
import type { Node as PmNode } from "@scrivr/core/pm";
import { AGENT_BLOCK_ATTRS, changedAttrKeys, withStepIndentFolded } from "@scrivr/plugins";

/**
 * Proposed styling in the agent's terms, which `agentBlockMarkup` takes: a
 * paragraph's `level` is `null` in the node and 0 for the agent. Only agent
 * keys pass, so an attr that goes with a type change (a paragraph's
 * `hiddenMark`) is not proposed again. Their values pass unchecked: the rule
 * refuses a bad one, where dropping it would read as "already so".
 */
export function agentAttrsOf(proposed: Record<string, unknown>): Record<string, unknown> {
  const level = proposed["level"] === null ? 0 : proposed["level"];
  const styling = Object.entries(proposed).filter(([key]) => AGENT_BLOCK_ATTRS.includes(key));
  return { ...Object.fromEntries(styling), ...(level === undefined ? {} : { level }) };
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
