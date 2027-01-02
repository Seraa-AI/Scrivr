/**
 * What a document's sections say to layout: which boxes, side by side, each
 * run of blocks fills. The only place layout's regions meet a section's columns.
 */
import type { Node } from "prosemirror-model";
import type { RegionBox } from "../layout/PageMetrics";
import { deriveSections, type SectionColumns } from "./sections";

/** The blocks up to `to`, and the boxes they fill in order. */
export interface LayoutRun {
  /** Exclusive document position. */
  readonly to: number;
  readonly boxes: readonly RegionBox[];
}

/** The most columns Word lays out; it reads a higher count as this. */
const MAX_COLUMNS = 45;
/** What the gaps have to leave each column. Word sets the columns past the page's edge instead, where nobody can read them. */
const MIN_COLUMN_WIDTH = 1;

function columnBoxes({ count, gap }: SectionColumns, contentWidth: number): readonly RegionBox[] {
  const room = Math.floor((contentWidth + gap) / (MIN_COLUMN_WIDTH + gap));
  const fitting = Math.max(1, Math.min(count, MAX_COLUMNS, room));
  const width = (contentWidth - gap * (fitting - 1)) / fitting;
  return Array.from({ length: fitting }, (_, i) => ({ x: i * (width + gap), width }));
}

/** One run per section, in order. Without pages a column has no foot, so every run is one box, as Word's Web Layout shows it. */
export function layoutRunsOf(doc: Node, contentWidth: number, pageless: boolean): LayoutRun[] {
  const whole: readonly RegionBox[] = [{ x: 0, width: contentWidth }];
  if (pageless) return [{ to: Infinity, boxes: whole }];
  return deriveSections(doc).map(({ to, breakPos, settings }) => ({
    to: breakPos === null ? Infinity : to,
    boxes: settings.columns.count === 1 ? whole : columnBoxes(settings.columns, contentWidth),
  }));
}

/** The boxes the block at `pos` fills. */
export function boxesAt(runs: readonly LayoutRun[], pos: number): readonly RegionBox[] {
  let lo = 0;
  let hi = runs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pos < runs[mid]!.to) hi = mid;
    else lo = mid + 1;
  }
  const run = runs[lo];
  if (!run) throw new Error("a document with no section");
  return run.boxes;
}
