/**
 * HeaderFooter extension — adds configurable headers and footers to Scrivr.
 *
 * Registers:
 *   - doc attr "headerFooter" (HeaderFooterPolicy | null)
 *   - Inline atom nodes: pageNumber, totalPages, date
 *   - Page chrome contribution (measure + render)
 *   - Commands: setHeaderFooter, updateHeaderFooter, removeHeaderFooter
 *
 * Feature flag is extension presence — when absent, zero overhead.
 */

import { Extension, renderCursor, shownPageNumber } from "@scrivr/core";
import type { IEditor, EditorSurface } from "@scrivr/core";
import { TextSelection, type Node } from "@scrivr/core/pm";
import type { HeaderFooterPolicy, HeaderFooterDefinition, SlotContext } from "./types";
import { slotKeyFor } from "./resolveSlot";
import { getHeaderFooterPolicy } from "./getPolicy";
import { resolveChrome, isResolvedHeaderFooter } from "./resolveChrome";
import type { ResolvedHeaderFooter } from "./resolveChrome";
import { drawPageChrome } from "./drawPageChrome";
import { pageNumberNode, totalPagesNode, dateNode } from "./tokens";
import {
  renderHeaderFooterPdf,
  renderPageNumberPdf,
  renderTotalPagesPdf,
  renderDatePdf,
} from "./pdfExport";
import { headerFooterDocxHandlers } from "./docxExport";
import { headerFooterDocxImportHandlers } from "./docxImport";
import { pageNumberStrategy, totalPagesStrategy, dateStrategy } from "./tokenStrategies";
import { HeaderFooterSurfaceCache } from "./surfaces";
import type { SlotKey } from "./surfaces";
import { ensurePolicy } from "./HeaderFooterController";

/**
 * Cached active surface info — set by onUpdate/onSurfaceChange, read by
 * measure() so live header/footer edits affect chrome height without being
 * committed on every keystroke.
 */
type LiveSurface = { slotKey: SlotKey; surface: EditorSurface };

function createEmptySlot(): HeaderFooterDefinition {
  return {
    content: { type: "doc", content: [{ type: "paragraph" }] },
  };
}

function updateLiveSurfaceCache(editor: IEditor): void {
  const entry = editorEntries.get(editor);
  if (!entry) return;

  const surface = editor.surfaces.activeSurface;
  if (surface && surface.owner === "headerFooter") {
    const slotKey = HeaderFooterSurfaceCache.slotKeyFromId(surface.id);
    entry.liveSurface = slotKey ? { slotKey, surface } : null;
    return;
  }

  entry.liveSurface = null;
}

function liveSurfaceForDoc(doc: unknown): LiveSurface | null {
  for (const entry of editorEntries.values()) {
    if (entry.editor.getState().doc === doc) return entry.liveSurface;
  }
  return null;
}

/**
 * If a header/footer surface is active, replace its slot's content in the
 * policy with the live surface doc. This makes measure() compute the correct
 * height as the user types — the band grows instead of clipping.
 *
 * Ribbon-height gap reservation lives in `resolveChrome.measureSlot` so the
 * body sits at the same position whether or not a surface is active —
 * activating the band no longer pushes content down.
 */
function policyWithLiveSurface(policy: HeaderFooterPolicy, doc: unknown): HeaderFooterPolicy {
  const liveSurface = liveSurfaceForDoc(doc);
  if (!liveSurface) return policy;

  const currentSlot = policy[liveSurface.slotKey];
  if (!currentSlot) return policy;

  return {
    ...policy,
    [liveSurface.slotKey]: {
      ...currentSlot,
      content: liveSurface.surface.state.doc.toJSON(),
    },
  };
}

function slotBand(slotKey: SlotKey): "header" | "footer" {
  return slotKey.includes("Header") ? "header" : "footer";
}

/** Physical page `page` of `doc`, with the number it shows. */
function slotContextOf(doc: Node, page: number): SlotContext {
  return { pageNumber: page, shownPageNumber: shownPageNumber(doc, page) };
}

function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function surfaceContent(surface: EditorSurface): HeaderFooterDefinition["content"] {
  return surface.toDocJSON() as unknown as HeaderFooterDefinition["content"];
}

function syncSurfaceContent(
  surface: EditorSurface,
  content: HeaderFooterDefinition["content"],
): void {
  if (sameContent(surface.toDocJSON(), content)) return;

  const nextDoc = surface.schema.nodeFromJSON(content);
  let tr = surface.state.tr.replaceWith(0, surface.state.doc.content.size, nextDoc.content);
  const head = Math.min(surface.state.selection.head, tr.doc.content.size);
  tr = tr
    .setSelection(TextSelection.near(tr.doc.resolve(head)))
    .setMeta("addToHistory", false);
  surface.dispatch(tr);
  surface.markClean();
}

function updateHeaderFooterPolicy(
  editor: IEditor,
  updater: (policy: HeaderFooterPolicy) => HeaderFooterPolicy | null,
): boolean {
  const state = editor.getState();
  const policy = getHeaderFooterPolicy(state.doc);
  if (!policy) return false;

  const nextPolicy = updater(policy);
  if (!nextPolicy) return false;

  editor.applyTransaction(state.tr.setDocAttribute("headerFooter", nextPolicy));
  return true;
}

export interface HeaderFooterOptions {
  /**
   * @deprecated Ignored. Layout reserves no room for the editing ribbon: as
   * in Word, the body follows a band's content, and the ribbon is drawn over
   * the page beside it. A slot that wants a gap sets its own `margin`.
   */
  activeEditingGap: number;
}

/** @deprecated `HeaderFooterOptions.activeEditingGap` is ignored. */
export const DEFAULT_ACTIVE_EDITING_GAP = 28;

/** @deprecated It checks only `activeEditingGap`, which is ignored. */
export function isHeaderFooterOptions(
  value: unknown,
): value is HeaderFooterOptions {
  if (typeof value !== "object" || value === null) return false;
  return typeof (value as { activeEditingGap?: unknown }).activeEditingGap === "number";
}

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    headerFooter: {
      /** Set the full header/footer policy. */
      setHeaderFooter: (policy: HeaderFooterPolicy) => ReturnType;
      /** Merge a partial update into the current policy. No-op if no policy is set. */
      updateHeaderFooter: (partial: Partial<HeaderFooterPolicy>) => ReturnType;
      /** Remove the header/footer policy entirely. */
      removeHeaderFooter: () => ReturnType;
      /** Insert a page number token at the cursor. Only works in an active surface. */
      insertPageNumber: () => ReturnType;
      /** Insert a total pages token at the cursor. Only works in an active surface. */
      insertTotalPages: () => ReturnType;
      /** Insert a date token at the cursor. Only works in an active surface. */
      insertDate: () => ReturnType;
    };
  }

  interface NodeAttributes {
    doc: { headerFooter: HeaderFooterPolicy | null };
  }
}

/**
 * Position the cursor in a surface near the given click coordinates.
 * Polls rAF until the charMap is populated by the paint cycle (max 10 frames).
 */
function placeCursorAfterPaint(
  surface: EditorSurface,
  x: number,
  y: number,
  page: number,
): void {
  let attempts = 0;
  const fallback = () => {
    const pos = Math.min(1, surface.state.doc.content.size);
    const $pos = surface.state.doc.resolve(pos);
    surface.dispatch(surface.state.tr.setSelection(TextSelection.near($pos)));
  };

  const poll = () => {
    const pos = surface.charMap.posAtCoords(x, y, page);
    if (pos > 0) {
      const clamped = Math.min(pos, surface.state.doc.content.size);
      const $pos = surface.state.doc.resolve(clamped);
      surface.dispatch(surface.state.tr.setSelection(TextSelection.near($pos)));
      return;
    }

    if (attempts++ < 10) {
      requestAnimationFrame(poll);
      return;
    }

    fallback();
  };
  requestAnimationFrame(poll);
}

/** Per-editor state. Uses a Map (not WeakMap) because onCommit needs iteration. */
interface EditorEntry {
  editor: IEditor;
  cache: HeaderFooterSurfaceCache;
  /** The page where the header/footer is being edited. Only this page shows the live surface. */
  activePage: number;
  liveSurface: LiveSurface | null;
}
const editorEntries = new Map<IEditor, EditorEntry>();


export const HeaderFooter = Extension.create<HeaderFooterOptions>({
  name: "headerFooter",

  defaultOptions: {
    activeEditingGap: DEFAULT_ACTIVE_EDITING_GAP,
  },

  addDocAttrs() {
    return {
      headerFooter: { default: null },
    };
  },

  addExports() {
    return {
      pdf: {
        nodes: {
          pageNumber: renderPageNumberPdf,
          totalPages: renderTotalPagesPdf,
          date: renderDatePdf,
        },
        chrome: {
          headerFooter: renderHeaderFooterPdf,
        },
      },
      docx: headerFooterDocxHandlers,
    };
  },

  addImports() {
    return {
      docx: headerFooterDocxImportHandlers,
    };
  },

  addNodes() {
    return {
      pageNumber: pageNumberNode,
      totalPages: totalPagesNode,
      date: dateNode,
    };
  },

  addInlineHandlers() {
    return {
      pageNumber: pageNumberStrategy,
      totalPages: totalPagesStrategy,
      date: dateStrategy,
    };
  },

  addPageChrome() {
    return {
      name: "headerFooter",

      measure(input, ctx) {
        const policy = getHeaderFooterPolicy(input.doc);
        // A pageless page has no margins to hold a band. A page without a
        // policy keeps its margins, as in Word; a double-click in one still
        // opens a band, through ensurePolicy().
        if (input.pageConfig.pageless || !policy?.enabled) {
          return { topForPage: () => 0, bottomForPage: () => 0, stable: true };
        }
        // If a surface is active, build a policy with the live content so
        // the reserved height grows as the user types.
        return resolveChrome(policyWithLiveSurface(policy, input.doc), input, ctx);
      },

      render(ctx) {
        if (!isResolvedHeaderFooter(ctx.payload)) return;
        let activeSurface = null;
        let activePage = 0;
        for (const entry of editorEntries.values()) {
          const surface = entry.editor.surfaces.activeSurface;
          if (surface && surface.owner === "headerFooter") {
            activeSurface = surface;
            activePage = entry.activePage;
            break;
          }
        }
        drawPageChrome({ ctx, resolved: ctx.payload, activeSurface, activePage });
      },
    };
  },

  addCommands() {
    return {
      setHeaderFooter: (policy: HeaderFooterPolicy) => (state, dispatch) => {
        if (dispatch) dispatch(state.tr.setDocAttribute("headerFooter", policy));
        return true;
      },

      updateHeaderFooter: (partial: Partial<HeaderFooterPolicy>) => (state, dispatch) => {
        const current = getHeaderFooterPolicy(state.doc);
        if (!current) return false;
        if (dispatch)
          dispatch(state.tr.setDocAttribute("headerFooter", { ...current, ...partial }));
        return true;
      },

      removeHeaderFooter: () => (state, dispatch) => {
        if (dispatch) dispatch(state.tr.setDocAttribute("headerFooter", null));
        return true;
      },

      insertPageNumber: () => (state, dispatch) => {
        const nodeType = state.schema.nodes["pageNumber"];
        if (!nodeType) return false;
        if (dispatch) dispatch(state.tr.replaceSelectionWith(nodeType.create()));
        return true;
      },

      insertTotalPages: () => (state, dispatch) => {
        const nodeType = state.schema.nodes["totalPages"];
        if (!nodeType) return false;
        if (dispatch) dispatch(state.tr.replaceSelectionWith(nodeType.create()));
        return true;
      },

      insertDate: () => (state, dispatch) => {
        const nodeType = state.schema.nodes["date"];
        if (!nodeType) return false;
        if (dispatch) dispatch(state.tr.replaceSelectionWith(nodeType.create()));
        return true;
      },
    };
  },

  addSurfaceOwner() {
    return {
      owner: "headerFooter",
      onCommit(surface) {
        const slotKey = HeaderFooterSurfaceCache.slotKeyFromId(surface.id);
        if (!slotKey) return;

        for (const entry of editorEntries.values()) {
          const existing = entry.cache.get(slotKey);
          if (existing !== surface) continue;

          const policy = getHeaderFooterPolicy(entry.editor.getState().doc);
          if (!policy) return;

          const updatedContent = surface.toDocJSON();
          updateHeaderFooterPolicy(entry.editor, (currentPolicy) => {
            const currentSlot = currentPolicy[slotKey];
            if (!currentSlot) return null;
            return {
              ...currentPolicy,
              [slotKey]: { ...currentSlot, content: updatedContent },
            };
          });
          surface.markClean();
          return;
        }
      },
    };
  },

  onViewReady(editor: IEditor) {
    // Header/footer surface activation needs overlay rendering + the
    // surface registry + chrome-band click routing — all view-only.
    const cache = new HeaderFooterSurfaceCache(editor.schema);
    editorEntries.set(editor, { editor, cache, activePage: 0, liveSurface: null });

    const registerSurfaceIfNeeded = (slotKey: SlotKey, def: HeaderFooterDefinition): EditorSurface => {
      const existing = cache.get(slotKey);
      if (existing) return existing;

      const surface = cache.getOrCreate(slotKey, def);
      surface.onUpdate(({ docChanged }) => {
        editor.cursorManager.resetSilent();
        updateLiveSurfaceCache(editor);
        if (docChanged) {
          editor.invalidateLayout();
        } else {
          editor.redraw();
        }
      });
      editor.surfaces.register(surface);
      return surface;
    };

    let reconcilingSurface = false;
    const reconcileActiveSurface = (): void => {
      if (reconcilingSurface) return;

      const active = editor.surfaces.activeSurface;
      if (!active || active.owner !== "headerFooter") return;

      const entry = editorEntries.get(editor);
      const activeSlot = HeaderFooterSurfaceCache.slotKeyFromId(active.id);
      const policy = getHeaderFooterPolicy(editor.getState().doc);
      if (!entry || !activeSlot || !policy?.enabled) return;

      const desiredSlot = slotKeyFor(policy, slotContextOf(editor.getState().doc, entry.activePage), slotBand(activeSlot));
      if (desiredSlot === activeSlot) return;

      reconcilingSurface = true;
      try {
        const liveContent = surfaceContent(active);
        const currentDef = policy[desiredSlot] ?? createEmptySlot();
        let desiredDef = currentDef;

        if (!sameContent(currentDef.content, liveContent)) {
          updateHeaderFooterPolicy(editor, (currentPolicy) => {
            const latestDef = currentPolicy[desiredSlot] ?? createEmptySlot();
            desiredDef = { ...latestDef, content: liveContent };
            return {
              ...currentPolicy,
              [desiredSlot]: desiredDef,
            };
          });
        }

        const nextSurface = registerSurfaceIfNeeded(desiredSlot, desiredDef);
        syncSurfaceContent(nextSurface, desiredDef.content);
        editor.surfaces.activate(nextSurface.id);
        updateLiveSurfaceCache(editor);
        editor.invalidateLayout();
      } finally {
        reconcilingSurface = false;
      }
    };

    // Overlay handler — draws the blinking cursor in the active header/footer band.
    // Runs on the overlay canvas which repaints on blink ticks, so the cursor blinks.
    // CharMap coords are in page space (same as body) — no offset needed.
    const unsubOverlay = editor.addOverlayRenderHandler((ctx, pageNumber, _pageConfig, _charMap, theme) => {
      const active = editor.surfaces.activeSurface;
      if (!active || active.owner !== "headerFooter") return;

      const entry = editorEntries.get(editor);
      if (!entry || pageNumber !== entry.activePage) return;

      if (!editor.cursorManager.isVisible) return;

      const head = active.state.selection.head;
      const coords = active.charMap.coordsAtPos(head, pageNumber);
      if (!coords) return;

      renderCursor(ctx, coords, theme.cursor);
    });

    // Listen for clicks in chrome bands to activate header/footer editing
    const unsubChromeClick = editor.on("chromeClick", ({ band, page, x, y, clickCount }) => {
      // Only double-click activates. Single clicks in an active surface fall
      // through to PointerController's normal click/drag logic, which routes
      // through editor.charMap and editor.selection (both surface-aware).
      // Single clicks in the margin with no surface active are also a no-op —
      // we don't want to spawn a band on accidental single clicks.
      if (clickCount !== 2) return;

      // Bootstrap a policy on first margin double-click (Word/Docs UX). When
      // the doc has no policy yet, TileManager widens the hit test to fall
      // back to the page's layout margins so this event still fires.
      const existing = getHeaderFooterPolicy(editor.getState().doc);
      let policy: HeaderFooterPolicy;
      if (existing?.enabled) {
        policy = existing;
      } else {
        // ensurePolicy returns the existing policy unchanged when present, so
        // force enabled: true if a disabled policy is lingering on the doc.
        const ensured = ensurePolicy(editor);
        if (!ensured.enabled) {
          policy = { ...ensured, enabled: true };
          const tr = editor.getState().tr.setDocAttribute("headerFooter", policy);
          editor.applyTransaction(tr);
        } else {
          policy = ensured;
        }
      }

      const slotKey = slotKeyFor(policy, slotContextOf(editor.getState().doc, page), band);

      let def = policy[slotKey];
      if (!def) {
        // First-page slot wasn't pre-seeded — create a default empty doc and
        // write it back so the surface cache + activation flow has something
        // to anchor to.
        def = createEmptySlot();
        policy = { ...policy, [slotKey]: def };
        const tr = editor.getState().tr.setDocAttribute("headerFooter", policy);
        editor.applyTransaction(tr);
      }

      const surface = registerSurfaceIfNeeded(slotKey, def);

      editor.surfaces.activate(surface.id);
      const entry = editorEntries.get(editor);
      if (entry) entry.activePage = page;
      updateLiveSurfaceCache(editor);
      editor.redraw();

      placeCursorAfterPaint(surface, x, y, page);
    });

    const unsubSurfaceChange = editor.surfaces.onSurfaceChange((prevId, nextId) => {
      const touchedHeaderFooter =
        (prevId !== null && HeaderFooterSurfaceCache.slotKeyFromId(prevId) !== null) ||
        (nextId !== null && HeaderFooterSurfaceCache.slotKeyFromId(nextId) !== null);
      if (!touchedHeaderFooter) return;
      updateLiveSurfaceCache(editor);
      editor.invalidateLayout();
    });
    const unsubEditor = editor.subscribe(reconcileActiveSurface);

    return () => {
      unsubOverlay();
      unsubChromeClick();
      unsubSurfaceChange();
      unsubEditor();
      for (const surface of cache.all()) {
        editor.surfaces.unregister(surface.id);
      }
      editorEntries.delete(editor);
    };
  },

  addKeymap() {
    return {
      Escape: () => {
        for (const entry of editorEntries.values()) {
          const active = entry.editor.surfaces.activeSurface;
          if (!active || active.owner !== "headerFooter") continue;
          // Deactivate — triggers onCommit if dirty
          entry.editor.surfaces.activate(null);
          updateLiveSurfaceCache(entry.editor);
          return true;
        }
        return false;
      },
    };
  },
});
