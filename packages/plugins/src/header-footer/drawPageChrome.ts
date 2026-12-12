/**
 * drawPageChrome — paints header and footer bands onto the canvas.
 *
 * Each band runs its own mini-layout with margins.top set to the band's
 * actual Y position on the page. This produces blocks at the correct
 * page-space coordinates — same coordinate system as the body, so
 * paintBlock, charMap, coordsAtPos, and posAtCoords all work identically.
 */

import {
  paintBlock,
  runMiniPipeline,
  CharacterMap,
  type EditorSurface,
  type DocumentLayout,
  type FontConfig,
  type PageChromePaintContext,
} from "@scrivr/core";
import type { Node } from "@scrivr/core/pm";
import { asPartOf, slotLayoutForPage } from "./resolveChrome";
import type { ResolvedHeaderFooter, SlotLayout } from "./resolveChrome";
import { HeaderFooterSurfaceCache } from "./surfaces";
import { resolveSlotKey } from "./resolveSlot";
import { setTokenContext, arrangedForPage } from "./tokenStrategies";

/** Reusable throwaway CharacterMap for non-cursor pages. Avoids allocating on every paint. */
const THROWAWAY_CHARMAP = new CharacterMap();

export interface DrawChromeOptions {
  ctx: PageChromePaintContext;
  resolved: ResolvedHeaderFooter;
  activeSurface: EditorSurface | null;
  /** The page where the user activated editing. Only this page shows live content. */
  activePage: number;
}

export function drawPageChrome(options: DrawChromeOptions): void {
  const { ctx, resolved, activeSurface, activePage } = options;

  // Set page context so token strategies render actual values (page number, total pages)
  setTokenContext(resolved.shownPageNumber(ctx.pageNumber), ctx.totalPages);

  // All pages show live edits when a surface is active. Only the active
  // page populates the charMap (for cursor placement + click positioning).
  drawBandIfPresent(ctx, resolved, "header", activeSurface, ctx.pageNumber === activePage);
  drawBandIfPresent(ctx, resolved, "footer", activeSurface, ctx.pageNumber === activePage);
}

function drawBandIfPresent(
  paintCtx: PageChromePaintContext,
  resolved: ResolvedHeaderFooter,
  kind: "header" | "footer",
  activeSurface: EditorSurface | null,
  isCursorPage: boolean,
): void {
  const bandHeight = kind === "header"
    ? paintCtx.metrics.headerHeight
    : paintCtx.metrics.footerHeight;
  if (bandHeight <= 0) return;

  const shown = resolved.shownPageNumber(paintCtx.pageNumber);
  const slotKey = resolveSlotKey(resolved.policy, { pageNumber: paintCtx.pageNumber, shownPageNumber: shown }, kind);
  if (!slotKey) return;

  const slot = resolved.slots[slotKey];
  if (!slot) return;

  const bandY = kind === "header"
    ? paintCtx.metrics.headerTop
    : paintCtx.metrics.footerTop + slot.gap;

  const isLive = activeSurface !== null
    && HeaderFooterSurfaceCache.slotKeyFromId(activeSurface.id) === slotKey;

  if (isLive) {
    // Live editing: re-layout from the surface's current doc
    const charMap = isCursorPage ? activeSurface!.charMap : THROWAWAY_CHARMAP;
    charMap.clear();
    const layout = layoutAtBandY(asPartOf(activeSurface!.state.doc, resolved.defaultTabStop), paintCtx, shown, bandY, resolved.fontConfig);
    const page = layout.pages[0];
    if (!page || page.blocks.length === 0) return;
    drawBlocks(paintCtx, layout, charMap);
  } else {
    // Stored path: reuse the pre-computed layout, offset Y to the band position.
    // No runMiniPipeline call — the layout was already computed during measure().
    // Which arrangement depends on how many digits this page's number takes, so
    // "2" is not painted into a box sized for "1040".
    const stored = slotLayoutForPage(slot, shown);
    const storedPage = stored.pages[0];
    if (!storedPage || storedPage.blocks.length === 0) return;
    const offsetY = bandY - stored.pageConfig.margins.top;
    drawBlocksWithOffset(paintCtx, storedPage.blocks, offsetY);
  }
}

/** Run mini-layout with margins.top = bandY so blocks land at the correct page Y. */
function layoutAtBandY(
  doc: Node,
  paintCtx: PageChromePaintContext,
  shownPageNumber: number,
  bandY: number,
  fontConfig: FontConfig,
): DocumentLayout {
  // Arranged for the page being painted, so a band under the caret keeps the
  // token width the stored arrangement gave it and the line does not shift.
  return arrangedForPage(shownPageNumber, paintCtx.totalPages, () => runMiniPipeline(doc, {
    pageConfig: {
      ...paintCtx.pageConfig,
      margins: { ...paintCtx.pageConfig.margins, top: bandY },
    },
    measurer: paintCtx.measurer,
    fontConfig,
    ...(paintCtx.fontModifiers ? { fontModifiers: paintCtx.fontModifiers } : {}),
    // The same resolver the page was measured with. Without it a header being
    // edited is measured against the family the document names rather than the
    // face that will draw it, so its lines reflow and its weight changes the
    // moment the caret leaves the band.
    ...(paintCtx.fontResolver ? { fonts: paintCtx.fontResolver } : {}),
    // Same registry the band was measured with, so a token being edited keeps
    // the width it was reserved and the line does not shift under the caret.
    ...(paintCtx.inlineRegistry ? { inlineRegistry: paintCtx.inlineRegistry } : {}),
  }));
}

/**
 * Draw stored blocks with a Y offset applied via canvas translate.
 * Uses a throwaway charMap since stored content isn't interactively editable.
 */
function drawBlocksWithOffset(
  paintCtx: PageChromePaintContext,
  blocks: DocumentLayout["pages"][0]["blocks"],
  offsetY: number,
): void {
  const { ctx, measurer, markDecorators, blockRegistry, inlineRegistry, pageNumber, theme, fontResolutions } =
    paintCtx;

  ctx.save();
  ctx.translate(0, offsetY);

  let lineIndexOffset = 0;
  for (const block of blocks) {
    lineIndexOffset = paintBlock(
      block,
      {
        ctx,
        pageNumber,
        lineIndexOffset,
        dpr: 1,
        measurer,
        theme,
        ...(blockRegistry ? { blockRegistry } : {}),
        ...(markDecorators ? { markDecorators } : {}),
        ...(inlineRegistry ? { inlineRegistry } : {}),
        ...(fontResolutions ? { fontResolutions } : {}),
      },
      THROWAWAY_CHARMAP,
    );
  }

  ctx.restore();
}

/** Draw all blocks using the same rendering path as the body. */
function drawBlocks(
  paintCtx: PageChromePaintContext,
  layout: DocumentLayout,
  charMap: CharacterMap,
): void {
  const { ctx, measurer, markDecorators, blockRegistry, inlineRegistry, pageNumber, theme } = paintCtx;
  const page = layout.pages[0];
  if (!page) return;

  let lineIndexOffset = 0;
  for (const block of page.blocks) {
    lineIndexOffset = paintBlock(
      block,
      {
        ctx,
        pageNumber,
        lineIndexOffset,
        dpr: 1,
        measurer,
        theme,
        ...(blockRegistry ? { blockRegistry } : {}),
        ...(markDecorators ? { markDecorators } : {}),
        ...(inlineRegistry ? { inlineRegistry } : {}),
      },
      charMap,
    );
  }
}
