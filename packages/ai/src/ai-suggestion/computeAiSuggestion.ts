/**
 * The word-level diff between each block's accepted text and the agent's
 * proposal, as a serializable AiSuggestion — saved as JSON, shown as an
 * overlay, or applied. Pure: nothing is dispatched. A change is never made
 * inside a word. A block's proposed styling rides along as `attrsChange`.
 */

import type { EditorState, Node as PmNode, Schema } from "@scrivr/core/pm";

import { findLiveNodeById } from "@scrivr/plugins";
import { acceptedMarksAt, agentBlockMarkup, attrChanges, bridgeable, buildAcceptedTextMap, diffText, namedMoreThanOnce, phraseReplacements, plainProposalMarks } from "@scrivr/plugins";
import type { PairedDiffOp } from "@scrivr/plugins";
import { describeInlineMark, resolveInlineMarks, stableStringify, type InlineMark } from "@scrivr/core";
import type { InlineSpan } from "../schema/edit";
import { toCoreSpans } from "../ai-toolkit/spans";
import type { AiAttrsChange, AiSuggestion, AiSuggestionBlock, AiOp } from "./types";
import { sameMarks } from "./marks";

// ── Public types ──────────────────────────────────────────────────────────────

export interface ComputeAiSuggestionOptions {
  /** One entry per block to rewrite. */
  blocks: Array<{
    nodeId:        string;
    /**
     * The proposed wording as plain text. It says nothing about formatting: new
     * words take the document's, as typing does. Use `proposedSpans` to set it.
     */
    proposedText?: string;
    /**
     * The proposed wording as formatting runs, in the same vocabulary the edit
     * protocol validates — so `parseSemanticEdits` output feeds straight in.
     * Carries what `proposedText` cannot: which parts of the new wording are
     * bold, linked, highlighted, and lets a proposal be about formatting alone
     * where the words are unchanged. Takes precedence when both are given.
     */
    proposedSpans?: InlineSpan[];
    /**
     * The proposed block styling, in the vocabulary a `richText` edit's `attrs`
     * uses: `level` (1–6 a heading, 0 a paragraph), `align`, `indentLeft`,
     * `indentRight`, `textIndent`. May come without any wording. Styling an agent may not set
     * leaves the whole block out, its words too, as applying it would refuse it.
     */
    proposedAttrs?: Record<string, unknown>;
    /** Optional human-authored summary, e.g. "Simplified tone and removed jargon". */
    summary?:      string;
  }>;
  /** Author identifier for the suggestion, e.g. "AI Assistant". */
  authorID: string;
  /** Told of each block left out: named more than once, or proposing styling an agent may not set. */
  onWarn?: (message: string) => void;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * The styling `proposedAttrs` would change on the block at `pos`: each
 * attribute that differs, its value now and its proposed value. `null` when it
 * all reads that way already, which is not a proposal; `"refused"` when an
 * agent may not set it.
 */
function proposedStyling(
  doc: PmNode,
  pos: number,
  node: PmNode,
  nodeId: string,
  proposedAttrs: Record<string, unknown>,
): AiAttrsChange | null | "refused" {
  const markup = agentBlockMarkup(doc, pos, node, proposedAttrs);
  if (markup.kind === "refused") return "refused";
  if (markup.kind === "unchanged") return null;
  // Read as drawn: a saved step indent is the left indent it draws at.
  const { keys, before, after } = attrChanges(node.attrs, markup.attrs);
  if (keys.length === 0) return null;
  // Missing is `null`, as a tracked change records a paragraph's level.
  const valuesOf = (attrs: Record<string, unknown>) => Object.fromEntries(keys.map((key) => [key, attrs[key] ?? null]));
  return { groupId: `attrs_${nodeId}`, accepted: valuesOf(before), proposed: valuesOf(after) };
}

/** Simple unique id — no external dep needed for a suggestion id. */
function genId(): string {
  return `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** The proposed wording and, per character, the formatting it carries. */
function readProposal(block: {
  proposedText?: string;
  proposedSpans?: InlineSpan[];
}, schema: Schema, node: PmNode): { text: string; marksAt: InlineMark[][] | null } | null {
  // `proposedSpans` wins only when it says something. An agent emitting `[]`
  // alongside `proposedText` means "I have no runs", not "empty this block".
  if (block.proposedSpans && block.proposedSpans.length > 0) {
    let text = "";
    const marksAt: InlineMark[][] = [];
    for (const span of toCoreSpans(block.proposedSpans)) {
      const marks = resolveInlineMarks(span.marks, schema, node.type).map(describeInlineMark);
      text += span.text;
      for (let i = 0; i < span.text.length; i++) marksAt.push(marks);
    }
    return { text, marksAt };
  }
  if (block.proposedText === undefined) return null;
  // Plain text says nothing about formatting: it takes the document's, as
  // typing does, once the diff says which words are new.
  return { text: block.proposedText, marksAt: null };
}

/**
 * Split a keep again wherever the formatting it *currently* carries changes, so
 * each piece can be judged against a single existing formatting.
 */
function splitByCurrentMarks(op: AiOp, current: InlineMark[][], offset: number): AiOp[] {
  const out: AiOp[] = [];
  let runStart = 0;
  for (let i = 1; i <= op.text.length; i++) {
    const here = current[offset + i] ?? [];
    const prev = current[offset + i - 1] ?? [];
    if (i === op.text.length || !sameMarks(here, prev)) {
      out.push({ ...op, text: op.text.slice(runStart, i) });
      runStart = i;
    }
  }
  return out.length > 0 ? out : [op];
}

/**
 * Split an op that consumes proposed text wherever its formatting changes, so
 * every op reads one way. Ops over text already in the document (deletes) pass
 * through untouched.
 */
function splitByMarks(op: AiOp, marksAt: InlineMark[][], offset: number): AiOp[] {
  if (marksAt.length === 0) return [op];
  const out: AiOp[] = [];
  let runStart = 0;
  for (let i = 1; i <= op.text.length; i++) {
    const here = marksAt[offset + i] ?? [];
    const prev = marksAt[offset + i - 1] ?? [];
    if (i === op.text.length || !sameMarks(here, prev)) {
      out.push({ ...op, text: op.text.slice(runStart, i), marks: prev });
      runStart = i;
    }
  }
  return out.length > 0 ? out : [op];
}

/**
 * One diff op as a suggestion op, keeping the group the diff gave it.
 * `proposedOffset` stays behind: it is diff bookkeeping the caller needs while
 * building, not something a suggestion carries into storage.
 */
function toDiffOp(op: PairedDiffOp): AiOp {
  if (op.type === "keep") return { type: "keep", text: op.text };
  const grouped = op.groupId ? { groupId: op.groupId } : {};
  return op.type === "delete"
    ? { type: "delete", text: op.text, ...grouped }
    : { type: "insert", text: op.text, ...grouped };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Compute an AI suggestion for one or more blocks.
 *
 * @param state    Current editor state (read-only — not mutated).
 * @param options  Blocks to rewrite and the author ID.
 * @returns        A serializable AiSuggestion, or null when the proposal
 *                 matches the document in both words and formatting.
 *
 * @example
 * const suggestion = computeAiSuggestion(editor.getState(), {
 *   blocks: [{ nodeId, proposedText: "..." }],
 *   authorID: "AI Assistant",
 * });
 * if (suggestion) showAiSuggestion(editor, suggestion);
 */
export function computeAiSuggestion(
  state: EditorState,
  options: ComputeAiSuggestionOptions,
): AiSuggestion | null {
  const { blocks: inputBlocks, onWarn } = options;
  const schema = state.schema;
  const resultBlocks: AiSuggestionBlock[] = [];
  const repeated = namedMoreThanOnce(inputBlocks, state.doc);
  for (const nodeId of repeated) onWarn?.(`[computeAiSuggestion] nodeId "${nodeId}" is named more than once — left out`);

  for (const block of inputBlocks) {
    const { nodeId, summary } = block;
    if (repeated.includes(nodeId)) continue;
    const found = findLiveNodeById(state.doc, nodeId);
    if (!found || !found.node.isTextblock) continue;
    const styling = block.proposedAttrs
      ? proposedStyling(state.doc, found.pos, found.node, nodeId, block.proposedAttrs)
      : null;
    if (styling === "refused") {
      onWarn?.(`[computeAiSuggestion] nodeId "${nodeId}" proposes styling an agent may not set — left out`);
      continue;
    }
    const wording = readProposal(block, schema, found.node);
    if (!wording && !styling) continue;

    const { acceptedText, map } = buildAcceptedTextMap(
      found.node,
      found.pos,
      schema,
    );
    // Styling alone keeps the words as they are: every op a keep.
    const proposal = wording ?? { text: acceptedText, marksAt: null };

    // Phrases, as the tracked rewrite writes them, so the proposal reads the
    // same before it is applied as after.
    const rawOps = diffText(acceptedText, proposal.text);
    const paired = phraseReplacements(rawOps, (from, to) => bridgeable(state.doc, map, from, to));
    const marksAt = proposal.marksAt ?? plainProposalMarks(paired, found.node, schema);

    // Two cursors: one into the document's accepted text, which deletes and
    // keeps consume, and one into the proposal, which keeps and inserts consume.
    const current = acceptedMarksAt(found.node, schema);
    let formatGroups = 0;
    let acceptedOffset = 0;
    const ops: AiOp[] = [];
    for (const raw of paired) {
      const op = toDiffOp(raw);
      if (op.type === "delete") {
        ops.push(op);
        acceptedOffset += op.text.length;
        continue;
      }
      // Where this op sits in the proposal comes from the op itself.
      const proposedOffset = raw.type === "delete" ? 0 : raw.proposedOffset ?? 0;
      for (const part of splitByMarks(op, marksAt, proposedOffset)) {
        if (part.type !== "keep" || !part.marks) {
          ops.push(part);
          if (part.type === "keep") acceptedOffset += part.text.length;
          continue;
        }
        // A keep was split where the *proposal's* formatting changes. The
        // document's own formatting changes at its own boundaries — "alpha"
        // can be half bold — so split again there before deciding, or a run
        // whose first character already matches hides the rest of the change.
        for (const run of splitByCurrentMarks(part, current, acceptedOffset)) {
          const unchanged = sameMarks(run.marks ?? [], current[acceptedOffset] ?? []);
          ops.push(
            unchanged
              // Restating what a run already reads as is not a proposal.
              ? { type: "keep", text: run.text }
              // Its own group, so a reader accepts this run's formatting the
              // way they accept a word swap, scoped to the text it spoke about.
              : { ...run, groupId: `fmt_${nodeId}_${formatGroups++}` },
          );
          acceptedOffset += run.text.length;
        }
      }
    }

    // A wording change shows up as a non-keep op; a formatting change shows up
    // as a keep that carries marks. One derivation, read off the ops themselves,
    // so what the overlay draws and what the apply writes cannot disagree.
    if (!ops.some((o) => o.type !== "keep" || o.marks) && !styling) continue;

    resultBlocks.push({ nodeId, acceptedText, ops, ...(styling ? { attrsChange: styling } : {}), ...(summary ? { summary } : {}) });
  }

  if (resultBlocks.length === 0) return null;

  return {
    author: options.authorID,
    blocks: resultBlocks,
  };
}
