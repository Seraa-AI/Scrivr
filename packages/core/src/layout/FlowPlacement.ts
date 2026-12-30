/**
 * Where flows land. A flow the solver filled around floats lands as its fill
 * decided; any other is split here, line by line. The solver asks it where a
 * flow ends, and pagination emits what it decides.
 */
import { sameGroup, sameRegion, type FlowRegion, type PageGeometry } from "./PageMetrics";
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

/** How far down its group's content reaches, and how much of that is the last block's space after. */
export interface GroupReach {
  readonly y: number;
  readonly spaceAfter: number;
}

/** Where a flow starts. */
export interface FlowPosition {
  readonly region: FlowRegion;
  /** In flow coordinates, which the regions of a page share. */
  readonly y: number;
  /** What the group holds before the flow, in whichever region. Absent when nothing. */
  readonly reach?: GroupReach | undefined;
}

export const sameSpot = (a: FlowPosition, b: FlowPosition): boolean => a.y === b.y && sameRegion(a.region, b.region);

/** Whether what follows a flow goes on from either position alike: only side by side does the reach say more than the spot. */
export const continuesAlike = (a: FlowPosition, b: FlowPosition): boolean =>
  sameSpot(a, b) && (a.region.boxes.length === 1 || (a.reach?.y === b.reach?.y && a.reach?.spaceAfter === b.reach?.spaceAfter));

/** Where a landed flow starts. */
export function positionOf(flow: FlowBlock): FlowPosition {
  if (flow.globalY === undefined || !flow.region) throw new Error("a flow that was never landed has no position");
  return { region: flow.region, y: flow.globalY, reach: flow.reach };
}

/** `flow`, starting at `position`. */
export const startingAt = (flow: FlowBlock, { region, y, reach }: FlowPosition): FlowBlock => ({ ...flow, globalY: y, region, reach });

/** The lower of two reaches; the first when they are level. */
const lower = (a: GroupReach | undefined, b: GroupReach): GroupReach => (a && a.y >= b.y ? a : b);

/** `reach` seen from `region`: nothing of it when a new group started since `from`. */
const reachIn = (region: FlowRegion, from: FlowPosition): GroupReach | undefined => (sameGroup(region, from.region) ? from.reach : undefined);

/** The top of `region`, for a flow that goes on to it from `from`. */
export const topOf = (region: FlowRegion, from: FlowPosition): FlowPosition => ({ region, y: region.top, reach: reachIn(region, from) });

/**
 * A flow filled region by region from `start`, around the floats there: the
 * lines each region holds were decided as they were broken, so landing takes
 * them as they are.
 */
export interface FilledFlow {
  readonly start: FlowPosition;
  readonly parts: readonly FlowPart[];
  /** The exclusions' revision on each page it was filled against. */
  readonly revisions: ReadonlyMap<number, number>;
}

/** Where a flow lands: its parts in region order, and where the flow after it goes on from. */
export interface FlowLanding {
  /** Where its first part starts, or where a break lands. */
  start: FlowPosition;
  parts: readonly FlowPart[];
  /** Never past the bottom of the region it ends in: what overflows still ends that region. */
  end: number;
  endRegion: FlowRegion;
}

/** What starts a page goes there whether it fits or not: no later region has more room. */
const mustFit = (region: FlowRegion, y: number): boolean => region.opensPage && y === region.top;

/**
 * Whether a line `height` tall starting at `y` fits in `region`: always at the
 * page's top, and a flow's first line within half a pixel.
 */
export function lineFits(region: FlowRegion, y: number, height: number, firstOfFlow: boolean): boolean {
  return mustFit(region, y) || y + height <= region.bottom || (firstOfFlow && region.bottom - y >= height - 0.5);
}

/**
 * Whether `line` goes in `region` at `y`, for lines no fill decided. Space
 * that starts in the region stays there; space that starts past it, as
 * clearance below a float that opens the next region does, goes on like a line.
 */
function fitsIn(region: FlowRegion, y: number, line: LayoutLine, firstOfFlow: boolean): boolean {
  return isSpacerLine(line) ? mustFit(region, y) || y < region.bottom : lineFits(region, y, line.lineHeight, firstOfFlow);
}

/** Whether a block that cannot split fits in `region` at `y`. */
const blockFits = (region: FlowRegion, y: number, height: number): boolean => mustFit(region, y) || y + height <= region.bottom;

/** The boundaries of a run, which hold no content of their own. */
const isBoundary = (flow: Pick<FlowBlock, "pageStart" | "opensRun">, pageConfig: PageConfig): boolean =>
  !pageConfig.pageless && (flow.pageStart !== undefined || flow.opensRun !== undefined);

/**
 * Where a flow placed from `start` lands. A flow filled from `start` lands as
 * its fill decided. Otherwise a line that does not fit starts the next region
 * it fits in, and a block that cannot split moves whole.
 */
export function landFrom(flow: FlowBlock, start: FlowPosition, pageConfig: PageConfig, geometry: PageGeometry): FlowLanding {
  // A boundary was landed where what follows it starts.
  if (isBoundary(flow, pageConfig)) return { start, parts: [], end: start.y, endRegion: start.region };
  const startOfPart = (part: FlowPart): FlowPosition => ({ region: part.region, y: part.top, reach: reachIn(part.region, start) });
  const filled = flow.filled && sameSpot(flow.filled.start, start) ? flow.filled.parts : [];
  const lastFilled = filled.at(-1);
  if (filled[0] && lastFilled) {
    const end = Math.min(lastFilled.top + lastFilled.height, lastFilled.region.bottom);
    return { start: startOfPart(filled[0]), parts: filled, end, endRegion: lastFilled.region };
  }

  let { region, y: top } = start;
  const splits = flow.kind === "text" && flow.lines.length > 0;
  if (!splits) {
    while (!blockFits(region, top, flow.height)) {
      region = geometry.regionAfter(region);
      top = region.top;
    }
    const part = { region, top, from: 0, to: flow.lines.length, height: flow.height };
    return { start: startOfPart(part), parts: [part], end: Math.min(top + flow.height, region.bottom), endRegion: region };
  }

  const parts: FlowPart[] = [];
  let from = 0;
  let height = 0;
  flow.lines.forEach((line, index) => {
    while (!fitsIn(region, top + height, line, index === 0)) {
      if (index > from) parts.push({ region, top, from, to: index, height });
      region = geometry.regionAfter(region);
      top = region.top;
      from = index;
      height = 0;
    }
    height += line.lineHeight;
  });
  parts.push({ region, top, from, to: flow.lines.length, height });
  return { start: startOfPart(parts[0]!), parts, end: Math.min(top + height, region.bottom), endRegion: region };
}

/** What the next block's space before collapses against. */
export type SpaceAbove =
  /** The block above. */
  | { kind: "block"; after: number; contextual: boolean; style: string }
  /**
   * The document's start, or past a page or section break: a space the block
   * sets itself is kept, less what the block before a section break `taken`.
   */
  | { kind: "pageTop"; taken: number }
  /** A run opened part-way down a page, below the space after the run above. */
  | { kind: "runTop"; taken: number }
  /** A page top an overflow reached: the space is dropped. */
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
    case "runTop":
      return Math.max(0, flow.spaceBefore - above.taken);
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
export interface FlowCursor extends FlowPosition {
  above: SpaceAbove;
}

/** What a boundary landed at `position` leaves the block past it to collapse against. */
function spaceAbovePast(flow: FlowBlock, position: FlowPosition, pageless: boolean | undefined): SpaceAbove {
  if (pageless || !flow.opensRun || flow.pageStart) return spaceAboveAfter(flow, pageless);
  if (!position.reach) return PAGE_TOP;
  return position.region.opensPage ? OVERFLOW_TOP : { kind: "runTop", taken: position.reach.spaceAfter };
}

/**
 * The cursor a flow leaves behind. A page break swallows its own trailing
 * space, so what follows collapses against nothing.
 */
export function flowCursorAfter(
  flow: FlowBlock,
  position: FlowPosition,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): FlowCursor {
  const { parts, end, endRegion } = landFrom(flow, position, pageConfig, geometry);
  const above = spaceAbovePast(flow, position, pageConfig.pageless);
  if (parts.length === 0) return { y: end, region: endRegion, above };
  let reach = reachIn(endRegion, position);
  for (const part of parts.slice(0, -1)) {
    if (sameGroup(part.region, endRegion)) reach = lower(reach, { y: part.top + part.height, spaceAfter: 0 });
  }
  return { y: end, region: endRegion, above, reach: lower(reach, { y: end + flow.spaceAfter, spaceAfter: flow.spaceAfter }) };
}

/**
 * Where a flow starts when its predecessor left `prev` and the collapsed gap
 * before it is `gap`. As in Word, the gap is never given up to fit a line: a
 * first line that does not fit after it starts the next region it fits in.
 * The gap is dropped at a page's top; in a next column that starts lower on the
 * page, only what exceeds the space after the block above is kept. The flow is
 * landed by its measured first line, never one laid out around a float.
 */
export function landingAfter(
  flow: FlowBlock,
  prev: FlowCursor,
  gap: number,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): FlowPosition {
  const here: FlowPosition = { region: prev.region, y: prev.y + gap, reach: prev.reach };
  if (pageConfig.pageless) return here;
  if (flow.pageStart) {
    const region = geometry.regionAfter(prev.region, flow.pageStart, flow.opensRun);
    return { region, y: region.top };
  }
  if (flow.opensRun) {
    // A run closes where its deepest region ends, space after included.
    const reach = prev.reach;
    const region = geometry.regionBelow(prev.region, reach?.y ?? prev.region.top, flow.opensRun);
    return { region, y: region.top, reach: reach && { y: region.top, spaceAfter: reach.spaceAfter } };
  }

  // The measured line: one laid out around a float holds only where it was laid.
  const firstLine = flow.kind === "text" ? (flow.measuredLines ?? flow.lines)[0] : undefined;
  const fits = (region: FlowRegion, y: number): boolean =>
    y < region.bottom && (firstLine ? lineFits(region, y, firstLine.lineHeight, true) : blockFits(region, y, flow.height));
  if (fits(here.region, here.y)) return here;
  const kept = Math.max(0, gap - (prev.above.kind === "block" ? prev.above.after : 0));
  let region = prev.region;
  for (;;) {
    region = geometry.regionAfter(region);
    if (region.opensPage) return { region, y: region.top };
    const y = region.top === geometry.startOf(region.page) ? region.top : region.top + kept;
    if (fits(region, y)) return { region, y, reach: prev.reach };
  }
}

/**
 * Stamp each flow with where it starts, going on from `from`.
 */
export function assignGlobalY(
  flows: FlowBlock[],
  from: FlowCursor,
  pageConfig: PageConfig,
  geometry: PageGeometry,
): FlowBlock[] {
  let cursor = from;

  return flows.map((flow) => {
    const position = landingAfter(flow, cursor, gapAbove(cursor.above, flow), pageConfig, geometry);
    cursor = flowCursorAfter(flow, position, pageConfig, geometry);
    return { ...startingAt(flow, position), measuredAt: position };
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
