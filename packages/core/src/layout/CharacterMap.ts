/**
 * CharacterMap — the glyph index that makes hit testing possible.
 *
 * The layout engine writes every rendered glyph into this structure.
 * The input handler reads from it to answer two questions:
 *
 *   posAtCoords(x, y, page)  — "user clicked here, which doc position is that?"
 *   coordsAtPos(pos)         — "cursor is at doc position 42, where do I draw it?"
 *
 * This is the bridge between pixel space and ProseMirror position space.
 */

import type { ContentRegion } from "./PageLayout";
import { regionIndexAt } from "./pageRegions";

export interface GlyphEntry {
  /** ProseMirror integer position — what you pass to EditorState for selection */
  docPos: number;
  /** Left edge of this glyph in canvas coordinates */
  x: number;
  /** Top of the glyph's render rectangle (may be offset from lineY for vertically-centered glyphs) */
  y: number;
  /**
   * Top of the owning line's rectangle — always equals the LineEntry.y for this glyph's line.
   * Used by posAtCoords to group glyphs by line independently of their render y,
   * which can differ when inline images inflate the line height and glyphs are
   * vertically offset within it.
   */
  lineY: number;
  /** Measured width of this glyph */
  width: number;
  /** Cursor/hit-test height — text-sized for text glyphs and object glyphs */
  height: number;
  /** 1-based page number */
  page: number;
  /** Index of the line within its page (0-based) */
  lineIndex: number;
  /** A line break, which has a place at its line's end but no width. */
  isLineBreak?: true;
}

export interface LineEntry {
  page: number;
  lineIndex: number;
  /** y coordinate of the top of this line */
  y: number;
  /** Total height of this line */
  height: number;
  /** Left edge of the block the line is in */
  x: number;
  /** Width available to the line there */
  contentWidth: number;
  /** ProseMirror position at the very start of this line */
  startDocPos: number;
  /** ProseMirror position just past the last glyph on this line */
  endDocPos: number;
}

export interface CoordsResult {
  /** Left edge of the character at this doc position */
  x: number;
  /** Top of the line */
  y: number;
  /** Line height — useful for drawing the cursor */
  height: number;
  page: number;
}

/**
 * Actual render rect of an inline object (image, widget) on the canvas.
 * Unlike GlyphEntry (which is cursor-sized), this stores the full visual bounds
 * so the overlay can draw resize handles and the popover can position correctly.
 */
export interface ObjectRectEntry {
  docPos: number;
  /** Left edge of the object in canvas coordinates */
  x: number;
  /** Top of the object in canvas coordinates (not the text baseline) */
  y: number;
  width: number;
  height: number;
  page: number;
  /** The face the text around an inline atom is set in, when the layout gave it one. */
  font?: string;
  /** The baseline of the line an inline atom stands in. */
  baseline?: number;
}

/** One line's part of a range: what `Range.getClientRects()` gives a DOM editor. */
export interface RangeRect {
  page: number;
  x: number;
  /** Top of the line. */
  y: number;
  width: number;
  /** The line's height. */
  height: number;
}

/** Key for the per-line indexes. */
function extentKey(page: number, lineIndex: number): string {
  return `${page}:${lineIndex}`;
}

/**
 * Generation of a map that no layout has claimed — freshly constructed, or
 * cleared and not yet repopulated. Layout versions start at 1, so this can
 * never collide with a real one.
 */
export const UNOWNED_GENERATION = 0;

export class CharacterMap {
  private glyphs: GlyphEntry[] = [];
  private lines: LineEntry[] = [];
  /** Each page's regions, in reading order, with the index of each one's first line. A page without any is one region. */
  private pageRegions = new Map<number, { regions: readonly ContentRegion[]; firstLines: readonly number[] }>();
  private objectRects = new Map<number, ObjectRectEntry>();
  /**
   * Horizontal run of painted glyphs per line, keyed `page:lineIndex`.
   *
   * Maintained as glyphs register rather than derived on demand: `hasTextAt`
   * runs on every pointer move, and scanning a page of glyphs per move is a
   * cost the hover path cannot carry.
   */
  private lineExtents = new Map<string, { left: number; right: number }>();
  /** Glyphs per line, keyed `page:lineIndex`: a point or a range reads one line, not the map. */
  private lineGlyphs = new Map<string, GlyphEntry[]>();
  private populationGeneration = UNOWNED_GENERATION;

  /**
   * Layout version whose geometry this map holds, or `UNOWNED_GENERATION`.
   *
   * Coordinates only mean something next to the pixels they were computed
   * for: a caret placed from one layout onto a canvas painted from another
   * lands where the text used to be. Readers that paint compare this against
   * the generation of what is already on screen.
   */
  get generation(): number {
    return this.populationGeneration;
  }

  /** Declare which layout version populated this map. */
  setGeneration(version: number): void {
    this.populationGeneration = version;
  }

  // Called by the layout engine after each layout pass
  clear(): void {
    this.glyphs = [];
    this.lines = [];
    this.pageRegions.clear();
    this.objectRects.clear();
    this.lineExtents.clear();
    this.lineGlyphs.clear();
    // The contents left, so the claim on them goes too — until the next
    // layout stamps its own version, this map speaks for no generation.
    this.populationGeneration = UNOWNED_GENERATION;
  }

  /** Remove all entries belonging to a specific page (selective invalidation). */
  clearPage(pageNumber: number): void {
    this.glyphs = this.glyphs.filter(g => g.page !== pageNumber);
    this.lines  = this.lines.filter(l  => l.page  !== pageNumber);
    this.pageRegions.delete(pageNumber);
    for (const [pos, rect] of this.objectRects) {
      if (rect.page === pageNumber) this.objectRects.delete(pos);
    }
    for (const key of this.lineExtents.keys()) {
      if (key.startsWith(`${pageNumber}:`)) this.lineExtents.delete(key);
    }
    for (const key of this.lineGlyphs.keys()) {
      if (key.startsWith(`${pageNumber}:`)) this.lineGlyphs.delete(key);
    }
  }

  registerGlyph(entry: GlyphEntry): void {
    this.glyphs.push(entry);
    const key = extentKey(entry.page, entry.lineIndex);
    const onLine = this.lineGlyphs.get(key);
    if (onLine) onLine.push(entry);
    else this.lineGlyphs.set(key, [entry]);

    // Zero-width glyphs are structural, not visible — the caret sentinel on a
    // block's last line is one. They occupy no space a reader can see, so they
    // do not extend the painted run.
    if (entry.width <= 0) return;
    const extent = this.lineExtents.get(key);
    if (!extent) {
      this.lineExtents.set(key, { left: entry.x, right: entry.x + entry.width });
      return;
    }
    if (entry.x < extent.left) extent.left = entry.x;
    if (entry.x + entry.width > extent.right) extent.right = entry.x + entry.width;
  }

  registerLine(entry: LineEntry): void {
    this.lines.push(entry);
  }

  /**
   * Declare the regions a page's lines are laid in, in reading order.
   * `firstLines` gives the `lineIndex` each one starts at.
   */
  registerRegions(page: number, regions: readonly ContentRegion[], firstLines: readonly number[]): void {
    this.pageRegions.set(page, { regions, firstLines });
  }

  private regionsOn(page: number): readonly ContentRegion[] {
    return this.pageRegions.get(page)?.regions ?? [];
  }

  /** The region `line` is laid in, or null on a page that declared none. */
  regionOfLine(line: LineEntry): ContentRegion | null {
    return this.regionsOn(line.page)[this.regionIndexOf(line)] ?? null;
  }

  private regionIndexOf(line: LineEntry): number {
    return this.pageRegions.get(line.page)?.firstLines.findLastIndex((first) => first <= line.lineIndex) ?? -1;
  }

  /** Register the full visual bounding rect of an inline object (image, widget). */
  registerObjectRect(entry: ObjectRectEntry): void {
    this.objectRects.set(entry.docPos, entry);
  }

  /** Returns the full visual rect of the inline object at docPos, or undefined. */
  getObjectRect(docPos: number): ObjectRectEntry | undefined {
    return this.objectRects.get(docPos);
  }

  /**
   * Returns the inline object rect on `page` that contains (x, y), or undefined.
   *
   * Used by the pointer controller to distinguish "click physically on an image"
   * (→ select) from "click adjacent to an image in the text flow" (→ cursor).
   * Relying on posAtCoords + nodeBefore/nodeAfter is not enough: posAtCoords
   * snaps to image.docPos or image.docPos+1 for any click in the image's
   * full-width glyph range AND for clicks landing on the right-half of the
   * preceding text glyph, so it cannot tell those cases apart.
   */
  objectRectAtPoint(
    x: number,
    y: number,
    page: number,
  ): ObjectRectEntry | undefined {
    for (const rect of this.objectRects.values()) {
      if (rect.page !== page) continue;
      if (
        x >= rect.x &&
        x <= rect.x + rect.width &&
        y >= rect.y &&
        y <= rect.y + rect.height
      ) {
        return rect;
      }
    }
    return undefined;
  }

  /**
   * posAtCoords — the hit test.
   *
   * Given a click at (x, y) on a specific page, returns the ProseMirror
   * document position closest to that point.
   *
   * Algorithm:
   *   1. Find the line on this page whose y range contains the click y.
   *   2. Walk glyphs on that line left to right, summing widths.
   *   3. If click x is past the midpoint of a glyph, snap to the position
   *      after it; otherwise snap to the position before it.
   */
  posAtCoords(x: number, y: number, page: number): number {
    // Resolve the single line under the point in 2D. Lines that share a y band
    // but occupy different x ranges (table cells in a row) are disambiguated by
    // x, so glyph resolution stays scoped to the clicked line's own cell.
    const line = this.lineAtPoint(x, y, page) ?? this.nearestLineAtPoint(x, y, page);
    if (!line) return 0;

    // (page, lineIndex) is globally unique per page — the layout threads one
    // running global line index through every block and table cell — so
    // lineIndex alone scopes glyphs to exactly this line, including the tail of
    // an overflowing wide word whose glyphs extend past the line's content box.
    const lineGlyphs = this.glyphs
      .filter((g) => g.page === page && g.lineIndex === line.lineIndex)
      .sort((a, b) => a.x - b.x);

    if (!lineGlyphs.length) return line.startDocPos;

    for (const glyph of lineGlyphs) {
      if (x <= glyph.x + glyph.width / 2) return glyph.docPos;
    }

    // Past every glyph: end of the line if it holds real text, else its start.
    // An empty line's endDocPos is the structural boundary (e.g. after an empty
    // cell paragraph), which setSelection would snap into the next cell.
    const hasRealGlyph = lineGlyphs.some((g) => g.width > 0);
    return hasRealGlyph ? line.endDocPos : line.startDocPos;
  }

  /**
   * coordsAtPos — reverse lookup.
   *
   * Given a ProseMirror document position, returns the pixel coordinates
   * where the cursor should be drawn.
   *
   * If the position falls between two glyphs, returns the right edge of
   * the preceding glyph (i.e. the left edge of the gap).
   *
   * @param scopeToPage — when provided, both the exact and preceding-glyph
   *   searches are restricted to glyphs on that page. Use this when rendering
   *   the cursor overlay so the fallback can never land on a glyph from a
   *   different page's canvas (which would cause the cursor to disappear or
   *   jump). Callers that need cross-page data (posAbove, posBelow) omit this.
   */
  coordsAtPos(docPos: number, scopeToPage?: number): CoordsResult | null {
    const pool =
      scopeToPage !== undefined
        ? this.glyphs.filter((g) => g.page === scopeToPage)
        : this.glyphs;

    // Exact match — start of a glyph
    const exact = pool.find((g) => g.docPos === docPos);
    if (exact) {
      return { x: exact.x, y: exact.y, height: exact.height, page: exact.page };
    }

    const containingLine = this.lineForDocPos(docPos, scopeToPage);
    if (containingLine) {
      const lineGlyphs = pool
        .filter((g) => g.lineIndex === containingLine.lineIndex && g.page === containingLine.page)
        .sort((a, b) => a.x - b.x);
      const precedingOnLine = [...lineGlyphs].reverse().find((g) => g.docPos < docPos);
      if (precedingOnLine) {
        return {
          x: precedingOnLine.x + precedingOnLine.width,
          y: precedingOnLine.y,
          height: precedingOnLine.height,
          page: precedingOnLine.page,
        };
      }
      return {
        x: containingLine.x,
        y: containingLine.y,
        height: containingLine.height,
        page: containingLine.page,
      };
    }

    // Position is after the last glyph on a line — draw cursor at its right edge
    const preceding = [...pool].reverse().find((g) => g.docPos < docPos);
    if (preceding) {
      return {
        x: preceding.x + preceding.width,
        y: preceding.y,
        height: preceding.height,
        page: preceding.page,
      };
    }

    return null;
  }

  /**
   * Find the doc position directly above the current cursor, preserving x.
   *
   * Uses y-coordinate comparison rather than lineIndex arithmetic so that
   * table cells (which share the same y but have different lineIndex values)
   * navigate correctly — ↑ from any cell in a table row moves to the row
   * above, not to a sibling cell.
   *
   * The top line of a column goes on to the foot of the one before it.
   *
   * Returns null if no line above is registered (top of document, or the
   * page above hasn't been rendered yet by the virtual page system).
   */
  posAbove(docPos: number, x: number): number | null {
    const coords = this.coordsAtPos(docPos);
    if (!coords) return null;

    const currentLine = this.lineAtPoint(coords.x, coords.y, coords.page) ??
      this.nearestLineAtPoint(coords.x, coords.y, coords.page);
    if (!currentLine) return null;

    const above = this.linesBeside(currentLine).filter((l) => l.y < currentLine.y);
    if (above.length > 0) return this.posOnRow(lowest(above), x);
    return this.posInRegionPast(currentLine, x, -1);
  }

  /**
   * Find the doc position directly below the current cursor, preserving x.
   *
   * Uses y-coordinate comparison (mirrors posAbove) so table row navigation
   * works correctly.
   *
   * The last line of a column goes on to the top of the next.
   *
   * Returns null if no line below is registered (bottom of document, or the
   * next page hasn't been rendered yet).
   */
  posBelow(docPos: number, x: number): number | null {
    const coords = this.coordsAtPos(docPos);
    if (!coords) return null;

    const currentLine = this.lineAtPoint(coords.x, coords.y, coords.page) ??
      this.nearestLineAtPoint(coords.x, coords.y, coords.page);
    if (!currentLine) return null;

    const currentBottom = currentLine.y + currentLine.height;
    const below = this.linesBeside(currentLine).filter((l) => l.y >= currentBottom);
    if (below.length > 0) return this.posOnRow(highest(below), x);
    return this.posInRegionPast(currentLine, x, 1);
  }

  /** The lines of `line`'s region that hold a position. */
  private linesBeside(line: LineEntry): LineEntry[] {
    const region = this.regionIndexOf(line);
    return this.lines.filter((l) => l.page === line.page && !isEmptyLine(l) && this.regionIndexOf(l) === region);
  }

  private posOnRow(row: LineEntry, x: number): number {
    return this.posAtCoords(x, row.y + row.height / 2, row.page);
  }

  /**
   * The position in the region read after `line`'s (`step` 1) or before it
   * (-1), on this page or the one past it, on the row nearest `line`.
   */
  private posInRegionPast(line: LineEntry, x: number, step: 1 | -1): number | null {
    const here = this.regionIndexOf(line);
    for (const page of [line.page, line.page + step]) {
      const lines = this.lines.filter((l) =>
        l.page === page && !isEmptyLine(l) && (page !== line.page || (this.regionIndexOf(l) - here) * step > 0));
      if (lines.length === 0) continue;

      const target = this.caretRegionPast(line, x, page, lines.map((l) => this.regionIndexOf(l)), step);
      const inRegion = lines.filter((l) => this.regionIndexOf(l) === target.index);
      return this.posOnRow(step > 0 ? highest(inRegion) : lowest(inRegion), target.x);
    }
    return null;
  }

  /**
   * Which of `page`'s regions `candidates` a caret leaving `line` at `x` goes
   * on in, and at what x. From one column to another it is the next one read,
   * and `x` keeps its place in the column; into columns from full width, or out
   * of them, it is the one under the caret, and `x` stays where it is.
   */
  private caretRegionPast(line: LineEntry, x: number, page: number, candidates: number[], step: 1 | -1): { index: number; x: number } {
    const regions = this.regionsOn(page);
    const next = step > 0 ? Math.min(...candidates) : Math.max(...candidates);
    const from = this.regionOfLine(line);
    const to = regions[next];
    if (!from || !to) return { index: next, x };

    const under = from.width === to.width ? next : regionIndexAt(regions, x, to.y);
    const index = candidates.includes(under) ? under : next;
    const region = regions[index] ?? to;
    const atX = from.width === region.width ? x - from.x + region.x : x;
    // A caret past a line's end would otherwise land in the column beside it.
    return { index, x: regions.length > 1 ? Math.min(Math.max(atX, region.x), region.x + region.width - 1) : atX };
  }

  /**
   * Returns the doc position at the start of the visual line containing `docPos`.
   * Used for Home / Cmd+Left navigation.
   */
  lineStartPos(docPos: number): number | null {
    const coords = this.coordsAtPos(docPos);
    if (!coords) return null;
    const line = this.lineAtPoint(coords.x, coords.y, coords.page) ??
      this.nearestLineAtPoint(coords.x, coords.y, coords.page);
    if (!line) return null;
    return line.startDocPos;
  }

  /**
   * Returns the doc position at the end of the visual line containing `docPos`.
   * Used for End / Cmd+Right navigation.
   */
  lineEndPos(docPos: number): number | null {
    const coords = this.coordsAtPos(docPos);
    if (!coords) return null;
    const line = this.lineAtPoint(coords.x, coords.y, coords.page) ??
      this.nearestLineAtPoint(coords.x, coords.y, coords.page);
    if (!line) return null;
    return line.endDocPos;
  }

  /**
   * Returns all glyphs that fall within the given ProseMirror position range.
   * Used by the renderer to draw selection highlight rectangles.
   */
  glyphsInRange(from: number, to: number): GlyphEntry[] {
    return this.glyphs.filter((g) => g.docPos >= from && g.docPos < to);
  }

  /**
   * Returns all lines that overlap the given ProseMirror position range.
   * Includes an empty line (one holding no position: a marker's line of
   * its own, the gap past a float) only when the range runs across it, from
   * before its position. Used by the renderer to draw full-line selection
   * highlights.
   */
  linesInRange(from: number, to: number): LineEntry[] {
    return this.lines.filter((l) => {
      if (isEmptyLine(l)) return l.startDocPos > from && l.startDocPos < to;
      // Non-empty line — include when any character is within the selection
      return l.startDocPos < to && l.endDocPos > from;
    });
  }

  /** Returns true if a glyph at this docPos is already registered */
  hasGlyph(docPos: number): boolean {
    return this.glyphs.some((g) => g.docPos === docPos);
  }

  /** Returns true if a line entry exists for this page + lineIndex */
  hasLine(page: number, lineIndex: number): boolean {
    return this.lines.some((l) => l.page === page && l.lineIndex === lineIndex);
  }

  private lineForDocPos(docPos: number, page?: number): LineEntry | undefined {
    return this.lines.find((l) => {
      if (page !== undefined && l.page !== page) return false;
      if (isEmptyLine(l)) return docPos === l.startDocPos;
      return docPos >= l.startDocPos && docPos <= l.endDocPos;
    });
  }

  /**
   * Is text actually painted at this point?
   *
   * Deliberately narrower than "does a line claim this point". A line's box
   * spans the full content width however short its text is, so a one-word
   * paragraph claims hundreds of pixels of blank space to its right. That
   * blank space is still the line's for caret placement — clicking past the
   * end of a short line puts the caret at its end, as every editor does — but
   * it is not text, and it must not out-rank an image the reader can see
   * sitting there. Ownership asks this; caret placement asks `posAtCoords`.
   */
  hasTextAt(x: number, y: number, page: number): boolean {
    const line = this.lineAtPoint(x, y, page);
    if (!line) return false;
    const extent = this.lineExtents.get(extentKey(page, line.lineIndex));
    if (!extent) return false; // an empty line paints nothing
    return x >= extent.left && x < extent.right;
  }

  /**
   * The glyph painted under (x, y), or null. Never snaps: trailing line space,
   * paragraph spacing, cell padding, marker gutters and margins all return
   * null. `docPos` is the character's own position, so its marks are
   * `doc.resolve(docPos + 1).marks()` — no left/right ambiguity at a boundary.
   *
   * Hover asks this; caret placement asks `posAtCoords`, which snaps.
   */
  glyphAtPoint(x: number, y: number, page: number): GlyphEntry | null {
    if (!this.hasTextAt(x, y, page)) return null;
    const line = this.lineAtPoint(x, y, page);
    if (!line) return null;
    for (const g of this.lineGlyphs.get(extentKey(page, line.lineIndex)) ?? []) {
      if (g.width > 0 && x >= g.x && x < g.x + g.width) return g;
    }
    return null;
  }

  /**
   * One rect per line the range `[from, to)` paints on, in reading order,
   * each spanning that line's glyphs in the range. A link wrapped onto two
   * lines, or across a page, has a rect on each. A floating image is painted
   * off its line, so its box is its placement's: those of `floating` in the
   * range are among the rects, in the region their line is in.
   */
  rangeRects(from: number, to: number, floating: readonly ObjectRectEntry[] = []): RangeRect[] {
    const rects: (RangeRect & { region: number })[] = [];
    for (const line of this.linesInRange(from, to)) {
      let left = Infinity;
      let right = -Infinity;
      for (const g of this.lineGlyphs.get(extentKey(line.page, line.lineIndex)) ?? []) {
        if (g.docPos < from || g.docPos >= to || g.width <= 0) continue;
        left = Math.min(left, g.x);
        right = Math.max(right, g.x + g.width);
      }
      if (right > left) rects.push({ page: line.page, x: left, y: line.y, width: right - left, height: line.height, region: this.regionIndexOf(line) });
    }
    for (const { docPos, page, x, y, width, height } of floating) {
      if (docPos < from || docPos >= to) continue;
      const line = this.lineForDocPos(docPos, page);
      rects.push({ page, x, y, width, height, region: line ? this.regionIndexOf(line) : 0 });
    }
    return rects
      .sort((a, b) => a.page - b.page || a.region - b.region || a.y - b.y)
      .map(({ region: _, ...rect }) => rect);
  }

  /**
   * The line whose box contains (x, y). Resolving in 2D disambiguates lines
   * that share a y band but occupy different x ranges — cells in the same table
   * row — so each cell owns its own hit region.
   */
  private lineAtPoint(x: number, y: number, page: number): LineEntry | undefined {
    // Half-open bounds: adjacent cells share an edge (cell 1's right == cell 2's
    // left), so a boundary click must belong to the cell on the right.
    return this.lines.find(
      (l) =>
        l.page === page &&
        y >= l.y &&
        y < l.y + l.height &&
        x >= l.x &&
        x < l.x + l.contentWidth,
    );
  }

  /**
   * Nearest line to (x, y) — for clicks in margins/padding/gaps — in the region
   * under it, or beside that one when it holds no line. Lines whose x
   * range contains the click win first (a cell's lines own the blank space in
   * that column, so a click below a short cell's text stays in that cell rather
   * than crossing to a taller neighbour); ties and column-less clicks fall back
   * to 2D distance.
   */
  private nearestLineAtPoint(x: number, y: number, page: number): LineEntry | undefined {
    const pageLines = this.linesNear(x, y, page);
    if (!pageLines.length) return undefined;
    const vDist = (l: LineEntry): number =>
      y < l.y ? l.y - y : y > l.y + l.height ? y - (l.y + l.height) : 0;

    const inColumn = pageLines.filter((l) => x >= l.x && x < l.x + l.contentWidth);
    if (inColumn.length) {
      return inColumn.reduce((closest, l) => (vDist(l) < vDist(closest) ? l : closest));
    }

    const dist = (l: LineEntry): number => {
      const dx = x < l.x ? l.x - x : x > l.x + l.contentWidth ? x - (l.x + l.contentWidth) : 0;
      return dx + vDist(l);
    };
    return pageLines.reduce((closest, l) => (dist(l) < dist(closest) ? l : closest));
  }

  /** The lines of the region under (x, y); else of those beside it; else of the page. */
  private linesNear(x: number, y: number, page: number): LineEntry[] {
    const lines = this.lines.filter((l) => l.page === page);
    const regions = this.regionsOn(page);
    const under = regionIndexAt(regions, x, y);
    const inRegion = lines.filter((l) => this.regionIndexOf(l) === under);
    if (inRegion.length > 0) return inRegion;
    const beside = lines.filter((l) => regions[this.regionIndexOf(l)]?.y === regions[under]?.y);
    return beside.length > 0 ? beside : lines;
  }

  // Internal — find the closest line when y is outside all line ranges.
  // Click above first line → first line. Click below last line → last line.
}

const lowest = (lines: readonly LineEntry[]): LineEntry => lines.reduce((best, l) => (l.y > best.y ? l : best));
const highest = (lines: readonly LineEntry[]): LineEntry => lines.reduce((best, l) => (l.y < best.y ? l : best));

/** A line that holds no position: its start is its end, where the text after it starts. */
function isEmptyLine(line: LineEntry): boolean {
  return line.startDocPos === line.endDocPos;
}
