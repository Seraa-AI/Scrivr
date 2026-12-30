/**
 * The spaces a finished page's blocks fill. Most pages are one full-width
 * space and have no `LayoutPage.regions`.
 */
import type { LayoutBlock } from "./BlockLayout";
import type { ContentRegion, DocumentLayout, LayoutPage } from "./PageLayout";
import type { PageMetrics } from "./PageMetrics";

/** The region `block` is laid in, or null on a page that is one full-width space. */
export const regionOfBlock = (page: LayoutPage, block: Pick<LayoutBlock, "regionIndex">): ContentRegion | null =>
  page.regions?.[block.regionIndex ?? 0] ?? null;

/** Every region of a page, in reading order: its content area, for one with no `regions`. */
export function contentRegionsOf({ pages, metrics, pageConfig }: Pick<DocumentLayout, "pages" | "metrics" | "pageConfig">, pageNumber: number): readonly ContentRegion[] {
  const listed = pages[pageNumber - 1]?.regions;
  if (listed) return listed;
  const { margins, pageWidth, pageHeight } = pageConfig;
  const { contentTop, contentHeight } = metrics?.[pageNumber - 1]
    ?? { contentTop: margins.top, contentHeight: pageHeight - margins.top - margins.bottom };
  return [{ x: margins.left, y: contentTop, width: pageWidth - margins.left - margins.right, height: contentHeight }];
}

/** Those of a page's `blocks` laid in its region `index`. */
export const blocksInRegion = (blocks: readonly LayoutBlock[], index: number): LayoutBlock[] =>
  blocks.filter((block) => (block.regionIndex ?? 0) === index);

/**
 * The index of the region under a page point: of the lowest row of regions
 * starting above it (the top row, for a point above them all), the nearest
 * across. -1 for no regions.
 */
export function regionIndexAt(regions: readonly ContentRegion[], x: number, y: number): number {
  const tops = regions.map((region) => region.y).filter((top) => top <= y);
  const top = tops.length > 0 ? Math.max(...tops) : Math.min(...regions.map((region) => region.y));
  const across = (region: ContentRegion): number => Math.max(region.x - x, x - (region.x + region.width), 0);
  return regions.reduce((best, region, i) => {
    if (region.y !== top) return best;
    const nearest = regions[best];
    // Columns with no gap share an edge, which is the later one's.
    return !nearest || across(region) <= across(nearest) ? i : best;
  }, -1);
}

const sameSpace = (a: ContentRegion, b: ContentRegion): boolean => a.x === b.x && a.y === b.y && a.width === b.width;

/** Whether a region is the whole content area. */
const isWholeArea = (region: ContentRegion, metrics: PageMetrics): boolean =>
  region.y === metrics.contentTop && region.width === metrics.contentWidth;

/**
 * Enters `region` on `page`, the next one a block is laid in, and returns its
 * index. A region lower on the page ends those above it.
 */
export function enterRegion(page: LayoutPage, region: ContentRegion, metrics: PageMetrics, contentX: number): number {
  if (!page.regions) {
    if (isWholeArea(region, metrics)) return 0;
    page.regions = page.blocks.length > 0
      ? [{ x: contentX, y: metrics.contentTop, width: metrics.contentWidth, height: metrics.contentHeight }]
      : [];
  }
  const last = page.regions.at(-1);
  if (last && sameSpace(last, region)) return page.regions.length - 1;
  page.regions = [
    ...page.regions.map((above) => (above.y < region.y ? { ...above, height: Math.min(above.height, region.y - above.y) } : above)),
    region,
  ];
  return page.regions.length - 1;
}
