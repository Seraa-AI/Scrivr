/**
 * Stage 3 of the layout pipeline: anchored-object placement.
 *
 * Places every anchored float from its anchor flow, carves its wrap zone,
 * reflows the text and composites around it, and settles the two until no anchor
 * moves.
 */
import type { Node } from "prosemirror-model";
import { layoutBlock, type LayoutBlock } from "./BlockLayout";
import { isSpacerLine, type LayoutLine, type LineSpaceProvider } from "./LineBreaker";
import { ExclusionManager, type ExclusionRect } from "./ExclusionManager";
import {
  ANCHORED_OBJECT_MARGIN,
  anchorsInLines,
  clearOfEarlier,
  resolveImageX,
  wrapDistanceOf,
  type AnchoredObjectPlacement,
  type AnchorRef,
} from "./AnchoredObjects";
import type { FlowRegion, PageGeometry } from "./PageMetrics";
import { flowCursorAfter, gapAbove, landFrom, landingAfter, lineFits, pageLocalYForGlobalY, type FilledFlow, type FlowPart } from "./FlowPlacement";
import type { FlowBlock, MeasureContext, PageConfig } from "./PageLayout";

/** Where flow `index` starts when only its predecessor decides. */
function naturalStartOf(
  flows: readonly FlowBlock[],
  index: number,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): number {
  const flow = flows[index];
  const prev = flows[index - 1];
  if (!flow) return 0;
  if (!prev) return flow.originalGlobalY ?? flow.globalY ?? 0;
  const cursor = flowCursorAfter(prev, prev.globalY ?? 0, pageConfig, geometry);
  return landingAfter(flow, cursor, gapAbove(cursor.above, flow), pageConfig, geometry);
}

/** Where flow `index` must start, given where it would start on its own. */
type StartOf = (index: number, naturalStart: number) => number;

/**
 * Re-derive flow starts from `startIndex` on, in place, each from its
 * predecessor; `startOf` re-applies what the floats need of an anchor flow.
 * Stops at the first flow that does not move: everything after it, a
 * deliberate push included, still follows from it. Returns the indices that
 * moved as `[from, to)`, empty when nothing did.
 */
function restampGlobalYFrom(
  flows: FlowBlock[],
  startIndex: number,
  pageConfig: PageConfig,
  geometry: PageGeometry,
  startOf: StartOf,
): { from: number; to: number } {
  let to = startIndex;
  for (let i = startIndex; i < flows.length; i++) {
    const flow = flows[i];
    if (!flow) break;
    const natural = naturalStartOf(flows, i, pageConfig, geometry);
    const start = startOf(i, natural);
    const pushed = start !== natural;
    if (start === flow.globalY) break;
    flows[i] = { ...flow, globalY: start, solverPushedThisFlow: pushed };
    to = i + 1;
  }
  return { from: startIndex, to };
}

interface PageBarrierProvider {
  pageForGlobalY(globalY: number): number;
  pageStartGlobal(pageNumber: number): number;
  contentHeight(pageNumber: number): number;
  localYForGlobalY(pageNumber: number, globalY: number): number;
}

function createPageBarrierProvider(geometry: PageGeometry): PageBarrierProvider {
  return {
    pageForGlobalY: (globalY) => geometry.pageAt(globalY),
    pageStartGlobal: (pageNumber) => geometry.startOf(pageNumber),
    contentHeight: (pageNumber) => geometry.metricsFor(pageNumber).contentHeight,
    localYForGlobalY: (pageNumber, globalY) =>
      pageLocalYForGlobalY(geometry, pageNumber, globalY),
  };
}

/**
 * A backstop on passes in one settle. Locking normally ends a settle long
 * before; a settle that reaches it has just reflowed its dirty pages, so text
 * agrees with every rect, and stops there.
 */
const MAX_SETTLE_PASSES = 64;

/** A vertical span in continuous-flow coordinates. */
interface Band {
  top: number;
  bottom: number;
}

/** Where a float lands, and where its anchor flow has to start for it. */
interface FloatPlace {
  placement: AnchoredObjectPlacement;
  anchorStart: number;
}

/** A float the solver has placed, and how to place it again. */
interface PlacedFloat {
  anchorFlowIndex: number;
  docPos: number;
  /** Square and top-bottom floats carve a wrap zone; behind and front do not. */
  wraps: boolean;
  placement: AnchoredObjectPlacement;
  /** Set when the float's own wrap kept moving its anchor, so it has no fixed point. */
  locked: boolean;
  /**
   * Records the top of a region where the float left its paragraph no line:
   * an anchor that would start there goes on to the next, and the float with it.
   */
  crowd(regionTop: number): void;
  /**
   * Where the float goes, and where its anchor flow must start, given where
   * that flow would start on its own. A locked float stays where it is and
   * holds its anchor on its page; it moves only when its anchor reaches a
   * later page.
   */
  place(anchorFlowStart: number): FloatPlace;
  zoneOf(placement: AnchoredObjectPlacement): Band;
  exclusionOf(placement: AnchoredObjectPlacement): ExclusionRect;
}

/** The solver's floats, as the reflow needs them. */
interface FloatSet {
  readonly placed: readonly PlacedFloat[];
  /** Where flow `index` must start for the floats anchored in it. */
  startOf: StartOf;
  /** Where `float` goes with the flows as they are in `current`. */
  placementIn(float: PlacedFloat, current: readonly FlowBlock[]): AnchoredObjectPlacement;
}

/** A page's exclusions, read-only: only carving a float adds to them. */
type ExclusionsReader = Pick<ExclusionManager, "getAvailableSegments" | "getNextFreeY" | "hasExclusionsOnPage" | "revision">;

export function resolveAnchoredObjects(
  inputFlows: FlowBlock[],
  pageConfig: PageConfig,
  geometry: PageGeometry,
  ctx: MeasureContext,
): { flows: FlowBlock[]; placements: AnchoredObjectPlacement[] } {
  const flows = [...inputFlows];
  const placed: PlacedFloat[] = [];
  const contentX = pageConfig.margins.left;
  const contentRight = pageConfig.pageWidth - pageConfig.margins.right;
  const contentWidth = contentRight - contentX;
  const barriers = createPageBarrierProvider(geometry);
  // One ExclusionManager per page holds every float's rect on it, so a flow
  // beside two floats reflows against both.
  const exclusionsByPage = new Map<number, ExclusionManager>();
  const noExclusions: ExclusionsReader = new ExclusionManager();
  const exclusionsOn = (page: number): ExclusionsReader => exclusionsByPage.get(page) ?? noExclusions;
  const carve = (float: PlacedFloat): void => {
    const page = float.placement.page;
    let exclusions = exclusionsByPage.get(page);
    if (!exclusions) {
      exclusions = new ExclusionManager();
      exclusionsByPage.set(page, exclusions);
    }
    exclusions.addRect(float.exclusionOf(float.placement));
  };
  const uncarve = (float: PlacedFloat): void => {
    exclusionsByPage.get(float.placement.page)?.removeRectsFor(float.docPos);
  };
  const floatsByFlow = new Map<number, PlacedFloat[]>();

  const floatSet: FloatSet = {
    placed,
    startOf: (index, naturalStart) => {
      let start = naturalStart;
      for (const float of floatsByFlow.get(index) ?? []) start = float.place(start).anchorStart;
      return start;
    },
    placementIn: (float, current) => {
      if (current[float.anchorFlowIndex]?.globalY === float.placement.anchorGlobalY) return float.placement;
      return float.place(naturalStartOf(current, float.anchorFlowIndex, pageConfig, geometry)).placement;
    },
  };

  const reflow = (page: number): { from: number; to: number } =>
    reflowFlowsAgainstExclusions(
      flows,
      exclusionsOn,
      { pageNumber: page, contentX, contentWidth },
      floatSet,
      pageConfig,
      geometry,
      ctx,
    );
  const restampFrom = (index: number): { from: number; to: number } =>
    restampGlobalYFrom(flows, index, pageConfig, geometry, floatSet.startOf);

  // A wrap zone reflows every block it overlaps, including blocks *above*
  // its own anchor, and can move a composite above it. Either moves every anchor
  // after that point, so a placement recorded before the reflow describes a
  // position its anchor no longer has.
  //
  // The reflow is what settles the anchors, so the two have to converge
  // rather than run in order. Each pass reflows the pages the last pass
  // changed — a moved float's old and new page, and the pages its moves
  // carried flows onto — then places again every float whose anchor flow
  // moved, or that stacks on a page where a float moved.
  //
  // A float whose own wrap keeps moving its anchor has no layout where text,
  // float and anchor all agree, and is locked as Word does: when one of its
  // placements repeats (an oscillation, as LibreOffice's SwOszControl
  // detects it).
  const settleFrom = (first: PlacedFloat, carried: { from: number; to: number }): void => {
    const dirty = new Set<number>();
    // A page that had flows carried onto it needs a scan when it holds a
    // float's rect, or when the carried flow was filled around floats;
    // the page just reflowed already scanned to its bottom.
    const markMoved = (moved: { from: number; to: number }, scanned = 0): void => {
      for (let i = moved.from; i < moved.to; i++) {
        const flow = flows[i];
        const page = geometry.pageAt(flow?.globalY ?? 0);
        const wraps = flow?.filled !== undefined || exclusionsOn(page).hasExclusionsOnPage(page);
        if (page > scanned && wraps) dirty.add(page);
      }
    };

    carve(first);
    dirty.add(first.placement.page);
    markMoved(carried);

    const history = new Map<PlacedFloat, AnchoredObjectPlacement[]>();

    for (let pass = 0; ; pass++) {
      // The push that started this settle may have moved flows already: the
      // floats anchored in them are placed again from where they now start.
      let firstMoved = pass === 0 && carried.to > carried.from ? carried.from : flows.length;
      while (dirty.size > 0) {
        const page = Math.min(...dirty);
        dirty.delete(page);
        const moved = reflow(page);
        if (moved.to > moved.from) {
          firstMoved = Math.min(firstMoved, moved.from);
          markMoved(moved, page);
        }
      }
      if (pass >= MAX_SETTLE_PASSES) return;

      const pagesWithMovedFloats = new Set<number>();
      for (const float of placed) {
        const index = float.anchorFlowIndex;
        if (index < firstMoved && !pagesWithMovedFloats.has(float.placement.page)) continue;
        if (!flows[index]) continue;
        // Re-applies the floats' anchor push to this flow and carries what
        // follows along.
        const moved = restampFrom(index);
        if (moved.to > moved.from) {
          firstMoved = Math.min(firstMoved, moved.from);
          markMoved(moved);
        }
        const previous = float.placement;
        const next = float.place(flows[index]?.globalY ?? 0).placement;
        if (samePlacement(next, previous)) continue;
        // place() moves a locked float only onto a later page.
        float.locked = false;

        if (float.wraps) {
          const seen = history.get(float) ?? [previous];
          if (seen.some((p) => samePlacement(p, next))) {
            // Lock at the state it is returning to.
            float.locked = true;
          }
          history.set(float, [...seen, next]);
        }

        if (float.wraps) uncarve(float);
        float.placement = next;
        pagesWithMovedFloats.add(previous.page);
        pagesWithMovedFloats.add(next.page);
        if (!float.wraps) continue;
        carve(float);
        dirty.add(previous.page);
        dirty.add(next.page);
      }
      if (dirty.size === 0) return;
    }
  };

  for (let i = 0; i < flows.length; i++) {
    const flow = flows[i];
    if (!flow) continue;
    for (const anchor of anchorsInLines(flow.lines)) {
      const start = floatSet.startOf(i, naturalStartOf(flows, i, pageConfig, geometry));
      const float = createPlacedFloat(anchor, i, placed.length, start);
      placed.push(float);
      floatsByFlow.set(i, [...(floatsByFlow.get(i) ?? []), float]);
      // Applies the new float's anchor push to its flow and what follows.
      const carried = restampFrom(i);
      // A float that does not wrap neither carves nor pushes: it follows its text.
      if (float.wraps) settleFrom(float, carried);
    }
  }

  return { flows, placements: placed.map((float) => float.placement) };

  function createPlacedFloat(
    anchor: AnchorRef,
    anchorFlowIndex: number,
    order: number,
    anchorFlowStart: number,
  ): PlacedFloat {
    const attrs = anchor.attrs;
    const width = Math.min(attrs.width, contentWidth);
    const { height, wrapMode, yOffset } = attrs;
    const distance = wrapDistanceOf(attrs);
    const wraps = wrapMode === "square" || wrapMode === "top-bottom";
    const x = resolveImageX(
      { width, xAlign: attrs.xAlign, x: attrs.x },
      contentX,
      contentWidth,
      pageConfig.pageWidth,
    );

    // Anchor-push: a float that reserves flow space and does not fit below its
    // anchor on the page sends the anchor flow to the next page (when that
    // page can hold it). yOffset is not factored in — the anchor's own fit
    // decides the page; yOffset only shifts within it, clamped. `behind` and
    // `front` reserve no space, so they never push.
    //
    // A float that left its paragraph no line where it starts takes the
    // paragraph on with it, as Word moves them together. A float that does not
    // wrap is placed from where its paragraph's text starts.
    let crowdedRegion: number | undefined;
    const nextRegionIfNoRoom = (top: number): number | undefined => {
      const region = geometry.regionAt(top);
      return top + height > region.bottom || crowdedRegion === region.top ? nextRegionHolding(top) : undefined;
    };

    /** The next region's top, when this float reserves space and that region can hold it. */
    const nextRegionHolding = (y: number): number | undefined => {
      if (!wraps || pageConfig.pageless) return undefined;
      const next = geometry.regionAfter(geometry.regionAt(y));
      return height <= next.bottom - next.top ? next.top : undefined;
    };

    // The clamp keeps the image on its anchor's page.
    const clampToPage = (painted: number, page: number): number => {
      if (pageConfig.pageless) return painted;
      const pageStart = barriers.pageStartGlobal(page);
      const pageEnd = pageStart + Math.max(0, barriers.contentHeight(page) - height);
      return Math.min(Math.max(painted, pageStart), pageEnd);
    };

    // Square stacking: a square float that would overlap one
    // placed before it on the page moves down below it;
    // its anchor paragraph stays where it is.
    // A square image clear of the square images placed before it on its page.
    const clearOfOthers = (painted: number, page: number): { x: number; globalY: number } => {
      if (wrapMode !== "square") return { x, globalY: painted };
      const earlier = placed
        .slice(0, order)
        .map((other) => other.placement)
        .filter((p) => p.wrapMode === "square" && p.page === page)
        .sort((a, b) => a.globalY - b.globalY)
        .map((p) => ({ x: p.x, y: p.globalY, width: p.width, height: p.height }));
      const spot = clearOfEarlier({ x, y: painted, width, height }, earlier, contentX, contentRight, ANCHORED_OBJECT_MARGIN);
      return { x: spot.x, globalY: spot.y };
    };

    const placeFresh = (anchorFlowStart: number): FloatPlace => {
      const from = wraps ? anchorFlowStart : textStartOf(flows[anchorFlowIndex], anchorFlowStart);
      let anchorStart = nextRegionIfNoRoom(from) ?? from;
      let page = barriers.pageForGlobalY(anchorStart);
      let atOffset = clampToPage(anchorStart + yOffset, page);
      let spot = clearOfOthers(atOffset, page);
      // Stacking can push the image off its page; then the anchor moves on,
      // when the next page can hold the image.
      if (spot.globalY !== atOffset && clampToPage(spot.globalY, page) !== spot.globalY) {
        const pushed = nextRegionHolding(anchorStart);
        if (pushed !== undefined) {
          anchorStart = pushed;
          page = barriers.pageForGlobalY(anchorStart);
          atOffset = clampToPage(anchorStart + yOffset, page);
          spot = clearOfOthers(atOffset, page);
        }
        spot = { ...spot, globalY: clampToPage(spot.globalY, page) };
      }
      const painted = spot.globalY;
      const clamped = atOffset !== anchorStart + yOffset;
      const stackOffset = painted - atOffset;
      return {
        // A float that does not wrap reserves no space, so its anchor stays put.
        anchorStart: wraps ? anchorStart : anchorFlowStart,
        placement: {
          docPos: anchor.docPos,
          page,
          x: spot.x,
          y: barriers.localYForGlobalY(page, painted),
          width,
          height,
          wrapMode,
          zIndex: attrs.zIndex,
          node: anchor.node,
          anchorGlobalY: anchorStart,
          anchorPage: page,
          globalY: painted,
          ...(clamped ? { clamped: true } : {}),
          ...(stackOffset > 0 ? { stackOffset } : {}),
        },
      };
    };

    const place = (anchorFlowStart: number): FloatPlace => {
      const fresh = placeFresh(anchorFlowStart);
      if (!self.locked || fresh.placement.page > self.placement.page) return fresh;
      const page = self.placement.page;
      const pageStart = barriers.pageStartGlobal(page);
      const held = barriers.pageForGlobalY(anchorFlowStart) < page ? pageStart : anchorFlowStart;
      // An anchor the lock carries onto the float's page starts at its top, and
      // Word places the float from there, not from where the anchor started before.
      const placement = held === pageStart ? placeFresh(held).placement : self.placement;
      return { placement, anchorStart: held };
    };

    // The zone may not reach above the anchor on the strength of its distance
    // above alone. Blocks above the anchor are what fix the anchor's own
    // position, so letting that band narrow them makes the anchor depend on a
    // float that depends on the anchor: the block grows, the anchor drops, the
    // zone follows it off the block, the block shrinks back. That has no fixed
    // point. The image rectangle itself still reflows whatever it covers.
    const zoneOf = (at: AnchoredObjectPlacement): Band => {
      const pageStart = barriers.pageStartGlobal(at.page);
      const pageEnd = pageStart + barriers.contentHeight(at.page);
      return {
        top: Math.max(pageStart, at.globalY - distance.top, Math.min(at.globalY, at.anchorGlobalY)),
        bottom: Math.min(pageEnd, at.globalY + height + distance.bottom),
      };
    };

    // Square carves a side zone at the image's painted rectangle; top-bottom
    // reserves the whole band.
    const exclusionOf = (at: AnchoredObjectPlacement): ExclusionRect => {
      const zone = zoneOf(at);
      return wrapMode === "square"
        ? { page: at.page, x: at.x - distance.left, right: at.x + width + distance.right, y: zone.top, bottom: zone.bottom, side: "left", docPos: anchor.docPos }
        : { page: at.page, x: contentX, right: contentRight, y: zone.top, bottom: zone.bottom, side: "full", docPos: anchor.docPos };
    };

    const self: PlacedFloat = {
      anchorFlowIndex,
      docPos: anchor.docPos,
      wraps,
      locked: false,
      crowd: (regionTop) => {
        crowdedRegion = regionTop;
      },
      placement: placeFresh(anchorFlowStart).placement,
      place,
      zoneOf,
      exclusionOf,
    };
    return self;
  }
}

function samePlacement(a: AnchoredObjectPlacement, b: AnchoredObjectPlacement): boolean {
  return a.page === b.page && a.x === b.x && a.globalY === b.globalY && a.anchorGlobalY === b.anchorGlobalY;
}

/**
 * Reflow the flows on one page against the exclusions of every page they reach.
 *
 * Fills again every text flow on the page whose fill no longer holds: it
 * touches an exclusion and was never filled, or was filled from another y or
 * against exclusions that changed since. A composite that meets a float moves
 * below it. Growing a block or moving a composite restamps what follows, so
 * the scan runs to the page bottom.
 *
 * This deliberately does not start at the anchor flow index. `yOffset` makes
 * the painted rectangle independent from anchor order, so an image anchored
 * in paragraph B can exclude text in paragraph A. Geometry drives wrapping.
 *
 * Returns the indices whose start moved, as `[from, to)`.
 */
function reflowFlowsAgainstExclusions(
  flows: FlowBlock[],
  exclusionsOn: (page: number) => ExclusionsReader,
  zone: {
    pageNumber: number;
    contentX: number;
    contentWidth: number;
  },
  floats: FloatSet,
  pageConfig: PageConfig,
  geometry: PageGeometry,
  ctx: MeasureContext,
): { from: number; to: number } {
  const page = zone.pageNumber;
  const exclusions = exclusionsOn(page);
  const pageTop = pageConfig.pageless ? -Infinity : geometry.startOf(page);
  const pageBottom = pageConfig.pageless ? Infinity : geometry.bottomOf(page);
  let moved = { from: flows.length, to: flows.length };
  const noteMoved = (range: { from: number; to: number }): void => {
    if (range.to <= range.from) return;
    moved = moved.to > moved.from
      ? { from: Math.min(moved.from, range.from), to: Math.max(moved.to, range.to) }
      : range;
  };

  for (let idx = 0; idx < flows.length; idx++) {
    const flow = flows[idx];
    if (!flow) break;
    const flowY = flow.globalY ?? 0;
    if (flowY >= pageBottom) break;
    // Leaf flows (image, rule, page break) cannot be re-broken around a wrap zone.
    if (flow.kind === "leaf") continue;
    // A composite cannot be re-broken either, so it moves below the float instead.
    // It is on the page it starts on alone, however far past the bottom it hangs.
    if (flow.kind === "composite") {
      if (flowY + flow.height <= pageTop || pageConfig.pageless || geometry.pageAt(flowY) !== page) continue;
      const composite = moveCompositeClearOfFloats(flows, idx, zone, floats, pageConfig, geometry);
      noteMoved(composite.moved);
      idx = composite.lastUnitIndex;
      continue;
    }

    // Landing can end past flowY + height, at a page foot it left empty:
    // test against where it really ends.
    const reach = landFrom(flow, flowY, pageConfig, geometry).end;
    if (flowY < pageTop && reach <= pageTop) continue;
    if (holdsFill(flow, flowY, exclusionsOn)) continue;
    const touches = exclusions.getNextFreeY(page, flowY, reach - flowY, zone.contentX + flow.indentLeft, flow.availableWidth) !== flowY;
    if (flow.filled === undefined && !touches) continue;

    const ownFloatsOn = (onPage: number): PlacedFloat[] =>
      floats.placed.filter((float) => float.anchorFlowIndex === idx && float.wraps && float.placement.page === onPage);
    const { refilled, crowding } = fillRegionByRegion(flow, flowY, { page, contentX: zone.contentX, exclusionsOn, ownFloatsOn }, pageConfig, geometry, ctx);
    flows[idx] = refilled;
    // Its own float left it no line where it starts: the float takes it on,
    // and placing that float again moves the flow.
    for (const float of crowding) float.crowd(geometry.regionAt(flowY).top);
    // A float that does not wrap is placed again when its text starts elsewhere.
    const textMoved = textStartOf(refilled, flowY) !== textStartOf(flow, flowY) && floats.placed.some((float) => float.anchorFlowIndex === idx && !float.wraps);
    if (crowding.length > 0 || textMoved) noteMoved({ from: idx, to: idx + 1 });

    // Restamping re-derives later flows from their predecessors; only do it
    // when this block's end actually moved.
    if (landFrom(refilled, flowY, pageConfig, geometry).end !== reach) {
      noteMoved(restampGlobalYFrom(flows, idx + 1, pageConfig, geometry, floats.startOf));
    }
  }

  return moved;
}

/** Whether `flow`'s fill holds at `start`: filled from there, against exclusions none of which changed since. */
function holdsFill(flow: FlowBlock, start: number, exclusionsOn: (page: number) => ExclusionsReader): boolean {
  return flow.filled !== undefined && flow.filled.start === start
    && [...flow.filled.revisions].every(([page, revision]) => exclusionsOn(page).revision === revision);
}

/** What a fill lays a flow out against. */
interface FillAround {
  /** The page being reflowed: without pages, the one every region is on. */
  page: number;
  contentX: number;
  exclusionsOn: (page: number) => ExclusionsReader;
  /** The flow's own floats that carve the page: a region they are on keeps its first line. */
  ownFloatsOn: (page: number) => PlacedFloat[];
}

/**
 * `flow` filled region by region from `start`: each region's lines are broken
 * against that region's floats, from where the region before left off.
 * `crowding` holds the flow's own floats that left it no line in the region
 * it starts in.
 */
function fillRegionByRegion(
  flow: FlowBlock,
  start: number,
  around: FillAround,
  pageConfig: PageConfig,
  geometry: PageGeometry,
  ctx: MeasureContext,
): { refilled: FlowBlock; crowding: PlacedFloat[] } {
  const { measurer, fontConfig, fontModifiers, inlineRegistry, fonts } = ctx;
  const blockContentX = around.contentX + flow.indentLeft;
  // The line space of one page: its floats, and nothing past its bottom,
  // which is the fill's to decide.
  const spaceOn = (linePage: number): LineSpaceProvider => (absoluteLineY: number, lineHeight = 1) => {
    const lineExclusions = around.exclusionsOn(linePage);
    const space = lineExclusions.getAvailableSegments(linePage, absoluteLineY, lineHeight, blockContentX, flow.availableWidth);
    // ExclusionManager returns segments in the same coordinate space as
    // contentX (here: absolute page-local). LineSpaceProvider's contract
    // requires block-content-relative coords, so translate.
    const segments = space.segments.map((s) => ({ x: s.x - blockContentX, width: s.width }));
    // Side rects can punch out every segment without a full-width rect.
    // Skip past every rect on the line so the line breaker advances past
    // the images instead of dropping words.
    if (segments.length === 0 && space.skipToY === undefined) {
      return {
        segments,
        skipToY: lineExclusions.getNextFreeY(linePage, absoluteLineY, lineHeight, blockContentX, flow.availableWidth),
      };
    }
    return space.skipToY !== undefined ? { segments, skipToY: space.skipToY } : { segments };
  };

  const lines: LayoutLine[] = [];
  const parts: FlowPart[] = [];
  const revisions = new Map<number, number>();
  const startRegion = geometry.regionAt(start);
  let region = startRegion;
  let top = start;
  let resumeAt: number | undefined;
  let laid: LayoutBlock;
  for (;;) {
    const regionPage = pageConfig.pageless ? around.page : region.page;
    revisions.set(regionPage, around.exclusionsOn(regionPage).revision);
    laid = layoutBlock(flow.node, {
      nodePos: flow.nodePos,
      x: blockContentX,
      y: top,
      availableWidth: flow.availableWidth,
      page: regionPage,
      measurer,
      fontConfig,
      ...(fontModifiers ? { fontModifiers } : {}),
      lineSpaceProvider: spaceOn(regionPage),
      ...(inlineRegistry ? { inlineRegistry } : {}),
      ...(fonts ? { fonts } : {}),
      ...(flow.markerLine ? { marker: flow.markerLine } : {}),
      ...(resumeAt !== undefined ? { resumeAt } : {}),
    });
    const startsHere = resumeAt === undefined && parts.length === 0;
    // At a page top beside its own float, moving on would carry the float too
    // and never clear it: the first line stays, past the foot if it must, as
    // Word sets it.
    const forced = startsHere && top === region.top && around.ownFloatsOn(regionPage).length > 0;
    const kept = keptIn(laid.lines, region, top, startsHere, forced);
    if (kept.count > 0) {
      parts.push({ region, top, from: lines.length, to: lines.length + kept.count, height: kept.height });
      lines.push(...laid.lines.slice(0, kept.count));
    }
    const rest = kept.rest === undefined ? undefined : laid.lines[kept.rest];
    if (!rest) break;
    if (kept.count > 0) {
      const next = rest.spans[0];
      if (!next) throw new Error("the line a region leaves holds no source to resume at");
      resumeAt = next.docPos;
    }
    region = geometry.regionAfter(region);
    top = region.top;
  }

  const crowded = !pageConfig.pageless && parts[0] !== undefined && parts[0].region.top !== startRegion.top;
  const filled: FilledFlow = { start, parts, revisions };
  return {
    refilled: {
      ...flow,
      filled,
      measuredLines: flow.measuredLines ?? flow.lines,
      lines,
      height: lines.reduce((sum, line) => sum + line.lineHeight, 0),
      blockType: laid.blockType,
      align: laid.align,
      availableWidth: laid.availableWidth,
    },
    crowding: crowded ? around.ownFloatsOn(startRegion.page) : [],
  };
}

/** Where `flow`'s text starts, laid from `start`: its fill's first line, when it was filled from there. */
function textStartOf(flow: FlowBlock | undefined, start: number): number {
  const first = flow?.filled?.start === start ? flow.filled.parts[0] : undefined;
  return first?.top ?? start;
}

/**
 * How many of `lines`, laid from `top`, go in `region`: each line that fits,
 * with the space before it. Space no line in the region follows is not kept,
 * unless every line is space, as a hidden paragraph's one empty line is: that
 * is the flow itself. `rest` is the line the next region starts with. A
 * `forced` region keeps its first line whether it fits or not.
 */
function keptIn(lines: readonly LayoutLine[], region: FlowRegion, top: number, startsFlow: boolean, forced: boolean): { count: number; height: number; rest?: number } {
  if (lines.every(isSpacerLine)) return { count: lines.length, height: lines.reduce((sum, line) => sum + line.lineHeight, 0) };
  let laid = 0;
  let count = 0;
  let height = 0;
  for (const [index, line] of lines.entries()) {
    if (!isSpacerLine(line)) {
      const fits = lineFits(region, top + laid, line.lineHeight, startsFlow && index === 0) || (forced && count === 0);
      if (!fits) return { count, height, rest: index };
      count = index + 1;
      height = laid + line.lineHeight;
    }
    laid += line.lineHeight;
  }
  return { count, height };
}

/** A unit whose composite goes on after it, so the next flow is that composite's next unit. */
function continuesComposite(unit: FlowBlock | undefined): unit is FlowBlock {
  return unit?.kind === "composite" && !unit.lastUnit;
}

function bandsOverlap(a: Band, b: Band): boolean {
  return a.top < b.bottom && a.bottom > b.top;
}

/** The band from the first unit's top to the last unit's bottom. */
function compositeExtent(flows: readonly FlowBlock[], start: number, end: number): Band {
  const first = flows[start];
  const last = flows[end];
  return {
    top: first?.globalY ?? 0,
    bottom: (last?.globalY ?? 0) + (last?.height ?? 0),
  };
}

/**
 * Place the composite holding `unitIndex` below every float on the page it cannot
 * sit beside, measured from where the composite would sit on its own. Word
 * moves a table past a float whole and never narrows it, and a composite does
 * the same: its units on this page move together; units on other pages stay. The floats are taken where they sit
 * with the flows as they are now, never from rects a restamp left behind.
 */
function moveCompositeClearOfFloats(
  flows: FlowBlock[],
  unitIndex: number,
  zone: { pageNumber: number; contentX: number; contentWidth: number },
  floats: FloatSet,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): { moved: { from: number; to: number }; lastUnitIndex: number } {
  const page = zone.pageNumber;
  const onPage = (flow: FlowBlock | undefined): boolean =>
    flow !== undefined && geometry.pageAt(flow.globalY ?? 0) === page;

  let start = unitIndex;
  while (continuesComposite(flows[start - 1]) && onPage(flows[start - 1])) start--;
  let end = unitIndex;
  while (continuesComposite(flows[end]) && onPage(flows[end + 1])) end++;
  const first = flows[start];
  const none = { moved: { from: start, to: start }, lastUnitIndex: end };
  if (!first) return none;

  const natural = naturalStartOf(flows, start, pageConfig, geometry);
  const compositeHeight = compositeExtent(flows, start, end).bottom - (first.globalY ?? 0);
  // Floats anchored before the composite stay put while it moves. One anchored
  // after it moves with it, so it blocks the composite only where it reaches back
  // over the composite's own band — and a locked one never does: it is a float
  // anchored after the composite, and those overlap it.
  // The composite is cleared on the page its natural position is on, which is
  // not the page being scanned when an earlier move carried it over.
  const clearPage = geometry.pageAt(natural);
  const naturalBand = { top: natural, bottom: natural + compositeHeight };
  const stayingPut = new ExclusionManager();
  const blocking = new ExclusionManager();
  for (const float of floats.placed) {
    if (!float.wraps || Math.abs(float.placement.page - clearPage) > 1) continue;
    const placement = floats.placementIn(float, flows);
    if (placement.page !== clearPage) continue;
    const rect = float.exclusionOf(placement);
    const anchoredBefore = float.anchorFlowIndex <= end;
    if (anchoredBefore) stayingPut.addRect(rect);
    if (anchoredBefore || (!float.locked && bandsOverlap(float.zoneOf(placement), naturalBand))) {
      blocking.addRect(rect);
    }
  }
  const clearOf = (exclusions: ExclusionManager): number => {
    const clearY = exclusions.getNextFreeY(clearPage, natural, compositeHeight, zone.contentX, zone.contentWidth);
    return clearY === natural ? natural : landFrom(first, clearY, pageConfig, geometry).top;
  };
  const startingAt = (target: number): { flows: FlowBlock[]; to: number } => {
    const tentative = [...flows];
    tentative[start] = { ...first, globalY: target, solverPushedThisFlow: target !== natural };
    const restamped = restampGlobalYFrom(tentative, start + 1, pageConfig, geometry, floats.startOf);
    return { flows: tentative, to: Math.max(restamped.to, start + 1) };
  };

  // Clear every float if the floats the move drags let it; otherwise clear
  // only the floats that stay put and let the dragged ones overlap
  // when they would chase it; otherwise stay.
  const candidates = [
    { target: clearOf(blocking), reachBackMustClear: true },
    { target: clearOf(stayingPut), reachBackMustClear: false },
  ];
  let target = natural;
  let result = startingAt(natural);
  for (const candidate of candidates) {
    if (candidate.target === natural) continue;
    const tried = startingAt(candidate.target);
    if (!draggedFloatsHold(floats, flows, tried.flows, start, end, candidate.reachBackMustClear)) continue;
    target = candidate.target;
    result = tried;
    break;
  }
  if (target === first.globalY) return none;

  for (let i = start; i < result.to; i++) {
    const flow = result.flows[i];
    if (flow) flows[i] = flow;
  }
  return { moved: { from: start, to: result.to }, lastUnitIndex: end };
}

/**
 * Moving a composite drags every float anchored after it. The move holds only if
 * each one that reaches back over the composite keeps its anchor on its page and,
 * when `reachBackMustClear`, clears the moved composite; and each one that does
 * not reach back still clears it once carried. A float that does not reach
 * back may be carried onto the next page.
 */
function draggedFloatsHold(
  floats: FloatSet,
  before: readonly FlowBlock[],
  after: readonly FlowBlock[],
  start: number,
  end: number,
  reachBackMustClear: boolean,
): boolean {
  const tableBefore = compositeExtent(before, start, end);
  const tableAfter = compositeExtent(after, start, end);
  return floats.placed.every((float) => {
    if (!float.wraps || float.anchorFlowIndex <= end || float.locked) return true;
    const now = floats.placementIn(float, before);
    const moved = floats.placementIn(float, after);
    const clears = !bandsOverlap(float.zoneOf(moved), tableAfter);
    if (!bandsOverlap(float.zoneOf(now), tableBefore)) return clears;
    return moved.page === now.page && (clears || !reachBackMustClear);
  });
}
