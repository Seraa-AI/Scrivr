/**
 * AnchoredObjectDebugOverlay — visualises anchored-object placement state
 * for layout debugging.
 *
 * Gated on `editor.debug?.anchoredObjects`. Paints, on every visible page:
 *
 *   - Translucent blue fill at the *wrap-zone* rect (the exclusion area,
 *     grown by each side's wrap distance). Top-bottom uses only the
 *     distances above and below and spans the full content width.
 *     Behind/front contribute no exclusion and so render no fill.
 *   - Red 2px outline around the painted rect when the placement was
 *     `clamped` (yOffset pulled back onto the anchor's page).
 *   - Small label at the rect's bottom-right showing `<wrapMode> z=<zIndex>`
 *     so paint-order issues are visually obvious.
 *
 * Companion to `DragDebugOverlay`; the two overlays cover different
 * concerns. Drag debug = "what does my pointer see right now?" Anchored
 * debug = "what does my placement look like, and why?"
 */
import type { Editor } from "../Editor";
import { ANCHORED_OBJECT_MARGIN, anchoredOf, wrapDistanceOf, type WrapDistance } from "../layout/AnchoredObjects";
import type { Node } from "prosemirror-model";

const WRAP_ZONE_FILL    = "rgba(59, 130, 246, 0.10)";  // blue-500 wash
const WRAP_ZONE_STROKE  = "rgba(59, 130, 246, 0.45)";  // blue-500
const CLAMP_OUTLINE     = "rgba(239, 68, 68, 0.95)";   // red-500
const LABEL_FILL        = "rgba(15, 23, 42, 0.80)";    // slate-900
const LABEL_TEXT        = "rgba(248, 250, 252, 1.00)"; // slate-50
const LABEL_FONT        = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
const LABEL_PADDING     = 4;

/**
 * Register the anchored-object debug overlay. Always installed; self-gates
 * on `editor.debug?.anchoredObjects` at paint time so toggling at runtime
 * requires no re-registration.
 */
export function installAnchoredObjectDebugOverlay(editor: Editor): () => void {
  return editor.addOverlayRenderHandler((ctx, pageNumber, _pageConfig, _charMap) => {
    if (!editor.debug?.anchoredObjects) return;

    const objects = editor.layout.anchoredObjects ?? [];
    if (objects.length === 0) return;

    ctx.save();

    for (const obj of objects) {
      if (obj.page !== pageNumber) continue;

      const distance = readDistance(obj.node);

      // Wrap-zone fill. Square grows by each side's distance; top-bottom is a
      // full-width band (we don't have contentX/contentWidth on the
      // placement, so paint only the band's height).
      if (obj.wrapMode === "square") {
        const zoneX = obj.x - distance.left;
        const zoneY = obj.y - distance.top;
        const zoneW = obj.width + distance.left + distance.right;
        const zoneH = obj.height + distance.top + distance.bottom;
        ctx.fillStyle = WRAP_ZONE_FILL;
        ctx.fillRect(zoneX, zoneY, zoneW, zoneH);
        ctx.strokeStyle = WRAP_ZONE_STROKE;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(
          Math.round(zoneX) + 0.5,
          Math.round(zoneY) + 0.5,
          Math.round(zoneW) - 1,
          Math.round(zoneH) - 1,
        );
        ctx.setLineDash([]);
      } else if (obj.wrapMode === "top-bottom") {
        const zoneY = obj.y - distance.top;
        const zoneH = obj.height + distance.top + distance.bottom;
        ctx.fillStyle = WRAP_ZONE_FILL;
        ctx.fillRect(0, zoneY, _pageConfig.pageWidth, zoneH);
        ctx.strokeStyle = WRAP_ZONE_STROKE;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(
          0.5,
          Math.round(zoneY) + 0.5,
          _pageConfig.pageWidth - 1,
          Math.round(zoneH) - 1,
        );
        ctx.setLineDash([]);
      }

      // Clamp indicator — red 2px outline at the painted rect.
      if (obj.clamped === true) {
        ctx.strokeStyle = CLAMP_OUTLINE;
        ctx.lineWidth = 2;
        ctx.strokeRect(
          Math.round(obj.x) + 1,
          Math.round(obj.y) + 1,
          Math.round(obj.width) - 2,
          Math.round(obj.height) - 2,
        );
      }

      // Label: "<wrapMode> z=<zIndex>" pinned to the painted rect's
      // bottom-right corner. Always rendered (zero zIndex is still
      // diagnostic).
      const text = `${obj.wrapMode} z=${obj.zIndex}`;
      ctx.font = LABEL_FONT;
      const metrics = ctx.measureText(text);
      const labelW = metrics.width + LABEL_PADDING * 2;
      const labelH = 14;
      const labelX = obj.x + obj.width - labelW;
      const labelY = obj.y + obj.height - labelH;
      ctx.fillStyle = LABEL_FILL;
      ctx.fillRect(labelX, labelY, labelW, labelH);
      ctx.fillStyle = LABEL_TEXT;
      ctx.textBaseline = "middle";
      ctx.fillText(text, labelX + LABEL_PADDING, labelY + labelH / 2);
    }

    ctx.restore();
  });
}

/** The wrap distance a placement's node declares on each side, or the default. */
function readDistance(node: Node): WrapDistance {
  return wrapDistanceOf(anchoredOf(node) ?? { margin: ANCHORED_OBJECT_MARGIN });
}
