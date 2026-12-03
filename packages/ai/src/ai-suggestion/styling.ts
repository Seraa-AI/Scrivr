/**
 * A suggestion keeps its proposed styling in the node's own terms, as a
 * tracked change records it, so a card reads it the way TrackChanges will.
 * Writing it goes through the agent's rule, which takes the agent's terms.
 */

/**
 * Proposed styling in the agent's terms, which `agentBlockMarkup` takes: a
 * paragraph's `level` is 0 there, where the node's own terms have none.
 */
export function agentAttrsOf(proposed: Record<string, unknown>): Record<string, unknown> {
  return "level" in proposed && proposed["level"] === null ? { ...proposed, level: 0 } : proposed;
}
