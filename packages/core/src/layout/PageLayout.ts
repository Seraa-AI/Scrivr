import { Node } from "prosemirror-model";
import type { FontResolutionId, LayoutFontResolver } from "../fonts/layoutResolver";
import type { FontResolution } from "../fonts/types";
import type { FontModifier } from "../extensions/types";
import type { TextMeasurerLike } from "./TextMeasurer";
import {
  FontConfig,
  defaultFontConfig,
  DEFAULT_FONT_FAMILY,
  BlockStyle,
  applyDocumentSpacing,
  applyPageFont,
  blockStyleOf,
  sameBlockStyle,
} from "./FontConfig";
import { layoutBlock, LayoutBlock, type LayoutBlockKind, type LaidRegion } from "./BlockLayout";
import type { InlineRegistry } from "./BlockRegistry";
import { isSpacerLine, type LayoutLine } from "./LineBreaker";
import type { MarkerLine } from "./BlockLayout";
import type { LaidMarker, MarkerFace } from "./markers";
import {
  anchoredOf,
  floats,
  wrapDistanceOf,
  type AnchoredObjectPlacement,
  type WrapDistance,
  type WrapMode,
} from "./AnchoredObjects";
import {
  samePageMetrics,
  buildPageStarts,
  createPageGeometry,
  EMPTY_RESOLVED_CHROME,
  sameBoxes,
  type FlowRegion,
  type PageGeometry,
  type PageMetrics,
  type ResolvedChrome,
  type PageChromeContribution,
  type PageChromeMeasureInput,
  type RegionBox,
} from "./PageMetrics";
import { enterRegion, regionOfBlock } from "./pageRegions";
import { boxesAt, layoutRunsOf, type LayoutRun } from "../model/sectionFlow";
import {
  collectLayoutItems,
  itemSpacing,
  laidMarkerOf,
  measureWithMarker,
  pageStartPast,
  resolveItem,
  type LayoutItem,
  type MarkerPlacement,
  type PageStart,
  type ResolvedItem,
} from "./layoutItems";
import {
  assignGlobalY,
  PAGE_TOP,
  OVERFLOW_TOP,
  flowCursorAfter,
  landFrom,
  pageLocalYForGlobalY,
  positionOf,
  type FilledFlow,
  type FlowCursor,
  type FlowPart,
  type FlowPosition,
  type GroupReach,
  type SpaceAbove,
} from "./FlowPlacement";
export { collapseMargins } from "./FlowPlacement";
import { resolveAnchoredObjects } from "./AnchoredObjectSolver";
import { runChromeLoop } from "./aggregateChrome";

export interface PageConfig {
  pageWidth: number;
  pageHeight: number;
  margins: { top: number; right: number; bottom: number; left: number };
  /**
   * Document-level default font family (e.g. "Georgia, serif" or "Inter, sans-serif").
   * When set, overrides the font family in every block style — paragraph, headings, etc.
   * Font sizes and weights defined by each block style are preserved.
   * Absent = use whatever family is declared in each block style.
   */
  fontFamily?: string;
  /**
   * When true, pagination is disabled. All blocks land on a single virtual page
   * and `y` grows unbounded. The tile renderer uses `DocumentLayout.totalContentHeight`
   * to size the scroll container. `pageHeight` is unused in this mode.
   */
  pageless?: boolean;
}

export interface LayoutPage {
  pageNumber: number;
  /** In reading order: column by column, so not always top to bottom. */
  blocks: LayoutBlock[];
  /**
   * The spaces its blocks fill, in reading order, when they are not one
   * full-width space: columns, and what is above or below them.
   */
  regions?: ContentRegion[];
}

/** One of a page's spaces, in page coordinates. Regions beside each other share `y` and `height`. */
export interface ContentRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * One part of one source block — the atom the tile renderer paints. A block
 * split across pages or columns has one per part.
 *
 * In reading order, page by page. Pageless has no regions side by side, so
 * there it is also top to bottom, which the tile renderer's binary search needs.
 */
export interface LayoutFragment {
  /** 0-based index of this part within its source block. 0 for unsplit. */
  fragmentIndex: number;
  /** Total parts this source block was split into. 1 for unsplit. */
  fragmentCount: number;
  /** nodePos of the original unsplit source block. */
  sourceNodePos: number;
  /** Page number (1-based). */
  page: number;
  /** Left edge in page-local coordinates. */
  x: number;
  /** Top edge in page-local coordinates. */
  y: number;
  /** Width of the block content area. */
  width: number;
  /** Height of this fragment (lines only, no spaceBefore/spaceAfter). */
  height: number;
  /**
   * Index of the first line in block.lines that this fragment renders.
   * Always 0 in the current implementation — reserved for the future
   * shared-FlowBlock.lines optimization where all fragments of a split
   * block point into a single LayoutLine[] without copying.
   */
  lineStart: number;
  /** Number of lines this fragment renders (block.lines.length). */
  lineCount: number;
  /** The LayoutBlock this fragment was produced from — used by drawBlock(). */
  block: LayoutBlock;
}

export interface DocumentLayout {
  pages: LayoutPage[];
  pageConfig: PageConfig;
  /**
   * Every face this layout measured against, by the id its spans carry.
   * Absent when the editor has no font provider — nothing was resolved, so
   * there is nothing to claim. A consumer reproducing this geometry reads
   * these rather than deriving its own answer from the family names.
   *
   * Cumulative for the coordinator's lifetime so ids on cached spans stay
   * resolvable; it therefore holds faces the document no longer uses. Read
   * the spans, not this table, to describe the document as it stands.
   */
  fontResolutions?: ReadonlyMap<FontResolutionId, FontResolution>;
  /**
   * Increments on every layout run. PageRenderer checks this before drawing
   * to abort stale renders when the document changes mid-scroll.
   */
  version: number;
  /**
   * Total scroll height of the document in CSS pixels.
   * Paged mode:   pages.length * pageHeight  (computed by runPipeline).
   * Pageless mode: final block bottom + bottom margin (computed by runPipeline).
   * Used by TileManager to size the scroll container.
   */
  totalContentHeight: number;
  /**
   * True when the layout was stopped early via `maxBlocks`. Blocks beyond the
   * cutoff have not been measured, and a float among them can still change the
   * last pages. Editor schedules a background pass to complete the layout.
   */
  isPartial?: boolean;
  /**
   * Saved cursor state for incremental chunked layout. Present when
   * isPartial:true. Pass back via PageLayoutOptions.resumption to continue where
   * this run stopped.
   */
  resumption?: LayoutResumption;
  /**
   * Anchored objects (non-inline images) placed by Stage 3.
   * Each placement has page-local coordinates for the renderer and the
   * structural anchor info needed for hit-testing and selection.
   */
  anchoredObjects?: AnchoredObjectPlacement[];
  /**
   * Flat fragment index — one entry per part of each block, in reading order.
   * In pageless mode that is top to bottom, so the tile renderer can binary
   * search it. Absent on partial (streaming) layouts.
   */
  fragments?: LayoutFragment[];
  /**
   * Fragments grouped by page (0-indexed: fragmentsByPage[pageNumber - 1]).
   * Used by the tile renderer for O(1) lookup in paged mode.
   * Absent on partial (streaming) layouts.
   */
  fragmentsByPage?: LayoutFragment[][];

  // ── Multi-surface layout fields ───────────────────────────────────────────
  //
  // Optional so older call sites that construct DocumentLayout literals
  // without them continue to compile. Consumers that rely on the values
  // check for presence or fall back to legacy behavior.

  /** Per-page metrics, one entry per page. Optional for test fixtures. */
  metrics?: PageMetrics[];

  /**
   * Global flow Y where each page's content begins — the prefix sum over
   * `metrics`, aligned with it 1:1. Carried on the layout so hit-testing and
   * pointer geometry read a page's origin instead of summing the pages before
   * it on every event.
   */
  pageStarts?: number[];

  /** Which run laid it out. Currently aliased to `version`. */
  runId?: number;
  /** Whether the chrome aggregator converged. Always "stable" until iterative contributors exist. */
  convergence?: "stable" | "exhausted";
  /** How many iterations the chrome aggregator ran. Debug/telemetry only. */
  iterationCount?: number;
  /**
   * @internal
   * Chrome contributor payloads keyed by contribution.name. runPipeline always
   * writes an object (possibly empty); absent only on test fixtures that
   * bypass runPipeline. Seeds the next run's previousRunPayload.
   */
  chromePayloads?: Record<string, unknown>;
  /**
   * @internal
   * What this layout laid out, in order, boundaries included. The next run
   * compares it with its own to find the tail it may reuse. Absent on partial
   * (streaming) layouts.
   */
  items?: readonly LayoutItem[];
  /** @internal The boxes each run of `items` filled; a tail is reused only where these are the same. */
  runs?: readonly LayoutRun[];
}

/**
 * Saved cursor state from a partial layout pass.
 * Returned with isPartial:true; passed back as PageLayoutOptions.resumption to
 * go on from there. A float on the page it stopped on, or a chrome change,
 * makes the next run lay some of it out again, so a flow pass must not mutate it.
 */
export interface LayoutResumption {
  /** The flat item list — cached to avoid re-walking the doc. */
  items: LayoutItem[];
  /** Index of the first item that was NOT yet processed. */
  nextItemIndex: number;
  /** Geometry that placed the saved prefix. A mismatch forces a replay. */
  metrics: readonly PageMetrics[];
  /** Pages before the one being built. */
  completedPages: LayoutPage[];
  /** The page currently being built (may have partial blocks). */
  currentPage: LayoutPage;
  /** Where the next block goes on from. Absent until a block is laid out. */
  flowCursor?: FlowCursor;
  /** The floats placed so far, those in composite regions aside. */
  floats: readonly AnchoredObjectPlacement[];
  /**
   * The positions of the blocks floats moved from where they would start. A
   * restart never begins at one: laid again from its page's top, it would
   * start elsewhere.
   */
  movedByFloats: ReadonlySet<number>;
  /** Version of the pages so far. */
  version: number;
}

/**
 * Cached measurement result for a single block node.
 * Keyed by Node reference in a WeakMap — ProseMirror's structural sharing
 * guarantees that unchanged nodes keep the same JS object identity across
 * transactions, so pointer equality is a perfect cache key.
 *
 * All fields are position-independent: LayoutLine x-coordinates are relative
 * to the line origin, not the page. The entry holds while the block's width,
 * style and marker do (`isCacheHitFor`).
 */
export interface MeasureCacheEntry {
  /** Content width the block was measured at — another width is a miss */
  availableWidth: number;
  /**
   * The nodePos at which these lines were last measured. The positions in them
   * are absolute and must be adjusted when the block shifts in the document.
   */
  nodePos: number;
  /** Mirrors `LayoutBlock.kind` so consumers can route without re-measuring. */
  kind: LayoutBlockKind;
  height: number;
  lines: LayoutLine[];
  /** A composite unit's regions, laid out. */
  regions?: LaidRegion[];
  /** A composite unit's own data. */
  unitData?: unknown;
  spaceBefore: number;
  spaceAfter: number;
  blockType: string;
  align: BlockStyle["align"];
  /** The marker the block was measured with, and where; a different one is a cache miss. */
  marker?: MarkerPlacement;
  /** The first-line room its marker resolved to; every re-layout reuses it. */
  markerLine?: MarkerLine;
  /** The face its marker was measured in. */
  markerFace?: MarkerFace;
  /** The style it was measured in. Composite units are never cached, so have none. */
  style?: BlockStyle;
}

/**
 * Geometry-only config for buildBlockFlow — no page height since this stage
 * performs measurement only; landing decides where blocks go.
 */
export interface FlowConfig {
  margins: PageConfig["margins"];
  contentWidth: number;
  /** The boxes each run of blocks fills. Absent: one, the content's width. */
  runs?: readonly LayoutRun[];
}

/**
 * Measurement result for a single block in document flow order.
 * Position-independent — no page assignments: landing decides where it goes.
 */
export interface FlowBlock {
  /** Original ProseMirror node. */
  node: Node;
  /** The first-line room its marker resolved to; every re-layout reuses it. */
  markerLine?: MarkerLine;
  nodePos: number;
  /**
   * Mirrors `LayoutBlock.kind` so landing and the exclusion reflow can
   * route on the discriminator instead of probing `lines.length`. Page-break
   * markers are tagged `"leaf"` (no inline content of their own).
   */
  kind: LayoutBlockKind;
  /** Measured lines — position-independent (lineHeight only, no absolute Y). */
  lines: LayoutLine[];
  /** A composite unit's regions (y relative to the unit's top). */
  regions?: LaidRegion[];
  /** A composite unit's own data. */
  unitData?: unknown;
  /** True for the last unit of its composite. */
  lastUnit?: true;
  height: number;
  /** Block style spacing (styleKey-aware, e.g. list_item overrides paragraph). */
  spaceBefore: number;
  spaceAfter: number;
  availableWidth: number;
  blockType: string;
  align: BlockStyle["align"];
  marker?: LaidMarker;
  indentLeft: number;
  /** True if any line span is a zero-width anchored-object anchor. */
  hasAnchoredObject: boolean;
  /** djb2 hash of nodePos + textContent + availableWidth for incremental re-layout. */
  inputHash: number;
  /** Set on a boundary that starts a page: the page the next block starts on. */
  pageStart?: PageStart;
  /**
   * The boundary is a section's: the space after the block before it, which
   * the block past it keeps only the rest of its space before beyond.
   */
  startsSection?: { taken: number };
  /** Set on a boundary past which other boxes are filled, or the same ones afresh: those boxes. */
  opensRun?: readonly RegionBox[];
  /** True when the block measurement was a cache hit. */
  wasCacheHit: boolean;
  partKind?: "block" | "fragment";
  /** Where it starts, set by landing: its y in flow coordinates, in `region`. */
  globalY?: number;
  region?: FlowRegion;
  /** What its group holds before it (`FlowPosition.reach`). */
  reach?: GroupReach | undefined;
  /** Where it landed before any float moved it. */
  measuredAt?: FlowPosition;
  /** True when Stage 3 intentionally moved this flow. */
  solverPushedThisFlow?: boolean;
  /** How Stage 3 last filled this flow around floats, region by region. Absent when it did not. */
  filled?: FilledFlow;
  /** The lines this flow was measured with, kept once Stage 3 lays it out around floats. */
  measuredLines?: LayoutLine[];
}


/**
 * Clamp `placement.page` to the actual page count so downstream consumers
 * (PDF export, hit-testing, CharacterMap lookup) never reference a page that
 * doesn't exist. Under extreme inputs (huge image height + dense float
 * packing + yOffset extremes), the anchored-object solver can decide
 * `placement.page` based on geometry before pagination finalizes its page
 * count — if no flow content lands on the geometry-derived page, the page
 * list truncates and the placement keeps the higher index. The clamp keeps
 * `placement.y` untouched: the float was already painting off the bottom of
 * its target page; the visual is no worse, but every consumer that loops
 * over pages can now trust `placement.page <= layout.pages.length`.
 *
 * Applied only to the final layout: a partial one's page count is not settled.
 *
 * Returns the original array reference when no clamping was needed so the
 * common case stays allocation-free.
 *
 * @internal — used by `runPipeline`'s finalization. Not part of the
 * package's public API surface (`@scrivr/core` does not re-export it via
 * the barrel); exported here only so the internal test file can drive it
 * directly without re-creating a phantom-page scenario from end-to-end.
 */
export function clampPlacementsToPages(
  placements: AnchoredObjectPlacement[],
  pageCount: number,
): AnchoredObjectPlacement[] {
  if (pageCount === 0) return placements;
  let needsClamp = false;
  for (const p of placements) {
    if (p.page > pageCount) {
      needsClamp = true;
      break;
    }
  }
  if (!needsClamp) return placements;
  return placements.map((p) =>
    p.page > pageCount ? { ...p, page: pageCount } : p,
  );
}

/**
 * Images laid out inside composite regions, in page coordinates. A unit carries
 * its images unit-relative, so they are read off the units where pagination
 * put them.
 */
function regionFloatPlacements(
  pages: readonly LayoutPage[],
  geometry: PageGeometry,
): AnchoredObjectPlacement[] {
  const placements: AnchoredObjectPlacement[] = [];
  for (const page of pages) {
    const toGlobal = (localY: number) =>
      geometry.startOf(page.pageNumber) + localY - geometry.metricsFor(page.pageNumber).contentTop;
    // A composite nested in a region (a table in a cell) carries its own
    // regions' images, relative to its own top.
    const visit = (blocks: readonly LayoutBlock[], originY: number): void => {
      for (const block of blocks) {
        const unitTop = originY + block.y;
        for (const region of block.regions ?? []) {
          visit(region.blocks, unitTop);
          for (const f of region.floats ?? []) {
            const y = unitTop + f.y;
            placements.push({
              docPos: f.docPos,
              page: page.pageNumber,
              x: f.x,
              y,
              width: f.width,
              height: f.height,
              wrapMode: f.wrapMode,
              zIndex: f.zIndex,
              node: f.node,
              anchorGlobalY: toGlobal(unitTop + f.anchorY),
              anchorPage: page.pageNumber,
              globalY: toGlobal(y),
              regionPos: region.pos,
              ...(f.clamped ? { clamped: true } : {}),
              ...(f.stackOffset ? { stackOffset: f.stackOffset } : {}),
            });
          }
        }
      }
    };
    visit(page.blocks, 0);
  }
  return placements;
}

/** The end of the previous layout that this run's items end with too. */
interface ReusableTail {
  layout: DocumentLayout;
  /** From this document position on, the items are the previous layout's. */
  fromPos: number;
  /** How far the items moved in the document since. */
  shift: number;
}

/**
 * The previous layout's tail this run's items end with, if any. Counting cache
 * misses cannot find it: a deleted or a moved block is not one. Style is
 * compared because it sets only spacing, which is not measured; a changed
 * marker or width is a cache miss.
 */
function findReusableTail(items: readonly LayoutItem[], runs: readonly LayoutRun[], layout: DocumentLayout): ReusableTail | undefined {
  const previous = layout.items ?? [];
  let tail: ReusableTail | undefined;
  for (let back = 1; back <= Math.min(items.length, previous.length); back++) {
    const item = items[items.length - back]!;
    const before = previous[previous.length - back]!;
    const shift = item.nodePos - before.nodePos;
    if (item.node !== before.node || item.styleKey !== before.styleKey || (tail && tail.shift !== shift)) break;
    if (!sameBoxes(boxesAt(runs, item.nodePos), boxesAt(layout.runs ?? runs, before.nodePos))) break;
    tail = { layout, fromPos: item.nodePos, shift };
  }
  return tail;
}

/** A float's wrap distance on each side: none for a node that declares no placement. */
const distanceOf = (float: AnchoredObjectPlacement): WrapDistance => wrapDistanceOf(anchoredOf(float.node) ?? { margin: 0 });

/** Every side, so a change to any one re-wraps the text beside the float. */
function distanceDigest(float: AnchoredObjectPlacement): string {
  const { top, right, bottom, left } = distanceOf(float);
  return `${top},${right},${bottom},${left}`;
}

function pageRectsDigest(rects: readonly AnchoredObjectPlacement[] | undefined): string {
  if (!rects || rects.length === 0) return "";
  return rects
    .map((r) => `${r.page}:${r.x}:${r.x + r.width}:${r.y}:${r.y + r.height}:${r.wrapMode}:${r.docPos}:${distanceDigest(r)}`)
    .sort()
    .join("|");
}

/**
 * What every measuring stage needs and none of them decides.
 *
 * A bundle rather than a parameter list, so the next dependency costs a field
 * instead of an argument in three signatures.
 */
export interface MeasureContext {
  measurer: TextMeasurerLike;
  fontConfig: FontConfig;
  fontModifiers?: Map<string, FontModifier>;
  inlineRegistry?: InlineRegistry;
  measureCache?: WeakMap<Node, MeasureCacheEntry>;
  /** Answers what face a span is measured in. Absent when no provider. */
  fonts?: LayoutFontResolver;
}

export interface PageLayoutOptions {
  pageConfig: PageConfig;
  measurer: TextMeasurerLike;
  fontConfig?: FontConfig;
  /**
   * Pass the previous version so callers can increment it.
   * Defaults to 1 on first layout.
   */
  previousVersion?: number;
  /** Optional font modifier map from the ExtensionManager. Enables extensions to declare font effects. */
  fontModifiers?: Map<string, FontModifier>;
  /**
   * Answers what face each span is measured in. Supplied by an editor that has
   * a font provider; absent otherwise, and then nothing resolves.
   */
  fonts?: LayoutFontResolver;
  /**
   * Block measurement cache keyed by Node reference.
   * When provided, unchanged blocks (same ProseMirror Node object) skip the
   * layoutBlock call entirely — O(1) cache hit instead of O(chars) re-measure.
   * The Editor owns this WeakMap and passes it on every runPipeline call.
   */
  measureCache?: WeakMap<Node, MeasureCacheEntry>;
  /**
   * The layout of the immediately preceding run. Its unchanged tail is reused
   * instead of being placed again; the result is the same without it.
   */
  previousLayout?: DocumentLayout;
  /**
   * Streaming layout — stop after measuring this many blocks and return
   * a partial layout (`isPartial: true`). The Editor uses this to show the
   * first visible pages immediately, then completes the rest via
   * requestIdleCallback so the browser can paint without blocking.
   *
   * When undefined the full document is always laid out in one pass.
   */
  maxBlocks?: number;
  /**
   * Resume a chunked layout pass from a previous partial result. A chunk lays
   * out only new blocks, unless the page it stopped on holds a float (it starts
   * again from an earlier page) or chrome changed the page geometry (from the
   * document's start). The budget grows by what is laid out again, so every chunk advances
   * by a whole one.
   */
  resumption?: LayoutResumption;
  /**
   * Page chrome contributors from the ExtensionManager. Empty or omitted →
   * runChromeLoop takes the zero-contributor fast path (one iteration,
   * EMPTY_RESOLVED_CHROME, identical to pre-aggregator behaviour).
   */
  pageChromeContributions?: PageChromeContribution[];
  /** Inline object registry — enables dynamic measurement for tokens during layout. */
  inlineRegistry?: InlineRegistry;
}

/** A4 at 96dpi with ¾" (72px) margins */
export const defaultPageConfig: PageConfig = {
  pageWidth: 794,
  pageHeight: 1123,
  margins: { top: 72, right: 72, bottom: 72, left: 72 },
};

export const defaultPagelessConfig: PageConfig = {
  pageWidth: 885,
  pageHeight: 0,
  margins: { top: 40, right: 73, bottom: 40, left: 73 },
  pageless: true,
};

/**
 * runPipeline — top-level layout orchestrator.
 *
 * Drives the layout pipeline in order:
 *   Stage 1  buildBlockFlow                 — position-independent measurement
 *   Stage 2  assignGlobalY                  — where each flow lands
 *   Stage 3  resolveAnchoredObjects          — anchored-object placement/pushes
 *   Stage 4  paginateFlow                   — put the landed parts on pages
 *   Stage 5  buildFragments                 — fragment index
 *
 * Returns a fully positioned DocumentLayout. Does NOT touch the CharacterMap.
 * This function is the single source of truth for orchestration; both
 * LayoutCoordinator and tests call it instead of duplicating the logic.
 */
// Recursion guard — throws if runPipeline is called while already on the stack.
// Chrome contributors must use runMiniPipeline() instead.
let runPipelineDepth = 0;

/** Test-only: set the recursion depth counter to simulate re-entry. */
export function __setRunPipelineDepthForTest(n: number): void {
  runPipelineDepth = n;
}

export function runPipeline(
  doc: Node,
  options: PageLayoutOptions,
): DocumentLayout {
  // Recursion guard — use runMiniPipeline() from chrome contributor hooks.
  if (runPipelineDepth > 0) {
    throw new Error(
      "[runPipeline] recursive call detected. Chrome contributors must call " +
      "runMiniPipeline() from their measure() hook, not runPipeline(). " +
      "runPipeline invokes aggregateChrome which would re-enter every " +
      "contributor and infinite-loop.",
    );
  }
  runPipelineDepth++;
  try {
    return runPipelineBody(doc, options);
  } finally {
    runPipelineDepth--;
  }
}

/**
 * Flow pipeline result. Pages, metrics, and anchored-object placements are
 * populated; fragments are applied after the chrome-aggregator loop converges.
 * Chrome contributors re-run this per iteration via the aggregator.
 */
export interface FlowPipelineResult {
  /** Pass-1 DocumentLayout with pages, metrics, runId. No floats, no fragments. */
  layout: DocumentLayout;
  /** True when streaming cutoff stopped pagination mid-document. */
  isPartial: boolean;
  /** Geometry + font context used by the flow pipeline. */
  margins: PageConfig["margins"];
  pageWidth: number;
  contentWidth: number;
  fontConfig: FontConfig;
  fontModifiers: Map<string, FontModifier> | undefined;
  measurer: TextMeasurerLike;
  /** Y cursor at end of pagination — used for pageless totalContentHeight. */
  y: number;
  /** Anchored objects resolved before pagination. */
  anchoredObjects: AnchoredObjectPlacement[];
}

/** Where a run starts laying out, and what is already laid out before it. */
interface FlowStart {
  itemIndex: number;
  /** Pages finished before it. */
  pages: LayoutPage[];
  page: LayoutPage;
  flowCursor: FlowCursor;
}

function startOfPage(pageNumber: number, itemIndex: number, pages: LayoutPage[], geometry: PageGeometry, boxes: readonly RegionBox[], above: SpaceAbove): FlowStart {
  const region = geometry.regionOn(pageNumber, boxes);
  return { itemIndex, pages, page: newPage(pageNumber), flowCursor: { y: region.top, region, above } };
}

const copyOfPage = (page: LayoutPage): LayoutPage => ({
  ...page,
  blocks: [...page.blocks],
  ...(page.regions ? { regions: [...page.regions] } : {}),
});

/** Where the snapshot stopped. */
function afterSnapshot(snapshot: LayoutResumption, flowCursor: FlowCursor): FlowStart {
  return {
    itemIndex: snapshot.nextItemIndex,
    pages: [...snapshot.completedPages],
    page: copyOfPage(snapshot.currentPage),
    flowCursor,
  };
}

/**
 * The last page the snapshot reached that a restart can begin: one that starts
 * with a block of its own that no float moved there, with no float anchored
 * before that block on it or after. The restart keeps earlier pages' floats and places only those
 * anchored from this block on, so such a float would be lost.
 */
function lastPageToRestartFrom(snapshot: LayoutResumption, geometry: PageGeometry, config: FlowConfig, ctx: MeasureContext): FlowStart {
  for (const page of [snapshot.currentPage, ...[...snapshot.completedPages].reverse()]) {
    const first = page.blocks[0];
    if (!first || first.isContinuation || snapshot.movedByFloats.has(first.nodePos)) continue;
    const itemIndex = snapshot.items.findIndex((item) => item.nodePos === first.nodePos);
    if (itemIndex < 0) continue;
    const reachesBack = (float: AnchoredObjectPlacement): boolean => float.page >= page.pageNumber && float.docPos < first.nodePos;
    if (snapshot.floats.some(reachesBack)) continue;
    const pagesBefore = snapshot.completedPages.slice(0, page.pageNumber - 1);
    return startOfPage(page.pageNumber, itemIndex, pagesBefore, geometry, boxesOf(config, first.nodePos), spaceAboveFirstOnPage(snapshot.items, itemIndex, config, ctx));
  }
  return startOfPage(1, 0, [], geometry, boxesOf(config, 0), PAGE_TOP);
}

/** The boxes the block at `pos` fills. */
const boxesOf = (config: FlowConfig, pos: number): readonly RegionBox[] =>
  config.runs ? boxesAt(config.runs, pos) : [{ x: 0, width: config.contentWidth }];

/** Whether a boundary has columns on either side, so that what follows it is laid below them all. */
const opensRun = (config: FlowConfig, { node, nodePos }: LayoutItem): boolean =>
  boxesOf(config, nodePos).length > 1 || boxesOf(config, nodePos + node.nodeSize).length > 1;

/** The box a block is measured in: its run's first, which the others are as wide as. */
function measuringBox(config: FlowConfig, pos: number): { x: number; width: number } {
  const first = boxesOf(config, pos)[0];
  if (!first) throw new Error("a run with no box");
  return { x: config.margins.left + first.x, width: first.width };
}

/**
 * What a page's first block, laid again from, collapses its space before
 * against: the document's start or a break just before it, or nothing where
 * an overflow put it there.
 */
function spaceAboveFirstOnPage(items: readonly LayoutItem[], itemIndex: number, config: FlowConfig, ctx: MeasureContext): SpaceAbove {
  for (let i = itemIndex - 1; i >= 0; i--) {
    const item = items[i]!;
    if (!item.boundary) return OVERFLOW_TOP;
    if (pageStartPast(item.boundary) === null) {
      if (opensRun(config, item)) return PAGE_TOP;
      continue;
    }
    if (item.boundary.kind !== "section") return PAGE_TOP;
    return { kind: "pageTop", taken: spaceAfterBefore(items, i, config, ctx) };
  }
  return PAGE_TOP;
}

/**
 * The space after the block before item `index`, measured as its flow is:
 * past a continuous section boundary, which starts no page, and none past a
 * boundary that starts a page.
 */
function spaceAfterBefore(items: readonly LayoutItem[], index: number, config: FlowConfig, ctx: MeasureContext): number {
  for (let i = index - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.boundary) {
      if (pageStartPast(item.boundary) === null) continue;
      return 0;
    }
    const resolved = resolveItem(item, measuringBox(config, item.nodePos), ctx.fontConfig);
    const entry = resolveBlockEntry(item, resolved, ctx);
    return itemSpacing(resolved, entry).spaceAfter;
  }
  return 0;
}

const wrapsText = (float: AnchoredObjectPlacement): boolean => float.wrapMode === "square" || float.wrapMode === "top-bottom";

/** Where a float, with its distance below, ends in the flow. */
const wrapEndOf = (float: AnchoredObjectPlacement): number => float.globalY + float.height + distanceOf(float).bottom;

const anchoredIn = (float: AnchoredObjectPlacement, flow: FlowBlock): boolean =>
  float.docPos > flow.nodePos && float.docPos < flow.nodePos + flow.node.nodeSize;

/**
 * Whether the page the snapshot stopped on has or gets a float, so a chunk
 * cannot just append to it: one from before the cutoff reaches below it, or
 * one is anchored in a block that starts on that page before any float moves
 * it. Earlier pages are final, since a float wraps text only on its own page.
 */
function cutoffPageHoldsFloat(
  snapshot: LayoutResumption,
  cutoff: FlowCursor,
  landed: readonly FlowBlock[],
  placed: readonly AnchoredObjectPlacement[],
): boolean {
  // A later region beside the cutoff's starts higher up than the cutoff.
  const goesOnFrom = cutoff.region.boxes.length > 1 ? cutoff.region.top : cutoff.y;
  if (snapshot.floats.some((float) => wrapsText(float) && wrapEndOf(float) > goesOnFrom)) return true;
  const onCutoffPage = landed.filter((flow) => (flow.globalY ?? 0) < cutoff.region.bottom);
  return placed.some((float) => wrapsText(float) && onCutoffPage.some((flow) => anchoredIn(float, flow)));
}

/** A run that lays out again what the snapshot had still advances by a whole chunk. Boundaries are free. */
function blockBudget(start: FlowStart, snapshot: LayoutResumption | undefined, maxBlocks: number | undefined): number | undefined {
  if (maxBlocks === undefined || !snapshot) return maxBlocks;
  return maxBlocks + snapshot.items.slice(start.itemIndex, snapshot.nextItemIndex).filter((item) => !item.boundary).length;
}

/**
 * Stages 1-4 of the pipeline (measure, land, place floats, paginate). Extracted so the
 * chrome aggregator can call it N times per layout run while floats + fragments
 * only run once on the final, converged pages.
 */
export function runFlowPipeline(
  doc: Node,
  options: PageLayoutOptions,
  resolved: ResolvedChrome,
  runId: number,
  geometry: PageGeometry = createPageGeometry(options.pageConfig, resolved),
): FlowPipelineResult {
  const { fontModifiers, measureCache, previousLayout, pageConfig, measurer } = options;
  const baseConfig = options.fontConfig ?? defaultFontConfig;
  const fontConfig = applyDocumentSpacing(applyPageFont(baseConfig, pageConfig.fontFamily ?? DEFAULT_FONT_FAMILY), doc);

  const { pageWidth, pageHeight, margins } = pageConfig;
  const contentWidth = pageWidth - margins.left - margins.right;

  // Every page-position question in the pipeline reads through this, so none of
  // them re-derive a page start by summing the pages before it.
  const metricsFor = geometry.metricsFor;

  // Resumption. The snapshot's items, version and progress are always usable.
  // Its cursor is usable only while the geometry that placed it still holds.
  const snapshot = options.resumption;
  const items = snapshot ? snapshot.items : collectLayoutItems(doc);
  const resumed = snapshot?.flowCursor !== undefined
    && snapshot.metrics.every((m) => samePageMetrics(m, metricsFor(m.pageNumber)))
    ? afterSnapshot(snapshot, snapshot.flowCursor)
    : undefined;

  const runs = layoutRunsOf(doc, contentWidth, pageConfig.pageless ?? false);
  const flowConfig: FlowConfig = { margins, contentWidth, runs };
  const measureCtx: MeasureContext = {
    measurer,
    fontConfig,
    ...(fontModifiers ? { fontModifiers } : {}),
    ...(measureCache ? { measureCache } : {}),
    ...(options.inlineRegistry ? { inlineRegistry: options.inlineRegistry } : {}),
    ...(options.fonts ? { fonts: options.fonts } : {}),
  };
  // Stages 1-3: measure the blocks, land them, and place the anchored objects.
  const layFrom = (from: FlowStart) => {
    const measured = buildBlockFlow(items, from.itemIndex, flowConfig, measureCtx, blockBudget(from, snapshot, options.maxBlocks));
    const landed = assignGlobalY(measured.flows, from.flowCursor, pageConfig, geometry);
    return { flowResult: measured, landed, anchoredFlow: resolveAnchoredObjects(landed, pageConfig, geometry, measureCtx) };
  };
  // A chunk appends to what is laid out, unless the page it goes on from holds
  // a float: then it lays out again from an earlier page. Without pages every
  // restart would be from the start of the document.
  let start = resumed ?? startOfPage(1, 0, [], geometry, boxesOf(flowConfig, 0), PAGE_TOP);
  let laid = layFrom(start);
  let restarted = false;
  if (resumed && snapshot && !pageConfig.pageless && cutoffPageHoldsFloat(snapshot, resumed.flowCursor, laid.landed, laid.anchoredFlow.placements)) {
    start = lastPageToRestartFrom(snapshot, geometry, flowConfig, measureCtx);
    laid = layFrom(start);
    restarted = true;
  }
  const { flowResult, anchoredFlow } = laid;
  const appends = resumed !== undefined && !restarted;
  // Tiles skip repainting while the version stands. A chunk goes on from a page
  // that may be painted, if only blank, so it takes a version of its own:
  // otherwise the charmap moves to the new geometry over old pixels, and the
  // caret is drawn against text that is no longer there.
  const chunkVersion = snapshot ? snapshot.version + 1 : runId;

  // The floats this run did not place are the snapshot's, on the pages it left
  // alone.
  const carriedPlacements = snapshot
    ? snapshot.floats.filter((float) => appends || float.page < start.page.pageNumber)
    : [];
  const mergedPlacements = carriedPlacements.length > 0
    ? [...carriedPlacements, ...anchoredFlow.placements]
    : anchoredFlow.placements;
  // In-cell images are read off the rows after pagination, so only body
  // placements decide whether the cached tail still holds.
  const previousBodyPlacements = (previousLayout?.anchoredObjects ?? []).filter((p) => p.regionPos === undefined);
  // A partial layout has no tail, only a cutoff: copying from it would silently
  // truncate the document at the last streamed chunk. And past this run's own
  // cutoff nothing was measured, so nothing says what is there is unchanged.
  const canReuseTail =
    previousLayout && !previousLayout.isPartial && !flowResult.reachedCutoff &&
    previousLayout.metrics?.every((metrics) => samePageMetrics(metrics, metricsFor(metrics.pageNumber))) &&
    pageRectsDigest(previousBodyPlacements) === pageRectsDigest(mergedPlacements);

  const pr = paginateFlow(anchoredFlow.flows, pageConfig, geometry, {
    tail: canReuseTail ? findReusableTail(items, runs, previousLayout) : undefined,
    init: {
      pages: start.pages,
      page: start.page,
      y: pageLocalYForGlobalY(geometry, start.page.pageNumber, start.flowCursor.y),
    },
  });

  const isPartial = flowResult.reachedCutoff;
  const context = {
    margins, pageWidth, contentWidth, fontConfig, fontModifiers, measurer,
  };

  if (isPartial) {
    // Read off the anchored flows, not the pre-anchor ones: the solver may
    // have pushed the last flow down, and the next chunk continues from where
    // it actually landed.
    const lastFlow = anchoredFlow.flows.at(-1);
    const flowCursor = lastFlow
      ? flowCursorAfter(lastFlow, positionOf(lastFlow), pageConfig, geometry)
      : snapshot?.flowCursor;
    // Blocks before this run's start keep the snapshot's record; the rest are recorded afresh.
    const firstLaidPos = items[start.itemIndex]?.nodePos ?? Infinity;
    const movedByFloats = new Set([
      ...[...(snapshot?.movedByFloats ?? [])].filter((nodePos) => nodePos < firstLaidPos),
      ...anchoredFlow.flows.filter((flow) => flow.solverPushedThisFlow).map((flow) => flow.nodePos),
    ]);
    const resumption: LayoutResumption = {
      items,
      ...(flowCursor ? { flowCursor } : {}),
      metrics: pr.metrics,
      nextItemIndex: flowResult.cutoffIndex,
      completedPages: pr.pages,
      currentPage: copyOfPage(pr.currentPage),
      floats: mergedPlacements,
      movedByFloats,
      version: chunkVersion,
    };
    const partialPages = [...pr.pages, pr.currentPage];
    const partialPlacements = [...mergedPlacements, ...regionFloatPlacements(partialPages, geometry)];
    // Not clamped: the page count is not settled until the last chunk.
    const layout: DocumentLayout = {
      pages: partialPages,
      pageConfig,
      version: chunkVersion,
      isPartial: true,
      resumption,
      totalContentHeight: pageConfig.pageless
        ? pr.y + margins.bottom
        : partialPages.length * pageHeight,
      metrics: pr.metrics,
      pageStarts: buildPageStarts(pageConfig, pr.metrics),
      runId,
      convergence: "stable",
      iterationCount: 1,
      anchoredObjects: partialPlacements,
    };
    return { layout, isPartial: true, ...context, y: pr.y, anchoredObjects: partialPlacements };
  }

  const allPages = pr.earlyTerminated ? pr.pages : [...pr.pages, pr.currentPage];
  const clampedFinal = clampPlacementsToPages(
    [...mergedPlacements, ...regionFloatPlacements(allPages, geometry)],
    allPages.length,
  );
  const layout: DocumentLayout = {
    pages: allPages,
    pageConfig,
    version: chunkVersion,
    totalContentHeight: 0,
    metrics: pr.metrics,
    pageStarts: buildPageStarts(pageConfig, pr.metrics),
    items,
    runs,
    runId,
    convergence: "stable",
    iterationCount: 1,
    anchoredObjects: clampedFinal,
  };
  return { layout, isPartial: false, ...context, y: pr.y, anchoredObjects: clampedFinal };
}

function runPipelineBody(
  doc: Node,
  options: PageLayoutOptions,
): DocumentLayout {
  const { pageConfig, previousLayout } = options;
  const { pageHeight, margins } = pageConfig;
  const version = (options.previousVersion ?? 0) + 1;
  const runId = version; // Same identity for now; can diverge later if needed.

  // Resolve fontConfig once — shared with chrome contributors' measure() input
  // so mini-doc layouts inside their hooks use the same typography.
  const baseConfig = options.fontConfig ?? defaultFontConfig;
  const resolvedFontConfig = applyDocumentSpacing(applyPageFont(baseConfig, pageConfig.fontFamily ?? DEFAULT_FONT_FAMILY), doc);
  const measureInput: PageChromeMeasureInput = {
    doc,
    pageConfig,
    measurer: options.measurer,
    fontConfig: resolvedFontConfig,
    ...(options.fonts ? { fonts: options.fonts } : {}),
    ...(options.fontModifiers ? { fontModifiers: options.fontModifiers } : {}),
    ...(options.inlineRegistry ? { inlineRegistry: options.inlineRegistry } : {}),
  };

  const contributions = options.pageChromeContributions ?? [];
  const prevRunPayloads = previousLayout?.chromePayloads ?? {};
  const prevRunFlowLayout = previousLayout ?? null;

  // Stages 1-4, wrapped in the chrome aggregator loop.
  // Zero contributors short-circuits after iteration 1 with identical output
  // to the pre-aggregator single-pass path.
  const chromeResult = runChromeLoop(
    doc, options, contributions, runId,
    prevRunPayloads, prevRunFlowLayout, measureInput,
  );
  const fp = chromeResult.flow;

  // Propagate aggregator outcome + payloads into the layout returned to callers.
  // The resolver accumulated an answer per face while measuring; publishing it
  // here is what lets a consumer reproduce this geometry from the faces it was
  // actually built from rather than from the family names it asked for.
  const layoutWithChrome: DocumentLayout = {
    ...fp.layout,
    convergence: chromeResult.convergence,
    iterationCount: chromeResult.iterationCount,
    chromePayloads: chromeResult.chromePayloads,
    ...(options.fonts ? { fontResolutions: new Map(options.fonts.table()) } : {}),
  };

  if (fp.isPartial) return layoutWithChrome;

  // Stage 5: fragment index + totalContentHeight.
  const { fragments, fragmentsByPage } = buildFragments(layoutWithChrome.pages);
  const totalContentHeight = pageConfig.pageless
    ? fp.y + margins.bottom
    : layoutWithChrome.pages.length * pageHeight;
  return { ...layoutWithChrome, fragments, fragmentsByPage, totalContentHeight };
}

/** Options bag for paginateFlow: the tail it may reuse, and where it goes on from. */
export interface PaginateFlowOptions {
  /** Absent: no tail is reused. */
  tail?: ReusableTail | undefined;
  /** An empty page 1 for a fresh run, and the page-local y it goes on from. */
  init: {
    pages: LayoutPage[];
    page: LayoutPage;
    y: number;
  };
}

/** Result of paginateFlow. `metrics` aligns 1:1 with the pages the caller uses. */
export interface PaginateFlowResult {
  /** All completed pages. When earlyTerminated, currentPage is already included. */
  pages: LayoutPage[];
  /** The page currently being built — only valid when earlyTerminated === false. */
  currentPage: LayoutPage;
  /** The page-local y the next block goes on from, or the bottom of the last block copied. */
  y: number;
  /** True when the rest of the pages were copied from the previous layout's tail. */
  earlyTerminated: boolean;
  /**
   * Per-page metrics accumulated during pagination. Aligned with the pages
   * the caller delivers: `earlyTerminated ? pages : [...pages, currentPage]`.
   */
  metrics: PageMetrics[];
}

/**
 * Stage 4: put each landed flow's parts on their pages. Where every line goes
 * is landing's; this decides nothing.
 */
export function paginateFlow(
  flows: FlowBlock[],
  pageConfig: PageConfig,
  geometry: PageGeometry,
  opts: PaginateFlowOptions,
): PaginateFlowResult {
  const { metricsFor } = geometry;
  const { tail, init } = opts;
  const pages = init.pages;
  let currentPage = init.page;
  let y = init.y;
  // Aligned with [...pages, currentPage]; a reused tail pushes currentPage
  // into pages, where its entry already is.
  const metrics = [...pages, currentPage].map((page) => metricsFor(page.pageNumber));
  const reachPage = (pageNumber: number): void => {
    while (currentPage.pageNumber < pageNumber) {
      pages.push(currentPage);
      currentPage = newPage(currentPage.pageNumber + 1);
      metrics.push(metricsFor(currentPage.pageNumber));
    }
  };
  // The tail is reused only past every block measured anew: a block that
  // missed the cache, a changed marker or width included, is not the block the
  // previous layout placed. A boundary that is a flow is always a miss, so no
  // run opens within the tail.
  const lastMiss = flows.findLastIndex((flow) => !flow.wasCacheHit);
  let earlyTerminated = false;

  for (const [index, flow] of flows.entries()) {
    const start = positionOf(flow);
    const landing = landFrom(flow, start, pageConfig, geometry);
    for (const [k, part] of landing.parts.entries()) {
      reachPage(part.region.page);
      const regionIndex = enterRegion(currentPage, onPage(part.region), metricsFor(part.region.page), pageConfig.margins.left);
      currentPage.blocks.push({ ...blockOf(flow, landing.parts, k), ...(regionIndex > 0 ? { regionIndex } : {}) });
    }
    // A break's landing is the page it starts, with nothing on it yet.
    reachPage(landing.endRegion.page);
    y = pageLocalYForGlobalY(geometry, landing.endRegion.page, landing.end);
    if (landing.parts.length === 0) continue;

    // This block ends where it did last run, and everything after it is
    // unchanged, so the rest of the last layout holds.
    const last = currentPage.blocks.at(-1)!;
    const canUsePreviousLayoutTail = !flow.solverPushedThisFlow && flow.filled === undefined;
    if (!tail || !canUsePreviousLayoutTail || index <= lastMiss || flow.nodePos < tail.fromPos) continue;
    const prevPages = tail.layout.pages;
    const curPageIdx = currentPage.pageNumber - 1;
    if (curPageIdx >= prevPages.length) continue;
    const prevCurPage = prevPages[curPageIdx]!;
    // The block itself has to match: a node the document holds twice has two places.
    const triggerIdx = prevCurPage.blocks.findIndex(
      (b) => b.nodePos === flow.nodePos - tail.shift && !b.continuesOnNextPage && b.x === last.x && b.y === last.y && b.height === last.height,
    );
    if (triggerIdx < 0) continue;
    // Its region has to match too where another is beside it, which starts as high.
    const trigger = prevCurPage.blocks[triggerIdx]!;
    if (landing.endRegion.boxes.length > 1 && regionOfBlock(currentPage, last)?.y !== regionOfBlock(prevCurPage, trigger)?.y) continue;
    const triggerRegion = trigger.regionIndex ?? 0;
    for (const region of prevCurPage.regions?.slice(triggerRegion + 1) ?? []) {
      enterRegion(currentPage, region, metricsFor(currentPage.pageNumber), pageConfig.margins.left);
    }
    const regionShift = (last.regionIndex ?? 0) - triggerRegion;

    for (let bi = triggerIdx + 1; bi < prevCurPage.blocks.length; bi++) {
      const block = shiftBlock(prevCurPage.blocks[bi]!, tail.shift);
      currentPage.blocks.push(regionShift === 0 ? block : { ...block, regionIndex: (block.regionIndex ?? 0) + regionShift });
    }
    pages.push(currentPage);
    for (let pi = curPageIdx + 1; pi < prevPages.length; pi++) {
      const prevPage = prevPages[pi]!;
      pages.push({ ...prevPage, blocks: prevPage.blocks.map((b) => shiftBlock(b, tail.shift)) });
      metrics.push(metricsFor(prevPage.pageNumber));
    }
    const lastCopied = pages.at(-1)?.blocks.at(-1);
    if (lastCopied) y = lastCopied.y + lastCopied.height;
    earlyTerminated = true;
    break;
  }

  return { pages, currentPage, y, earlyTerminated, metrics };

  /** A region in page coordinates. */
  function onPage(region: FlowRegion): ContentRegion {
    const y = pageLocalYForGlobalY(geometry, region.page, region.top);
    return { x: region.x, y, width: region.width, height: region.bottom - region.top };
  }

  /** Part `k` of a landed flow as a block. A flow in one part is the block it was measured as. */
  function blockOf(flow: FlowBlock, parts: readonly FlowPart[], k: number): LayoutBlock {
    const part = parts[k]!;
    // Its marker and its regions were laid in the run's first box.
    const dx = part.region.x - pageConfig.margins.left - (part.region.boxes[0]?.x ?? 0);
    const marker = flow.marker ? { marker: dx === 0 ? flow.marker : { ...flow.marker, x: flow.marker.x + dx } } : {};
    const placed = {
      node: flow.node,
      nodePos: flow.nodePos,
      x: part.region.x + flow.indentLeft,
      y: pageLocalYForGlobalY(geometry, part.region.page, part.top),
      width: flow.availableWidth,
      blockType: flow.blockType,
      align: flow.align,
      availableWidth: flow.availableWidth,
    };
    if (parts.length === 1) {
      return {
        ...placed,
        kind: flow.kind,
        height: flow.height,
        lines: flow.lines,
        spaceBefore: flow.spaceBefore,
        spaceAfter: flow.spaceAfter,
        ...(flow.kind === "composite" ? { regions: shiftRegions(flow.regions ?? [], dx), unitData: flow.unitData } : {}),
        ...(flow.lastUnit ? { lastUnit: true } : {}),
        ...marker,
      };
    }
    const isCont = k > 0;
    const isLastPart = k === parts.length - 1;
    // The marker goes on the first part with a line it can stand on.
    const markerPart = parts.findIndex((p) => flow.lines.slice(p.from, p.to).some((line) => !isSpacerLine(line)));
    return {
      ...placed,
      kind: "text",
      height: part.height,
      lines: flow.lines.slice(part.from, part.to),
      spaceBefore: isCont ? 0 : flow.spaceBefore,
      spaceAfter: isLastPart ? flow.spaceAfter : 0,
      ...(isCont ? { isContinuation: true as const } : {}),
      ...(!isLastPart ? { continuesOnNextPage: true as const } : {}),
      fragmentIndex: k,
      sourceNodePos: flow.nodePos,
      ...(k === markerPart ? marker : {}),
    };
  }
}

/**
 * Stage 1 of the layout pipeline: measure every block in document order and
 * return a flat array of position-independent FlowBlocks.
 *
 * No page boundaries are applied here — landing (`landFrom`) decides them.
 * This function is pure measurement: same inputs always produce the same output.
 *
 * @param items      Flat item list from collectLayoutItems() or resumption cache.
 * @param startIndex First item to process.
 * @param config     Content area geometry — no pageHeight, no pagination decisions.
 * @param maxBlocks  Stop early after this many blocks (streaming layout support).
 */

// ── Helpers used by buildBlockFlow ───────────────────────────────────────────

function djb2(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
  return h;
}

function computeInputHash(nodePos: number, node: Node, availableWidth: number): number {
  return djb2(`${nodePos}:${(node as { textContent?: string }).textContent ?? ""}:${availableWidth}`);
}

function blockHasAnchoredObject(lines: LayoutLine[]): boolean {
  for (const line of lines) {
    for (const span of line.spans) {
      if (span.kind !== "object" || span.width !== 0) continue;
      if (floats(span.node)) return true;
    }
  }
  return false;
}


/**
 * Whether a cached measurement still describes a block: the same width and
 * style — a document's spacing changes every paragraph's — and the same marker
 * at the same indent and tab stops, since a marker draws on its block and can
 * move its first line. A miss is never part of a reused tail, so a layout that
 * reuses the tail of the previous one never shows an old style or marker.
 */
function isCacheHitFor(entry: MeasureCacheEntry, { width, marker }: ResolvedItem, style: BlockStyle): boolean {
  const cached = entry.marker;
  return entry.availableWidth === width
    && entry.style !== undefined && sameBlockStyle(entry.style, style)
    && cached?.marker.painter === marker?.marker.painter
    && cached?.marker.data === marker?.marker.data
    && cached?.hanging === marker?.hanging
    && cached?.marker.tabStop === marker?.marker.tabStop
    && cached?.indentLeft === marker?.indentLeft;
}

export function buildBlockFlow(
  items: LayoutItem[],
  startIndex: number,
  config: FlowConfig,
  ctx: MeasureContext,
  maxBlocks?: number,
): { flows: FlowBlock[]; reachedCutoff: boolean; cutoffIndex: number } {
  const { fontConfig, measurer, fontModifiers, measureCache, inlineRegistry } = ctx;
  const flows: FlowBlock[] = [];
  let processedBlocks = 0;

  for (let itemIdx = startIndex; itemIdx < items.length; itemIdx++) {
    const item = items[itemIdx]!;

    if (item.boundary) {
      // A continuous section boundary between full-width runs does not move the
      // flow, so it is not a flow of its own: the next block collapses its
      // margin against the last.
      const pageStart = pageStartPast(item.boundary);
      if (pageStart === null && !opensRun(config, item)) continue;
      flows.push({
        node: item.node,
        nodePos: item.nodePos,
        kind: "leaf",
        lines: [],
        height: 0,
        spaceBefore: 0,
        spaceAfter: 0,
        availableWidth: 0,
        blockType: item.node.type.name,
        align: "left",
        indentLeft: 0,
        hasAnchoredObject: false,
        inputHash: 0,
        ...(pageStart !== null ? { pageStart } : {}),
        opensRun: boxesOf(config, item.nodePos + item.node.nodeSize),
        ...(item.boundary.kind === "section" ? { startsSection: { taken: spaceAfterBefore(items, itemIdx, config, ctx) } } : {}),
        wasCacheHit: false,
      });
      continue;
    }

    // ── Streaming cutoff ─────────────────────────────────────────────────────
    if (maxBlocks !== undefined && processedBlocks >= maxBlocks) {
      return { flows, reachedCutoff: true, cutoffIndex: itemIdx };
    }

    const { node, nodePos } = item;
    const resolved = resolveItem(item, measuringBox(config, nodePos), fontConfig);
    const { indentLeft, marker, x: blockX, width: blockWidth } = resolved;

    // Read before resolveBlockEntry may update it.
    const preCached = measureCache?.get(node);
    const isHit = preCached !== undefined && isCacheHitFor(preCached, resolved, blockStyleOf(node, fontConfig));

    const entry = resolveBlockEntry(item, resolved, ctx);
    const spacing = itemSpacing(resolved, entry);

    flows.push({
      node,
      nodePos,
      kind: entry.kind,
      lines: entry.lines,
      ...(entry.regions ? { regions: entry.regions, unitData: entry.unitData } : {}),
      ...(item.lastUnit ? { lastUnit: true } : {}),
      height: entry.height,
      spaceBefore: spacing.spaceBefore,
      spaceAfter: spacing.spaceAfter,
      availableWidth: blockWidth,
      blockType: entry.blockType,
      align: entry.align,
      ...(marker ? { marker: laidMarkerOf(marker, blockX, entry.markerFace) } : {}),
      ...(entry.markerLine ? { markerLine: entry.markerLine } : {}),
      indentLeft,
      hasAnchoredObject: blockHasAnchoredObject(entry.lines),
      inputHash: computeInputHash(nodePos, node, blockWidth),
      wasCacheHit: isHit,
    });

    processedBlocks++;
  }

  return { flows, reachedCutoff: false, cutoffIndex: items.length };
}


// ── Helpers ───────────────────────────────────────────────────────────────────

function newPage(pageNumber: number): LayoutPage {
  return { pageNumber, blocks: [] };
}

/** Lines whose block moved by `delta` in the document, at their new positions. */
function shiftLines(lines: readonly LayoutLine[], delta: number): LayoutLine[] {
  return lines.map((line) => ({
    ...line,
    spans: line.spans.map((span) => ({ ...span, docPos: span.docPos + delta })),
    ...(line.terminalBreakDocPos !== undefined ? { terminalBreakDocPos: line.terminalBreakDocPos + delta } : {}),
  }));
}

/**
 * A block of the reused tail, moved to its new document position. The measure
 * cache is left alone: measuring already moved its entry, and moving it again
 * would drift.
 */
function shiftBlock(block: LayoutBlock, delta: number): LayoutBlock {
  if (delta === 0) return block;

  return {
    ...block,
    nodePos: block.nodePos + delta,
    ...(block.sourceNodePos !== undefined ? { sourceNodePos: block.sourceNodePos + delta } : {}),
    lines: shiftLines(block.lines, delta),
  };
}

/** A composite unit's regions moved `dx` across the page, with all they hold. */
function shiftRegions(regions: LaidRegion[], dx: number): LaidRegion[] {
  if (dx === 0) return regions;
  return regions.map((region) => ({
    ...region,
    x: region.x + dx,
    blocks: region.blocks.map((block) => ({
      ...block,
      x: block.x + dx,
      ...(block.marker ? { marker: { ...block.marker, x: block.marker.x + dx } } : {}),
      ...(block.regions ? { regions: shiftRegions(block.regions, dx) } : {}),
    })),
    ...(region.floats ? { floats: region.floats.map((float) => ({ ...float, x: float.x + dx })) } : {}),
  }));
}

/**
 * Returns a `MeasureCacheEntry` for the given node, either from the cache or
 * by calling `layoutBlock` once and writing the result back.
 *
 * Centralises all cache read/write logic so the main layout loop stays clean.
 *
 * LayoutLine x-coordinates are relative to the line origin — position-independent.
 * However, the document positions in a line are absolute. Because ProseMirror's
 * structural sharing keeps the same Node reference for unchanged blocks even when
 * text is inserted/deleted before them, a cached entry's positions can become
 * stale. We fix this by storing the nodePos at measure-time and moving the lines'
 * positions by the delta on every cache hit.
 */
function resolveBlockEntry(item: LayoutItem, resolved: ResolvedItem, ctx: MeasureContext): MeasureCacheEntry {
  const { measurer, fontConfig, fontModifiers, measureCache, inlineRegistry, fonts } = ctx;
  const { node, nodePos, unit } = item;
  const { x: blockX, width: blockWidth, marker } = resolved;
  // Measurement is position-independent: none of the entry depends on where it was laid.
  const targetY = 0;
  const pageNumber = 1;
  // Composite units bypass the measure cache: their regions carry child-block
  // span docPos values that the cache-hit delta-adjustment path does not
  // rewrite, so re-measuring fresh each run keeps region hit-testing correct.
  if (unit) {
    const measured = layoutBlock(node, {
      nodePos,
      x: blockX,
      y: targetY,
      availableWidth: blockWidth,
      page: pageNumber,
      measurer,
      fontConfig,
      ...(fontModifiers ? { fontModifiers } : {}),
      ...(inlineRegistry ? { inlineRegistry } : {}),
      ...(fonts ? { fonts } : {}),
      unit,
    });
    return {
      availableWidth: blockWidth,
      nodePos,
      kind: measured.kind,
      height: measured.height,
      lines: measured.lines,
      ...(measured.regions ? { regions: measured.regions, unitData: measured.unitData } : {}),
      spaceBefore: measured.spaceBefore,
      spaceAfter: measured.spaceAfter,
      blockType: measured.blockType,
      align: measured.align,
    };
  }

  const style = blockStyleOf(node, fontConfig);
  const cached = measureCache?.get(node);
  if (cached && isCacheHitFor(cached, resolved, style)) {
    const delta = nodePos - cached.nodePos;
    if (!delta) return cached;

    const adjustedLines = shiftLines(cached.lines, delta);
    const updated: MeasureCacheEntry = { ...cached, nodePos, lines: adjustedLines };
    measureCache!.set(node, updated);
    return updated;
  }

  // Cache miss — measure and populate. map is intentionally omitted:
  // CharacterMap population is deferred to Editor.ensurePagePopulated().
  const { block: measured, markerLine } = measureWithMarker(node, {
    nodePos,
    x: blockX,
    y: targetY,
    availableWidth: blockWidth,
    page: pageNumber,
    measurer,
    fontConfig,
    ...(fontModifiers ? { fontModifiers } : {}),
    ...(inlineRegistry ? { inlineRegistry } : {}),
    ...(fonts ? { fonts } : {}),
  }, marker);

  const entry: MeasureCacheEntry = {
    availableWidth: blockWidth,
    nodePos,
    kind: measured.kind,
    height: measured.height,
    lines: measured.lines,
    spaceBefore: measured.spaceBefore,
    spaceAfter: measured.spaceAfter,
    blockType: measured.blockType,
    align: measured.align,
    ...(marker ? { marker } : {}),
    ...(markerLine ? { markerLine } : {}),
    ...(measured.marker?.face ? { markerFace: measured.marker.face } : {}),
    style,
  };
  measureCache?.set(node, entry);
  return entry;
}


/**
 * Stage 5 of the layout pipeline: build the LayoutFragment index.
 *
 * Iterates pages in order and emits one LayoutFragment per LayoutBlock.
 * Split blocks (fragmentCount > 1) produce multiple fragments — one per
 * part — with incrementing fragmentIndex values.
 *
 * The returned array is in reading order, page by page: the order of
 * pages[].blocks[], which is top to bottom only where no regions are side by
 * side.
 *
 * Also builds fragmentsByPage: a parallel array indexed by (pageNumber - 1)
 * for O(1) lookup in paged-mode tile rendering.
 */
export function buildFragments(pages: LayoutPage[]): {
  fragments: LayoutFragment[];
  fragmentsByPage: LayoutFragment[][];
} {
  // Pass 1: count how many page-parts each source block contributes.
  // This lets us emit the correct fragmentCount on every fragment without
  // requiring it to be pre-stamped on LayoutBlock.
  const partCounts = new Map<number, number>();
  for (const page of pages) {
    for (const block of page.blocks) {
      const src = block.sourceNodePos ?? block.nodePos;
      partCounts.set(src, (partCounts.get(src) ?? 0) + 1);
    }
  }

  // Pass 2: emit fragments in reading order.
  const fragments: LayoutFragment[] = [];
  const fragmentsByPage: LayoutFragment[][] = [];
  const nextIndex = new Map<number, number>(); // tracks fragmentIndex per sourceNodePos

  for (const page of pages) {
    const pageFrags: LayoutFragment[] = [];

    for (const block of page.blocks) {
      const sourceNodePos = block.sourceNodePos ?? block.nodePos;
      const fragmentCount = partCounts.get(sourceNodePos) ?? 1;
      const fragmentIndex = nextIndex.get(sourceNodePos) ?? 0;
      nextIndex.set(sourceNodePos, fragmentIndex + 1);

      const frag: LayoutFragment = {
        fragmentIndex,
        fragmentCount,
        sourceNodePos,
        page: page.pageNumber,
        x: block.x,
        y: block.y,
        width: block.availableWidth,
        height: block.height,
        lineStart: 0,
        lineCount: block.lines.length,
        block,
      };
      fragments.push(frag);
      pageFrags.push(frag);
    }

    fragmentsByPage[page.pageNumber - 1] = pageFrags;
  }

  return { fragments, fragmentsByPage };
}
