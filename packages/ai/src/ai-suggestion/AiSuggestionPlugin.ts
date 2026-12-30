/**
 * AiSuggestionPlugin.ts
 *
 * ProseMirror plugin that holds the AiSuggestionPluginState:
 *   - suggestion:    the active AiSuggestion (null when none)
 *   - staleBlockIds: nodeIds the proposal no longer describes (`driftedBlocks`):
 *     their text or styling changed since it was computed, or the agent rule
 *     would not change them. Recomputed here whenever the answer can change —
 *     a new or settled suggestion, or an edit to the document — so every
 *     reader gets it for the cost of a set lookup instead of walking the
 *     document per block per paint.
 *   - hoverBlockId:  nodeId currently hovered in a React edge card
 *   - activeBlockId: nodeId containing the cursor
 *
 * Meta action keys:
 *   AI_SUGGESTION_SET          — payload: AiSuggestion | null
 *   AI_SUGGESTION_SET_STALE    — payload: ReadonlySet<string>
 *   AI_SUGGESTION_SET_HOVER    — payload: string | null
 *   AI_SUGGESTION_SET_ACTIVE   — payload: string | null
 */

import { Plugin, PluginKey } from "@scrivr/core/pm";
import type { EditorState, Transaction } from "@scrivr/core/pm";
import { driftedBlocks } from "./drift";
import type { AiAttrsChange, AiOp, AiSuggestion, AiSuggestionBlock, AiSuggestionPluginState } from "./types";

export const aiSuggestionPluginKey = new PluginKey<AiSuggestionPluginState>("aiSuggestion");

export const AI_SUGGESTION_SET        = "aiSuggestion:set";
export const AI_SUGGESTION_SET_STALE  = "aiSuggestion:setStale";
export const AI_SUGGESTION_SET_HOVER  = "aiSuggestion:setHover";
export const AI_SUGGESTION_SET_ACTIVE = "aiSuggestion:setActive";
/**
 * One group of the current suggestion has been settled.
 *
 * Distinct from `AI_SUGGESTION_SET`, which means "a different suggestion
 * arrived" and resets what the reader was looking at. Settling a group is the
 * reader acting *within* the suggestion they are already reading — clearing the
 * active block there blanks the overlay for everything else in it, and nothing
 * restores it until the caret moves, which accepting formatting does not do.
 */
export const AI_SUGGESTION_SETTLE    = "aiSuggestion:settle";

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * The suggestion an `AI_SUGGESTION_SET` payload holds, or `null` for none.
 *
 * A stored suggestion's shape is whatever was saved, so it is checked here, at
 * load, rather than throwing wherever it is read. A malformed block is left
 * out, its words too when its styling is the bad part: they were proposed with
 * that styling, and writing them alone would accept half a proposal. One bad
 * block must not keep the reader from the rest; a suggestion with no block
 * left loads as no suggestion. An optional field stored as `null` is one left
 * out, since storage layers often write `null` for a missing field.
 */
function suggestionFrom(payload: unknown): AiSuggestion | null {
  // Kept as given when nothing needs leaving out, so a host can compare it by identity.
  if (isAiSuggestion(payload) && payload.blocks.length > 0) return payload;
  if (!isRecord(payload) || !Array.isArray(payload["blocks"])) return null;
  const blocks = payload["blocks"].flatMap((stored: unknown) => {
    const block = isRecord(stored) ? blockFrom(stored) : null;
    return block ? [block] : [];
  });
  if (blocks.length === 0) return null;
  const suggestion = { ...withoutNullFields(payload, SUGGESTION_OPTIONAL), blocks };
  return isAiSuggestion(suggestion) ? suggestion : null;
}

function blockFrom(stored: Record<string, unknown>): AiSuggestionBlock | null {
  const block = withoutNullFields(stored, BLOCK_OPTIONAL);
  const ops = block["ops"];
  const read = Array.isArray(ops)
    ? { ...block, ops: ops.map((op: unknown) => (isRecord(op) ? opFrom(op) : op)) }
    : block;
  return isAiSuggestionBlock(read) ? read : null;
}

function opFrom(stored: Record<string, unknown>): Record<string, unknown> {
  const op = withoutNullFields(stored, OP_OPTIONAL);
  const marks = op["marks"];
  if (!Array.isArray(marks)) return op;
  return { ...op, marks: marks.map((mark: unknown) => (isRecord(mark) ? withoutNullFields(mark, MARK_OPTIONAL) : mark)) };
}

/** The optional fields of each stored shape, and what a present one must be. */
const SUGGESTION_OPTIONAL = { label: isString, author: isString };
const BLOCK_OPTIONAL = { attrsChange: isAttrsChange, summary: isString };
const OP_OPTIONAL = { groupId: isString, marks: isMarks };
const MARK_OPTIONAL = { attrs: isRecord };
type OptionalFields = Readonly<Record<string, (value: unknown) => boolean>>;

function withoutNullFields(record: Record<string, unknown>, optional: OptionalFields): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => !(value === null && key in optional)));
}

/** Every optional field of `record` is absent or what it must be. */
function hasOptionalFields(record: Record<string, unknown>, optional: OptionalFields): boolean {
  return Object.entries(optional).every(([key, is]) => record[key] === undefined || is(record[key]));
}

function isAiSuggestion(value: unknown): value is AiSuggestion {
  return (
    isRecord(value) &&
    hasOptionalFields(value, SUGGESTION_OPTIONAL) &&
    Array.isArray(value["blocks"]) && value["blocks"].every(isAiSuggestionBlock)
  );
}

function isAiSuggestionBlock(value: unknown): value is AiSuggestionBlock {
  if (!isRecord(value)) return false;
  const { acceptedText, ops } = value;
  return (
    isString(value["nodeId"]) &&
    isString(acceptedText) &&
    Array.isArray(ops) && ops.every(isAiOp) &&
    readsAs(ops, acceptedText) &&
    hasOptionalFields(value, BLOCK_OPTIONAL)
  );
}

/**
 * Whether the ops' kept and deleted text spells `acceptedText`, as a diff of it
 * would. Ops that don't would write text the block never held.
 */
function readsAs(ops: ReadonlyArray<AiOp>, acceptedText: string): boolean {
  return ops.filter((op) => op.type !== "insert").map((op) => op.text).join("") === acceptedText;
}

const OP_TYPES: ReadonlyArray<unknown> = ["keep", "insert", "delete"];

function isAiOp(value: unknown): value is AiOp {
  return isRecord(value) && OP_TYPES.includes(value["type"]) && isString(value["text"]) && hasOptionalFields(value, OP_OPTIONAL);
}

function isMarks(value: unknown): boolean {
  return Array.isArray(value) && value.every((mark) =>
    isRecord(mark) && isString(mark["type"]) && hasOptionalFields(mark, MARK_OPTIONAL));
}

/** Whether a stored block's styling has the shape apply and drift read. */
function isAttrsChange(value: unknown): value is AiAttrsChange {
  return isRecord(value) && isString(value["groupId"]) && isRecord(value["accepted"]) && isRecord(value["proposed"]);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const EMPTY_STATE: AiSuggestionPluginState = {
  suggestion:    null,
  staleBlockIds: new Set(),
  hoverBlockId:  null,
  activeBlockId: null,
};

export const aiSuggestionPlugin = new Plugin<AiSuggestionPluginState>({
  key: aiSuggestionPluginKey,

  state: {
    init: () => ({ ...EMPTY_STATE }),

    apply(
      tr: Transaction,
      prev: AiSuggestionPluginState,
      _oldState: EditorState,
      newState: EditorState,
    ) {
      // Handle AI_SUGGESTION_SET
      const newSuggestion: unknown = tr.getMeta(AI_SUGGESTION_SET);
      if (newSuggestion !== undefined) {
        // Computed, not assumed empty: a host can hand us a proposal that was
        // already out of date when it arrived.
        const suggestion = isRecord(newSuggestion) ? suggestionFrom(newSuggestion["payload"]) : null;
        return {
          ...prev,
          suggestion,
          staleBlockIds: driftedBlocks(newState, suggestion),
          hoverBlockId:  null,
          activeBlockId: null,
        };
      }

      // Handle AI_SUGGESTION_SETTLE — the suggestion changes, the view does not.
      const settled = tr.getMeta(AI_SUGGESTION_SETTLE) as
        | { value: AiSuggestionPluginState["suggestion"] }
        | undefined;
      if (settled !== undefined) {
        // The rebase refreshed each surviving block's `acceptedText` against
        // the document the settlement left, so what was stale a moment ago
        // need not be.
        return {
          ...prev,
          suggestion: settled.value,
          staleBlockIds: driftedBlocks(newState, settled.value),
        };
      }

      // Handle AI_SUGGESTION_SET_STALE
      const newStale = tr.getMeta(AI_SUGGESTION_SET_STALE) as
        | ReadonlySet<string>
        | undefined;
      if (newStale !== undefined) {
        return { ...prev, staleBlockIds: newStale };
      }

      // Handle AI_SUGGESTION_SET_HOVER
      const hoverMeta = tr.getMeta(AI_SUGGESTION_SET_HOVER);
      if (hoverMeta !== undefined) {
        return { ...prev, hoverBlockId: (hoverMeta as string | null) };
      }

      // Handle AI_SUGGESTION_SET_ACTIVE
      const activeMeta = tr.getMeta(AI_SUGGESTION_SET_ACTIVE);
      if (activeMeta !== undefined) {
        return { ...prev, activeBlockId: (activeMeta as string | null) };
      }

      // An edit to the document is the other way the answer changes. Checked
      // last so an explicit payload above wins.
      if (tr.docChanged && prev.suggestion) {
        const stale = driftedBlocks(newState, prev.suggestion);
        // Only a different answer produces new state. Returning a fresh Set on
        // every keystroke would change plugin-state identity, and the card
        // subscription skips re-rendering on that identity.
        if (sameIds(stale, prev.staleBlockIds)) return prev;
        return { ...prev, staleBlockIds: stale };
      }

      return prev;
    },
  },
});
