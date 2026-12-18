/**
 * A suggestion's proposed styling, read back: what to hand the agent rule on
 * Apply, and whether the block can still take it.
 */
import type { Node as PmNode } from "@scrivr/core/pm";
import { AGENT_BLOCK_ATTRS, agentBlockMarkup, attrChanges } from "@scrivr/plugins";

import type { AiAttrsChange } from "./types";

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
 * The block `node` at `pos` can still take its proposed styling: it holds the
 * values the proposal was computed against, and the agent rule would change the
 * block. Staleness and Apply give one answer, so a card never looks live while
 * Accept would write nothing: after the reader turns the block into a code
 * block, say, which takes no heading level, or for a stored proposal that
 * changes nothing.
 */
export function stylingApplies(doc: PmNode, pos: number, node: PmNode, styling: AiAttrsChange): boolean {
  return (
    stylingHolds(node, styling.accepted) &&
    agentBlockMarkup(doc, pos, node, agentAttrsOf(styling.proposed)).kind === "changed"
  );
}

/**
 * The block still has the styling its proposal was computed against. Applying
 * over a value the reader set since would undo their change without asking.
 * Compared as a reviewer compares attrs, a step indent as the length it draws
 * at, so staleness and the proposal agree on what counts as a change. Only the
 * attributes the proposal names count: a change to any other is not one it
 * would undo.
 */
function stylingHolds(node: PmNode, accepted: Record<string, unknown>): boolean {
  return attrChanges(accepted, node.attrs).keys.every((key) => !(key in accepted));
}
