// ── Types ─────────────────────────────────────────────────────────────────────
export type {
  TextStyle,
  AiOpType,
  AiOp,
  AiSuggestionBlock,
  AiAttrsChange,
  AiSuggestion as AiSuggestionData,
  AiSuggestionPluginState,
  ApplyAiSuggestionOptions,
  RejectAiSuggestionOptions,
} from "./types";

// ── Plugin ────────────────────────────────────────────────────────────────────
export {
  aiSuggestionPlugin,
  aiSuggestionPluginKey,
  AI_SUGGESTION_SET,
  AI_SUGGESTION_SETTLE,
  AI_SUGGESTION_SET_STALE,
  AI_SUGGESTION_SET_HOVER,
  AI_SUGGESTION_SET_ACTIVE,
} from "./AiSuggestionPlugin";

// ── Extension ─────────────────────────────────────────────────────────────────
export { AiSuggestion } from "./AiSuggestion";
export type { AiSuggestionOptions, AiSuggestionRenderMode } from "./AiSuggestion";

// ── Commands ─────────────────────────────────────────────────────────────────
export { showAiSuggestion, applyAiSuggestion, rejectAiSuggestion } from "./showHideApply";

// ── Accepted-text spans ──────────────────────────────────────────────────────
export { groupsWithin } from "./groupSpans";
export type { GroupSpan, AcceptedSpan } from "./groupSpans";

// ── Compute ───────────────────────────────────────────────────────────────────
export { computeAiSuggestion } from "./computeAiSuggestion";
export type { ComputeAiSuggestionOptions } from "./computeAiSuggestion";

// ── Vanilla JS subscription ───────────────────────────────────────────────────
export { subscribeToAiSuggestions } from "./subscribeToAiSuggestions";
export type {
  AiSuggestionCardData,
  AiSuggestionCardActions,
  AiSuggestionSubscribeOptions,
} from "./subscribeToAiSuggestions";

// ── Popover controller ────────────────────────────────────────────────────────
export { createSuggestionPopover } from "./createSuggestionPopover";
export type {
  SuggestionGroupInfo,
  SuggestionPopoverCallbacks,
} from "./createSuggestionPopover";

// ── Render helpers (for advanced custom overlays) ─────────────────────────────
export {
  renderDeleteHighlight,
  renderInsertMarker,
  buildOpRenderInstructions,
  renderFormatHighlight,
  renderInstructions,
} from "./renderAiSuggestionOps";
export type {
  InsertRenderInstruction,
  DeleteRenderInstruction,
  FormatRenderInstruction,
  RenderInstruction,
} from "./renderAiSuggestionOps";
