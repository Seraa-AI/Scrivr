import type { Editor } from "../Editor";
import type { EditorState } from "prosemirror-state";
import type { DocumentLayout, LayoutFragment } from "../layout/PageLayout";
import type { PagePoint } from "../layout/pagePoint";
import { setupCanvas, clearCanvas, watchDpr } from "./canvas";
import { renderPage } from "./PageRenderer";
import { paintBlock } from "./paintBlock";
import {
  clearOverlay,
  paintSelectionPrimitives,
  renderAnchoredDragSource,
  renderAnchoredDragGhost,
  renderAnchoredDragCaret,
} from "./OverlayRenderer";
import { NodeSelection } from "prosemirror-state";
import { computeGhostRect, renderHandles } from "./ResizeController";
import { PointerController } from "./PointerController";
import { isCellDescriptor } from "../table/cellSelectionSeam";

/** Constants */

/** Marks the element an editor's view is mounted in, so a wheel event can tell whose it is. */
const VIEW_ATTRIBUTE = "data-scrivr-view";

/** Pixels per wheel `deltaMode` unit: pixels, lines (Firefox's mouse wheel), pages. */
const WHEEL_PIXELS_PER_UNIT = [1, 16, 800];

const DEFAULT_SMALL_TILE_HEIGHT = 307; // pageless tile height, in page units

/** Types */

export interface TileManagerOptions {
  /** Tile height for pageless mode (default 307). */
  smallTileHeight?: number;
  /** Extra tiles to keep above/below the viewport. Default: 1. */
  overscan?: number;
  /** Gap between pages in paged mode, in page units: it scales with the zoom. Default: 24. */
  gap?: number;
  /** Draw margin guide lines (dev aid). Default: false. */
  showMarginGuides?: boolean;
  /**
   * Style overrides applied to each page tile wrapper in paged mode.
   * Merged on top of defaults — use `boxShadow: "none"` to remove the shadow,
   * `border` to add an outline, `background` to change the page color, etc.
   * Ignored in pageless mode.
   */
  pageStyle?: Partial<CSSStyleDeclaration>;
  /**
   * Ctrl/Cmd + wheel, and a trackpad pinch (which browsers report as one),
   * zoom the document about the pointer instead of the browser zooming the
   * whole page. Default: true.
   */
  zoomGestures?: boolean;
}

export interface TileEntry {
  wrapper: HTMLDivElement;
  contentCanvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  /** Device pixels per page unit the tile was painted at, as `setupCanvas` returned it. */
  pixelsPerUnit: number;
  /** pageless: slice index; paged: pageIndex (0-based). */
  tileIndex: number;
  lastPaintedVersion: number;
  /** Mirrors editor.renderGeneration — forces repaint on asset loads (e.g. images). */
  lastRenderGeneration: number;
  assigned: boolean;
  /** Overlay blink guard */
  lastBlinkState: boolean;
  lastCursorTile: number;
  lastSelectionKey: string; // "head:from:to"
  /** Last seen PM state — detects plugin-state-only transactions (e.g. AI suggestions). */
  lastPmState: EditorState | null;
  /**
   * Last seen resize-drag ghost key ("handle:width:height" or "").
   * Lets the overlay repaint on every mousemove during a resize drag, even
   * though doc state / selection / plugin state don't change until mouseup.
   */
  lastPendingResizeKey: string;
  /**
   * Last seen anchored-object drag ghost key. Same purpose as
   * lastPendingResizeKey — keeps the ghost rect + caret marker in sync
   * with the cursor during mousemove without waiting for mouseup.
   */
  lastPendingAnchoredDragKey: string;
  /**
   * The content paint the overlay was last drawn over. Repainting content
   * resizes the overlay canvas, which clears it, so a newer content paint means
   * the overlay has to be drawn again even when nothing it shows has changed.
   */
  lastOverlayContentKey: string;
}

/** Helpers */

export function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node) {
    const { overflow, overflowY } = window.getComputedStyle(node);
    if (/auto|scroll/.test(overflow + overflowY)) return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * Binary search for fragments whose Y range overlaps [tileTop, tileBottom).
 * `fragments` must be sorted by ascending y.
 */
export function fragmentsInTile(
  fragments: LayoutFragment[],
  tileTop: number,
  tileBottom: number,
): LayoutFragment[] {
  let lo = 0,
    hi = fragments.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (fragments[mid]!.y + fragments[mid]!.height <= tileTop) lo = mid + 1;
    else hi = mid;
  }
  const result: LayoutFragment[] = [];
  for (let i = lo; i < fragments.length && fragments[i]!.y < tileBottom; i++) {
    result.push(fragments[i]!);
  }
  return result;
}

/**
 * Decide what to do with a single page click in page-local coords.
 * Header / footer bands route through `editor.emit("chromeClick", …)`;
 * body clicks deactivate any active surface.
 *
 * Returns `true` when the click was consumed (no further pointer handling
 * needed), `false` when PointerController should keep processing it.
 *
 * Module-scope so unit tests can drive the routing decision against a real
 * `Editor` without exposing a test-only method on `TileManager`.
 */
export function routePageClick(editor: Editor, point: PagePoint, clickCount: number): boolean {
  // The region is the point's own (`resolvePagePoint`), so click and hover
  // agree on it: band bounds, the margin-strip fallback before any
  // header/footer policy exists, and the gap between pages, which is no band.
  const { page, x, y, region } = point;

  if (region !== "header" && region !== "footer") {
    // Click anywhere but a band while a surface is active — deactivate first.
    if (editor.surfaces?.activeSurface) {
      editor.surfaces.activate(null);
    }
    return false;
  }

  // Surface already active — let chrome-band clicks fall through to
  // PointerController's normal logic so the surface's own routing handles
  // single/double/triple-click and drag selection.
  if (editor.surfaces?.activeSurface !== null) return false;

  // No surface active — emit chromeClick for activation (double-click).
  editor.emit("chromeClick", { page, x, y, band: region, clickCount });
  return true;
}

/** TileManager */

/**
 * TileManager — unified tile-based renderer for paged and pageless modes.
 *
 * Replaces `ViewManager` as the single rendering engine. Both modes use
 * a fixed pool of canvas tiles that are repositioned as the user scrolls.
 *
 * Paged mode:   tileHeight = pageHeight. One tile = one full page. O(1) lookup.
 * Pageless mode: tileHeight = 307px. Small recycled tiles. O(log N) lookup.
 *
 * Within this class the two modes differ in:
 *   - `docYToVisualY` — page-local y to scroll-space y
 *   - `paintContent` — paged calls renderPage(); pageless calls paintBlock() with translate
 * The inverse mapping, and where a pageless page ends, are `resolvePagePoint`
 * and `pageRegionAt` in layout/pagePoint.ts.
 */
export class TileManager {
  private readonly tilesContainer: HTMLDivElement;
  /** Whether anything has been on screen; gates only the first paint. */
  private hasPainted = false;
  private scrollParent: HTMLElement | null = null;
  private readonly pool: TileEntry[] = [];
  /** O(1) lookup: tileIndex → pool entry (set when assigned, deleted when released). */
  private readonly activeTiles = new Map<number, TileEntry>();
  private unsubscribe: (() => void) | null = null;
  private rafId: number | null = null;
  private readonly gap: number;
  private pagesInView: { first: number; last: number; pageCount: number; complete: boolean } | null = null;
  private readonly overscan: number;
  private readonly showMarginGuides: boolean;
  private readonly smallTileHeight: number;
  private readonly pageStyle: Partial<CSSStyleDeclaration>;
  private resizeObserver: ResizeObserver | null = null;
  private firstPaintDone = false;
  private unwatchDpr: (() => void) | null = null;
  private readonly pointer: PointerController;
  private readonly offZoom: () => void;
  /**
   * Where a gesture zooms about, in client coordinates — set only for the
   * length of its `setZoom`, which `handleZoom` runs inside. Null otherwise:
   * the view's top centre stays put.
   */
  private zoomAnchor: { x: number; y: number } | null = null;
  private readonly zoomGestures: boolean;
  /** Where Ctrl/Cmd + wheel is heard: the scrolling view, once found. */
  private wheelTarget: HTMLElement | null = null;
  /** The widest vertical scrollbar the scroll container has shown at its width, in CSS pixels — see `viewportSize`. */
  private scrollbarSeenAt = { width: -1, scrollbar: 0 };

  constructor(
    private readonly editor: Editor,
    private readonly container: HTMLElement,
    options: TileManagerOptions = {},
  ) {
    this.gap = options.gap ?? 24;
    this.overscan = options.overscan ?? 1;
    this.showMarginGuides = options.showMarginGuides ?? false;
    this.smallTileHeight = options.smallTileHeight ?? DEFAULT_SMALL_TILE_HEIGHT;
    this.pageStyle = options.pageStyle ?? {};
    this.zoomGestures = options.zoomGestures ?? true;

    // ── tiles container ──────────────────────────────────────────────────────
    this.tilesContainer = document.createElement("div");
    Object.assign(this.tilesContainer.style, {
      position: "relative",
      margin: "0 auto",
      touchAction: "manipulation",
    });
    container.appendChild(this.tilesContainer);
    container.setAttribute(VIEW_ATTRIBUTE, "");

    // ── tile pool ────────────────────────────────────────────────────────────
    // Pool starts with 1 tile and grows dynamically in update() to cover the
    // viewport. Wrappers are inserted once and never removed — only shown/hidden.
    this.ensurePoolSize(1);

    // ── pointer events ───────────────────────────────────────────────────────
    this.pointer = new PointerController({
      editor,
      tilesContainer: this.tilesContainer,
      pool: this.pool,
      slotHeight: () => this.slotHeight,
      tileHeight: () => this.tileHeight,
      isPageless: () => this.editor.isPageless,
      scheduleUpdate: () => this.scheduleUpdate(),
      onPageClick: (point, clickCount) => routePageClick(this.editor, point, clickCount),
    });
    this.pointer.attach();

    // ── page screen rect lookup ───────────────────────────────────────────────
    // Returns screen-space top-left of page N. Pure math — no sentinel DOM nodes.
    // Used by scrollCursorIntoView, getViewportRect, getNodeViewportRect.
    editor.setPageTopLookup((page) => {
      const tileRect = this.tilesContainer.getBoundingClientRect();
      const visualY = this.docYToVisualY(page, 0);
      return {
        screenLeft: tileRect.left,
        screenTop: tileRect.top + visualY * this.zoom,
      };
    });

    // Scroll container rect — popovers compare their anchor rect against this
    // to hide when the anchor scrolls above a top toolbar / below a bottom bar.
    editor.setScrollContainerLookup(
      () => this.scrollParent?.getBoundingClientRect() ?? null,
    );

    // ── zoom ─────────────────────────────────────────────────────────────────
    // A fit fills the scroll container's content box; a new factor re-places
    // and repaints every shown tile, keeping the reader's place.
    editor.setViewportSizeLookup(() => this.viewportSize());
    this.offZoom = editor.on("zoom", ({ zoom, previous }) => this.handleZoom(zoom, previous));

    // ── subscribe to editor ──────────────────────────────────────────────────
    this.unsubscribe = editor.subscribe(() => this.scheduleUpdate());

    // ── DPR change detection (browser zoom, display switch, pinch-to-zoom) ──
    this.unwatchDpr = watchDpr(() => {
      for (const tile of this.pool) this.forgetPaint(tile);
      this.scheduleUpdate();
    });

    this.scheduleUpdate();
  }

  /** Geometry helpers */

  /** Screen pixels per page unit. Every tile size below is in page units; the DOM gets them × zoom. */
  private get zoom(): number {
    return this.editor.zoom;
  }

  /**
   * The scroll container's content box — what a fit fills. Null before it is
   * found. Its width leaves out the widest scrollbar the container has shown
   * at its present width: a fit that grew whenever a classic scrollbar left
   * would make the page tall enough to bring it back, and refit forever.
   * Records that scrollbar as it measures.
   */
  private viewportSize(): { width: number; height: number } | null {
    const el = this.scrollParent;
    if (!el) return null;
    const style = window.getComputedStyle(el);
    const sum = (a: string, b: string) => (parseFloat(a) || 0) + (parseFloat(b) || 0);
    const inside = el.offsetWidth - sum(style.borderLeftWidth, style.borderRightWidth);
    // A new width — a resize, or the browser zooming its scrollbars' CSS size — starts afresh.
    if (el.offsetWidth !== this.scrollbarSeenAt.width) this.scrollbarSeenAt = { width: el.offsetWidth, scrollbar: 0 };
    const scrollbar = Math.max(this.scrollbarSeenAt.scrollbar, inside - el.clientWidth);
    this.scrollbarSeenAt.scrollbar = scrollbar;
    return {
      width: inside - scrollbar - sum(style.paddingLeft, style.paddingRight),
      height: el.clientHeight - sum(style.paddingTop, style.paddingBottom),
    };
  }

  private get tileHeight(): number {
    return this.editor.isPageless
      ? this.smallTileHeight
      : this.editor.pageConfig.pageHeight;
  }

  /**
   * Height of one "slot" — tile height plus the inter-page gap in paged mode.
   * In pageless mode there is no gap.
   */
  private get slotHeight(): number {
    return this.editor.isPageless
      ? this.tileHeight
      : this.tileHeight + this.gap;
  }

  private containerHeight(layout: DocumentLayout): number {
    if (this.editor.isPageless) return layout.totalContentHeight;
    const n = layout.pages.length;
    return n * this.tileHeight + Math.max(0, n - 1) * this.gap;
  }

  private totalTiles(layout: DocumentLayout): number {
    return this.editor.isPageless
      ? Math.ceil(layout.totalContentHeight / this.tileHeight)
      : layout.pages.length;
  }

  /**
   * Convert document-space page + docY to visual Y in the scroll container.
   * The inverse lives in `resolvePagePoint`, which pointer handling reads.
   */
  private docYToVisualY(page: number, docY: number): number {
    if (this.editor.isPageless) return docY;
    return (page - 1) * this.slotHeight + docY;
  }

  /** Scheduling */

  private scheduleUpdate(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.update();
    });
  }

  /** Core update loop */

  update(): void {
    const layout = this.editor.layout;
    const sh = this.slotHeight;

    /** First update: find + attach scroll parent */
    if (!this.scrollParent) {
      this.scrollParent = findScrollParent(this.container);
      if (this.scrollParent) {
        this.scrollParent.addEventListener("scroll", this.handleScroll, {
          passive: true,
        });
        this.resizeObserver = new ResizeObserver(() => {
          this.scheduleUpdate();
          // Anchored popovers need to reposition when the viewport resizes.
          this.editor.emit("viewport", undefined);
          // A fit follows the view.
          this.editor.refitZoom();
        });
        this.resizeObserver.observe(this.scrollParent);
        this.editor.refitZoom();
      }
    }
    // The whole scrolling view hears Ctrl/Cmd + wheel, so the gutter beside
    // the page zooms it too — once that view is found; the editor until then.
    const wheelTarget = this.scrollParent ?? this.container;
    if (this.zoomGestures && this.wheelTarget !== wheelTarget) {
      this.wheelTarget?.removeEventListener("wheel", this.handleWheel);
      this.wheelTarget = wheelTarget;
      wheelTarget.addEventListener("wheel", this.handleWheel, { passive: false });
    }

    const scrollEl = this.scrollParent;
    // In page units, so the tile math below needs no zoom.
    const scrollTop = (scrollEl ? scrollEl.scrollTop : 0) / this.zoom;
    const viewportH = (scrollEl ? scrollEl.clientHeight : window.innerHeight) / this.zoom;

    /** ── Container sizing ────────────────────────────────────────────────── */
    this.sizeContainer(layout);
    // A document can change its page: shown tiles move to the new slots.
    if (this.placedTileHeight !== this.tileHeight) {
      this.placedTileHeight = this.tileHeight;
      for (const tile of this.activeTiles.values()) this.placeTile(tile);
    }

    // Sized and observed above, but nothing painted while the editor has
    // nothing honest to show. Only ever the first paint: once something has
    // been on screen, scroll and resize must keep working even while it is
    // unready, or the view freezes under the user.
    if (!this.hasPainted && this.editor.loadingState === "syncing") return;
    this.hasPainted = true;
    this.reportPagesInView(layout, scrollTop, viewportH);

    /** Compute visible tile range */
    const total = this.totalTiles(layout);
    const firstVisible = Math.max(
      0,
      Math.floor(scrollTop / sh) - this.overscan,
    );
    const lastVisible = Math.min(
      total - 1,
      Math.ceil((scrollTop + viewportH) / sh) + this.overscan,
    );

    /** Grow pool to cover the visible range (pre-allocate on first layout to avoid mid-scroll DOM insertions) */
    const needed = Math.max(
      lastVisible - firstVisible + 1,
      this.pool.length === 1
        ? Math.ceil(viewportH / sh) + 2 * this.overscan
        : 0,
    );
    this.ensurePoolSize(needed);

    /** Release out-of-range tiles (hide, don't remove) */
    for (const tile of this.pool) {
      if (
        tile.assigned &&
        (tile.tileIndex < firstVisible || tile.tileIndex > lastVisible)
      ) {
        this.releaseTile(tile);
      }
    }

    /** Assign pool entries to visible indices */
    for (let idx = firstVisible; idx <= lastVisible; idx++) {
      // O(1) lookup — already assigned?
      let tile = this.activeTiles.get(idx);

      if (!tile) {
        tile = this.pool.find((t) => !t.assigned);
        if (!tile) {
          console.warn(
            `[TileManager] Pool exhausted at idx=${idx} (pool size=${this.pool.length})`,
          );
          continue;
        }

        tile.assigned = true;
        tile.tileIndex = idx;
        this.forgetPaint(tile);
        tile.lastBlinkState = false;
        tile.lastCursorTile = -1;
        tile.lastSelectionKey = "";
        tile.lastPmState = null;
        tile.lastPendingResizeKey = "";
        tile.lastPendingAnchoredDragKey = "";
        this.placeTile(tile);
        tile.wrapper.style.display = "block";
        this.activeTiles.set(idx, tile);
      }

      // Content stamps the tile with this version; the overlay then reads that
      // stamp to check the charmap describes the pixels it is drawing over.
      this.paintContent(tile, layout, layout.version);
      this.paintOverlay(tile, layout);
    }
  }

  /**
   * Pages the viewport overlaps, without overscan, announced when the range
   * changes. Only this class knows the scroll position, so reading telemetry
   * starts here. Pageless has no pages and reports nothing.
   */
  private reportPagesInView(layout: DocumentLayout, scrollTop: number, viewportH: number): void {
    if (this.editor.isPageless || layout.pages.length === 0 || viewportH <= 0) return;
    const sh = this.slotHeight;
    // The pages start below whatever the scroll container shows above them —
    // its padding, a toolbar — so the viewport is measured from there. That
    // offset is screen pixels; `scrollTop` is page units.
    const top = scrollTop - this.offsetInScrollParent() / this.zoom;
    const first = Math.max(1, Math.floor((top - this.tileHeight) / sh) + 2);
    const last = Math.min(layout.pages.length, Math.ceil((top + viewportH) / sh));
    const pageCount = layout.pages.length;
    const complete = !layout.isPartial;
    const previous = this.pagesInView;
    if (
      previous?.first === first &&
      previous.last === last &&
      previous.pageCount === pageCount &&
      previous.complete === complete
    ) {
      return;
    }
    this.pagesInView = { first, last, pageCount, complete };
    this.editor.emit("pagesInView", this.pagesInView);
  }

  /** How far below the top of the scroll container's content the pages begin, in screen pixels. */
  private offsetInScrollParent(): number {
    const parent = this.scrollParent;
    if (!parent) return 0;
    return (
      this.container.getBoundingClientRect().top -
      parent.getBoundingClientRect().top -
      parent.clientTop +
      parent.scrollTop
    );
  }

  /** The page height shown tiles were last placed for. */
  private placedTileHeight = 0;

  /** Puts the tile's wrapper over its slot, at the zoom. */
  private placeTile(tile: TileEntry): void {
    tile.wrapper.style.top = `${tile.tileIndex * this.slotHeight * this.zoom}px`;
    tile.wrapper.style.height = `${this.tileHeight * this.zoom}px`;
  }

  private releaseTile(tile: TileEntry): void {
    this.activeTiles.delete(tile.tileIndex);
    tile.assigned = false;
    tile.wrapper.style.display = "none";
  }

  /** Makes the next update paint the tile's content and overlay again, whatever changed. */
  private forgetPaint(tile: TileEntry): void {
    tile.lastPaintedVersion = -1;
    tile.lastRenderGeneration = -1;
    tile.lastOverlayContentKey = "";
  }

  /** The tiles container at the zoom: the whole column of pages, scaled as one. */
  private sizeContainer(layout: DocumentLayout): void {
    this.tilesContainer.style.height = `${this.containerHeight(layout) * this.zoom}px`;
    this.tilesContainer.style.width = `${layout.pageConfig.pageWidth * this.zoom}px`;
  }

  /** Content painting */

  private paintContent(
    tile: TileEntry,
    layout: DocumentLayout,
    version: number,
  ): void {
    const renderGen = this.editor.renderGeneration;
    if (
      tile.lastPaintedVersion === version &&
      tile.lastRenderGeneration === renderGen
    )
      return;

    const pageNumber = tile.tileIndex + 1; // 1-based
    this.editor.ensurePagePopulated(pageNumber);

    if (!this.firstPaintDone) {
      performance.mark("scrivr:first-paint-start");
    }

    // A paint that abandoned itself must not be recorded as done. The paged
    // path admits a candidate before it touches either canvas and rejects a
    // stale one outright, and a tile stamped with a version it never drew
    // would sit on stale pixels until something else happened to move it —
    // the reader looking at content the document no longer holds.
    let painted: boolean;
    if (this.editor.isPageless) {
      painted = this.paintContentPageless(tile, layout);
    } else {
      this.applyPagedWrapperTheme(tile);
      painted = this.paintContentPaged(tile, layout, pageNumber);
    }

    if (!painted) return;

    tile.lastPaintedVersion = version;
    tile.lastRenderGeneration = renderGen;

    if (!this.firstPaintDone) {
      performance.mark("scrivr:first-paint-end");
      performance.measure(
        "scrivr:first-paint (tile manager)",
        "scrivr:first-paint-start",
        "scrivr:first-paint-end",
      );
      this.firstPaintDone = true;
    }
  }

  /**
   * Apply theme-driven wrapper styles (shadow + background) to a paged-mode
   * tile. User-provided `pageStyle` overrides win — `pageStyle.boxShadow` /
   * `pageStyle.background` short-circuit the theme tokens. Re-runs on every
   * paint so setTheme() flows through to wrappers without a remount.
   */
  private applyPagedWrapperTheme(tile: TileEntry): void {
    const theme = this.editor.getResolvedTheme();
    const wrapper = tile.wrapper;
    if (this.pageStyle.boxShadow === undefined) {
      wrapper.style.boxShadow = theme.pageShadow;
    }
    if (this.pageStyle.background === undefined) {
      wrapper.style.background = theme.pageBg;
    }
  }

  /** Returns whether the page was actually painted — see `paintContent`. */
  private paintContentPaged(
    tile: TileEntry,
    layout: DocumentLayout,
    _pageNumber: number,
  ): boolean {
    const { pageConfig } = layout;
    const page = layout.pages[tile.tileIndex];
    if (!page) return false;

    // Admission happens before setupCanvas: assigning either canvas dimension
    // clears the visible backing bitmap, even if the assigned value is unchanged.
    // Canvas painting below is synchronous, so once this candidate is admitted
    // no other layout can become current until the complete frame has landed.
    if (layout.version !== this.editor.layout.version) return false;

    const { ctx, dpr } = setupCanvas(tile.contentCanvas, {
      width: pageConfig.pageWidth,
      height: pageConfig.pageHeight,
      scale: this.zoom,
    });
    tile.pixelsPerUnit = dpr;

    // Size overlay canvas only after the content candidate is admitted, so a
    // rejected frame preserves both visible layers.
    this.sizeOverlay(tile, pageConfig.pageWidth, pageConfig.pageHeight);

    return renderPage({
      ctx,
      page,
      pageConfig,
      renderVersion: layout.version,
      currentVersion: () => this.editor.layout.version,
      dpr,
      measurer: this.editor.measurer,
      map: this.editor.charMap,
      markDecorators: this.editor.markDecorators,
      fontModifiers: this.editor.fontModifiers,
      showMarginGuides: this.showMarginGuides,
      ...(layout.fontResolutions ? { fontResolutions: layout.fontResolutions } : {}),
      ...(this.editor.fontResolver ? { fontResolver: this.editor.fontResolver } : {}),
      theme: this.editor.getResolvedTheme(),
      ...(this.editor.blockRegistry
        ? { blockRegistry: this.editor.blockRegistry }
        : {}),
      ...(this.editor.inlineRegistry
        ? { inlineRegistry: this.editor.inlineRegistry }
        : {}),
      ...(layout.anchoredObjects ? { anchoredObjects: layout.anchoredObjects } : {}),
      ...(this.editor.pageChromeContributions?.length
        ? { pageChromeContributions: this.editor.pageChromeContributions }
        : {}),
      ...(layout.chromePayloads
        ? { chromePayloads: layout.chromePayloads }
        : {}),
      ...(layout.metrics?.[tile.tileIndex]
        ? { pageMetrics: layout.metrics[tile.tileIndex] }
        : {}),
      totalPages: layout.pages.length,
    });
  }

  /** Returns whether the tile was painted — see `paintContent`. */
  private paintContentPageless(tile: TileEntry, layout: DocumentLayout): boolean {
    // Match the paged admission contract: reject before assigning either
    // canvas dimension, because even a same-value assignment clears the
    // visible backing bitmap. The synchronous paint below can then complete
    // without a newer layout interleaving midway through it.
    if (layout.version !== this.editor.layout.version) return false;

    const { pageConfig } = layout;
    const tileTop = tile.tileIndex * this.tileHeight;
    const tileBottom = tileTop + this.tileHeight;
    const fragments = layout.fragments
      ? fragmentsInTile(layout.fragments, tileTop, tileBottom)
      : [];

    const w = pageConfig.pageWidth;
    const h = this.tileHeight;
    const { ctx, dpr } = setupCanvas(tile.contentCanvas, { width: w, height: h, scale: this.zoom });
    tile.pixelsPerUnit = dpr;
    this.sizeOverlay(tile, w, h);

    const theme = this.editor.getResolvedTheme();
    clearCanvas(ctx, w, h, dpr, theme.pageBg);
    // Translate so the tile's slice of the column's page-unit y lands at its top.
    ctx.save();
    ctx.translate(0, -tileTop);

    // Ensure charmap is populated once per tile, not per fragment.
    // (In pageless mode all content lives on page 1.)
    this.editor.ensurePagePopulated(1);

    let lineIndexOffset = 0;
    for (const frag of fragments) {
      lineIndexOffset = paintBlock(
        frag.block,
        {
          ctx,
          pageNumber: 1,
          lineIndexOffset,
          dpr,
          measurer: this.editor.measurer,
          theme,
          ...(this.editor.blockRegistry
            ? { blockRegistry: this.editor.blockRegistry }
            : {}),
          ...(this.editor.markDecorators
            ? { markDecorators: this.editor.markDecorators }
            : {}),
          ...(this.editor.inlineRegistry
            ? { inlineRegistry: this.editor.inlineRegistry }
            : {}),
          ...(layout.fontResolutions ? { fontResolutions: layout.fontResolutions } : {}),
        },
        this.editor.charMap,
      );
    }

    ctx.restore();
    return true;
  }

  /** The overlay canvas over a `width` × `height` page-unit tile, at the tile's pixel ratio. */
  private sizeOverlay(tile: TileEntry, width: number, height: number): void {
    tile.overlayCanvas.width = Math.round(width * tile.pixelsPerUnit);
    tile.overlayCanvas.height = Math.round(height * tile.pixelsPerUnit);
    tile.overlayCanvas.style.width = `${width * this.zoom}px`;
    tile.overlayCanvas.style.height = `${height * this.zoom}px`;
  }

  // ── Overlay painting ───────────────────────────────────────────────────────

  private paintOverlay(tile: TileEntry, layout: DocumentLayout): void {
    // Carets and selection rectangles are geometry read from the charmap, and
    // they only mean anything over the pixels they were computed for. When a
    // content paint bails, this tile keeps older pixels while the charmap has
    // already moved to the new layout — drawing from it puts the caret where
    // the text used to be. Skip, and let the paint that does land draw it.
    //
    // A surface owns its own charmap, populated by its paint hook with no
    // layout version behind it, so there is no generation to agree on.
    // `!= null` on purpose: no registry means no surface is active, and
    // reading that as "active" would switch this guard off entirely.
    const surfaceActive = this.editor.surfaces?.activeSurface != null;
    if (
      !surfaceActive &&
      this.editor.charMap.generation !== tile.lastPaintedVersion
    )
      return;

    const { pageConfig } = layout;
    const tileTop = tile.tileIndex * this.tileHeight;
    const cursorPage = this.editor.cursorPage;
    const isPageless = this.editor.isPageless;
    const cursorTile = isPageless
      ? Math.floor(
          this.docYToVisualY(cursorPage, this.cursorDocY()) / this.tileHeight,
        )
      : cursorPage - 1;

    // Key on the descriptor, not raw offsets: a cell-range selection collapses
    // its primary text range, so caret offsets alone miss a growing/shrinking
    // rectangle. Kind + cell bounds + count capture every change that repaints.
    const descriptor = this.editor.getSelectionDescriptor();
    const selKey = isCellDescriptor(descriptor)
      ? `cell:${descriptor.rows.from},${descriptor.rows.to},` +
        `${descriptor.columns.from},${descriptor.columns.to}:${descriptor.selectedCellCount}`
      : `${descriptor.kind}:${descriptor.head}:${descriptor.from}:${descriptor.to}`;
    // A document nobody here may type into shows no caret; selecting still works.
    const blinkOn =
      this.editor.isFocused && !this.editor.readOnly && this.editor.cursorManager.isVisible;

    // ── Blink gate ────────────────────────────────────────────────────────
    const pmState = this.editor.getState();
    const pending = this.pointer.pendingResize;
    const pendingKey = pending
      ? `${pending.handle}:${pending.width}:${pending.height}`
      : "";
    const pendingAnchored = this.pointer.pendingAnchoredDrag;
    const pendingAnchoredKey = pendingAnchored
      ? `${pendingAnchored.ghostPage}:${pendingAnchored.ghostX}:${pendingAnchored.ghostY}` +
        `:${pendingAnchored.caret?.page ?? "-"}:${pendingAnchored.caret?.x ?? "-"}:${pendingAnchored.caret?.y ?? "-"}` +
        `:${pendingAnchored.disabled ? "1" : "0"}`
      : "";
    const blinkDirty =
      tile.tileIndex === cursorTile && tile.lastBlinkState !== blinkOn;
    const moveDirty =
      tile.lastCursorTile !== cursorTile || tile.lastSelectionKey !== selKey;
    // Also repaint when PM plugin state changes (e.g. AI suggestion shown/hidden)
    // without a cursor or selection movement.
    const pluginStateDirty = tile.lastPmState !== pmState;
    // And on every resize-drag mousemove: doc/selection/plugin state don't
    // change until mouseup, so without this the ghost handles would freeze
    // at their starting size and the image would "snap" on release.
    const pendingResizeDirty = tile.lastPendingResizeKey !== pendingKey;
    // Same idea for anchored-object drag — the ghost rect and caret marker
    // need to track the cursor in real time.
    const pendingAnchoredDragDirty = tile.lastPendingAnchoredDragKey !== pendingAnchoredKey;
    // When a surface is active, always repaint the overlay so the cursor
    // blinks correctly and selection updates are visible. The header cursor
    // is drawn by an overlay handler that needs blink-tick repaints.
    const surfaceStateDirty = surfaceActive;
    const contentKey = `${tile.lastPaintedVersion}:${tile.lastRenderGeneration}`;
    const contentDirty = tile.lastOverlayContentKey !== contentKey;
    if (
      !contentDirty &&
      !blinkDirty &&
      !moveDirty &&
      !pluginStateDirty &&
      !pendingResizeDirty &&
      !pendingAnchoredDragDirty &&
      !surfaceStateDirty
    )
      return;

    tile.lastBlinkState = blinkOn;
    tile.lastCursorTile = cursorTile;
    tile.lastSelectionKey = selKey;
    tile.lastPmState = pmState;
    tile.lastPendingResizeKey = pendingKey;
    tile.lastPendingAnchoredDragKey = pendingAnchoredKey;
    tile.lastOverlayContentKey = contentKey;

    const w = pageConfig.pageWidth;
    const h = this.tileHeight;
    const dpr = tile.pixelsPerUnit;

    const overlayCtx = tile.overlayCanvas.getContext("2d")!;
    clearOverlay(overlayCtx, w, h, dpr, this.zoom);
    // Pageless: translate so the tile's slice of the column lands at its top.
    if (isPageless) {
      overlayCtx.save();
      overlayCtx.translate(0, -tileTop);
    }

    const selState =
      this.editor.surfaces?.activeSurface?.state ?? this.editor.getState();
    const pmSel = selState.selection;
    const pageNum = isPageless ? 1 : tile.tileIndex + 1;

    // ── Selection chrome ──────────────────────────────────────────────────
    // A SelectionBehavior turns the active selection into paint primitives; the
    // renderer stays blind to whether it is text, an image, a table, or a
    // custom node. During a drag the cursor may be on another page whose glyphs
    // aren't in the charMap yet — populate this page first.
    if (!pmSel.empty) this.editor.ensurePagePopulated(pageNum);

    const overlayTheme = this.editor.getResolvedTheme();
    const primitives = this.editor.selectionRegistry.resolve(pmSel).geometry(pmSel, {
      state: selState,
      layout,
      charMap: this.editor.charMap,
      page: pageNum,
      nodeRectAt: (pos) => this.editor.getNodeRect(pos),
    });

    // The caret blinks and lives on one tile; a resize ghost (below) replaces
    // the selection's static handles. Both are decided here, not by the behavior.
    const caretVisible = blinkOn && tile.tileIndex === cursorTile && !surfaceActive;
    const resizing = pending !== null;
    const toPaint = primitives.filter((p) => {
      if (p.type === "caret") return caretVisible;
      if (p.type === "handles" && resizing) return false;
      return true;
    });
    paintSelectionPrimitives(overlayCtx, toPaint, overlayTheme);

    // ── Resize ghost (transient pointer state, not selection-driven) ───────
    // Ghost handles at the pending size, pinned to the edge opposite the dragged
    // handle, in place of the static handles above. Without computeGhostRect the
    // ghost would grow from the rect's top-left, so dragging a left/top handle
    // would visually grow the box the wrong way until mouseup committed.
    // `pending` is only set once a resize handle was grabbed (any node whose
    // behavior declares `resize`), so the selection is that resizable node.
    if (pending && pmSel instanceof NodeSelection) {
      const objRect = this.editor.getNodeRect(pmSel.from);
      if (objRect && objRect.page === pageNum) {
        const g = computeGhostRect(
          pending.handle,
          objRect.x,
          objRect.y,
          objRect.width,
          objRect.height,
          pending.width,
          pending.height,
        );
        renderHandles(overlayCtx, g.x, g.y, g.width, g.height, overlayTheme.resizeHandle);
      }
    }

    // ── Anchored-object drag overlay (ghost + caret) ─────────────────────
    // Drawn between handles and extension overlays so it sits above content
    // but below extension-rendered chrome (e.g. AI carets, bubble menus).
    if (pendingAnchored) {
      // Source-page outline: a faint dashed rect where the image lives
      // structurally — gives the user a visual anchor while they drag.
      if (pendingAnchored.sourcePage === pageNum) {
        renderAnchoredDragSource(
          overlayCtx,
          pendingAnchored.sourceX,
          pendingAnchored.sourceY,
          pendingAnchored.width,
          pendingAnchored.height,
        );
      }
      // Ghost on the destination page: translucent rect tracking the cursor.
      if (pendingAnchored.ghostPage === pageNum) {
        renderAnchoredDragGhost(
          overlayCtx,
          pendingAnchored.ghostX,
          pendingAnchored.ghostY,
          pendingAnchored.width,
          pendingAnchored.height,
          { disabled: pendingAnchored.disabled },
        );
      }
      // Insertion caret on whichever page resolved the target docPos.
      if (pendingAnchored.caret && pendingAnchored.caret.page === pageNum) {
        renderAnchoredDragCaret(overlayCtx, pendingAnchored.caret);
      }
    }

    // ── Extension overlay handlers ────────────────────────────────────────
    this.editor.runOverlayHandlers(overlayCtx, pageNum, pageConfig);

    if (isPageless) overlayCtx.restore();
  }

  /** Returns the document-space Y of the cursor (for pageless tile index computation). */
  private cursorDocY(): number {
    const coords = this.editor.charMap.coordsAtPos(
      this.editor.getState().selection.head,
    );
    return coords?.y ?? 0;
  }

  // ── Tile pool ─────────────────────────────────────────────────────────────

  /**
   * Grows the pool to at least `needed` entries. New tiles are appended to
   * tilesContainer with `display:none` — same as the initial pool entries.
   */
  private ensurePoolSize(needed: number): void {
    for (let i = this.pool.length; i < needed; i++) {
      const entry = this.createTileEntry();
      this.tilesContainer.appendChild(entry.wrapper);
      this.pool.push(entry);
    }
  }

  private createTileEntry(): TileEntry {
    const wrapper = document.createElement("div");
    Object.assign(wrapper.style, {
      boxSizing: "content-box",
      position: "absolute",
      left: "0",
      width: "100%", // tilesContainer carries pageWidth; 100% fills it
      display: "none", // hidden until assigned by update()
      cursor: "text",
      userSelect: "none",
      // Paged-mode boxShadow + background are theme-driven and applied per
      // paint in applyPagedWrapperTheme. Only the user's pageStyle overrides
      // are baked in at construction so they survive every paint cycle.
      ...(!this.editor.isPageless ? this.pageStyle : {}),
    });

    const contentCanvas = document.createElement("canvas");
    Object.assign(contentCanvas.style, {
      display: "block",
      position: "absolute",
      top: "0",
      left: "0",
    });

    const overlayCanvas = document.createElement("canvas");
    Object.assign(overlayCanvas.style, {
      display: "block",
      position: "absolute",
      top: "0",
      left: "0",
      pointerEvents: "none",
    });

    wrapper.appendChild(contentCanvas);
    wrapper.appendChild(overlayCanvas);

    return {
      wrapper,
      contentCanvas,
      overlayCanvas,
      pixelsPerUnit: 1,
      tileIndex: -1,
      lastPaintedVersion: -1,
      lastRenderGeneration: -1,
      assigned: false,
      lastBlinkState: false,
      lastCursorTile: -1,
      lastSelectionKey: "",
      lastPmState: null,
      lastPendingResizeKey: "",
      lastPendingAnchoredDragKey: "",
      lastOverlayContentKey: "",
    };
  }

  /** Zoom */

  /**
   * Ctrl/Cmd + wheel zooms the document about the pointer. A notch of a mouse
   * wheel steps about 20%; a trackpad pinch's small deltas zoom smoothly.
   */
  private handleWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    if (!this.isUnderPointer(e)) return;
    e.preventDefault();
    // A sideways swipe asks for no zoom; setting one would end a fit.
    if (e.deltaY === 0) return;
    const pixels = e.deltaY * (WHEEL_PIXELS_PER_UNIT[e.deltaMode] ?? 1);
    const delta = Math.max(-10, Math.min(10, pixels));
    this.zoomAnchor = { x: e.clientX, y: e.clientY };
    try {
      this.editor.setZoom(this.zoom * Math.exp(-delta * 0.02));
    } finally {
      // A host's throwing "zoom" listener must not leave a later zoom anchored here.
      this.zoomAnchor = null;
    }
  };

  /**
   * Whether a wheel event is this editor's: over it, or over the gutter of a
   * scrolling view it has to itself. With two editors in one view the gutter
   * belongs to neither, and the browser keeps the gesture.
   */
  private isUnderPointer(e: WheelEvent): boolean {
    const over = e.target instanceof Element ? e.target.closest(`[${VIEW_ATTRIBUTE}]`) : null;
    if (over) return over === this.container;
    return this.wheelTarget?.querySelectorAll(`[${VIEW_ATTRIBUTE}]`).length === 1;
  }

  /**
   * Re-place every shown tile at the new factor, and scroll so the point of
   * the document under the anchor — the pointer for a gesture, the top centre
   * of the view otherwise — stays where it was on screen.
   */
  private handleZoom(zoom: number, previous: number): void {
    // A new request at the same factor: nothing on screen changes.
    if (zoom === previous) return;
    const scrollEl = this.scrollParent;
    const before = this.tilesContainer.getBoundingClientRect();
    const view = scrollEl?.getBoundingClientRect();
    const anchor = this.zoomAnchor ?? { x: (view?.left ?? 0) + (scrollEl?.clientWidth ?? 0) / 2, y: view?.top ?? 0 };
    const page = { x: (anchor.x - before.left) / previous, y: (anchor.y - before.top) / previous };

    this.sizeContainer(this.editor.layout);
    if (scrollEl) {
      const after = this.tilesContainer.getBoundingClientRect();
      scrollEl.scrollLeft += after.left + page.x * zoom - anchor.x;
      scrollEl.scrollTop += after.top + page.y * zoom - anchor.y;
    }

    // Every shown tile's place, size and pixels change. Move and repaint them
    // now, not on the next frame: a resize refits before the browser paints,
    // and a tile hidden until then would leave the view blank for a frame.
    for (const tile of this.activeTiles.values()) {
      this.forgetPaint(tile);
      this.placeTile(tile);
    }
    this.update();
  }

  /** Scroll */

  private handleScroll = (): void => {
    this.scheduleUpdate();
    // Notify anchored popovers (link, image menu, bubble menu, slash menu,
    // track-changes, AI suggestion …) that their viewport-space anchor moved.
    // The doc/selection haven't changed — we intentionally don't call the
    // generic subscribers here because TileManager itself subscribes to them,
    // which would create a scheduleUpdate loop.
    this.editor.emit("viewport", undefined);
  };

  /** Destroy */

  destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.unsubscribe?.();
    this.unwatchDpr?.();
    this.offZoom();
    this.wheelTarget?.removeEventListener("wheel", this.handleWheel);
    this.scrollParent?.removeEventListener("scroll", this.handleScroll);
    this.resizeObserver?.disconnect();
    this.pointer.detach();
    this.activeTiles.clear();
    this.tilesContainer.remove();
    this.container.removeAttribute(VIEW_ATTRIBUTE);
    this.editor.setPageTopLookup(null);
    this.editor.setScrollContainerLookup(null);
    this.editor.setViewportSizeLookup(null);
  }
}
