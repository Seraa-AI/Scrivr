/**
 * Where flows land: the one place that decides which region each of a flow's
 * lines goes in. The solver asks it where a flow ends, and pagination emits
 * what it decides.
 */
import type { FlowRegion, PageGeometry } from "./PageMetrics";
import type { FlowBlock, PageConfig } from "./PageLayout";
import { isSpacerLine, type LayoutLine } from "./LineBreaker";
import { paragraphSpacing } from "../model/paragraphSpacing";

/** One region's share of a flow: its lines `[from, to)`, placed from `top`. */
export interface FlowPart {
  region: FlowRegion;
  top: number;
  from: number;
  to: number;
  /** What it paints. A line or block taller than its region hangs past the bottom. */
  height: number;
}

/** Where a flow lands: its parts in region order, and where the flow after it goes on from. */
export interface FlowLanding {
  /** Its first part's top, or where a break lands. */
  top: number;
  parts: FlowPart[];
  /** Never past the bottom of the region it ends in: what overflows still ends that region. */
  end: number;
  endRegion: FlowRegion;
}

/**
 * Whether a line `height` tall starting at `y` fits in `region`: always at the
 * region's top, and a flow's first line within half a pixel.
 */
export function lineFits(region: FlowRegion, y: number, height: number, firstOfFlow: boolean): boolean {
  return y === region.top || y + height <= region.bottom || (firstOfFlow && region.bottom - y >= height - 0.5);
}

/**
 * Whether `line` goes in `region` at `y`. Space that starts in the region
 * stays there, however far it reaches: no line in this region follows it.
 * Space that starts past it, as clearance below a float that opens the next
 * region does, goes on like a line.
 */
function fitsIn(region: FlowRegion, y: number, line: LayoutLine, firstOfFlow: boolean): boolean {
  return isSpacerLine(line) ? y < region.bottom : lineFits(region, y, line.lineHeight, firstOfFlow);
}

/**
 * Where a flow placed from `start` lands. A line that does not fit starts the
 * next region. A block that cannot split moves whole, unless it starts its
 * region already.
 */
export function landFrom(flow: FlowBlock, start: number, pageConfig: PageConfig, geometry: PageGeometry): FlowLanding {
  const startRegion = geometry.regionAt(start);
  // A break was landed on the page it starts.
  if (flow.pageStart && !pageConfig.pageless) return { top: start, parts: [], end: start, endRegion: startRegion };

  const splits = flow.kind === "text" && flow.lines.length > 0;
  if (!splits) {
    const moves = start !== startRegion.top && start + flow.height > startRegion.bottom;
    const region = moves ? geometry.regionAfter(startRegion) : startRegion;
    const top = moves ? region.top : start;
    const part = { region, top, from: 0, to: flow.lines.length, height: flow.height };
    return { top, parts: [part], end: Math.min(top + flow.height, region.bottom), endRegion: region };
  }

  const parts: FlowPart[] = [];
  let region = startRegion;
  let top = start;
  let from = 0;
  let height = 0;
  flow.lines.forEach((line, index) => {
    if (!fitsIn(region, top + height, line, index === 0)) {
      if (index > from) parts.push({ region, top, from, to: index, height });
      region = geometry.regionAfter(region);
      top = region.top;
      from = index;
      height = 0;
    }
    height += line.lineHeight;
  });
  parts.push({ region, top, from, to: flow.lines.length, height });
  return { top: parts[0]!.top, parts, end: Math.min(top + height, region.bottom), endRegion: region };
}

/**
 * Lines painted on another page than the one whose floats they were laid
 * around. The solver's line space breaks a wrapped paragraph before landing
 * places it, so it predicts landing; a test asserts this stays zero.
 */
export const predictionMisses = { count: 0 };

/**
 * Count `flow`'s prediction misses: lines landed at another y than the one
 * they were laid at. A line laid at `y` was laid against the floats of the
 * region holding `y`, whatever height it then took.
 */
export function countPredictionMisses(flow: FlowBlock, pageConfig: PageConfig, geometry: PageGeometry): void {
  if (flow.wrapLaidAtY === undefined || flow.globalY === undefined) return;
  const laidFrom = flow.wrapLaidAtY;
  let laidAt = 0;
  const laidY = flow.lines.map((line) => {
    const y = laidFrom + laidAt;
    laidAt += line.lineHeight;
    return y;
  });
  for (const part of landFrom(flow, flow.globalY, pageConfig, geometry).parts) {
    let landedAt = part.top;
    for (let index = part.from; index < part.to; index++) {
      const line = flow.lines[index]!;
      if (!isSpacerLine(line) && Math.abs(landedAt - laidY[index]!) > SAME_POSITION) predictionMisses.count++;
      landedAt += line.lineHeight;
    }
  }
}

/** Two sums of the same measured numbers agree to a millionth of a pixel, not to the last bit. */
const SAME_POSITION = 1e-6;

/**
 * What the next block's space before collapses against: the block above it,
 * or a page top that keeps a space the block sets itself — the document's
 * start, or past a page or section break, less what the block before a
 * section break already took — or a page top an overflow reached, where the
 * space is dropped.
 */
export type SpaceAbove =
  | { kind: "block"; after: number; contextual: boolean; style: string }
  | { kind: "pageTop"; taken: number }
  | { kind: "overflowTop" };

export const OVERFLOW_TOP: SpaceAbove = { kind: "overflowTop" };

export const PAGE_TOP: SpaceAbove = { kind: "pageTop", taken: 0 };

/** What contextualSpacing compares: a heading is never the style of a paragraph. */
const spacingStyleOf = (node: FlowBlock["node"]): string => `${node.type.name}\0${paragraphSpacing(node).style ?? ""}`;

/** A block's own spacing about it, as the gap above the next is collapsed from. */
type SpacedBlock = Pick<FlowBlock, "node" | "spaceAfter"> & Partial<Pick<FlowBlock, "pageStart" | "startsSection">>;

/** What a flow leaves the block after it to collapse against. */
export function spaceAboveAfter(flow: SpacedBlock, pageless: boolean | undefined): SpaceAbove {
  if (flow.pageStart && !pageless) {
    return flow.startsSection ? { kind: "pageTop", taken: flow.startsSection.taken } : PAGE_TOP;
  }
  return { kind: "block", after: flow.spaceAfter, contextual: paragraphSpacing(flow.node).contextual, style: spacingStyleOf(flow.node) };
}

/**
 * The gap above a block, as Word collapses it: the larger of the space after
 * the block above and its own space before, each dropped by a block that sets
 * contextualSpacing against one of the same style.
 */
export function gapAbove(above: SpaceAbove, flow: Pick<FlowBlock, "node" | "spaceBefore">): number {
  switch (above.kind) {
    case "overflowTop":
      return 0;
    case "pageTop":
      // Only a space the block sets itself, as a Word document's paragraphs do:
      // a document that never set one keeps the page tops it was laid out with.
      return paragraphSpacing(flow.node).before === null ? 0 : Math.max(0, flow.spaceBefore - above.taken);
    case "block": {
      const sameStyle = above.style === spacingStyleOf(flow.node);
      const after = above.contextual && sameStyle ? 0 : above.after;
      const before = paragraphSpacing(flow.node).contextual && sameStyle ? 0 : flow.spaceBefore;
      return collapseMargins(after, before);
    }
  }
}

/** Where the flow after this one continues from. */
export interface FlowCursor {
  y: number;
  above: SpaceAbove;
  /** The region it ended in. A `y` at a region's top does not say whether it filled the region above. */
  region: FlowRegion;
}

/**
 * The cursor a flow leaves behind. A page break swallows its own trailing
 * space, so what follows collapses against nothing.
 */
export function flowCursorAfter(
  flow: FlowBlock,
  startGlobalY: number,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): FlowCursor {
  const { end, endRegion } = landFrom(flow, startGlobalY, pageConfig, geometry);
  return { y: end, above: spaceAboveAfter(flow, pageConfig.pageless), region: endRegion };
}

/**
 * Where a flow starts when its predecessor left `prev` and the collapsed gap
 * before it is `gap`. As in Word, the gap is never given up to fit a line: a
 * first line that does not fit after it starts the next region, where the gap
 * is dropped. It is landed by its measured first line, never one laid out
 * around a float.
 */
export function landingAfter(
  flow: FlowBlock,
  prev: Pick<FlowCursor, "y" | "region">,
  gap: number,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): number {
  const start = prev.y + gap;
  if (pageConfig.pageless) return start;
  const { region } = prev;
  if (flow.pageStart) return geometry.regionAfter(region, flow.pageStart).top;
  if (start >= region.bottom) return geometry.regionAfter(region).top;

  // The measured line: one laid out around a float holds only where it was laid.
  const firstLine = flow.kind === "text" ? (flow.measuredLines ?? flow.lines)[0] : undefined;
  if (!firstLine) return landFrom(flow, start, pageConfig, geometry).top;
  return lineFits(region, start, firstLine.lineHeight, true) ? start : geometry.regionAfter(region).top;
}

/**
 * Stamp each flow with its continuous-flow Y, going on from `from`.
 */
export function assignGlobalY(
  flows: FlowBlock[],
  from: FlowCursor,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): FlowBlock[] {
  let cursor = from;

  return flows.map((flow) => {
    const gap = gapAbove(cursor.above, flow);
    const startGlobalY = landingAfter(flow, cursor, gap, pageConfig, geometry);
    cursor = flowCursorAfter(flow, startGlobalY, pageConfig, geometry);
    return { ...flow, globalY: startGlobalY, originalGlobalY: startGlobalY };
  });
}

export function pageLocalYForGlobalY(
  geometry: PageGeometry,
  pageNumber: number,
  globalY: number,
): number {
  return geometry.metricsFor(pageNumber).contentTop + (globalY - geometry.startOf(pageNumber));
}

/**
 * CSS-style margin collapsing.
 * The gap between two adjacent blocks is the larger of their margins, not the sum.
 */
export function collapseMargins(
  spaceAfter: number,
  spaceBefore: number,
): number {
  return Math.max(spaceAfter, spaceBefore);
}
