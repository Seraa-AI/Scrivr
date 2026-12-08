import { installCanvasFont } from "../fonts/canvasFonts";
import type { FontResource } from "../fonts/types";
import { readVerticalMetrics, type VerticalMetrics } from "../fonts/verticalMetrics";
import { parseFont } from "./StyleResolver";
/**
 * TextMeasurer — wraps canvas.measureText() with caching and font metric stability.
 *
 * Three problems it solves:
 *
 * 1. Jiggling lines — uses fontBoundingBoxAscent/Descent (constant per font)
 *    rather than actualBoundingBoxAscent/Descent (varies per string content).
 *    Every line in "14pt Georgia" is the same height whether it contains
 *    "aaa" or "Agpyj".
 *
 * 2. Performance — measureText() is expensive. A 10-page document has thousands
 *    of unique words but only hundreds of unique (font, word) pairs. Double-keyed
 *    cache: Map<font, Map<text, width>>.
 *
 * 3. Kerning — "AV" is narrower than measureWidth("A") + measureWidth("V").
 *    measureRun() gives per-character x positions via cumulative measurement,
 *    so CharacterMap coordinates are kerning-accurate.
 */

export interface FontMetrics {
  /** Distance from baseline to top of tallest possible glyph in this font */
  ascent: number;
  /** Distance from baseline to bottom of deepest possible glyph in this font */
  descent: number;
  /** ascent + descent — height to allocate per line */
  lineHeight: number;
  /**
   * The face's own vertical metrics, from its tables, when the measurer
   * installed its bytes: Word's single line is their ascent + descent +
   * lineGap, unrounded, where canvas rounds its own to whole pixels and
   * reports no gap.
   */
  face?: { ascent: number; descent: number; lineGap: number };
  /**
   * Height of a lowercase "x" in this font — the CSS x-height.
   * Used for vertical-align: middle (centers the element on the x-height
   * midpoint, not the full line height midpoint).
   * Measured via actualBoundingBoxAscent of "x" (visual cap, not font max).
   */
  xHeight: number;
}

export interface RunMetrics {
  /** Total measured width of the string */
  totalWidth: number;
  /**
   * X position of each character relative to the start of the string.
   * Length === text.length. Kerning-accurate via cumulative measurement.
   *
   * charPositions[0] is always 0 (first char starts at the run's origin).
   * charPositions[1] is the width of text[0] (accounting for kerning with text[1]).
   */
  charPositions: number[];
}

/**
 * Contract used by the layout and rendering pipeline for text measurement.
 *
 * `TextMeasurer` is the default browser implementation, but callers may
 * inject any implementation that satisfies this API. This is useful for
 * advanced runtimes and tests that provide their own measurement backend.
 */
export interface TextMeasurerLike {
  /** Install these exact bytes in this measurement backend; return its family alias. */
  installFont?(resource: FontResource): Promise<string>;
  measureWidth(text: string, font: string): number;
  getFontMetrics(font: string): FontMetrics;
  measureRun(text: string, font: string): RunMetrics;
  invalidate(font?: string): void;
}

/**
 * Minimal LRU cache backed by a Map.
 * JavaScript Maps maintain insertion order — deleting and re-inserting on
 * access keeps the most-recently-used entry at the end and the least-recently-
 * used at the front.  Eviction is O(1): `map.keys().next()` gives the oldest.
 */
class LRUCache<V> {
  private map = new Map<string, V>();
  constructor(private readonly maxSize: number) {}

  get(key: string): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    // Move to end (most recently used)
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: string, val: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, val);
    if (this.map.size > this.maxSize) {
      // Evict least-recently-used (first entry)
      this.map.delete(this.map.keys().next().value!);
    }
  }

  /** Remove all entries whose key satisfies the predicate. O(n). */
  deleteIf(predicate: (key: string) => boolean): void {
    for (const key of [...this.map.keys()]) {
      if (predicate(key)) this.map.delete(key);
    }
  }

  get size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }
}

/**
 * Subset of CanvasRenderingContext2D that TextMeasurer actually uses.
 * Exposed so tests can inject a real canvas backend (e.g. `@napi-rs/canvas`)
 * without depending on the DOM — measurement becomes a real engine
 * dependency instead of a hidden global.
 */
export type TextMeasureContext = Pick<
  CanvasRenderingContext2D,
  "font" | "measureText"
>;

export interface TextMeasurerOptions {
  /** How much to multiply (ascent + descent) for final line height. Default: 1.2. */
  lineHeightMultiplier?: number;
  /**
   * Inject a measurement context. Production code leaves this undefined and
   * gets the DOM canvas path. Tests pass a real `@napi-rs/canvas` context so
   * widths and font metrics come from Skia, not a fake.
   */
  context?: TextMeasureContext;
  /**
   * How a face's bytes reach the measurement backend, answering the name to
   * measure it under. Defaults to installing a canvas `FontFace`; a backend
   * without one (a server, a test) supplies its own.
   */
  install?: (resource: FontResource) => Promise<string>;
}

export class TextMeasurer implements TextMeasurerLike {
  /**
   * Installs a face and reads its vertical metrics from the same bytes, so a
   * line in it can be measured as Word measures one: from its own tables.
   */
  async installFont(resource: FontResource): Promise<string> {
    // The metrics are extra: bytes that cannot be read leave the face measured by canvas alone.
    const [family, metrics] = await Promise.all([this.install(resource), resource.bytes().then(readVerticalMetrics, () => null)]);
    if (metrics) {
      this.faces.set(family, metrics);
      // A size measured before the bytes arrived was measured without them.
      this.metricCache.clear();
    }
    return family;
  }
  private ctx: TextMeasureContext;
  private install: (resource: FontResource) => Promise<string>;

  /** Measured family → the vertical metrics of the face installed under it. */
  private faces = new Map<string, VerticalMetrics>();

  /** font → text → width */
  private widthCache = new Map<string, Map<string, number>>();

  /** font → FontMetrics */
  private metricCache = new Map<string, FontMetrics>();

  /**
   * LRU cache for measureRun results.
   * Key: `${font}\x00${text}` — null separator avoids collisions.
   * 2 000 entries covers the vocabulary of a large document with room to spare.
   * measureRun() is O(n) raw ctx.measureText calls; a cache hit is O(1).
   */
  private runCache = new LRUCache<RunMetrics>(2000);

  /** How much to multiply (ascent + descent) for final line height */
  private lineHeightMultiplier: number;

  constructor({ lineHeightMultiplier = 1.2, context, install = installCanvasFont }: TextMeasurerOptions = {}) {
    this.lineHeightMultiplier = lineHeightMultiplier;
    this.install = install;
    this.ctx = context ?? this.createContext();
  }

  /**
   * Returns the width of a string in a given font.
   * Results are cached — safe to call thousands of times per layout pass.
   *
   * Note: do NOT trim the text — "word " must be measured differently
   * from "word" because the trailing space affects where lines break.
   */
  measureWidth(text: string, font: string): number {
    let fontCache = this.widthCache.get(font);
    if (!fontCache) {
      fontCache = new Map();
      this.widthCache.set(font, fontCache);
    }

    const cached = fontCache.get(text);
    if (cached !== undefined) return cached;

    this.ctx.font = font;
    const width = this.ctx.measureText(text).width;
    fontCache.set(text, width);
    return width;
  }

  /**
   * Returns stable vertical metrics for a font.
   * Uses fontBoundingBoxAscent/Descent when available (Chrome/Edge/Firefox 116+).
   * Falls back to measuring "Hg" — tall cap + deep descender — for older browsers.
   *
   * Result is cached per font string and never varies with string content,
   * so line heights stay stable as the user types.
   */
  getFontMetrics(font: string): FontMetrics {
    const cached = this.metricCache.get(font);
    if (cached) return cached;

    this.ctx.font = font;
    const m = this.ctx.measureText("Hg");

    const ascent =
      "fontBoundingBoxAscent" in m && m.fontBoundingBoxAscent != null
        ? m.fontBoundingBoxAscent
        : m.actualBoundingBoxAscent;

    const descent =
      "fontBoundingBoxDescent" in m && m.fontBoundingBoxDescent != null
        ? m.fontBoundingBoxDescent
        : m.actualBoundingBoxDescent;

    // x-height: visual height of lowercase "x". Use actualBoundingBoxAscent
    // (not fontBoundingBox) — we want the rendered cap height, not the font max.
    const xMetrics = this.ctx.measureText("x");
    const xHeight = xMetrics.actualBoundingBoxAscent;

    const { size, family } = parseFont(font);
    const face = this.faces.get(family);
    const px = Number.parseFloat(size);
    const metrics: FontMetrics = {
      ascent,
      descent,
      lineHeight: (ascent + descent) * this.lineHeightMultiplier,
      xHeight,
      ...(face && Number.isFinite(px) ? { face: { ascent: face.ascent * px, descent: face.descent * px, lineGap: face.lineGap * px } } : {}),
    };

    this.metricCache.set(font, metrics);
    return metrics;
  }

  /**
   * Measures a full text run and returns the x position of every character.
   *
   * Uses cumulative measurement to capture kerning:
   *   charPositions[i] = width of text[0..i-1]
   *
   * Builds the prefix string incrementally (current += text[i]) instead of
   * text.slice(0, i) to avoid allocating N temporary strings per span.
   *
   * This is more expensive than measureWidth() — call it only when populating
   * the CharacterMap (render pass), not during line-break decisions.
   */
  measureRun(text: string, font: string): RunMetrics {
    if (text.length === 0) {
      return { totalWidth: 0, charPositions: [] };
    }

    const key = `${font}\x00${text}`;
    const cached = this.runCache.get(key);
    if (cached) return cached;

    this.ctx.font = font;
    const charPositions: number[] = new Array(text.length).fill(0) as number[];

    // charPositions[0] is always 0 — first character starts at the run origin.
    // Incrementally build the prefix string to avoid N temporary slice allocations.
    let prefix = text[0]!;
    for (let i = 1; i < text.length; i++) {
      charPositions[i] = this.ctx.measureText(prefix).width;
      prefix += text[i];
    }

    const totalWidth = this.ctx.measureText(text).width;
    const result: RunMetrics = { totalWidth, charPositions };
    this.runCache.set(key, result);
    return result;
  }

  /**
   * Clears cached measurements.
   *
   * Call after a font loads (document.fonts.ready or FontFaceObserver) to
   * prevent stale metrics from corrupting layout. The layout engine should
   * trigger a full re-layout after invalidation.
   *
   * @param font — if provided, clears only that font's cache entries.
   *               if omitted, clears everything.
   */
  invalidate(font?: string): void {
    if (font) {
      this.widthCache.delete(font);
      this.metricCache.delete(font);
      // Evict only run-cache entries for this font — key format is `${font}\x00${text}`.
      // Clearing all entries would discard valid kerning data for other fonts.
      const prefix = `${font}\x00`;
      this.runCache.deleteIf((key) => key.startsWith(prefix));
    } else {
      this.widthCache.clear();
      this.metricCache.clear();
      this.runCache.clear();
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private createContext(): TextMeasureContext {
    // OffscreenCanvas is preferred: no DOM required, works in Web Workers
    if (typeof OffscreenCanvas !== "undefined") {
      return new OffscreenCanvas(1, 1).getContext("2d")!;
    }
    // Fallback for environments without OffscreenCanvas (older Safari, jsdom)
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    return canvas.getContext("2d")!;
  }
}
