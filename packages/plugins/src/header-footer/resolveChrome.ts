/**
 * resolveChrome — measures header/footer slots via runMiniPipeline and returns
 * a ChromeContribution with per-page height reservations.
 *
 * Called from addPageChrome().measure(). Page-count tokens can widen and wrap
 * a band, changing its height and pagination. The aggregator feeds that flow
 * back until the measured bands and the resulting pages agree.
 */

import type { Node } from "@scrivr/core/pm";
import {
  runMiniPipeline,
  shownPageNumber,
  type DocumentLayout,
  type PageMetrics,
  type FontConfig,
  type PageChromeMeasureInput,
  type ChromeContribution,
  type LayoutIterationContext,
} from "@scrivr/core";
import type { HeaderFooterPolicy, HeaderFooterDefinition, SlotContext } from "./types";
import { resolveSlot, resolveSlotKey } from "./resolveSlot";
import { chromeFontConfigOf } from "./chromeFontConfig";
import {
  arrangedForPage,
  digitsIn,
  PAGE_COUNT_TOKENS,
  PER_PAGE_TOKEN,
} from "./tokenStrategies";

/** Measured layout + reserved height for one header/footer slot. */
export interface SlotLayout {
  /** The parsed PM doc node — kept for re-layout at different Y positions during rendering. */
  doc: Node;
  /** The widest page-number arrangement, used as the fallback for painting. */
  layout: DocumentLayout;
  /**
   * One arrangement per page-number width, keyed by digit count.
   *
   * A band is measured once and painted on every page, so a page number's box
   * has to hold the longest number in the document — leaving "2 of 1040" with
   * three digits of empty space before " of ". Word has no such gap because it
   * lays each page's header out separately.
   *
   * A token is sized as widest-digit times digit count, so the only thing that
   * moves between pages is how many digits the number has. That makes the
   * distinct arrangements few enough to measure up front — four for a
   * thousand-page document — and leaves painting a lookup.
   */
  byDigits?: ReadonlyMap<number, DocumentLayout>;
  /** Content height plus `gap`, at least the slot's `minHeight`. */
  reservedHeight: number;
  /** Space kept between the band's content and the body: below a header, above a footer. */
  gap: number;
}

/**
 * Where a band's content sits on a page. A header's runs down from its
 * distance from the top edge, a footer's up to its distance from the bottom;
 * the gap lies between the content and the body.
 */
export function bandContentOf(metrics: PageMetrics, slot: Pick<SlotLayout, "gap">, kind: "header" | "footer"): { top: number; bottom: number } {
  return kind === "header"
    ? { top: metrics.headerTop, bottom: metrics.headerTop + metrics.headerHeight - slot.gap }
    : { top: metrics.footerTop + slot.gap, bottom: metrics.footerTop + metrics.footerHeight };
}

/** Where page `pageNumber`'s header or footer content sits in `layout`, or null when the page has none. */
export function bandContentOnPage(layout: DocumentLayout, pageNumber: number, kind: "header" | "footer"): { top: number; bottom: number } | null {
  const payload = layout.chromePayloads?.["headerFooter"];
  const metrics = layout.metrics?.[pageNumber - 1];
  if (!isResolvedHeaderFooter(payload) || !metrics) return null;
  const key = resolveSlotKey(payload.policy, { pageNumber, shownPageNumber: payload.shownPageNumber(pageNumber) }, kind);
  const slot = key ? payload.slots[key] : undefined;
  return slot ? bandContentOf(metrics, slot, kind) : null;
}

/** The arrangement to paint a page showing `shownPageNumber` with. */
export function slotLayoutForPage(slot: SlotLayout, shownPageNumber: number): DocumentLayout {
  if (!slot.byDigits) return slot.layout;
  // Reachable when the aggregator exhausts: the accepted payload was measured
  // against the previous iteration's flow, so a document that grew past a digit
  // boundary on the last iteration asks for an arrangement nobody measured.
  // The widest is then a digit short and the number overruns it — the same
  // overflow as before any of this, and better than a band that does not paint.
  return slot.byDigits.get(digitsIn(shownPageNumber)) ?? slot.layout;
}

/** Payload stashed on ChromeContribution and routed to render(). */
export interface ResolvedHeaderFooter {
  slots: {
    defaultHeader?: SlotLayout | undefined;
    defaultFooter?: SlotLayout | undefined;
    firstPageHeader?: SlotLayout | undefined;
    firstPageFooter?: SlotLayout | undefined;
    evenPageHeader?: SlotLayout | undefined;
    evenPageFooter?: SlotLayout | undefined;
  };
  policy: HeaderFooterPolicy;
  /** Fallback marginTop from pageConfig — used when definition.marginTop is not set. */
  defaultMarginTop: number;
  /** Fallback marginBottom from pageConfig. */
  defaultMarginBottom: number;
  /** The band's block styles: the editor's, as every slot was measured with. */
  fontConfig: FontConfig;
  /** The document's default tab stop, which applies in its headers and footers too. */
  defaultTabStop: unknown;
  /** The number physical page `page` shows, counted from the document's page-number start. */
  shownPageNumber: (page: number) => number;
}

/**
 * A header or footer as part of its document, to be laid out: the
 * document's default tab stop applies in it, as in Word, whether the band
 * is measured or being edited.
 */
export function asPartOf(part: Node, defaultTabStop: unknown): Node {
  return part.type.create({ ...part.attrs, defaultTabStop: defaultTabStop ?? null }, part.content, part.marks);
}

/** Narrows a ChromeContribution payload back to this contributor's own. */
export function isResolvedHeaderFooter(value: unknown): value is ResolvedHeaderFooter {
  if (typeof value !== "object" || value === null) return false;
  return "policy" in value && "slots" in value
    && "shownPageNumber" in value && typeof value.shownPageNumber === "function";
}

/** Whether a mini-doc holds any node in `types`. */
function holds(miniDoc: Node, types: ReadonlySet<string>): boolean {
  let found = false;
  miniDoc.descendants((node) => {
    if (types.has(node.type.name)) found = true;
    return !found;
  });
  return found;
}

/** Whether any slot holds a token whose width follows the document's page count. */
function countsPages(slots: ResolvedHeaderFooter["slots"]): boolean {
  return Object.values(slots).some(
    (slot) => slot !== undefined && holds(slot.doc, PAGE_COUNT_TOKENS),
  );
}

const PER_PAGE_TOKENS: ReadonlySet<string> = new Set([PER_PAGE_TOKEN]);

function measureSlot(
  fontConfig: FontConfig,
  def: HeaderFooterDefinition | undefined,
  input: PageChromeMeasureInput,
  activeEditingGap: number,
  totalPages: number,
): SlotLayout | undefined {
  if (!def) return undefined;

  const schema = input.doc.type.schema;
  const miniDoc = asPartOf(schema.nodeFromJSON(def.content), input.doc.attrs["defaultTabStop"]);

  const arrange = (): DocumentLayout => runMiniPipeline(miniDoc, {
    pageConfig: input.pageConfig,
    measurer: input.measurer,
    fontConfig,
    ...(input.fonts ? { fonts: input.fonts } : {}),
    ...(input.fontModifiers ? { fontModifiers: input.fontModifiers } : {}),
    // Required, not optional: the tokens declare no size of their own, so
    // without their strategies there is nothing to reserve and they vanish.
    ...(input.inlineRegistry ? { inlineRegistry: input.inlineRegistry } : {}),
  });

  const lastShown = shownPageNumber(input.doc, totalPages);
  const widest = digitsIn(lastShown);
  // Keep the widest number as the paint fallback. Its arrangement need not
  // be tallest: wrapping can distribute tall inline objects across more lines
  // when the page-number token is narrower.
  const layout = arrangedForPage(lastShown, totalPages, arrange);
  let natural = layout.totalContentHeight ?? 0;

  let byDigits: Map<number, DocumentLayout> | undefined;
  // Only a page number differs from page to page. A band holding just the
  // total prints one string everywhere, so arranging it repeatedly would
  // produce identical layouts at the cost of a mini-pipeline apiece.
  if (widest > 1 && holds(miniDoc, PER_PAGE_TOKENS)) {
    byDigits = new Map([[widest, layout]]);
    for (let digits = 1; digits < widest; digits++) {
      // Any number of this width does: the token reserves widest-digit times
      // digit count, so every number with the same digit count arranges alike.
      const measured = arrangedForPage(10 ** (digits - 1), totalPages, arrange);
      byDigits.set(digits, measured);
      natural = Math.max(natural, measured.totalContentHeight ?? 0);
    }
  }

  // A slot that states its gap — an imported Word band states 0 — keeps it, so
  // the body lands where its author put it. One that does not leaves room for
  // the editing ribbon. Decided once per layout, in `reservedHeight`: canvas
  // and PDF read the same metrics.
  const gap = def.margin ?? activeEditingGap;
  const reservedHeight = Math.max(natural + gap, def.minHeight ?? 0);
  return { doc: miniDoc, layout, ...(byDigits ? { byDigits } : {}), reservedHeight, gap };
}

/**
 * Resolve all header/footer slots and return a ChromeContribution.
 * Heights vary by page — first, odd and even — via the `topForPage` /
 * `bottomForPage` closures.
 *
 * `activeEditingGap` — the gap of a slot that sets no `margin` of its
 * own, which the React `HeaderFooterRibbon` fills while a band is being
 * edited; the default React wiring passes 28, its height. Headless
 * callers (PDF-only `ServerEditor`, non-React renders) pass 0, reserving
 * no whitespace for a UI that isn't drawn.
 *
 * The value is plumbed in from `HeaderFooter.configure({
 * activeEditingGap })` via `addPageChrome().measure`, applied in
 * `measureSlot`, and baked into `slot.reservedHeight`. The layout
 * aggregator folds that into `metrics.contentTop`; both canvas paint
 * and PDF chrome render read those metrics unchanged. Decided once
 * per layout run, no later override — see the `HeaderFooterOptions`
 * docstring for the dual-use editor caveat.
 */
export function resolveChrome(
  policy: HeaderFooterPolicy,
  input: PageChromeMeasureInput,
  ctx: LayoutIterationContext,
  activeEditingGap: number,
): ChromeContribution {
  // How many pages the document has decides how wide a page-number token can
  // get, and measureSlot arranges the band once per width from it. Read it from
  // the flow rather than the token context, which paint rewrites per page as it
  // draws — otherwise a measurement answers from whichever page was drawn last.
  //
  // Only this run's flow counts as knowing. A remembered count is a starting
  // guess: the previous run's may predate the edit being laid out, and while a
  // document streams in it belongs to a partial layout — a lower bound, so a
  // late page falls back to the widest arrangement until the final chunk.
  // Accepted deliberately: nothing better exists mid-stream, and refusing it
  // would make every chunk exhaust the aggregator instead of converging.
  const verifiedPageCount = ctx.currentFlowLayout?.pages.length ?? null;
  const assumedPageCount =
    verifiedPageCount ?? ctx.previousRunFlowLayout?.pages.length ?? 1;

  const fontConfig = chromeFontConfigOf(input.fontConfig);
  const resolved: ResolvedHeaderFooter = {
    policy,
    fontConfig,
    defaultTabStop: input.doc.attrs["defaultTabStop"],
    shownPageNumber: (page) => shownPageNumber(input.doc, page),
    defaultMarginTop: input.pageConfig.margins.top,
    defaultMarginBottom: input.pageConfig.margins.bottom,
    slots: {
      defaultHeader: measureSlot(fontConfig, policy.defaultHeader, input, activeEditingGap, assumedPageCount),
      defaultFooter: measureSlot(fontConfig, policy.defaultFooter, input, activeEditingGap, assumedPageCount),
      firstPageHeader: policy.differentFirstPage
        ? measureSlot(fontConfig, policy.firstPageHeader, input, activeEditingGap, assumedPageCount)
        : undefined,
      firstPageFooter: policy.differentFirstPage
        ? measureSlot(fontConfig, policy.firstPageFooter, input, activeEditingGap, assumedPageCount)
        : undefined,
      evenPageHeader: policy.differentOddEven
        ? measureSlot(fontConfig, policy.evenPageHeader, input, activeEditingGap, assumedPageCount)
        : undefined,
      evenPageFooter: policy.differentOddEven
        ? measureSlot(fontConfig, policy.evenPageFooter, input, activeEditingGap, assumedPageCount)
        : undefined,
    },
  };

  const slotContext = (pageNumber: number): SlotContext => ({ pageNumber, shownPageNumber: resolved.shownPageNumber(pageNumber) });

  const pick = (pageNumber: number, kind: "header" | "footer"): SlotLayout | undefined => {
    const key = resolveSlotKey(policy, slotContext(pageNumber), kind);
    return key ? resolved.slots[key] : undefined;
  };

  // Where each band ends, from its page edge: its distance from the edge, then
  // its content and gap. The body starts past this or the margin, the further.
  const headerTopForPage = (pageNumber: number): number => {
    const slot = pick(pageNumber, "header");
    if (!slot) return 0;
    const def = resolveSlot(policy, slotContext(pageNumber), "header");
    const marginTop = def?.marginTop ?? input.pageConfig.margins.top;
    return marginTop + slot.reservedHeight;
  };

  const footerBottomForPage = (pageNumber: number): number => {
    const slot = pick(pageNumber, "footer");
    if (!slot) return 0;
    const def = resolveSlot(policy, slotContext(pageNumber), "footer");
    const marginBottom = def?.marginBottom ?? input.pageConfig.margins.bottom;
    return marginBottom + slot.reservedHeight;
  };

  // Bands sit in the margins, measured from the page edge; a page without
  // one reports 0 and keeps its margin.
  return {
    topForPage: headerTopForPage,
    bottomForPage: footerBottomForPage,
    inTopMargin: true,
    inBottomMargin: true,
    topBandStart: (pageNumber: number) => {
      const def = resolveSlot(policy, slotContext(pageNumber), "header");
      return def?.marginTop ?? input.pageConfig.margins.top;
    },
    bottomBandStart: (pageNumber: number) => {
      const def = resolveSlot(policy, slotContext(pageNumber), "footer");
      return def?.marginBottom ?? input.pageConfig.margins.bottom;
    },
    payload: resolved,
    // This measurement is valid for the flow we were shown. If a wider token
    // wraps the band and causes new pagination, the aggregator must give us
    // that new flow before accepting convergence.
    stable: verifiedPageCount !== null || !countsPages(resolved.slots),
  };
}
