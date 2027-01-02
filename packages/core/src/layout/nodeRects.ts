import type { Node } from "prosemirror-model";
import type { ObjectRectEntry } from "./CharacterMap";
import type { LayoutBlock } from "./BlockLayout";
import type { LayoutPage } from "./PageLayout";
import { blocksInRegion } from "./pageRegions";

/**
 * Every painted fragment of the block-level node at `docPos`, one rect per
 * page, and per column on a page in columns, in reading order — what a popover
 * anchors to when the node it serves is not an image.
 *
 * Per page or column, the first of these that matches wins:
 *   1. Blocks laid out for the node itself (`sourceNodePos ?? nodePos`) — a
 *      paragraph, or each part of one split across pages.
 *   2. A region of a composite block — a table cell — at that `pos`.
 *   3. Blocks laid out for the node's descendants, unioned — a table is laid
 *      out as its rows, a wrapper as the blocks it holds.
 *
 * Each step also searches inside regions, so a table nested in another
 * table's cell has rects too.
 *
 * Image-like nodes are not here; their rects come from anchored placements and
 * the character map.
 */
export function nodeFragmentRects(
  pages: readonly LayoutPage[],
  doc: Node,
  docPos: number,
): ObjectRectEntry[] {
  const node = docPos >= 0 && docPos < doc.content.size ? doc.nodeAt(docPos) : null;
  if (!node) return [];
  const end = docPos + node.nodeSize;
  const rects: ObjectRectEntry[] = [];

  for (const page of pages) {
    for (let index = 0; index < (page.regions?.length ?? 1); index++) {
      const found: Found = { own: [], cell: null, inner: null };
      collect(blocksInRegion(page.blocks, index), 0, page.pageNumber, docPos, end, found);
      if (found.own.length) rects.push(...found.own);
      else if (found.cell) rects.push(found.cell);
      else if (found.inner) rects.push(found.inner);
    }
  }
  return rects;
}

interface Found {
  own: ObjectRectEntry[];
  cell: ObjectRectEntry | null;
  inner: ObjectRectEntry | null;
}

/**
 * The blocks of a page's region, and the blocks inside each of their regions —
 * a table nested in a cell is laid out there, not on the page. A region's
 * blocks sit at `y` relative to their unit's top, so `top` carries that unit's
 * y down.
 */
function collect(
  blocks: readonly LayoutBlock[],
  top: number,
  page: number,
  docPos: number,
  end: number,
  found: Found,
): void {
  for (const block of blocks) {
    const y = top + block.y;
    if ((block.sourceNodePos ?? block.nodePos) === docPos) {
      found.own.push(rectOf(docPos, page, block.x, y, block.width, block.height));
      continue;
    }
    if (block.nodePos > docPos && block.nodePos < end) {
      const r = rectOf(docPos, page, block.x, y, block.width, block.height);
      found.inner = found.inner ? union(found.inner, r) : r;
    }
    for (const region of block.regions ?? []) {
      if (region.pos === docPos) {
        found.cell = rectOf(docPos, page, region.x, y + region.y, region.width, region.height);
      }
      collect(region.blocks, y, page, docPos, end, found);
    }
  }
}

function rectOf(
  docPos: number,
  page: number,
  x: number,
  y: number,
  width: number,
  height: number,
): ObjectRectEntry {
  return { docPos, page, x, y, width, height };
}

function union(a: ObjectRectEntry, b: ObjectRectEntry): ObjectRectEntry {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    docPos: a.docPos,
    page: a.page,
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
