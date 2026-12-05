/**
 * Proposed styling in the agent's terms, which `agentBlockMarkup` takes. A
 * suggestion stores it in the node's own terms, as a tracked change records
 * it, so a card reads it the way TrackChanges will: a paragraph's `level` is
 * `null` there and 0 for the agent.
 */
export function agentAttrsOf(proposed: Record<string, unknown>): Record<string, unknown> {
  return proposed["level"] === null ? { ...proposed, level: 0 } : proposed;
}
