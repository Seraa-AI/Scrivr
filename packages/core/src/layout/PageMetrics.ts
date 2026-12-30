import type { FontModifier } from "../extensions/types";
import type { FontResolutionId, LayoutFontResolver } from "../fonts/layoutResolver";
import type { FontResolution } from "../fonts/types";
/**
 * Per-page layout metrics — lets chrome contributors (headers, footers,
 * footnotes) reserve vertical space without raw margin arithmetic.
 */

import type { Node } from "prosemirror-model";
import type { DocumentLayout, PageConfig } from "./PageLayout";
import type { FontConfig } from "./FontConfig";
import type { TextMeasurerLike } from "./TextMeasurer";
import type { MarkDecorator } from "../extensions/types";
import type { BlockRegistry, InlineRegistry } from "./BlockRegistry";
import type { ResolvedTheme } from "../model/theme";
import type { PageStart } from "./layoutItems";

/** Geometry for a single page, derived from PageConfig + chrome reservations. */
export interface PageMetrics {
  /** 1-based page number. */
  pageNumber: number;
  /** Y where flow content starts: past the top margin, or past chrome there that reaches further (see `ChromeContribution.topForPage`). */
  contentTop: number;
  /** Y where flow content ends: short of the bottom margin, or of chrome there that reaches further (see `ChromeContribution.bottomForPage`). */
  contentBottom: number;
  /** contentBottom - contentTop. */
  contentHeight: number;
  /** pageWidth - margins.left - margins.right. */
  contentWidth: number;
  /** Y of the header band top: its distance from the top edge, or margins.top. */
  headerTop: number;
  /** Y of the footer band top. */
  footerTop: number;
  /** Resolved header height for this page. 0 when no chrome contributor. */
  headerHeight: number;
  /** Resolved footer height for this page. 0 when no chrome contributor. */
  footerHeight: number;
}

/**
 * Whether two pages reserve identical space.
 *
 * Layout reuses a saved pagination — a resumed chunk, a cached tail, a chrome
 * iteration that moved nothing — only when this holds. Every field is named
 * rather than discovered from the object, so adding one to `PageMetrics` is a
 * compile error here instead of a comparison that quietly stops checking it.
 */
export function samePageMetrics(a: PageMetrics, b: PageMetrics): boolean {
  return a.pageNumber === b.pageNumber
    && a.contentTop === b.contentTop
    && a.contentBottom === b.contentBottom
    && a.contentHeight === b.contentHeight
    && a.contentWidth === b.contentWidth
    && a.headerTop === b.headerTop
    && a.headerHeight === b.headerHeight
    && a.footerTop === b.footerTop
    && a.footerHeight === b.footerHeight;
}

export type PageFlowMetrics = Pick<PageMetrics, "contentTop" | "contentHeight">;

/**
 * Page starts for a finished layout: `pageStarts[p - 1]` is the global flow Y
 * where page `p`'s content begins.
 *
 * Derived once from the layout's own `metrics`, so consumers read an array
 * rather than re-summing every page before the one they asked about.
 *
 * Distinct from {@link PageGeometry}, which answers the same question *during*
 * a layout run and therefore has to grow on demand — layout decides the
 * page count as it goes. This one is built after that count is known.
 */
export function buildPageStarts(
  pageConfig: PageConfig,
  metrics: readonly PageFlowMetrics[],
): number[] {
  const first = metrics[0]?.contentTop ?? pageConfig.margins.top;
  // Pageless has a single continuous flow: every page shares one origin.
  if (pageConfig.pageless) return metrics.map(() => first);

  const starts: number[] = [];
  let y = first;
  for (const m of metrics) {
    starts.push(y);
    y += m.contentHeight;
  }
  return starts;
}

/**
 * Page starts in continuous flow space, and the inverse lookup from a flow Y
 * back to its page.
 *
 * A page's start is the running sum of every earlier page's contentHeight, so
 * the two queries are a prefix sum and a predecessor search over it. Computing
 * them from `metricsFor` on demand — as `pageStartGlobalForMetrics` does —
 * makes `startOf` cost O(pages) and `pageAt` cost O(pages²), which is why a
 * per-block page lookup during layout turned the pass cubic in document size.
 *
 * The prefix array is grown on demand rather than built upfront: layout
 * decides the page count as it goes, so the total is not known when the flow
 * stage starts asking.
 */
export interface PageGeometry {
  /** Metrics for a page. Memoized — repeated lookups are free. */
  metricsFor(pageNumber: number): PageMetrics;
  /** Global flow Y where `pageNumber`'s content begins. */
  startOf(pageNumber: number): number;
  /** Global flow Y where `pageNumber`'s content ends. */
  bottomOf(pageNumber: number): number;
  /** The page whose content range contains `globalY`. */
  pageAt(globalY: number): number;
  /** The full-width region of the page holding `globalY`. */
  regionAt(globalY: number): FlowRegion;
  /** The first region of a page whose content is laid out in `boxes`. */
  regionOn(pageNumber: number, boxes: readonly RegionBox[]): FlowRegion;
  /**
   * The region after `region`, the only way layout moves on to more space: the
   * next box beside it, then the next page. A break goes straight to the page
   * it starts, laid out in `boxes`.
   */
  regionAfter(region: FlowRegion, pageStart?: PageStart, boxes?: readonly RegionBox[]): FlowRegion;
  /** The first region of `boxes` opened at `y` on `region`'s page, below what is there; on the next page when nothing is left of it. */
  regionBelow(region: FlowRegion, y: number, boxes: readonly RegionBox[]): FlowRegion;
}

/** One of the boxes, side by side, a run fills in order. `x` is from the content area's left edge. */
export interface RegionBox {
  readonly x: number;
  readonly width: number;
}

/**
 * The space a flow fills: one box of a page's content area, from `top` to
 * `bottom` in flow coordinates. The regions of one group share both, so a
 * later region is not a lower one.
 */
export interface FlowRegion {
  readonly page: number;
  readonly top: number;
  /** Infinity when nothing bounds it. */
  readonly bottom: number;
  /** The group's boxes, and which of them this is. */
  readonly boxes: readonly RegionBox[];
  readonly box: number;
  /** Its left edge on the page. */
  readonly x: number;
  readonly width: number;
  /** The page's first space: what fits nowhere is laid here. */
  readonly opensPage: boolean;
}

export const sameBoxes = (a: readonly RegionBox[], b: readonly RegionBox[]): boolean =>
  a === b || (a.length === b.length && a.every((box, i) => box.x === b[i]?.x && box.width === b[i]?.width));

/** Whether two regions are filled together: the same boxes, opened at the same place. */
export const sameGroup = (a: FlowRegion, b: FlowRegion): boolean =>
  a.page === b.page && a.top === b.top && sameBoxes(a.boxes, b.boxes);

export const sameRegion = (a: FlowRegion, b: FlowRegion): boolean => a === b || (a.box === b.box && sameGroup(a, b));

/** Whether `a` is filled before `b`. */
export const comesBefore = (a: FlowRegion, b: FlowRegion): boolean =>
  a.page !== b.page ? a.page < b.page : a.top !== b.top ? a.top < b.top : a.box < b.box;

function pageAfter(page: number, pageStart: PageStart | undefined): number {
  let target = page + 1;
  if (pageStart === "evenPage" && target % 2 !== 0) target++;
  if (pageStart === "oddPage" && target % 2 === 0) target++;
  return target;
}

export function createPageGeometry(
  pageConfig: PageConfig,
  resolved: ResolvedChrome,
): PageGeometry {
  const metrics = new Map<number, PageMetrics>();
  // starts[p] = global Y of page p's content top. Index 0 is unused so page
  // numbers index the array directly.
  const starts: number[] = [];
  let highest = 0;

  const metricsFor = (pageNumber: number): PageMetrics => {
    let m = metrics.get(pageNumber);
    if (m === undefined) {
      m = computePageMetrics(pageConfig, resolved, pageNumber);
      metrics.set(pageNumber, m);
    }
    return m;
  };

  /** Extend the prefix array so `starts[pageNumber]` is defined. */
  const growTo = (pageNumber: number): void => {
    if (highest === 0) {
      starts[1] = metricsFor(1).contentTop;
      highest = 1;
    }
    while (highest < pageNumber) {
      starts[highest + 1] = starts[highest]! + metricsFor(highest).contentHeight;
      highest++;
    }
  };

  const startOf = (pageNumber: number): number => {
    if (pageConfig.pageless) return metricsFor(1).contentTop;
    growTo(pageNumber);
    return starts[pageNumber]!;
  };

  const bottomOf = (pageNumber: number): number => startOf(pageNumber) + metricsFor(pageNumber).contentHeight;
  const fullWidth: readonly RegionBox[] = [{ x: 0, width: pageConfig.pageWidth - pageConfig.margins.left - pageConfig.margins.right }];
  const regionOf = (page: number, boxes: readonly RegionBox[], box = 0, top = startOf(page)): FlowRegion => {
    const at = boxes[box];
    if (!at) throw new Error(`a group of ${boxes.length} boxes has no box ${box}`);
    return {
      page, top, bottom: pageConfig.pageless ? Infinity : bottomOf(page),
      boxes, box, x: pageConfig.margins.left + at.x, width: at.width,
      opensPage: box === 0 && top === startOf(page),
    };
  };

  const pageAt = (globalY: number): number => {
    if (pageConfig.pageless) return 1;
    // Materialize far enough that globalY falls inside the known range,
    // doubling so an unbounded Y costs O(log) growth steps rather than O(n).
    growTo(1);
    let bound = Math.max(highest, 1);
    while (globalY >= starts[bound]! + metricsFor(bound).contentHeight) {
      bound *= 2;
      growTo(bound);
    }
    // Greatest page whose start is <= globalY.
    let lo = 1;
    let hi = bound;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= globalY) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  return {
    metricsFor,
    startOf,
    bottomOf,
    pageAt,
    regionAt: (globalY) => regionOf(pageAt(globalY), fullWidth),
    regionOn: regionOf,
    regionAfter: (region, pageStart, boxes = region.boxes) => {
      if (pageConfig.pageless) return region;
      if (!pageStart && region.box + 1 < region.boxes.length) return regionOf(region.page, region.boxes, region.box + 1, region.top);
      return regionOf(pageAfter(region.page, pageStart), boxes);
    },
    regionBelow: (region, y, boxes) =>
      y < region.bottom ? regionOf(region.page, boxes, 0, y) : regionOf(region.page + 1, boxes),
  };
}

/** One chrome contribution (header, footer, footnote band, etc.). */
export interface ChromeContribution {
  /**
   * Space reserved from the TOP of the page (px), added to margins.top. With
   * `inTopMargin`, where the band ends, from the page edge instead: the body
   * starts below the larger of it and margins.top, and 0 — no band on this
   * page — keeps the margin.
   */
  topForPage(pageNumber: number): number;
  /** As `topForPage`, from the BOTTOM of the page. */
  bottomForPage(pageNumber: number): number;
  /** `topForPage` is a band in the top margin, measured from the page edge, as Word places a header. */
  inTopMargin?: boolean;
  /** `bottomForPage` is a band in the bottom margin, measured from the page edge, as Word places a footer. */
  inBottomMargin?: boolean;
  /** Where the top band starts (px from page edge): the metrics' headerTop. */
  topBandStart?: (pageNumber: number) => number;
  /** Where the bottom band starts (px from page bottom): what footerHeight is measured from. */
  bottomBandStart?: (pageNumber: number) => number;
  /** Opaque state routed back to the contributor at paint time. */
  payload?: unknown;
  /**
   * True when this contribution is valid for currentFlowLayout. On the first
   * iteration, true declares that it does not need flow feedback. The loop
   * rechecks contributors if their output causes another pagination.
   */
  stable: boolean;
  /** Extra pages needed after the last natural page (e.g. footnote overflow). */
  syntheticPages?: number;
}

/** Aggregated chrome contributions for one layout run. */
export interface ResolvedChrome {
  contributions: Record<string, ChromeContribution>;
  /** Bumps when any contributor's output changes — invalidates placement cache. */
  metricsVersion: number;
}

/** Compute PageMetrics for one page from config + chrome reservations. Pure, no caching. */
export function computePageMetrics(
  config: PageConfig,
  resolved: ResolvedChrome,
  pageNumber: number,
): PageMetrics {
  const { pageWidth, pageHeight, margins } = config;

  let headerHeight = 0;
  let footerHeight = 0;
  let topBandInMargin = false;
  let bottomBandInMargin = false;

  for (const contribution of Object.values(resolved.contributions)) {
    // A band in the margin on this page; a page it has none on keeps its margin.
    const top = contribution.topForPage(pageNumber);
    if (contribution.inTopMargin) {
      if (top > 0) {
        headerHeight = top;
        topBandInMargin = true;
      }
    } else {
      headerHeight += top;
    }

    if (!config.pageless) {
      const bottom = contribution.bottomForPage(pageNumber);
      if (contribution.inBottomMargin) {
        if (bottom > 0) {
          footerHeight = bottom;
          bottomBandInMargin = true;
        }
      } else {
        footerHeight += bottom;
      }
    }
  }

  // A band measured from the page edge sits in the margin, as Word's does: the
  // body starts below the margin, or below the band when it reaches further.
  const contentTop = topBandInMargin ? Math.max(margins.top, headerHeight) : margins.top + headerHeight;
  const contentBottom = config.pageless
    ? pageHeight
    : bottomBandInMargin
      ? pageHeight - Math.max(margins.bottom, footerHeight)
      : pageHeight - margins.bottom - footerHeight;
  const contentHeight = contentBottom - contentTop;
  const contentWidth = pageWidth - margins.left - margins.right;

  return {
    pageNumber,
    contentTop,
    contentBottom,
    contentHeight,
    contentWidth,
    headerTop: topBandInMargin ? computeBandStart(resolved, pageNumber, "top", margins.top) : margins.top,
    // A footer keeps its distance from the bottom edge, wherever the body ends.
    footerTop: config.pageless
      ? pageHeight
      : bottomBandInMargin ? pageHeight - footerHeight : contentBottom,
    headerHeight: topBandInMargin
      ? headerHeight - computeBandStart(resolved, pageNumber, "top", margins.top)
      : headerHeight,
    footerHeight: bottomBandInMargin
      ? footerHeight - computeBandStart(resolved, pageNumber, "bottom", margins.bottom)
      : footerHeight,
  };
}

/** Zero-contributor default — produces the same metrics as raw margin arithmetic. */
export const EMPTY_RESOLVED_CHROME: ResolvedChrome = Object.freeze({
  contributions: Object.freeze({} as Record<string, never>),
  metricsVersion: 0,
});

/** Where the band in the margin starts, from its page edge. */
function computeBandStart(
  resolved: ResolvedChrome,
  pageNumber: number,
  side: "top" | "bottom",
  fallback: number,
): number {
  for (const contribution of Object.values(resolved.contributions)) {
    if (side === "top" && contribution.inTopMargin && contribution.topBandStart) {
      return contribution.topBandStart(pageNumber);
    }
    if (side === "bottom" && contribution.inBottomMargin && contribution.bottomBandStart) {
      return contribution.bottomBandStart(pageNumber);
    }
  }
  return fallback;
}

// ── Page chrome contributor API ─────────────────────────────────────────────
// Plugins (HeaderFooter, Footnotes, margin notes) implement
// PageChromeContribution and register it via Extension.addPageChrome(). The
// aggregator loop in aggregateChrome.ts verifies contributor stability against
// the resulting page geometry, bounded by MAX_ITERATIONS.

/** Input passed to every contributor's measure() call. */
export interface PageChromeMeasureInput {
  doc: Node;
  pageConfig: PageConfig;
  measurer: TextMeasurerLike;
  fontConfig: FontConfig;
  fonts?: LayoutFontResolver;
  fontModifiers?: Map<string, FontModifier>;
  /** Contributors forward this to runMiniPipeline so their atoms measure themselves. */
  inlineRegistry?: InlineRegistry;
}

/**
 * Per-iteration context threaded through measure() so contributors can detect
 * stability, seed from the previous run, and read the flow layout produced by
 * the previous iteration.
 */
export interface LayoutIterationContext {
  /** Monotonic run id — increments once per full layout run. */
  runId: number;
  /** 1-indexed iteration within the current run. */
  iteration: number;
  /** Hard cap before the aggregator gives up. */
  maxIterations: number;
  /** Contributor payload from the previous iteration of THIS run (null on iter 1). */
  previousIterationPayload: unknown | null;
  /** Contributor payload from the previous RUN's final iteration (null on first run). */
  previousRunPayload: unknown | null;
  /** Flow layout produced using the previous iteration's chrome (null on iter 1). */
  currentFlowLayout: DocumentLayout | null;
  /** Flow layout from the previous run's final iteration (null on first run). */
  previousRunFlowLayout: DocumentLayout | null;
}

/** Input passed to every contributor's render() call during content-canvas paint. */
export interface PageChromePaintContext {
  ctx: CanvasRenderingContext2D;
  /**
   * Faces this layout measured against, so chrome text is painted with what
   * its face does not supply — the same stand-ins the body and the exporter
   * draw. Absent when there is no font provider.
   */
  fontResolutions?: ReadonlyMap<FontResolutionId, FontResolution>;
  /**
   * The resolver the page was measured with. A contributor that lays its own
   * content out — a header being edited — has to use this one, or its geometry
   * and the stored geometry come from different faces.
   */
  fontResolver?: LayoutFontResolver;
  /** The same mark-to-font modifiers used to measure this layout. */
  fontModifiers?: Map<string, FontModifier>;
  pageNumber: number;
  totalPages: number;
  metrics: PageMetrics;
  pageConfig: PageConfig;
  /** This contributor's payload from the final measure() call of the last run. */
  payload: unknown;
  /** Text measurer — for rendering mini-layout blocks in chrome bands. */
  measurer: TextMeasurerLike;
  /** Mark decorators from extensions — for rendering styled text in chrome bands. */
  markDecorators?: Map<string, MarkDecorator>;
  /** Block registry — dispatches block rendering to the correct strategy. */
  blockRegistry?: BlockRegistry;
  /** Inline object registry — renders inline images, widgets, etc. */
  inlineRegistry?: InlineRegistry;
  /**
   * Resolved theme shared with the body — surfaces never store their own
   * theme; they read through the editor's resolved theme so dark-mode toggles
   * apply uniformly to body and chrome bands without surface-side refresh.
   */
  theme: ResolvedTheme;
}

/** Plugin-facing contributor registered via Extension.addPageChrome(). */
export interface PageChromeContribution {
  /** Unique name — routes payload back to render(). Namespace by extension. */
  name: string;
  /** Measure once per iteration; returns reserved space + stability signal. */
  measure(
    input: PageChromeMeasureInput,
    ctx: LayoutIterationContext,
  ): ChromeContribution;
  /** Paint this contributor's chrome band for one page. */
  render(ctx: PageChromePaintContext): void;
}
