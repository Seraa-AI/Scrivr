/**
 * The block styling an agent may set, and what setting it makes of a block.
 *
 * One rule for every lane that restyles an existing block: a rich edit writes
 * through it, and a suggestion previews and applies through it, so a preview
 * never offers what applying would refuse. A structural edit that inserts a
 * new block takes `pickAgentAttrs` instead, which drops a bad value rather
 * than refuse: there is no existing block to leave unchanged, so the insert
 * goes ahead without it.
 */
import { textblockIndent, WORD_INDENT_RANGE } from "@scrivr/core";
import type { NodeType, Node as PMNode } from "@scrivr/core/pm";

/**
 * The block styling an agent may set, besides `level`. Frozen: it is exported,
 * and a consumer that pushed to it would widen what an agent may set.
 */
export const AGENT_BLOCK_ATTRS: ReadonlyArray<string> = Object.freeze([
  "align", "indentLeft", "indentRight", "textIndent",
]);
const VALID_ALIGN = new Set(["left", "center", "right", "justify"]);

/**
 * What an agent's attrs make of a block: the type and attrs it would have, or
 * why it would not change.
 */
export type AgentBlockMarkup =
  | { kind: "changed"; type: NodeType; attrs: Record<string, unknown> }
  | { kind: "unchanged" }
  /** A key an agent may not set or the block's type lacks, a value it can't take, or a type its parent refuses. */
  | { kind: "refused" };

/**
 * The block attrs an agent is allowed to set, keeping only well-formed values.
 *
 * Agent output is untrusted and its `attrs` is an open record, so only these
 * keys reach a node. A `level` reaches it too, checked where it is read:
 * `agentBlockMarkup` checks it for a restyled block, and
 * `SemanticBlockInputSchema` for an inserted one. Identity and review bookkeeping (`nodeId`, `dataTracked`)
 * are not on the list and cannot be: a forged `nodeId` collides with the ids
 * the protocol addresses by, and forged `dataTracked` invents a review history.
 */
export function pickAgentAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of AGENT_BLOCK_ATTRS) {
    if (!(key in attrs)) continue;
    const value = attrs[key];
    if (isValidAttr(key, value)) picked[key] = value;
  }
  return picked;
}

/**
 * The markup `agentAttrs` gives the block `node` at `pos` in `doc`, taken
 * whole or not at all. `level` sets a heading's level: 1–6 makes a paragraph
 * or heading a heading, 0 makes it a paragraph, where its parent allows that
 * type. Attrs the agent doesn't set are kept from the block; ones the new type
 * lacks are dropped. An agent attr the type lacks refuses the whole markup.
 */
export function agentBlockMarkup(
  doc: PMNode,
  pos: number,
  node: PMNode,
  agentAttrs: Record<string, unknown>,
): AgentBlockMarkup {
  const { level, ...styling } = agentAttrs;
  if (!Object.entries(styling).every(([key, value]) => AGENT_BLOCK_ATTRS.includes(key) && isValidAttr(key, value))) {
    return { kind: "refused" };
  }
  const type = level === undefined ? node.type : typeForLevel(node, level);
  const $node = doc.resolve(pos);
  if (!type || !$node.parent.canReplaceWith($node.index(), $node.index() + 1, type)) return { kind: "refused" };

  const typeAttrs = Object.keys(type.spec.attrs ?? {});
  // Styling the block can't show is refused, not dropped: dropped, it reads as "already so".
  if (!Object.keys(styling).every((key) => typeAttrs.includes(key))) return { kind: "refused" };
  const next: Record<string, unknown> = { ...styling, ...(type.name === "heading" && level !== undefined ? { level } : {}) };
  if ("indentLeft" in next) {
    // The left indent it already draws at is no change; any other replaces a saved step indent, which would add to it.
    if (next["indentLeft"] === textblockIndent(node).left) delete next["indentLeft"];
    else next["indent"] = 0;
  }
  const attrs = Object.fromEntries(typeAttrs.flatMap((key) =>
    key in next ? [[key, next[key]]] : key in node.attrs ? [[key, node.attrs[key]]] : []));
  if (type === node.type && typeAttrs.every((key) => attrs[key] === node.attrs[key])) return { kind: "unchanged" };
  return { kind: "changed", type, attrs };
}

/** The block a `level` asks for: a heading at 1–6, a paragraph at 0. Only those two change. */
function typeForLevel(node: PMNode, level: unknown): NodeType | undefined {
  const { heading, paragraph } = node.type.schema.nodes;
  if (node.type !== heading && node.type !== paragraph) return undefined;
  if (level === 0) return paragraph;
  return Number.isInteger(level) && typeof level === "number" && level >= 1 && level <= 6 ? heading : undefined;
}

function isValidAttr(key: string, value: unknown): boolean {
  if (key === "align") return typeof value === "string" && VALID_ALIGN.has(value);
  // An indent is a length in px; any of them may reach into the margin, as in
  // Word, as far as layout draws one.
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= WORD_INDENT_RANGE;
}
