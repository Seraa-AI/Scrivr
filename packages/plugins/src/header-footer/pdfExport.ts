/**
 * PDF export handler for header/footer chrome bands. Pure render —
 * no layout decisions made here.
 *
 * Places the pre-computed mini-layouts that `resolveChrome` produced during
 * the editor's layout pass, then hands their blocks to the pipeline's dispatch
 * so each is drawn by the extension that owns it. Block positions are offset
 * from the stored `margins.top` to the actual band Y on the page; no
 * re-measure, and nothing painted here.
 *
 * The editing-gap reservation (`HeaderFooter.configure({
 * activeEditingGap })`) is applied once at layout time inside
 * `measureSlot` and lives in `slot.reservedHeight` + the layout's
 * `metrics.contentTop`. This file reads those values verbatim — it
 * has no knob of its own to change the gap. To change it for PDF
 * output you change the extension option at editor construction and
 * re-layout (e.g. by running the PDF export against a separate
 * `ServerEditor` configured with the desired gap, sharing the same
 * doc JSON).
 */

import type { LayoutBlock, PdfNodeContext, Rgb } from "@scrivr/core";
import { fontSizeOf } from "@scrivr/core";
import { isResolvedHeaderFooter, slotLayoutForPage } from "./resolveChrome";
import type { ResolvedHeaderFooter } from "./resolveChrome";
import { resolveSlotKey } from "./resolveSlot";
import { setTokenContext, getCurrentPageNumber, getCurrentTotalPages } from "./tokenStrategies";

/** The band reads the layout and dispatches; it never draws anything itself. */
type BandContext = Pick<PdfNodeContext, "layout" | "blocks">;

/** A token paints one string and nothing else. */
type TokenContext = Pick<PdfNodeContext, "draw" | "font" | "color">;

/**
 * PDF chrome handler for headerFooter. Called once per page by the export
 * pipeline's chrome dispatch loop.
 */
export function renderHeaderFooterPdf(
  layoutPage: { pageNumber: number },
  payload: unknown,
  pdfCtx: BandContext,
): void {
  if (!isResolvedHeaderFooter(payload)) return;
  const pageNumber = layoutPage.pageNumber;
  const metrics = pdfCtx.layout.metrics?.[pageNumber - 1];
  if (!metrics) return;

  setTokenContext(payload.shownPageNumber(pageNumber), pdfCtx.layout.pages.length);

  renderBand(payload, pageNumber, "header", metrics.headerTop, pdfCtx);
  renderBand(payload, pageNumber, "footer", metrics.footerTop, pdfCtx);
}

function renderBand(
  resolved: ResolvedHeaderFooter,
  pageNumber: number,
  kind: "header" | "footer",
  bandY: number,
  pdfCtx: BandContext,
): void {
  const shown = resolved.shownPageNumber(pageNumber);
  const slotKey = resolveSlotKey(resolved.policy, { pageNumber, shownPageNumber: shown }, kind);
  if (!slotKey) return;

  const slot = resolved.slots[slotKey];
  if (!slot) return;
  // A footer's gap is on the body's side of it, above its content.
  const contentY = kind === "footer" ? bandY + slot.gap : bandY;

  // Same arrangement the canvas paints this page with — the band is measured
  // once for the whole document, so the page number's box is sized per width.
  const stored = slotLayoutForPage(slot, shown);
  const page = stored.pages[0];
  if (!page || page.blocks.length === 0) return;

  // The stored layout has blocks at margins.top (from runMiniPipeline).
  // Offset to the actual band Y on the page.
  const offsetY = contentY - stored.pageConfig.margins.top;

  // Offset copies — the stored blocks are not mutated.
  const banded = page.blocks.map((block) => ({ ...block, y: block.y + offsetY }));

  pdfCtx.blocks(banded);
}

// ── PDF node handlers for token inline atoms ─────────────────────────────────

const TOKEN_SIZE_PX = 10;

function drawTokenOnPdf(
  text: string,
  block: LayoutBlock,
  ctx: TokenContext,
): void {
  // The face the layout measured this token against, which is the one the
  // canvas paints it in. Naming a family here instead would size the token's
  // box from one typeface and draw it in another.
  const font = ctx.font ?? { cssFont: `${TOKEN_SIZE_PX}px sans-serif` };
  ctx.draw.text({
    text,
    x: block.x,
    baselineY: block.y + block.height,
    sizePx: fontSizeOf(font.cssFont),
    font,
    // What the token's own marks resolve to, the same fill the canvas paints
    // it in. Choosing a colour here instead is how the two surfaces came to
    // disagree about one node; omitting it lets the draw surface apply the
    // document's text colour, which is the same answer again.
    ...(ctx.color ? { color: ctx.color } : {}),
  });
}


/** PDF node handler for pageNumber token. */
export function renderPageNumberPdf(block: LayoutBlock, ctx: TokenContext): void {
  drawTokenOnPdf(String(getCurrentPageNumber()), block, ctx);
}

/** PDF node handler for totalPages token. */
export function renderTotalPagesPdf(block: LayoutBlock, ctx: TokenContext): void {
  drawTokenOnPdf(String(getCurrentTotalPages()), block, ctx);
}

/** PDF node handler for date token. */
export function renderDatePdf(block: LayoutBlock, ctx: TokenContext): void {
  const frozen = block.node.attrs["frozen"];
  const parsed = typeof frozen === "string" ? new Date(frozen) : new Date();
  const now = isNaN(parsed.getTime()) ? new Date() : parsed;
  drawTokenOnPdf(now.toLocaleDateString(), block, ctx);
}
