/**
 * AiSuggestion.ts
 *
 * Extension that renders AI suggestion overlays on the canvas.
 *
 * Three visual states:
 *   Idle    — nothing. Zero canvas noise. Card panel signals the suggestion.
 *   Active  — indigo left-border stripe in margin + red dashed underlines
 *             on deleted text, and the amber bar of a
 *             styling change where the block's styling is proposed.
 *             Triggered by cursor entering the block or hovering the sidebar card.
 *   Stale   — 0.35 opacity. Block changed since suggestion was set.
 *
 * renderMode option (configure at setup):
 *   "active-only" (default) — only the focused block renders on canvas.
 *   "all"                   — all blocks always render their diffs.
 *   "none"                  — no canvas rendering; app handles it entirely.
 */

import { Extension, renderTrackedAttrChange, TRACKED_ATTR_CHANGE_COLOR } from "@scrivr/core";
import type { IBaseEditor, IEditor, OverlayRenderHandler } from "@scrivr/core";

import { findLiveNodeById } from "@scrivr/plugins";
import { acceptedTextMapFor } from "@scrivr/plugins";

import {
  aiSuggestionPluginKey,
  AI_SUGGESTION_SET_ACTIVE,
  aiSuggestionPlugin,
} from "./AiSuggestionPlugin";
import {
  buildOpRenderInstructions,
  renderInstructions,
} from "./renderAiSuggestionOps";

export type AiSuggestionRenderMode = "active-only" | "all" | "none";

export interface AiSuggestionOptions {
  /**
   * Controls how the canvas overlay renders suggestion markers.
   *
   * "active-only" (default) — only the block under the cursor (or hovered card)
   *   renders its diff marks. Idle blocks are invisible on canvas.
   *
   * "all" — every block always renders its full diff (stripe + underlines).
   *   Use this for a "show all tracked changes" style view.
   *
   * "none" — the extension registers no canvas rendering at all.
   *   Use this when the app handles all visual feedback itself.
   */
  renderMode: AiSuggestionRenderMode;
}


/**
 * What the overlay draws for the current suggestion.
 *
 * A named unit rather than a closure inside `onViewReady`, because the decision
 * it makes per block — whether there is anything to draw at all — is the part
 * worth testing, and testing it should not require a live view.
 */
export function createSuggestionOverlayHandler(
  editor: IBaseEditor,
  renderMode: Exclude<AiSuggestionRenderMode, "none">,
): OverlayRenderHandler {
  return (
      ctx,
      pageNumber,
      pageConfig,
      charMap,
    ) => {
      const ps = aiSuggestionPluginKey.getState(editor.getState());
      if (!ps?.suggestion) return;

      const state = editor.getState();

      for (const block of ps.suggestion.blocks) {
        const isActive =
          ps.activeBlockId === block.nodeId || ps.hoverBlockId === block.nodeId;

        // "active-only": idle blocks render nothing — sidebar card is the affordance.
        if (renderMode === "active-only" && !isActive) continue;

        const found = findLiveNodeById(state.doc, block.nodeId);
        if (!found) continue;

        const isStale = ps.staleBlockIds.has(block.nodeId);

        const blockStart = found.pos + 1;
        const blockEnd   = found.pos + found.node.nodeSize - 1;
        const lines = charMap
          .linesInRange(blockStart, blockEnd)
          .filter((l) => l.page === pageNumber);

        if (lines.length === 0) continue;

        ctx.save();
        if (isStale) ctx.globalAlpha = 0.35;

        // ── Indigo left-border stripe (Notion/Linear style) ────────────────
        // One beside each column the block is in, at its left edge.
        const linesFrom = new Map<number, typeof lines>();
        for (const line of lines) {
          const left = charMap.regionOfLine(line)?.x ?? pageConfig.margins.left;
          linesFrom.set(left, [...(linesFrom.get(left) ?? []), line]);
        }
        ctx.strokeStyle = "rgba(99, 102, 241, 0.7)";
        ctx.lineWidth   = 2.5;
        ctx.lineCap     = "round";
        for (const [left, inColumn] of linesFrom) {
          const stripeX = left - 5;
          ctx.beginPath();
          ctx.moveTo(stripeX, Math.min(...inColumn.map((l) => l.y)) + 3);
          ctx.lineTo(stripeX, Math.max(...inColumn.map((l) => l.y + l.height)) - 3);
          ctx.stroke();
        }

        // ── Per-run decoration: deletions, and formatting on retained text ──
        // Asking for the instructions unconditionally is the point: the builder
        // decides which ops draw. Gating on one op type here is how a
        // formatting-only proposal — which has no deletion by definition —
        // used to render as nothing but the margin stripe.
        const { map } = acceptedTextMapFor(
          found.node,
          found.pos,
          state.schema,
        );

        const instructions = buildOpRenderInstructions(
          block.ops,
          map,
          charMap,
          pageNumber,
        );

        renderInstructions(ctx, instructions, charMap, isActive);

        // ── Proposed styling: the bar a tracked styling change draws ───────
        // Drawn over the stripe, so the block shows what it will once applied.
        if (block.attrsChange) renderTrackedAttrChange(ctx, lines, TRACKED_ATTR_CHANGE_COLOR);

        ctx.restore();
      }
    };

}

export const AiSuggestion = Extension.create<AiSuggestionOptions>({
  name: "aiSuggestion",

  defaultOptions: {
    renderMode: "active-only",
  },

  addProseMirrorPlugins() {
    return [aiSuggestionPlugin];
  },

  onViewReady(editor: IEditor) {
    const cleanups: Array<() => void> = [];

    const { renderMode } = this.options;

    // "none" — app handles all rendering; skip registering a handler entirely.
    if (renderMode === "none") {
      return () => { for (const c of cleanups) c(); };
    }

    const handler = createSuggestionOverlayHandler(editor, renderMode);

    const unregister = editor.addOverlayRenderHandler(handler);
    cleanups.push(unregister);

    // Track cursor → keep activeBlockId in sync.
    // Guard: skip when cursor hasn't moved (most state changes don't move it).
    let prevHead = -1;
    const unsubActive = editor.subscribe(() => {
      const state = editor.getState();
      const ps = aiSuggestionPluginKey.getState(state);
      if (!ps?.suggestion) return;

      const { head } = state.selection;
      if (head === prevHead) return;
      prevHead = head;

      let newActive: string | null = null;

      for (const block of ps.suggestion.blocks) {
        const found = findLiveNodeById(state.doc, block.nodeId);
        if (!found) continue;
        if (head >= found.pos && head <= found.pos + found.node.nodeSize) {
          newActive = block.nodeId;
          break;
        }
      }

      if (ps.activeBlockId !== newActive) {
        editor.applyTransaction(
          state.tr
            .setMeta(AI_SUGGESTION_SET_ACTIVE, newActive)
            .setMeta("addToHistory", false),
        );
      }
    });
    cleanups.push(unsubActive);

    return () => {
      for (const c of cleanups) c();
    };
  },
});
