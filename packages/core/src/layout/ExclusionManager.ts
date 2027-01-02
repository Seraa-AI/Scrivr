/**
 * ExclusionManager — tracks anchored-object exclusion zones for text wrapping.
 *
 * Anchored objects carve rectangular exclusion zones out of the page's text
 * area. When text lines are laid out, they query the remaining available
 * inline segments at their Y position.
 */

export interface ExclusionRect {
  /** Page number (1-based) this exclusion is on */
  page: number;
  /** Left edge of exclusion zone (image left minus its left distance) in page coordinates */
  x: number;
  /** Right edge (image right plus its right distance) in page coordinates */
  right: number;
  /** Top of the zone (absolute page Y) */
  y: number;
  /** Bottom of image */
  bottom: number;
  /** Which side text is excluded from */
  side: "left" | "right" | "full";
  /** ProseMirror doc position of the float anchor span */
  docPos: number;
}

export interface AvailableSegment {
  /** Absolute X coordinate of the usable inline segment. */
  x: number;
  /** Usable inline width in CSS pixels. */
  width: number;
  /** On a first line's first segment: where the line started before its first-line indent moved it to `x`. */
  indentFrom?: number;
}

export interface LineSpace {
  /**
   * Usable inline regions after subtracting all active exclusion rects from
   * the content area. Multiple entries represent a line with a hole in it.
   */
  segments: AvailableSegment[];
  /**
   * Set when every usable segment has been removed by a full-width exclusion.
   * A segmented line breaker can jump to this Y instead of emitting empty lines.
   */
  skipToY?: number;
}

interface Span {
  readonly x: number;
  readonly width: number;
}

const reaches = (rect: ExclusionRect, span: Span): boolean => rect.right > span.x && rect.x < span.x + span.width;

export class ExclusionManager {
  private rects: ExclusionRect[] = [];
  private changes = 0;

  /** Counts every add and remove: text laid out against it holds while this does. */
  get revision(): number {
    return this.changes;
  }

  addRect(rect: ExclusionRect): void {
    this.rects.push(rect);
    this.changes++;
  }

  /**
   * Add a full-width exclusion rect that always produces `skipToY` for any
   * overlapping line. The rect's `x` / `right` are forced to span the
   * caller-provided content area so `subtractRectFromSegments` can never
   * leave a side segment that suppresses `skipToY` in the return value.
   *
   * Use this for top-bottom anchored objects where the wrap intent is
   * "no text on this Y band" — `addRect` with hand-set `x`/`right` is
   * easy to get wrong (a 1px content-bounds mismatch silently turns
   * skipToY off).
   */
  addFullWidthRect(rect: {
    page: number;
    y: number;
    bottom: number;
    contentX: number;
    contentWidth: number;
    docPos: number;
  }): void {
    this.rects.push({
      page: rect.page,
      x: rect.contentX,
      right: rect.contentX + rect.contentWidth,
      y: rect.y,
      bottom: rect.bottom,
      side: "full",
      docPos: rect.docPos,
    });
    this.changes++;
  }

  /**
   * Drop every rect contributed by one anchor, so its zone can be re-added at
   * a corrected position. A float whose wrap zone moved its own anchor has to
   * be re-placed, and leaving the old rect behind would exclude a band the
   * image no longer occupies.
   */
  removeRectsFor(docPos: number): void {
    this.rects = this.rects.filter((rect) => rect.docPos !== docPos);
    this.changes++;
  }

  /**
   * Returns all horizontal text opportunities at absoluteY after subtracting
   * active exclusion rectangles from the content area.
   *
   * A full-width rect takes the whole line in any `region` it reaches, not
   * only the part of the line it covers.
   *
   * This is the clean anchored-object model: placed objects contribute
   * rectangles; line layout asks which inline segments remain at its current Y.
   */
  getAvailableSegments(
    page: number,
    absoluteY: number,
    lineHeight: number,
    contentX: number,
    contentWidth: number,
    region: Span = { x: contentX, width: contentWidth },
  ): LineSpace {
    const lineBottom = absoluteY + lineHeight;
    let segments: AvailableSegment[] = [{ x: contentX, width: contentWidth }];
    let skipToY: number | undefined;

    for (const r of this.rects) {
      if (r.page !== page) continue;
      if (lineBottom <= r.y || absoluteY >= r.bottom) continue;

      if (r.side === "full" && reaches(r, region)) {
        skipToY = Math.max(skipToY ?? r.bottom, r.bottom);
        segments = [];
        continue;
      }

      segments = subtractRectFromSegments(segments, r.x, r.right);
    }

    segments = segments.filter((segment) => segment.width > 0);
    return skipToY !== undefined && segments.length === 0
      ? { segments, skipToY }
      : { segments };
  }

  /**
   * The first y at or below `absoluteY` where a band `height` tall keeps the
   * whole content width free. Side rects count: a block that cannot wrap
   * (a table) cannot share its rows with one.
   */
  getNextFreeY(
    page: number,
    absoluteY: number,
    height: number,
    contentX: number,
    contentWidth: number,
    region: Span = { x: contentX, width: contentWidth },
  ): number {
    const content = { x: contentX, width: contentWidth };
    let y = absoluteY;
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of this.rects) {
        if (r.page !== page) continue;
        if (!reaches(r, r.side === "full" ? region : content)) continue;
        if (y + height > r.y && y < r.bottom) {
          y = r.bottom;
          changed = true;
        }
      }
    }
    return y;
  }

  hasExclusionsOnPage(page: number): boolean {
    return this.rects.some((r) => r.page === page);
  }

  clear(): void {
    this.rects = [];
    this.changes++;
  }
}

function subtractRectFromSegments(
  segments: AvailableSegment[],
  rectLeft: number,
  rectRight: number,
): AvailableSegment[] {
  const next: AvailableSegment[] = [];

  for (const segment of segments) {
    const segLeft = segment.x;
    const segRight = segment.x + segment.width;
    const overlapLeft = Math.max(segLeft, rectLeft);
    const overlapRight = Math.min(segRight, rectRight);

    if (overlapRight <= overlapLeft) {
      next.push(segment);
      continue;
    }

    const leftWidth = overlapLeft - segLeft;
    const rightWidth = segRight - overlapRight;

    if (leftWidth > 0) {
      next.push({ x: segLeft, width: leftWidth });
    }
    if (rightWidth > 0) {
      next.push({ x: overlapRight, width: rightWidth });
    }
  }

  return next;
}
