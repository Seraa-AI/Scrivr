import type { Node } from "prosemirror-model";
import type { FontResolutionId } from "../fonts/layoutResolver";
import type { FontMetrics, TextMeasurerLike } from "./TextMeasurer";
import type { CharacterMap } from "./CharacterMap";
import { normalizeFont } from "./StyleResolver";
import type { AvailableSegment, LineSpace } from "./ExclusionManager";
import type { MarkDecorator } from "../extensions/types";
import type { ResolvedTheme } from "../model/theme";
import { resolveSpanFill } from "./resolveSpanFill";
import type { LineSpacing, LineSpacingRule } from "../model/paragraphSpacing";
// ── InputSpan ─────────────────────────────────────────────────────────────────

/**
 * A run of content with a known ProseMirror start position.
 * Produced by extractSpans() when walking the ProseMirror doc tree.
 */
/**
 * How an inline object aligns vertically within its line box.
 *
 *   "baseline"    — bottom of the object sits on the text baseline (Google Docs default).
 *                  The line ascent expands to fit the object above the baseline.
 *   "middle"      — center of the object aligns with the parent font's x-height midpoint
 *                   (matches CSS vertical-align: middle and Word/Docs behaviour).
 *   "top"         — top of the object sits at the line top.
 *   "bottom"      — bottom of the object sits at the line bottom.
 *   "text-top"    — top of the object aligns with the top of the parent font's ascent.
 *   "text-bottom" — bottom of the object aligns with the bottom of the parent font's descent.
 */
export type InlineObjectVerticalAlign =
  | "baseline"
  | "middle"
  | "top"
  | "bottom"
  | "text-top"
  | "text-bottom";

export type InputSpan =
  | {
      kind: "text";
      text: string;
      font: string;
      /** ProseMirror doc position of the first character in this span */
      docPos: number;
      /** Mark info for canvas decorators (underline, strikethrough, highlight) */
      marks?: Array<{ name: string; attrs: Record<string, unknown> }>;
      /**
       * Which resolution this span was measured under. Opaque — the layout's
       * table owns the answer, so a consumer reproducing this geometry reads
       * the face that produced it rather than re-deriving one.
       */
      resolution?: FontResolutionId;
    }
  | {
      kind: "object";
      /** The inline ProseMirror node (image, widget, …) */
      node: Node;
      /** Fixed width in CSS pixels */
      width: number;
      /** Fixed height in CSS pixels */
      height: number;
      /** ProseMirror doc position of this node */
      docPos: number;
      /**
       * The face this atom was measured against, and the resolution naming it.
       *
       * An inline atom has no text of its own, but an `InlineStrategy` sizes it
       * from a font and a renderer draws it in one. Recording that here is what
       * lets a PDF handler paint the atom in the face the box was reserved for,
       * instead of naming a family and hoping.
       */
      font?: string;
      resolution?: FontResolutionId;
      /**
       * The atom's own marks. An atom carries no text for a decorator to
       * colour, so without these a renderer has nothing to resolve a fill from
       * and paints it in whatever the span before it left behind.
       */
      marks?: Array<{ name: string; attrs: Record<string, unknown> }>;
      /** Vertical alignment within the line — sourced from the node's verticalAlign attr */
      verticalAlign: InlineObjectVerticalAlign;
    }
  | {
      /**
       * Line break (Shift-Enter, or any inline node that breaks the line).
       * Flushes the current line and starts a new one. Does not contribute
       * any visible width or height — the break itself is invisible.
       */
      kind: "break";
      /** ProseMirror doc position of the line break node */
      docPos: number;
    };

// ── LayoutSpan ────────────────────────────────────────────────────────────────

/**
 * A span that has been placed on a line — x position resolved, width finalised.
 */
export type LayoutSpan =
  | {
      kind: "text";
      text: string;
      font: string;
      /** X position relative to the line's left origin (not the page margin) */
      x: number;
      width: number;
      /** ProseMirror doc position of the first character */
      docPos: number;
      marks?: Array<{ name: string; attrs: Record<string, unknown> }>;
      /** The face this span was measured in. Carried from its input span. */
      resolution?: FontResolutionId;
    }
  | {
      kind: "object";
      node: Node;
      x: number;
      width: number;
      height: number;
      docPos: number;
      /** The face this atom was measured against. Carried from its input span. */
      font?: string;
      resolution?: FontResolutionId;
      /** The atom's own marks — what a renderer resolves its fill from. */
      marks?: Array<{ name: string; attrs: Record<string, unknown> }>;
      verticalAlign: InlineObjectVerticalAlign;
    };

// ── LayoutLine ────────────────────────────────────────────────────────────────

export interface LayoutLine {
  spans: LayoutSpan[];
  /** Total measured width of all spans on this line */
  width: number;
  /**
   * Line ascent from the top of the line to the text baseline.
   * Inflated by baseline-aligned inline objects taller than the text ascent.
   */
  ascent: number;
  descent: number;
  /** Total vertical space this line occupies (ascent + descent, or more for top/middle objects) */
  lineHeight: number;
  /**
   * Text-only ascent — the ascent value derived from text spans alone.
   * Used to position text glyphs correctly when an inline object has inflated `ascent`.
   * Zero on object-only lines.
   */
  textAscent: number;
  /**
   * Height to use for cursor / caret drawing — derived from text spans only,
   * so the cursor stays text-sized even when an inline image inflates lineHeight.
   * For object-only lines (no text) falls back to DEFAULT_CURSOR_HEIGHT (16px).
   */
  cursorHeight: number;
  /**
   * X-height of the dominant font on this line — height of a lowercase "x".
   * Used by vertical-align: middle to align element centers to the x-height
   * midpoint rather than the full line height midpoint (matches CSS spec).
   * Zero on object-only lines.
   */
  xHeight: number;
  /**
   * True when span x positions are already resolved against block content X.
   * Renderers and CharacterMap population must not add alignment or constraint
   * offsets again.
   */
  positioned?: boolean;
  /** Available inline segments used to place this line, relative to block content left. */
  segments?: AvailableSegment[];
  /**
   * When this line ends with a line break node, the ProseMirror doc position of
   * that break. Used by CharacterMap registration to expose the break position as
   * a clickable cursor target — without this, coordsAtPos(breakPos) has no anchor.
   * Undefined for lines that end due to normal word-wrap.
   */
  terminalBreakDocPos?: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Returns the ProseMirror doc position just past the end of a span.
 * Text spans: docPos + text.length; object spans: docPos + 1 (nodeSize = 1).
 */
export function spanEndDocPos(span: LayoutSpan | InputSpan): number {
  return span.kind === "text"
    ? span.docPos + span.text.length
    : span.docPos + 1;
}

/**
 * Computes the canvas y coordinate for the top of an inline object's render rectangle.
 *
 * The result is an absolute y — pass lineY (top of the line strip) and the
 * LayoutLine produced by buildLine so the correct alignment mode is applied.
 *
 *   "baseline"    — bottom of object on text baseline      (lineY + ascent - height)
 *   "top"         — top of object at line top              (lineY)
 *   "bottom"      — bottom of object at line bottom        (lineY + lineHeight - height)
 *   "middle"      — center of object at x-height midpoint  baseline - xHeight/2 - height/2
 *                   (matches CSS spec and Word/Docs; falls back to line-center if no text)
 *   "text-top"    — top of object at parent font ascent top (lineY + ascent - textAscent)
 *   "text-bottom" — bottom of object at parent font descent (lineY + ascent + descent - height)
 */
/**
 * Paint an inline atom in the font and fill its own marks resolve to.
 *
 * An atom has no text of its own, so nothing about it is re-derivable from the
 * context: BlockLayout records the font its box was measured against and the
 * marks it carries, and this applies both. Without it a strategy draws in
 * whatever the previous span left — the wrong size, and a colour belonging to
 * another run, or on a page whose body painted nothing, the page background.
 *
 * Restores through a `finally` rather than save/restore: a strategy comes from
 * an extension, and one that throws would otherwise leave the canvas a save
 * deep for the rest of the tile — every later restore popping the wrong state.
 */
/**
 * How an inline atom should be painted: the font its box was measured against,
 * and the fill its own marks resolve to.
 *
 * The fill is always resolved, never inherited. An atom carries no text for a
 * decorator to colour, so one with no colour of its own takes the theme's text
 * colour — the same answer its neighbouring text gets — where leaving the
 * context alone hands it whatever was last set, which on a page whose body
 * painted nothing is the background `clearCanvas` left.
 */
export function atomStyle(
  span: Extract<LayoutSpan, { kind: "object" }>,
  x: number,
  y: number,
  decorators: Map<string, MarkDecorator> | undefined,
  theme: ResolvedTheme,
  ctx: CanvasRenderingContext2D,
): { font?: string | undefined; fill: string } {
  return {
    font: span.font,
    fill: resolveSpanFill(
      span.marks,
      decorators,
      { x, y: y + span.height, width: span.width, ascent: span.height, descent: 0 },
      theme,
      ctx,
    ),
  };
}

export function paintInSpanStyle(
  ctx: CanvasRenderingContext2D,
  style: { font?: string | undefined; fill?: string | undefined },
  paint: () => void,
): void {
  const previousFont = ctx.font;
  const previousFill = ctx.fillStyle;
  if (style.font !== undefined) ctx.font = style.font;
  if (style.fill !== undefined) ctx.fillStyle = style.fill;
  try {
    paint();
  } finally {
    ctx.font = previousFont;
    ctx.fillStyle = previousFill;
  }
}

export function computeObjectRenderY(
  lineY: number,
  line: LayoutLine,
  span: Extract<LayoutSpan, { kind: "object" }>,
): number {
  const baseline = lineY + line.ascent;
  switch (span.verticalAlign) {
    case "baseline":
      return baseline - span.height;
    case "top":
      return lineY;
    case "bottom":
      return lineY + line.lineHeight - span.height;
    case "middle":
      if (line.xHeight > 0) {
        // CSS spec: center of element aligns with midpoint of parent x-height.
        // midpoint = baseline - xHeight/2  →  top = midpoint - height/2
        return baseline - line.xHeight / 2 - span.height / 2;
      }
      // Object-only line (no text) — fall back to centering in line height.
      return lineY + Math.max(0, line.lineHeight - span.height) / 2;
    case "text-top":
      // Top of object at the top of the parent font's ascender.
      return baseline - line.textAscent;
    case "text-bottom":
      // Bottom of object at the bottom of the parent font's descender.
      return baseline + line.descent - span.height;
    default:
      return baseline - span.height;
  }
}

/**
 * A LineSpaceProvider returns the usable inline segments for a line Y after
 * subtracting active exclusion rectangles.
 *
 * @param absoluteLineY — absolute Y of the line top in page coordinates
 * @returns line space with segment x values relative to the block content left.
 */
export type LineSpaceProvider = (
  absoluteLineY: number,
  lineHeight: number,
) => LineSpace;

/**
 * LineBreaker — greedy word-wrap algorithm.
 *
 * Converts a paragraph's InputSpans into LayoutLines that fit within maxWidth.
 *
 * Performance design (O(n²) warning addressed):
 *   - measureWidth()  for line-break DECISIONS  → O(1) amortised (cached)
 *   - measureRun()    for CharacterMap POPULATION → O(word_length²) per word
 *
 * measureRun is never called on a full paragraph — only on individual words
 * after the line-break decision is already made. The worst case is the longest
 * word in the document, not the longest paragraph.
 */
/**
 * A paragraph's source, tokenised once at the width it is laid out at. A
 * break that resumes reads it from a token on; nothing is prepared again from
 * what remains, which would decide emptiness, fonts and word splits anew.
 */
export interface PreparedText {
  readonly tokens: readonly Token[];
  readonly width: number;
  /** The doc position just past its source. */
  readonly end: number;
}

export class LineBreaker {
  constructor(private measurer: TextMeasurerLike) {}

  /** Tokenise `spans` for lines `maxWidth` wide; a word wider than that is split at grapheme boundaries. */
  prepare(spans: InputSpan[], maxWidth: number): PreparedText {
    const tokens: Token[] = [];
    for (const word of tokenise(spans)) {
      if (word.kind === "text" && this.measurer.measureWidth(word.text, word.font) > maxWidth) {
        tokens.push(...this.splitWideWord(word, maxWidth));
      } else {
        tokens.push(word);
      }
    }
    const last = tokens.at(-1);
    const end = last === undefined ? 0 : last.docPos + (last.kind === "text" ? last.text.length : 1);
    return { tokens, width: maxWidth, end };
  }

  /**
   * Break a paragraph's spans into lines that fit within maxWidth.
   *
   * @param spans   — text runs / inline objects from the ProseMirror doc tree
   * @param maxWidth — available width in CSS pixels (page width minus margins)
   * @param options — required options including defaultFontFamily, defaultFontSize,
   *                  and optional map, pageContext, lineSpaceProvider, startY
   */
  breakIntoLines(
    source: InputSpan[] | PreparedText,
    maxWidth: number,
    options: {
      /** Font family for phantom ZWS lines emitted on line break tokens, e.g. "Georgia". */
      defaultFontFamily: string;
      /** Font size in CSS pixels for phantom ZWS lines, e.g. 14. */
      defaultFontSize: number;
      map?: CharacterMap;
      pageContext?: { page: number; lineIndexOffset: number; lineY: number };
      lineSpaceProvider?: LineSpaceProvider;
      startY?: number;
      /**
       * A first word that does not fit the first line, but fits the next,
       * starts the next line and leaves the first holding nothing — as Word
       * leaves a marker alone on its line.
       */
      firstLineMayStayEmpty?: boolean;
      /** The paragraph's line rule; without one a line is Scrivr's own. */
      lineSpacing?: LineSpacing;
      /**
       * How far the provider's first line is indented (a first-line indent or
       * a marker), for a line starting `lineStart` in. Narrowing the
       * indent explains is not a float's, so it never moves a word below one.
       */
      firstLineIndent?: (lineStart: number) => number;
      /**
       * The doc position of the first source not laid yet, to resume from.
       * The first line indent and marker belong to a paragraph's start alone.
       */
      from?: number;
    },
  ): LayoutLine[] {
    const prepared = Array.isArray(source) ? this.prepare(source, maxWidth) : source;
    if (!prepared.tokens.length) return [];
    if (prepared.width !== maxWidth) throw new Error(`text prepared ${prepared.width}px wide broken at ${maxWidth}px`);
    const first = resumeIndex(prepared, options.from);
    const resumed = first > 0;
    const laidBefore = prepared.tokens.slice(0, first);

    const { defaultFontFamily, defaultFontSize, map, pageContext, lineSpaceProvider, startY = 0, lineSpacing } = options;
    const firstLineMayStayEmpty = !resumed && (options.firstLineMayStayEmpty ?? false);
    const firstLineIndent = resumed ? noIndent : options.firstLineIndent ?? noIndent;
    const line = (spans: LayoutSpan[], strutFont?: string): LayoutLine => buildLine(spans, this.measurer, lineSpacing, strutFont);

    const lines: LayoutLine[] = [];
    let currentLine: LayoutSpan[] = [];
    let currentLineSegments: AvailableSegment[] = [{ x: 0, width: maxWidth }];
    let currentSegmentIndex = 0;
    let currentSegmentUsed = 0;
    let cumulativeLineY = 0;
    // The last text font seen; a blank line takes its height from it.
    let lastSeenFont: string | undefined = laidBefore.findLast((token) => token.kind === "text")?.font;
    let currentLinePositioned = false;

    // A line of only floats' anchors, or of nothing, is still a full line, as
    // Word gives an empty line its font's height. It ends in a ZWS at `docPos`
    // so the caret has a stop, inside the room the floats beside it leave.
    const blankLine = (docPos: number): LayoutLine => {
      const font = lastSeenFont ?? `${defaultFontSize}px ${defaultFontFamily}`;
      const x = currentLinePositioned ? currentLineSegments[0]?.x ?? 0 : 0;
      const closed = line([...currentLine, { kind: "text", text: "\u200B", font, x, width: 0, docPos }]);
      if (currentLinePositioned) {
        closed.positioned = true;
        closed.segments = currentLineSegments;
      }
      return closed;
    };

    const words = prepared.tokens.slice(first);

    // Probe the float-exclusion provider with the line's real height, not a 1px
    // sliver. A line whose top sits above a float zone but whose body reaches
    // into it still overlaps the float; a 1px probe (lineY..lineY+1) misses that
    // and leaves the line full-width, so text paints under the float's top edge.
    // Estimate from the word that starts the line — its font height, or an inline
    // object's height — which is exact for the common single-font line.
    const probeLineHeight = (w: Token): number => {
      const font =
        w.kind === "text" ? w.font : lastSeenFont ?? `${defaultFontSize}px ${defaultFontFamily}`;
      const metrics = this.measurer.getFontMetrics(font);
      const fontHeight = textLineBox(metrics, singleLineOf(metrics), lineSpacing).lineHeight;
      // An exact line is its length whatever it holds, as it is laid.
      return w.kind === "object" && lineSpacing?.rule !== "exact" ? Math.max(fontHeight, w.height) : fontHeight;
    };

    // The space for a line starting `y` into the block, past any full-width
    // float there, and the gap skipped to reach it.
    const spaceFrom = (y: number, word: Token): { gap: number; space: LineSpace } => {
      const space = resolveLineSpace(lineSpaceProvider, startY + y, probeLineHeight(word), maxWidth);
      if (space.skipToY === undefined || space.skipToY <= startY + y || space.segments.length > 0) return { gap: 0, space };
      return {
        gap: space.skipToY - startY - y,
        space: resolveLineSpace(lineSpaceProvider, space.skipToY, probeLineHeight(word), maxWidth),
      };
    };

    const startNextLine = (finished: LayoutLine, word: Token): void => {
      lines.push(finished);
      cumulativeLineY += finished.lineHeight;
      currentLine = [];
      currentSegmentIndex = 0;
      currentSegmentUsed = 0;
      const next = spaceFrom(cumulativeLineY, word);
      if (next.gap > 0) {
        lines.push(spacerLine(next.gap));
        cumulativeLineY += next.gap;
      }
      currentLineSegments = next.space.segments;
      currentLinePositioned = isPositionedLine(currentLineSegments, maxWidth);
    };

    const finishCurrentLine = (): LayoutLine => {
      const finished = line(currentLine);
      if (currentLinePositioned) {
        finished.positioned = true;
        finished.segments = currentLineSegments;
      }
      return finished;
    };

    // A word that fits the column but no gap a float leaves beside it goes
    // below the float, as Word wraps it, instead of overflowing past the gap.
    // A line holding only zero-width anchors has no text yet, so the anchors
    // move down with the word. Runs wherever a word starts a line.
    const stepBelowNarrowGaps = (word: Token, wordWidth: number): void => {
      // Trailing spaces may hang past the gap, as they do past the margin.
      const fitWidth = word.kind === "text" ? this.measurer.measureWidth(word.text.trimEnd(), word.font) : wordWidth;
      const fits = (segments: AvailableSegment[]) => segments.some((segment) => fitWidth <= segment.width);
      // The first line indent is still owed while no line holds text; a word
      // the indent alone keeps off the line stays, as a plain indent's does.
      const heldText = laidBefore.some((token) => token.kind === "text") || lines.some((line) => line.spans.some((span) => span.kind === "text"));
      const indentAt = heldText ? noIndent : firstLineIndent;
      if (!currentLine.every(isAnchorSpan) || !currentLinePositioned || fitWidth > maxWidth - indentAt(0) || fits(currentLineSegments)) return;
      // The provider spent the indent on the line the word leaves; the line it
      // moves to takes it instead.
      const indented = (segments: AvailableSegment[]) => indentFirstSegment(segments, indentAt);
      // Look ahead for the first line with room, then jump there. Space that
      // never opens (a fixed narrow column) leaves the word where it is, to
      // overflow as before. A spacer ends at each skip, which may close a
      // page: space never runs on past the page it starts on.
      const stepHeight = probeLineHeight(word);
      const from = startY + cumulativeLineY;
      const skippedTo: number[] = [];
      let y = from;
      for (let step = 0; step < MAX_STEPS_PAST_FLOAT; step++) {
        const space = resolveLineSpace(lineSpaceProvider, y, stepHeight, maxWidth);
        const skipTo = space.skipToY;
        const skips = skipTo !== undefined && skipTo > y;
        y = skips ? skipTo : y + stepHeight;
        if (skips) skippedTo.push(y);
        const below = indented(resolveLineSpace(lineSpaceProvider, y, stepHeight, maxWidth).segments);
        if (below.length === 0 || !fits(below)) continue;
        let spaceFrom = from;
        for (const end of [...skippedTo, y]) {
          if (end > spaceFrom) lines.push(spacerLine(end - spaceFrom));
          spaceFrom = end;
        }
        cumulativeLineY += y - from;
        currentLineSegments = below;
        currentLinePositioned = isPositionedLine(currentLineSegments, maxWidth);
        currentSegmentIndex = 0;
        currentSegmentUsed = 0;
        const lineStart = currentLineSegments[0]?.x ?? 0;
        currentLine = currentLine.map((span) => ({ ...span, x: lineStart }));
        return;
      }
    };

    for (const word of words) {
      // Determine the available inline segments for the current line.
      let absoluteLineY = startY + cumulativeLineY;
      let lineSpace = resolveLineSpace(lineSpaceProvider, absoluteLineY, probeLineHeight(word), maxWidth);

      // Handle top-bottom ('full') float: flush any partial line then emit a
      // spacer line whose lineHeight equals the remaining gap to skipToY. The
      // spacer has no spans so the renderer draws nothing, but BlockLayout's
      // height = lines.reduce(sum + lineHeight) correctly reserves the space,
      // and the renderer's lineY advances past the image before drawing the
      // next real line.
      if (
        lineSpace.skipToY !== undefined &&
        lineSpace.skipToY > absoluteLineY &&
        lineSpace.segments.length === 0
      ) {
        if (currentLine.length > 0) {
          const fl = finishCurrentLine();
          lines.push(fl);
          cumulativeLineY += fl.lineHeight;
          currentLine = [];
          currentSegmentIndex = 0;
          currentSegmentUsed = 0;
          currentLinePositioned = false;
        }
        const gapHeight = lineSpace.skipToY - startY - cumulativeLineY;
        if (gapHeight > 0) {
          lines.push(spacerLine(gapHeight));
          cumulativeLineY += gapHeight;
        }
        absoluteLineY = startY + cumulativeLineY;
        lineSpace = resolveLineSpace(lineSpaceProvider, absoluteLineY, probeLineHeight(word), maxWidth);
      }

      // Record constraint on the first word of a new line.
      if (currentLine.length === 0) {
        currentLineSegments = lineSpace.segments;
        currentSegmentIndex = 0;
        currentSegmentUsed = 0;
        currentLinePositioned = isPositionedLine(currentLineSegments, maxWidth);
      }

      // Hard line break: flush the current line and start a new one.
      // Handled before wordWidth because BreakToken has no text/font.
      if (word.kind === "break") {
        // Every break closes one full line — N breaks make N lines — even with
        // nothing but floats' anchors before it.
        let finishedLine: LayoutLine;
        if (currentLine.every(isAnchorSpan)) {
          finishedLine = blankLine(word.docPos);
        } else {
          finishedLine = line(currentLine);
          if (currentLinePositioned) {
            finishedLine.positioned = true;
            finishedLine.segments = currentLineSegments;
          }
          finishedLine.terminalBreakDocPos = word.docPos;
        }
        lines.push(finishedLine);
        cumulativeLineY += finishedLine.lineHeight;
        currentLine = [];
        currentSegmentIndex = 0;
        currentSegmentUsed = 0;
        currentLinePositioned = false;
        continue;
      }

      const wordWidth =
        word.kind === "object"
          ? word.width
          : this.measurer.measureWidth(word.text, word.font);

      // The first word moves to the next line, with any anchors before it,
      // when only that makes it fit; trailing spaces may hang. The line left
      // behind holds no position and takes the word's height and baseline.
      if (firstLineMayStayEmpty && lines.every(isSpacerLine) && currentLine.every(isAnchorSpan)) {
        const fitWidth = word.kind === "text" ? this.measurer.measureWidth(word.text.trimEnd(), word.font) : wordWidth;
        if (!findPlacement(currentLineSegments, currentSegmentIndex, currentSegmentUsed, fitWidth, false)) {
          const strutFont = word.kind === "text" ? word.font : lastSeenFont ?? `${defaultFontSize}px ${defaultFontFamily}`;
          const emptyLine = line([], strutFont);
          const nextLine = spaceFrom(cumulativeLineY + emptyLine.lineHeight, word);
          if (findPlacement(nextLine.space.segments, 0, 0, fitWidth, false)) {
            const anchors = currentLine;
            startNextLine(emptyLine, word);
            const x = currentLineSegments[0]?.x ?? 0;
            currentLine = anchors.map((anchor) => ({ ...anchor, x }));
          }
        }
      }

      stepBelowNarrowGaps(word, wordWidth);

      const lineIsEmpty = currentLine.length === 0;
      const placement = findPlacement(
        currentLineSegments,
        currentSegmentIndex,
        currentSegmentUsed,
        wordWidth,
        lineIsEmpty,
      );

      if (!placement && !lineIsEmpty) {
        startNextLine(finishCurrentLine(), word);
        stepBelowNarrowGaps(word, wordWidth);
      }

      const nextPlacement = findPlacement(
        currentLineSegments,
        currentSegmentIndex,
        currentSegmentUsed,
        wordWidth,
        currentLine.length === 0,
      );
      if (!nextPlacement) continue;

      if (word.kind === "object") {
        currentLine.push({
          kind: "object",
          node: word.node,
          x: nextPlacement.x,
          width: word.width,
          height: word.height,
          docPos: word.docPos,
          ...(word.font !== undefined ? { font: word.font } : {}),
          ...(word.resolution !== undefined ? { resolution: word.resolution } : {}),
          ...(word.marks !== undefined ? { marks: word.marks } : {}),
          verticalAlign: word.verticalAlign,
        });
      } else {
        lastSeenFont = word.font;
        currentLine.push({
          kind: "text",
          text: word.text,
          font: word.font,
          x: nextPlacement.x,
          width: wordWidth,
          docPos: word.docPos,
          ...(word.marks !== undefined ? { marks: word.marks } : {}),
          ...(word.resolution !== undefined ? { resolution: word.resolution } : {}),
        });
      }

      currentSegmentIndex = nextPlacement.segmentIndex;
      currentSegmentUsed = nextPlacement.used;
    }

    const anchors = currentLine.every(isAnchorSpan) ? currentLine : [];
    const lastAnchor = anchors.at(-1);
    const trailingBreak = prepared.tokens.at(-1);
    if (lastAnchor) {
      // Floats alone after a break: their line still ends where the paragraph does.
      lines.push(blankLine(lastAnchor.docPos + lastAnchor.node.nodeSize));
    } else if (currentLine.length) {
      const lastLine = line(currentLine);
      if (currentLinePositioned) {
        lastLine.positioned = true;
        lastLine.segments = currentLineSegments;
      }
      lines.push(lastLine);
    } else if (trailingBreak?.kind === "break") {
      // Trailing break: the paragraph ends with a line break, so the caret after
      // it needs a line to rest on, in the room left where that line falls.
      const { gap, space } = spaceFrom(cumulativeLineY, trailingBreak);
      if (gap > 0) lines.push(spacerLine(gap));
      currentLineSegments = space.segments;
      currentLinePositioned = isPositionedLine(space.segments, maxWidth);
      lines.push(blankLine(trailingBreak.docPos + 1));
    }

    if (map && pageContext) {
      this.populateCharacterMap(lines, map, pageContext);
    }

    return lines;
  }

  /**
   * Splits a text token that is wider than maxWidth into the largest
   * grapheme-cluster chunks that each fit within maxWidth (greedy, left to right).
   *
   * Uses Intl.Segmenter to iterate grapheme clusters so surrogate pairs and
   * ZWJ sequences (e.g. emoji with skin-tone modifiers) are never split —
   * the original character-index loop would break UTF-16 surrogate pairs when
   * the split point landed inside a multi-code-unit character.
   */
  private splitWideWord(word: TextToken, maxWidth: number): TextToken[] {
    const result: TextToken[] = [];
    const graphemes = [...new Intl.Segmenter().segment(word.text)];
    let startSeg = 0;

    while (startSeg < graphemes.length) {
      const chunkStart = graphemes[startSeg]!.index;
      let endSeg = startSeg; // last included grapheme (inclusive)

      // Greedily extend the chunk one grapheme at a time.
      while (endSeg + 1 < graphemes.length) {
        const next = graphemes[endSeg + 1]!;
        // Measure from chunkStart through the END of the next grapheme.
        const tentativeEnd = next.index + next.segment.length;
        if (this.measurer.measureWidth(word.text.slice(chunkStart, tentativeEnd), word.font) > maxWidth) break;
        endSeg++;
      }

      // chunkEnd = start of the first grapheme NOT included in this chunk.
      const chunkEnd =
        endSeg + 1 < graphemes.length
          ? graphemes[endSeg + 1]!.index
          : word.text.length;

      result.push({
        kind: "text",
        text: word.text.slice(chunkStart, chunkEnd),
        font: word.font,
        docPos: word.docPos + chunkStart,
        ...(word.marks !== undefined ? { marks: word.marks } : {}),
        ...(word.resolution !== undefined ? { resolution: word.resolution } : {}),
      });
      startSeg = endSeg + 1;
    }

    return result;
  }

  /**
   * Populates the CharacterMap with per-character glyph entries for text spans
   * and single glyph entries for object spans.
   */
  private populateCharacterMap(
    lines: LayoutLine[],
    map: CharacterMap,
    ctx: { page: number; lineIndexOffset: number; lineY: number },
  ): void {
    let y = ctx.lineY;

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li]!;
      const lineIndex = ctx.lineIndexOffset + li;
      const lastSpan = line.spans[line.spans.length - 1];

      // textY: where text cursor rectangles start vertically.
      // When a baseline image inflates line.ascent, text sits at the bottom of
      // the line (baseline = y + ascent). We align the cursor to the text, not
      // the full line height.
      const textY =
        line.textAscent > 0
          ? y + line.ascent - line.textAscent
          : y + Math.max(0, line.lineHeight - line.cursorHeight) / 2;

      map.registerLine({
        page: ctx.page,
        lineIndex,
        y,
        height: line.lineHeight,
        x: 0,
        contentWidth: 0,
        startDocPos: line.spans[0]?.docPos ?? 0,
        endDocPos:
          line.terminalBreakDocPos !== undefined
            ? line.terminalBreakDocPos + 1
            : lastSpan
              ? spanEndDocPos(lastSpan)
              : 0,
      });

      for (const span of line.spans) {
        if (span.kind === "object") {
          // Full-width glyph → cursor before the object; midpoint at image
          // center gives a 50/50 left/right click split.
          // y = textY so cursor draws at the text baseline, not image top.
          map.registerGlyph({
            docPos: span.docPos,
            x: span.x,
            y: textY,
            lineY: y,
            width: span.width,
            height: line.cursorHeight,
            page: ctx.page,
            lineIndex,
          });
          // Zero-width sentinel at right edge → coordsAtPos draws cursor at
          // the right edge of the image, not its center.
          map.registerGlyph({
            docPos: span.docPos + 1,
            x: span.x + span.width,
            y: textY,
            lineY: y,
            width: 0,
            height: line.cursorHeight,
            page: ctx.page,
            lineIndex,
          });
          continue;
        }

        const run = this.measurer.measureRun(span.text, span.font);
        for (let ci = 0; ci < span.text.length; ci++) {
          map.registerGlyph({
            docPos: span.docPos + ci,
            x: span.x + run.charPositions[ci]!,
            y: textY,
            lineY: y,
            width:
              ci < span.text.length - 1
                ? run.charPositions[ci + 1]! - run.charPositions[ci]!
                : run.totalWidth - run.charPositions[ci]!,
            height: line.cursorHeight,
            page: ctx.page,
            lineIndex,
          });
        }
      }

      // Register a zero-width glyph at the line break's doc position so
      // coordsAtPos(breakDocPos) returns a valid cursor location at the end
      // of this line rather than falling back to the wrong-page heuristic.
      if (line.terminalBreakDocPos !== undefined) {
        map.registerGlyph({
          docPos: line.terminalBreakDocPos,
          x: line.width,
          y: textY,
          lineY: y,
          width: 0,
          height: line.cursorHeight,
          page: ctx.page,
          lineIndex,
        });
      }

      y += line.lineHeight;
    }
  }
}

// ── Internal token types ──────────────────────────────────────────────────────

interface TextToken {
  kind: "text";
  text: string;
  font: string;
  docPos: number;
  marks?: Array<{ name: string; attrs: Record<string, unknown> }>;
  resolution?: FontResolutionId;
}

interface ObjectToken {
  kind: "object";
  node: Node;
  font?: string;
  resolution?: FontResolutionId;
  marks?: Array<{ name: string; attrs: Record<string, unknown> }>;
  width: number;
  height: number;
  docPos: number;
  verticalAlign: InlineObjectVerticalAlign;
}

interface BreakToken {
  kind: "break";
  docPos: number;
}

export type Token = TextToken | ObjectToken | BreakToken;

/** Where breaking resumes: the token at `from`, or past the last when `from` is the source's end. */
function resumeIndex(prepared: PreparedText, from: number | undefined): number {
  if (from === undefined) return 0;
  if (from === prepared.end) return prepared.tokens.length;
  const index = prepared.tokens.findIndex((token) => token.docPos === from);
  if (index < 0) throw new Error(`no source starts at ${from}`);
  return index;
}

const noIndent = (): number => 0;

/**
 * Moves a first line's first segment in by its indent, or out by a hanging
 * one, which may depend on where a float starts the line. An indent wider
 * than the line still moves the text: a marker that runs past the line
 * keeps its text after it, overflowing, rather than drawn over it at the
 * line's start.
 */
export function indentFirstSegment(segments: AvailableSegment[], indentAt: (lineStart: number) => number): AvailableSegment[] {
  return segments.map((segment, index) => {
    const indent = index === 0 ? indentAt(segment.x) : 0;
    return indent !== 0 ? { x: segment.x + indent, width: Math.max(1, segment.width - indent), indentFrom: segment.x } : segment;
  });
}

function resolveLineSpace(
  provider: LineSpaceProvider | undefined,
  absoluteLineY: number,
  lineHeight: number,
  maxWidth: number,
): LineSpace {
  return provider
    ? provider(absoluteLineY, lineHeight)
    : { segments: [{ x: 0, width: maxWidth }] };
}

/** How many lines to look below a float for room before letting a word overflow. */
const MAX_STEPS_PAST_FLOAT = 200;

function isPositionedLine(segments: AvailableSegment[], maxWidth: number): boolean {
  return segments.length !== 1 || segments[0]?.x !== 0 || segments[0]?.width !== maxWidth;
}

function findPlacement(
  segments: AvailableSegment[],
  startSegmentIndex: number,
  usedInStartSegment: number,
  tokenWidth: number,
  lineIsEmpty: boolean,
): { x: number; segmentIndex: number; used: number } | null {
  for (let i = startSegmentIndex; i < segments.length; i++) {
    const segment = segments[i]!;
    const used = i === startSegmentIndex ? usedInStartSegment : 0;
    if (used + tokenWidth <= segment.width) {
      return {
        x: segment.x + used,
        segmentIndex: i,
        used: used + tokenWidth,
      };
    }
  }

  if (!lineIsEmpty || segments.length === 0) return null;

  // Preserve the historical wide-token behavior: if nothing fits on an empty
  // line, place the token in the widest available segment and let it overflow.
  let widestIndex = 0;
  for (let i = 1; i < segments.length; i++) {
    if (segments[i]!.width > segments[widestIndex]!.width) widestIndex = i;
  }
  return {
    x: segments[widestIndex]!.x,
    segmentIndex: widestIndex,
    used: tokenWidth,
  };
}

/**
 * Splits InputSpans into word-level tokens.
 *
 * Text spans → space-split word tokens (trailing space attached to preceding word).
 * Object spans → single atomic tokens (cannot be word-split).
 *
 * A new token is created whenever the font changes, so "bold" and "normal"
 * text in the same paragraph are never merged into a single token.
 */
function tokenise(spans: InputSpan[]): Token[] {
  const tokens: Token[] = [];

  for (const span of spans) {
    if (span.kind === "object") {
      tokens.push({
        kind: "object",
        node: span.node,
        width: span.width,
        height: span.height,
        docPos: span.docPos,
        ...(span.font !== undefined ? { font: span.font } : {}),
        ...(span.resolution !== undefined ? { resolution: span.resolution } : {}),
        ...(span.marks !== undefined ? { marks: span.marks } : {}),
        verticalAlign: span.verticalAlign,
      });
      continue;
    }

    if (span.kind === "break") {
      tokens.push({ kind: "break", docPos: span.docPos });
      continue;
    }

    const parts = span.text.split(/(?<= )/);
    let offset = 0;
    for (const part of parts) {
      if (!part.length) continue;
      tokens.push({
        kind: "text",
        text: part,
        font: span.font,
        docPos: span.docPos + offset,
        ...(span.marks !== undefined ? { marks: span.marks } : {}),
        ...(span.resolution !== undefined ? { resolution: span.resolution } : {}),
      });
      offset += part.length;
    }
  }

  return tokens;
}

/**
 * Converts placed LayoutSpans into a LayoutLine with correct vertical metrics.
 *
 * For text spans: ascent/descent/lineHeight come from font metrics (size only,
 * weight/style stripped so bold doesn't cause line-height jumps).
 *
 * For object spans: height contributes to lineHeight directly.
 * ascent/descent are derived from text spans only; if no text spans are present
 * on the line, ascent = lineHeight (object fills the line) and descent = 0.
 */
/** Fallback cursor height for lines that contain only inline objects (no text). */
const DEFAULT_CURSOR_HEIGHT = 16;

/** Space a line skips past a full-width float: no spans, no caret. */
/**
 * A line that only reserves height: the gap a full-width float leaves, or a
 * word's step below a float. It has no spans and no glyph metrics, so it is no
 * first line for an indent or a marker.
 */
export function isSpacerLine(line: LayoutLine): boolean {
  return line.spans.length === 0 && line.ascent === 0 && line.cursorHeight === 0;
}

function spacerLine(height: number): LayoutLine {
  return { spans: [], width: 0, ascent: 0, descent: 0, lineHeight: height, textAscent: 0, cursorHeight: 0, xHeight: 0 };
}

/** A zero-size object span: a floating image's anchor. */
function isAnchorSpan(span: LayoutSpan): span is Extract<LayoutSpan, { kind: "object" }> {
  return span.kind === "object" && span.width === 0 && span.height === 0;
}

type LineBox = Pick<LayoutLine, "ascent" | "descent" | "lineHeight">;

/** Word's single line about its baseline: the line gap and ascent above, the descent below. */
interface SingleLine {
  above: number;
  below: number;
}

/** A font's single line as Word sets it: from the face's own tables, unrounded, where the measurer has them. */
function singleLineOf(metrics: FontMetrics): SingleLine {
  const { face } = metrics;
  return face ? { above: face.lineGap + face.ascent, below: face.descent } : { above: metrics.ascent, below: metrics.descent };
}

/**
 * Word's line rules, measured in Word: `auto` is a multiple of the font's
 * single line with the text where a single line puts it, the whole line
 * scaled down below one; `exact` is the length with the baseline 80%
 * down, the text free to rise out of it; `atLeast` is at least the single
 * line, the text at its bottom.
 */
const LINE_RULES: Record<LineSpacingRule, (value: number, single: SingleLine) => LineBox> = {
  auto: (value, { above, below }) => {
    const ascent = Math.min(value, 1) * above;
    const lineHeight = value * (above + below);
    return { ascent, descent: lineHeight - ascent, lineHeight };
  },
  exact: (value) => ({ ascent: value * 0.8, descent: value * 0.2, lineHeight: value }),
  atLeast: (value, { above, below }) => {
    const lineHeight = Math.max(value, above + below);
    return { ascent: lineHeight - below, descent: below, lineHeight };
  },
};

/** The box a line of this text takes under the paragraph's rule; without one, Scrivr's own line. */
function textLineBox(text: LineBox, single: SingleLine, spacing: LineSpacing | undefined): LineBox {
  if (!spacing) return { ascent: text.ascent, descent: text.descent, lineHeight: text.lineHeight };
  return LINE_RULES[spacing.rule](spacing.value, single);
}

/**
 * @param strutFont — a font the line is sized by though none of its text is
 *   on the line: a line a marker stands alone on.
 */
function buildLine(spans: LayoutSpan[], measurer: TextMeasurerLike, spacing?: LineSpacing, strutFont?: string): LayoutLine {
  // Pass 1: collect text-only metrics.
  let textAscent = 0;
  let textDescent = 0;
  let textLineHeight = 0;
  const single: SingleLine = { above: 0, below: 0 };
  let xHeight = 0;
  let width = 0;
  const seenFonts = new Set<string>();
  const fonts = spans.flatMap((span) => (span.kind === "text" ? [span.font] : []));
  if (strutFont !== undefined) fonts.push(strutFont);

  for (const span of spans) {
    // Rightmost edge — segmented lines may place spans into non-contiguous x ranges,
    // so a sum-of-widths would underestimate. Single-segment lines see the same value either way.
    width = Math.max(width, span.x + span.width);
  }
  for (const font of fonts) {
    const normFont = normalizeFont(font);
    if (seenFonts.has(normFont)) continue;
    seenFonts.add(normFont);
    const m = measurer.getFontMetrics(normFont);
    if (m.ascent > textAscent) textAscent = m.ascent;
    if (m.descent > textDescent) textDescent = m.descent;
    if (m.lineHeight > textLineHeight) textLineHeight = m.lineHeight;
    const own = singleLineOf(m);
    single.above = Math.max(single.above, own.above);
    single.below = Math.max(single.below, own.below);
    if (m.xHeight > xHeight) xHeight = m.xHeight;
  }

  // Pass 2: expand line metrics to accommodate object spans.
  //
  //   "baseline"    — image bottom on text baseline → expand ascent.
  //   "top"/"bottom"/"middle" — expand lineHeight but don't move the baseline.
  //   "text-top"    — top of object at parent font top (ascent - textAscent).
  //                   Expand descent if object extends below text bottom.
  //   "text-bottom" — bottom of object at parent font bottom (ascent + descent).
  //                   Expand ascent if object extends above text top.
  const textBox = fonts.length > 0
    ? textLineBox({ ascent: textAscent, descent: textDescent, lineHeight: textLineHeight }, single, spacing)
    : { ascent: 0, descent: 0, lineHeight: 0 };
  let ascent = textBox.ascent;
  let descent = textBox.descent;
  let lineHeight = textBox.lineHeight;

  for (const span of spans) {
    if (span.kind !== "object") continue;
    switch (span.verticalAlign) {
      case "baseline":
        if (span.height > ascent) ascent = span.height;
        break;
      case "top":
      case "bottom":
      case "middle":
        if (span.height > lineHeight) lineHeight = span.height;
        break;
      case "text-top": {
        // Object top = ascent - textAscent. Object bottom = ascent - textAscent + height.
        // Needs lineHeight >= (ascent - textAscent) + height.
        const needed = ascent - textAscent + span.height;
        if (needed > lineHeight) lineHeight = needed;
        break;
      }
      case "text-bottom": {
        // Object bottom = ascent + descent. Object top = ascent + descent - height.
        // If height > textAscent + descent, object pokes above text top → expand ascent.
        const overflow = span.height - (textAscent + descent);
        if (overflow > 0) ascent = Math.max(ascent, ascent + overflow);
        break;
      }
    }
  }

  // Baseline/text-bottom objects may have inflated ascent beyond textLineHeight.
  // Ensure lineHeight always covers ascent + descent.
  lineHeight = Math.max(lineHeight, ascent + descent);

  // An exact line is its length whatever it holds: Word clips a taller object.
  if (spacing?.rule === "exact") ({ ascent, descent, lineHeight } = LINE_RULES.exact(spacing.value, single));

  // Object-only line: no text ascent — use lineHeight as ascent so baseline
  // calculations (lineY + ascent) still produce a sensible result.
  if (ascent === 0 && lineHeight > 0) ascent = lineHeight;

  // cursorHeight is text-derived so the caret stays text-sized even when an
  // inline image inflates lineHeight. Falls back to DEFAULT_CURSOR_HEIGHT
  // for object-only lines (no text spans present).
  const cursorHeight =
    textLineHeight > 0
      ? textLineHeight
      : lineHeight > 0
        ? DEFAULT_CURSOR_HEIGHT
        : 0;

  return {
    spans,
    width,
    ascent,
    descent,
    lineHeight,
    textAscent,
    cursorHeight,
    xHeight,
  };
}
