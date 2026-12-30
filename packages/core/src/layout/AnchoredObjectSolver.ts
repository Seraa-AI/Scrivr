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
import { comesBefore, sameRegion, type FlowRegion, type PageGeometry } from "./PageMetrics";
import {
  flowCursorAfter, gapAbove, landFrom, landingAfter, lineFits, pageLocalYForGlobalY, positionOf, samePosition, sameSpot, startingAt,
  type FilledFlow, type FlowLanding, type FlowPart, type FlowPosition,
} from "./FlowPlacement";
import type { FlowBlock, MeasureContext, PageConfig } from "./PageLayout";

/** Where flow `index` starts when only its predecessor decides. */
function naturalStartOf(
  flows: readonly FlowBlock[],
  index: number,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): FlowPosition {
  const flow = flows[index];
  const prev = flows[index - 1];
  if (!flow) throw new Error(`no flow ${index} to place`);
  if (!prev) return flow.measuredAt ?? positionOf(flow);
  const cursor = flowCursorAfter(prev, positionOf(prev), pageConfig, geometry);
  return landingAfter(flow, cursor, gapAbove(cursor.above, flow), pageConfig, geometry);
}

/** Where flow `index` must start, given where it would start on its own. */
type StartOf = (index: number, naturalStart: FlowPosition) => FlowPosition;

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
    const pushed = !sameSpot(start, natural);
    if (samePosition(start, positionOf(flow))) {
      // It stays put, but whether a float holds it there may have changed.
      if (pushed !== (flow.solverPushedThisFlow ?? false)) flows[i] = { ...flow, solverPushedThisFlow: pushed };
      break;
    }
    flows[i] = { ...startingAt(flow, start), solverPushedThisFlow: pushed };
    to = i + 1;
  }
  return { from: startIndex, to };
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

/** Where a float is, and the region its anchor flow starts in, which its x is measured from. */
interface FloatSpot {
  readonly placement: AnchoredObjectPlacement;
  readonly region: FlowRegion;
}

/** Where a float lands, and where its anchor flow has to start for it. */
interface FloatPlace {
  spot: FloatSpot;
  anchorStart: FlowPosition;
}

/** A float the solver has placed, and how to place it again. */
interface PlacedFloat {
  anchorFlowIndex: number;
  docPos: number;
  /** Square and top-bottom floats carve a wrap zone; behind and front do not. */
  wraps: boolean;
  spot: FloatSpot;
  /** Set when the float's own wrap kept moving its anchor, so it has no fixed point. */
  locked: boolean;
  /**
   * Records a region where the float left its paragraph no line: an anchor
   * that would start there goes on to the next, and the float with it.
   */
  crowd(region: FlowRegion): void;
  /**
   * Where the float goes, and where its anchor flow must start, given where
   * that flow would start on its own. A locked float stays where it is and
   * holds its anchor on its page; it moves only when its anchor reaches a
   * later region.
   */
  place(anchorFlowStart: FlowPosition): FloatPlace;
  zoneOf(spot: FloatSpot): Band;
  exclusionOf(spot: FloatSpot): ExclusionRect;
}

/** The solver's floats, as the reflow needs them. */
interface FloatSet {
  readonly placed: readonly PlacedFloat[];
  /** Where flow `index` must start for the floats anchored in it. */
  startOf: StartOf;
  /** Where `float` goes with the flows as they are in `current`. */
  spotIn(float: PlacedFloat, current: readonly FlowBlock[]): FloatSpot;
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
  const contentWidth = pageConfig.pageWidth - pageConfig.margins.left - pageConfig.margins.right;
  // One ExclusionManager per page holds every float's rect on it, so a flow
  // beside two floats reflows against both.
  const exclusionsByPage = new Map<number, ExclusionManager>();
  const noExclusions: ExclusionsReader = new ExclusionManager();
  const exclusionsOn = (page: number): ExclusionsReader => exclusionsByPage.get(page) ?? noExclusions;
  const carve = (float: PlacedFloat): void => {
    const page = float.spot.placement.page;
    let exclusions = exclusionsByPage.get(page);
    if (!exclusions) {
      exclusions = new ExclusionManager();
      exclusionsByPage.set(page, exclusions);
    }
    exclusions.addRect(float.exclusionOf(float.spot));
  };
  const uncarve = (float: PlacedFloat): void => {
    exclusionsByPage.get(float.spot.placement.page)?.removeRectsFor(float.docPos);
  };
  const floatsByFlow = new Map<number, PlacedFloat[]>();

  const floatSet: FloatSet = {
    placed,
    startOf: (index, naturalStart) => {
      let start = naturalStart;
      for (const float of floatsByFlow.get(index) ?? []) start = float.place(start).anchorStart;
      return start;
    },
    spotIn: (float, current) => {
      const { spot } = float;
      const anchor = current[float.anchorFlowIndex];
      if (anchor?.region && sameSpot(positionOf(anchor), { region: spot.region, y: spot.placement.anchorGlobalY })) return spot;
      return float.place(naturalStartOf(current, float.anchorFlowIndex, pageConfig, geometry)).spot;
    },
  };

  const reflow = (page: number): { from: number; to: number } =>
    reflowFlowsAgainstExclusions(
      flows,
      exclusionsOn,
      page,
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
        if (!flow?.region) continue;
        const { page } = flow.region;
        const wraps = flow.filled !== undefined || exclusionsOn(page).hasExclusionsOnPage(page);
        if (page > scanned && wraps) dirty.add(page);
      }
    };

    carve(first);
    dirty.add(first.spot.placement.page);
    markMoved(carried);

    const history = new Map<PlacedFloat, FloatSpot[]>();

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
        if (index < firstMoved && !pagesWithMovedFloats.has(float.spot.placement.page)) continue;
        // Re-applies the floats' anchor push to this flow and carries what
        // follows along.
        const moved = restampFrom(index);
        if (moved.to > moved.from) {
          firstMoved = Math.min(firstMoved, moved.from);
          markMoved(moved);
        }
        const anchor = flows[index];
        if (!anchor) continue;
        const previous = float.spot;
        const next = float.place(positionOf(anchor)).spot;
        if (sameFloatSpot(next, previous)) continue;
        // place() moves a locked float only into a later region.
        float.locked = false;

        if (float.wraps) {
          const seen = history.get(float) ?? [previous];
          if (seen.some((spot) => sameFloatSpot(spot, next))) {
            // Lock at the state it is returning to.
            float.locked = true;
          }
          history.set(float, [...seen, next]);
        }

        if (float.wraps) uncarve(float);
        float.spot = next;
        pagesWithMovedFloats.add(previous.placement.page);
        pagesWithMovedFloats.add(next.placement.page);
        if (!float.wraps) continue;
        carve(float);
        dirty.add(previous.placement.page);
        dirty.add(next.placement.page);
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

  return { flows, placements: placed.map((float) => float.spot.placement) };

  function createPlacedFloat(
    anchor: AnchorRef,
    anchorFlowIndex: number,
    order: number,
    anchorFlowStart: FlowPosition,
  ): PlacedFloat {
    const attrs = anchor.attrs;
    const width = Math.min(attrs.width, contentWidth);
    const { height, wrapMode, yOffset } = attrs;
    const distance = wrapDistanceOf(attrs);
    const wraps = wrapMode === "square" || wrapMode === "top-bottom";

    // Anchor-push: a float that reserves flow space and does not fit below its
    // anchor on the page sends the anchor flow to the next page (when that
    // page can hold it). yOffset is not factored in — the anchor's own fit
    // decides the page; yOffset only shifts within it, clamped. `behind` and
    // `front` reserve no space, so they never push.
    //
    // A float that left its paragraph no line where it starts takes the
    // paragraph on with it, as Word moves them together. A float that does not
    // wrap is placed from where its paragraph's text starts.
    let crowded: FlowRegion[] = [];
    const isCrowded = (region: FlowRegion): boolean => crowded.some((other) => sameRegion(other, region));

    /** Where the anchor goes on to when the float has no room below it; `from` itself when no region has any. */
    const withRoom = (from: FlowPosition): FlowPosition => {
      if (!wraps || pageConfig.pageless) return from;
      let at = from;
      while (at.y + height > at.region.bottom || isCrowded(at.region)) {
        const next = geometry.regionAfter(at.region);
        if (next.opensPage && height > next.bottom - next.top) return from;
        at = { region: next, y: next.top, reach: next.opensPage ? undefined : from.reach };
        if (next.opensPage) break;
      }
      return at;
    };

    // The clamp keeps the image on its anchor's page.
    const clampToPage = (painted: number, page: number): number => {
      if (pageConfig.pageless) return painted;
      const pageStart = geometry.startOf(page);
      const pageEnd = pageStart + Math.max(0, geometry.metricsFor(page).contentHeight - height);
      return Math.min(Math.max(painted, pageStart), pageEnd);
    };

    // A square image clear of the square images placed before it on its page.
    const clearOfOthers = (x: number, painted: number, region: FlowRegion): { x: number; globalY: number } => {
      if (wrapMode !== "square") return { x, globalY: painted };
      const earlier = placed
        .slice(0, order)
        .map((other) => other.spot.placement)
        .filter((p) => p.wrapMode === "square" && p.page === region.page)
        .sort((a, b) => a.globalY - b.globalY)
        .map((p) => ({ x: p.x, y: p.globalY, width: p.width, height: p.height }));
      const spot = clearOfEarlier({ x, y: painted, width, height }, earlier, region.x, region.x + region.width, ANCHORED_OBJECT_MARGIN);
      return { x: spot.x, globalY: spot.y };
    };

    const placeFresh = (anchorFlowStart: FlowPosition): FloatPlace => {
      const from = wraps ? anchorFlowStart : textStartOf(flows[anchorFlowIndex], anchorFlowStart);
      const anchorStart = withRoom(from);
      const { region, y: anchorY } = anchorStart;
      const { page } = region;
      const x = resolveImageX({ width, xAlign: attrs.xAlign, x: attrs.x }, region.x, region.width, pageConfig.pageWidth);
      const atOffset = clampToPage(anchorY + yOffset, page);
      // Floats that collide never move a paragraph, as in Word: one stacked
      // past the page's foot stays on the page, over the one above.
      const stacked = clearOfOthers(x, atOffset, region);
      const painted = clampToPage(stacked.globalY, page);
      const clamped = atOffset !== anchorY + yOffset;
      const stackOffset = painted - atOffset;
      return {
        // A float that does not wrap reserves no space, so its anchor stays put.
        anchorStart: wraps ? anchorStart : anchorFlowStart,
        spot: {
          region,
          placement: {
            docPos: anchor.docPos,
            page,
            x: stacked.x,
            y: pageLocalYForGlobalY(geometry, page, painted),
            width,
            height,
            wrapMode,
            zIndex: attrs.zIndex,
            node: anchor.node,
            anchorGlobalY: anchorY,
            anchorPage: page,
            globalY: painted,
            ...(clamped ? { clamped: true } : {}),
            ...(stackOffset > 0 ? { stackOffset } : {}),
          },
        },
      };
    };

    const place = (anchorFlowStart: FlowPosition): FloatPlace => {
      const fresh = placeFresh(anchorFlowStart);
      const { region } = self.spot;
      if (!self.locked || comesBefore(region, fresh.spot.region)) return fresh;
      const held: FlowPosition = comesBefore(anchorFlowStart.region, region)
        ? { region, y: region.top, reach: region.opensPage ? undefined : anchorFlowStart.reach }
        : anchorFlowStart;
      // An anchor the lock carries into the float's region starts at its top, and
      // Word places the float from there, not from where the anchor started before.
      const spot = held.y === region.top ? placeFresh(held).spot : self.spot;
      return { spot, anchorStart: held };
    };

    // The zone may not reach above the anchor on the strength of its distance
    // above alone. Blocks above the anchor are what fix the anchor's own
    // position, so letting that band narrow them makes the anchor depend on a
    // float that depends on the anchor: the block grows, the anchor drops, the
    // zone follows it off the block, the block shrinks back. That has no fixed
    // point. The image rectangle itself still reflows whatever it covers.
    const zoneOf = ({ placement: at }: FloatSpot): Band => {
      const pageStart = geometry.startOf(at.page);
      const pageEnd = pageStart + geometry.metricsFor(at.page).contentHeight;
      return {
        top: Math.max(pageStart, at.globalY - distance.top, Math.min(at.globalY, at.anchorGlobalY)),
        bottom: Math.min(pageEnd, at.globalY + height + distance.bottom),
      };
    };

    // Square carves a side zone at the image's painted rectangle; top-bottom
    // takes the whole line in its own region and any other it reaches over.
    const exclusionOf = (spot: FloatSpot): ExclusionRect => {
      const { placement: at, region } = spot;
      const zone = zoneOf(spot);
      return wrapMode === "square"
        ? { page: at.page, x: at.x - distance.left, right: at.x + width + distance.right, y: zone.top, bottom: zone.bottom, side: "left", docPos: anchor.docPos }
        : { page: at.page, x: Math.min(region.x, at.x), right: Math.max(region.x + region.width, at.x + width), y: zone.top, bottom: zone.bottom, side: "full", docPos: anchor.docPos };
    };

    const self: PlacedFloat = {
      anchorFlowIndex,
      docPos: anchor.docPos,
      wraps,
      locked: false,
      // The others on its page still hold: forgetting one would send the anchor back to it.
      crowd: (region) => {
        crowded = [...crowded.filter((other) => other.page === region.page), region];
      },
      spot: placeFresh(anchorFlowStart).spot,
      place,
      zoneOf,
      exclusionOf,
    };
    return self;
  }
}

function sameFloatSpot({ placement: a, region: aRegion }: FloatSpot, { placement: b, region: bRegion }: FloatSpot): boolean {
  return sameRegion(aRegion, bRegion) && a.page === b.page && a.x === b.x && a.globalY === b.globalY && a.anchorGlobalY === b.anchorGlobalY;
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
  page: number,
  floats: FloatSet,
  pageConfig: PageConfig,
  geometry: PageGeometry,
  ctx: MeasureContext,
): { from: number; to: number } {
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
    const start = positionOf(flow);
    const flowY = start.y;
    if (flowY >= pageBottom) break;
    // Leaf flows (image, rule, page break) cannot be re-broken around a wrap zone.
    if (flow.kind === "leaf") continue;
    // A composite cannot be re-broken either, so it moves below the float instead.
    // It is on the page it starts on alone, however far past the bottom it hangs.
    if (flow.kind === "composite") {
      if (flowY + flow.height <= pageTop || pageConfig.pageless || start.region.page !== page) continue;
      const composite = moveCompositeClearOfFloats(flows, idx, floats, pageConfig, geometry);
      noteMoved(composite.moved);
      idx = composite.lastUnitIndex;
      continue;
    }

    // Landing can end past flowY + height, at a page foot it left empty:
    // test against where it really ends.
    const landing = landFrom(flow, start, pageConfig, geometry);
    if (landing.endRegion.page < page || (flowY < pageTop && landing.end <= pageTop)) continue;
    if (holdsFill(flow, start, exclusionsOn)) continue;
    const touches = spansOf(start, landing, geometry).some(({ region, top, bottom }) =>
      region.page === page && exclusions.getNextFreeY(page, top, bottom - top, region.x + flow.indentLeft, flow.availableWidth, region) !== top);
    if (flow.filled === undefined && !touches) continue;

    const ownFloatsOn = (onPage: number): PlacedFloat[] =>
      floats.placed.filter((float) => float.anchorFlowIndex === idx && float.wraps && float.spot.placement.page === onPage);
    const { refilled, crowding } = fillRegionByRegion(flow, start, { exclusionsOn, ownFloatsOn }, pageConfig, geometry, ctx);
    flows[idx] = refilled;
    // Its own float left it no line where it starts: the float takes it on,
    // and placing that float again moves the flow.
    for (const float of crowding) float.crowd(start.region);
    // A float that does not wrap is placed again when its text starts elsewhere.
    const textMoved = !sameSpot(textStartOf(refilled, start), textStartOf(flow, start)) && floats.placed.some((float) => float.anchorFlowIndex === idx && !float.wraps);
    if (crowding.length > 0 || textMoved) noteMoved({ from: idx, to: idx + 1 });

    // Restamping re-derives later flows from their predecessors; only do it
    // when this block's end, or how deep it leaves its group, actually moved.
    if (!samePosition(flowCursorAfter(refilled, start, pageConfig, geometry), flowCursorAfter(flow, start, pageConfig, geometry))) {
      noteMoved(restampGlobalYFrom(flows, idx + 1, pageConfig, geometry, floats.startOf));
    }
  }

  return moved;
}

/** Whether `flow`'s fill holds at `start`: filled from there, against exclusions none of which changed since. */
function holdsFill(flow: FlowBlock, start: FlowPosition, exclusionsOn: (page: number) => ExclusionsReader): boolean {
  return flow.filled !== undefined && sameSpot(flow.filled.start, start)
    && [...flow.filled.revisions].every(([page, revision]) => exclusionsOn(page).revision === revision);
}

/** What a flow takes of each region it is laid in: all that is left of one it goes on from. */
function spansOf(start: FlowPosition, landing: FlowLanding, geometry: PageGeometry): { region: FlowRegion; top: number; bottom: number }[] {
  const spans = [];
  let { region, y: top } = start;
  while (comesBefore(region, landing.endRegion)) {
    spans.push({ region, top, bottom: region.bottom });
    region = geometry.regionAfter(region);
    top = region.top;
  }
  return [...spans, { region, top, bottom: landing.end }];
}

/** What a fill lays a flow out against. */
interface FillAround {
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
  start: FlowPosition,
  around: FillAround,
  pageConfig: PageConfig,
  geometry: PageGeometry,
  ctx: MeasureContext,
): { refilled: FlowBlock; crowding: PlacedFloat[] } {
  const { measurer, fontConfig, fontModifiers, inlineRegistry, fonts } = ctx;
  // The line space of one region: its page's floats, and nothing past its
  // bottom, which is the fill's to decide.
  const spaceIn = (region: FlowRegion): LineSpaceProvider => (absoluteLineY: number, lineHeight = 1) => {
    const linePage = region.page;
    const blockContentX = region.x + flow.indentLeft;
    const lineExclusions = around.exclusionsOn(linePage);
    const space = lineExclusions.getAvailableSegments(linePage, absoluteLineY, lineHeight, blockContentX, flow.availableWidth, region);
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
        skipToY: lineExclusions.getNextFreeY(linePage, absoluteLineY, lineHeight, blockContentX, flow.availableWidth, region),
      };
    }
    return space.skipToY !== undefined ? { segments, skipToY: space.skipToY } : { segments };
  };

  const lines: LayoutLine[] = [];
  const parts: FlowPart[] = [];
  const revisions = new Map<number, number>();
  const startRegion = start.region;
  let { region, y: top } = start;
  let resumeAt: number | undefined;
  let laid: LayoutBlock;
  for (;;) {
    const regionPage = region.page;
    revisions.set(regionPage, around.exclusionsOn(regionPage).revision);
    laid = layoutBlock(flow.node, {
      nodePos: flow.nodePos,
      x: region.x + flow.indentLeft,
      y: top,
      availableWidth: flow.availableWidth,
      page: regionPage,
      measurer,
      fontConfig,
      ...(fontModifiers ? { fontModifiers } : {}),
      lineSpaceProvider: spaceIn(region),
      ...(inlineRegistry ? { inlineRegistry } : {}),
      ...(fonts ? { fonts } : {}),
      ...(flow.markerLine ? { marker: flow.markerLine } : {}),
      ...(resumeAt !== undefined ? { resumeAt } : {}),
    });
    const startsHere = resumeAt === undefined && parts.length === 0;
    // At a page top beside its own float, moving on would carry the float too
    // and never clear it: the first line stays, past the foot if it must, as
    // Word sets it.
    const forced = startsHere && region.opensPage && top === region.top && around.ownFloatsOn(regionPage).length > 0;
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

  const crowded = !pageConfig.pageless && parts[0] !== undefined && !sameRegion(parts[0].region, startRegion);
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
function textStartOf(flow: FlowBlock | undefined, start: FlowPosition): FlowPosition {
  const first = flow?.filled && sameSpot(flow.filled.start, start) ? flow.filled.parts[0] : undefined;
  return first ? { region: first.region, y: first.top } : start;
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

/** Whether `float`, at `spot`, covers any of `band` in `region`. One region wide, a page's floats are all beside it. */
function reachesOver(float: PlacedFloat, spot: FloatSpot, region: FlowRegion, band: Band): boolean {
  if (!bandsOverlap(float.zoneOf(spot), band)) return false;
  if (region.boxes.length === 1) return true;
  const { x, right } = float.exclusionOf(spot);
  return x < region.x + region.width && right > region.x;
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
 * the same: its units in this region move together; units in others stay. The floats are taken where they sit
 * with the flows as they are now, never from rects a restamp left behind.
 */
function moveCompositeClearOfFloats(
  flows: FlowBlock[],
  unitIndex: number,
  floats: FloatSet,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): { moved: { from: number; to: number }; lastUnitIndex: number } {
  const unitRegion = flows[unitIndex]?.region;
  const beside = (flow: FlowBlock | undefined): boolean =>
    flow?.region !== undefined && unitRegion !== undefined && sameRegion(flow.region, unitRegion);

  let start = unitIndex;
  while (continuesComposite(flows[start - 1]) && beside(flows[start - 1])) start--;
  let end = unitIndex;
  while (continuesComposite(flows[end]) && beside(flows[end + 1])) end++;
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
  const clearRegion = natural.region;
  const clearPage = clearRegion.page;
  const naturalBand = { top: natural.y, bottom: natural.y + compositeHeight };
  const stayingPut = new ExclusionManager();
  const blocking = new ExclusionManager();
  for (const float of floats.placed) {
    if (!float.wraps || Math.abs(float.spot.placement.page - clearPage) > 1) continue;
    const spot = floats.spotIn(float, flows);
    if (spot.placement.page !== clearPage) continue;
    const rect = float.exclusionOf(spot);
    const anchoredBefore = float.anchorFlowIndex <= end;
    if (anchoredBefore) stayingPut.addRect(rect);
    if (anchoredBefore || (!float.locked && reachesOver(float, spot, clearRegion, naturalBand))) {
      blocking.addRect(rect);
    }
  }
  const clearOf = (exclusions: ExclusionManager): FlowPosition => {
    const clearY = exclusions.getNextFreeY(clearPage, natural.y, compositeHeight, clearRegion.x, clearRegion.width, clearRegion);
    if (clearY === natural.y) return natural;
    if (clearY < clearRegion.bottom) return landFrom(first, { ...natural, y: clearY }, pageConfig, geometry).start;
    const next = geometry.regionAfter(clearRegion);
    return landFrom(first, { region: next, y: next.top, reach: next.opensPage ? undefined : natural.reach }, pageConfig, geometry).start;
  };
  const movedTo = (target: FlowPosition): { flows: FlowBlock[]; to: number } => {
    const tentative = [...flows];
    tentative[start] = { ...startingAt(first, target), solverPushedThisFlow: !sameSpot(target, natural) };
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
  let result = movedTo(natural);
  for (const candidate of candidates) {
    if (sameSpot(candidate.target, natural)) continue;
    const tried = movedTo(candidate.target);
    if (!draggedFloatsHold(floats, flows, tried.flows, start, end, candidate.reachBackMustClear)) continue;
    target = candidate.target;
    result = tried;
    break;
  }
  if (samePosition(target, positionOf(first))) return none;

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
    const now = floats.spotIn(float, before);
    const moved = floats.spotIn(float, after);
    const clears = !coversComposite(moved, after, tableAfter);
    if (!coversComposite(now, before, tableBefore)) return clears;
    return moved.placement.page === now.placement.page && (clears || !reachBackMustClear);

    function coversComposite(spot: FloatSpot, flows: readonly FlowBlock[], extent: Band): boolean {
      const region = flows[start]?.region;
      return region !== undefined && reachesOver(float, spot, region, extent);
    }
  });
}
