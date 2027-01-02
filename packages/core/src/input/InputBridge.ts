import type { EditorState, Transaction, Command } from "prosemirror-state";
import { TextSelection } from "prosemirror-state";
import type { Schema } from "prosemirror-model";
import type { CharacterMap } from "../layout/CharacterMap";
import type { CopyHtmlTransform, InputHandler, EditorNavigator } from "../extensions/types";
import type { PasteTransformer, PendingImagePaste } from "./PasteTransformer";
import { insertText, deleteSelection } from "../model/commands";
import { pastFloats } from "../layout/AnchoredObjects";
import { serializeSelectionToHtml, serializeSelectionToText } from "./ClipboardSerializer";

/**
 * Convert a DOM KeyboardEvent into a ProseMirror key string.
 *
 * Format: [Mod-][Alt-][Shift-]key
 *   - "Mod" = Cmd on Mac, Ctrl on Windows/Linux
 *   - Single-character keys are lowercased (Shift is already in the prefix)
 *   - Special keys keep their DOM name: "Enter", "Backspace", "Delete", "Tab"
 *
 * Examples: Cmd+B → "Mod-b", Cmd+Shift+Z → "Mod-Shift-z", Enter → "Enter"
 */
export function keyEventToString(e: KeyboardEvent): string {
  let key = e.key;
  let prefix = "";
  if (e.metaKey || e.ctrlKey) prefix += "Mod-";
  if (e.altKey) prefix += "Alt-";
  if (e.shiftKey) prefix += "Shift-";

  // On macOS, Option (Alt) transforms e.key into special characters
  // (e.g. Option+1 → "¡", Option+b → "∫"). Fall back to e.code so that
  // Mod-Alt-1 and similar bindings resolve correctly.
  if (e.altKey && key.length === 1 && !/^[a-zA-Z0-9]$/.test(key)) {
    if (e.code.startsWith("Digit"))
      key = e.code.slice(5); // "Digit1" → "1"
    else if (e.code.startsWith("Key")) key = e.code.slice(3); // "KeyB"   → "B"
  }

  // Normalize space to "Space" — ProseMirror convention.
  if (key === " ") key = "Space";

  // Single-character keys: lowercase so "Mod-b" matches whether or not Shift
  // is held (Cmd+Shift+Z gives e.key="Z" — we want "Mod-Shift-z").
  if (key.length === 1) key = key.toLowerCase();
  return prefix + key;
}

export interface InputBridgeOptions {
  /** Current ProseMirror state — read at event time, never cached. */
  getState: () => EditorState;
  /** Dispatch a transaction (or null = no-op) produced by an event handler. */
  dispatch: (tr: Transaction | null) => void;
  /** Schema — used by ClipboardSerializer for copy/cut. */
  getSchema: () => Schema;
  /** Extensions' rewrites of copied markup, run on copy and cut. */
  copyHtmlTransforms: readonly CopyHtmlTransform[];
  /** Viewport rect for a doc-position range — used to position the textarea. */
  getViewportRect: (from: number, to: number) => DOMRect | null;
  /** The view's zoom: how many screen pixels one page unit spans. */
  getZoom: () => number;
  /** CharacterMap — used by scrollCursorIntoView for cursor coordinates. */
  getCharMap: () => CharacterMap;
  /**
   * Returns the visual page/y/height for an anchored object at docPos, or null
   * when the position is not an anchored object. Used by scrollCursorIntoView
   * to scroll to the object's actual rendered page rather than the anchor
   * span's page.
   */
  getAnchoredObjectPosition?: (
    docPos: number,
  ) => { page: number; y: number; height: number } | null;
  /** Keymap built from all extensions. Read-only, only Mod-a and Mod-c reach it. */
  keymap: Record<string, Command>;
  /** Input handlers from all extensions — consulted after the keymap, or before it when read-only.
   *  Each handler receives an EditorNavigator (movement API) + the raw event. */
  inputHandlers: Record<string, InputHandler>;
  /** Navigator passed to InputHandler calls — normally the Editor itself. */
  navigator: EditorNavigator;
  /** Handles paste transformation from clipboard data. */
  pasteTransformer: PasteTransformer;
  /** Called when the textarea gains focus. */
  onFocus: () => void;
  /** Called when the textarea loses focus. */
  onBlur: () => void;
}

/**
 * Owns the hidden <textarea> that captures all keyboard / IME / clipboard input.
 *
 * Responsibilities:
 *  - Creates and styles the textarea on mount()
 *  - Attaches / detaches the 8 DOM event listeners
 *  - Translates DOM events into ProseMirror transactions via dispatch()
 *  - Positions the textarea at the cursor (syncPosition) for IME and scroll
 *  - Scrolls the nearest scroll ancestor to keep the cursor visible
 *
 * Does NOT own: ProseMirror state, layout, or rendering.
 */
export class InputBridge {
  private readonly opts: InputBridgeOptions;

  private textarea: HTMLTextAreaElement | null = null;
  private containerEl: HTMLElement | null = null;
  private pageScreenRectLookup:
    | ((page: number) => { screenLeft: number; screenTop: number } | null)
    | null = null;
  private focused = false;
  private readOnly = false;
  /**
   * A native paste event does not expose keyboard modifiers, so remember only
   * the specific Mod-Shift-v gesture that immediately precedes it. This is
   * consumed by handlePaste rather than retaining general Shift state, which
   * would incorrectly affect a later context-menu paste.
   */
  private pasteWithoutFormattingPending = false;
  private readonly pendingImagePastes = new Set<PendingImagePaste>();

  constructor(opts: InputBridgeOptions) {
    this.opts = opts;
  }

  /** Public API */

  /** True when the textarea currently has DOM focus. */
  get isFocused(): boolean {
    return this.focused;
  }

  /** Block or unblock all document mutations. */
  setReadOnly(value: boolean): void {
    if (value) this.cancelPendingImagePastes();
    this.readOnly = value;
  }

  /** The container element passed to mount(). Null when unmounted. */
  get container(): HTMLElement | null {
    return this.containerEl;
  }

  /** Resolve a 1-based page number to its screen-space top-left corner. */
  lookupPageScreenRect(
    page: number,
  ): { screenLeft: number; screenTop: number } | null {
    return this.pageScreenRectLookup?.(page) ?? null;
  }

  /**
   * A page-unit rect on `page`, in screen space at the view's zoom. Every
   * editor API that turns page units into screen pixels goes through here. Null while
   * no view is mounted.
   */
  pageToScreen(page: number, rect: { x: number; y: number; width: number; height: number }): DOMRect | null {
    const origin = this.pageScreenRectLookup?.(page);
    if (!origin) return null;
    const zoom = this.opts.getZoom();
    return new DOMRect(origin.screenLeft + rect.x * zoom, origin.screenTop + rect.y * zoom, rect.width * zoom, rect.height * zoom);
  }

  /**
   * Create the textarea, append it to the container, and focus it.
   * Safe to call only once — unmount() before re-mounting.
   */
  mount(container: HTMLElement): void {
    this.containerEl = container;
    this.textarea = this.createTextarea();
    this.containerEl.appendChild(this.textarea);
    this.attachListeners();
    // preventScroll: guards against browsers scrolling a position:fixed element
    // on focus (rare but observed in some browser versions).
    this.textarea.focus({ preventScroll: true });
  }

  /**
   * Remove the textarea and detach all event listeners.
   * Safe to call multiple times.
   */
  unmount(): void {
    this.cancelPendingImagePastes();
    if (this.textarea) {
      this.detachListeners();
      this.textarea.remove();
      this.textarea = null;
    }
    this.containerEl = null;
    this.pageScreenRectLookup = null;
  }

  /** Programmatically focus the textarea (re-captures keyboard input). */
  focus(): void {
    this.textarea?.focus({ preventScroll: true });
  }

  /**
   * Register the adapter's page screen-rect resolver.
   * Returns the screen-space {screenLeft, screenTop} of page N's top-left corner.
   * Used by scrollCursorIntoView(), getViewportRect(), and getNodeViewportRect().
   * Pass null to clear.
   */
  setPageScreenRectLookup(
    fn:
      | ((page: number) => { screenLeft: number; screenTop: number } | null)
      | null,
  ): void {
    this.pageScreenRectLookup = fn;
  }

  /**
   * Move the textarea to the cursor's current viewport position.
   *
   * Without this the textarea sits at top:0, causing the browser to scroll
   * back to the top on every keystroke. Also critical for mobile IME —
   * positions the suggestion bar and magnifier near the actual cursor.
   */
  syncPosition(): void {
    if (!this.textarea) return;
    // Defer to the caller to decide whether surface-active runs through this
    // path. When `getViewportRect` can't resolve `head` (happens when a
    // surface is active and head is a surface-doc position being interpreted
    // against flow layout), leave the textarea where it was rather than
    // positioning it to garbage coordinates.
    const { head } = this.opts.getState().selection;
    const rect = this.opts.getViewportRect(head, head);
    if (!rect) return;
    Object.assign(this.textarea.style, {
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      height: `${rect.height}px`,
    });
  }

  /**
   * Scroll the nearest scrollable ancestor so the cursor stays visible.
   * Called after every state change and after React renders new pages.
   */
  scrollCursorIntoView(): void {
    if (!this.containerEl || !this.pageScreenRectLookup) return;
    const sel = this.opts.getState().selection;
    const { head } = sel;

    // Anchored objects: their anchor glyph is registered on the anchor
    // paragraph's page (always page 1 when overflowed to page 2+). Use the
    // object's actual rendered position instead so we scroll to the correct
    // page. NodeSelection: anchor = from (position before the node), head = to
    // = from + nodeSize. layout.anchoredObjects stores docPos = from, so we
    // look up sel.from, not head.
    const anchoredPos = this.opts.getAnchoredObjectPosition?.(sel.from);
    const coords = anchoredPos
      ? { page: anchoredPos.page, y: anchoredPos.y, height: anchoredPos.height }
      : this.opts.getCharMap().coordsAtPos(head);
    if (!coords) return;

    const scrollParent = findScrollParent(this.containerEl);
    if (!scrollParent) return;

    const band = this.absoluteBand(coords, scrollParent);
    if (!band) return;

    const visibleTop = scrollParent.scrollTop;
    const visibleBottom = visibleTop + scrollParent.clientHeight;
    const buffer = 40;

    if (band.bottom > visibleBottom - buffer) {
      scrollParent.scrollTop = band.bottom - scrollParent.clientHeight + buffer;
    } else if (band.top < visibleTop + buffer) {
      scrollParent.scrollTop = band.top - buffer;
    }
  }

  /**
   * Scroll so the doc range [from, to] is visible — centered when it fits
   * the viewport, top-pinned when taller (see rangeScrollTarget). Unlike
   * scrollCursorIntoView this is position-driven, not selection-driven.
   * Returns false when the range has no layout coords yet or nothing
   * scrollable is attached.
   */
  scrollRangeIntoView(from: number, to: number): boolean {
    if (!this.containerEl || !this.pageScreenRectLookup) return false;

    const charMap = this.opts.getCharMap();
    const fromCoords = charMap.coordsAtPos(from);
    if (!fromCoords) return false;
    const toCoords = charMap.coordsAtPos(to) ?? fromCoords;

    const scrollParent = findScrollParent(this.containerEl);
    if (!scrollParent) return false;

    const fromBand = this.absoluteBand(fromCoords, scrollParent);
    if (!fromBand) return false;
    const toBand = this.absoluteBand(toCoords, scrollParent) ?? fromBand;

    const target = rangeScrollTarget(
      fromBand.top,
      Math.max(fromBand.bottom, toBand.bottom),
      scrollParent.scrollTop,
      scrollParent.clientHeight,
    );
    if (target !== null) scrollParent.scrollTop = target;
    return true;
  }

  /**
   * Convert page-local coords to an absolute Y band inside the scroll
   * container (page screen rect is viewport-space, so add scrollTop back).
   */
  private absoluteBand(
    coords: { page: number; y: number; height: number },
    scrollParent: HTMLElement,
  ): { top: number; bottom: number } | null {
    const band = this.pageToScreen(coords.page, { x: 0, y: coords.y, width: 0, height: coords.height });
    if (!band) return null;
    const top = band.top - scrollParent.getBoundingClientRect().top + scrollParent.scrollTop;
    return { top, bottom: top + band.height };
  }

  /** Private — textarea creation */

  private createTextarea(): HTMLTextAreaElement {
    const ta = document.createElement("textarea");
    Object.assign(ta.style, {
      position: "fixed",
      opacity: "0",
      width: "1px",
      height: "1px",
      padding: "0",
      border: "none",
      margin: "0",
      overflow: "hidden",
      resize: "none",
      outline: "none",
      pointerEvents: "none",
      top: "-9999px",
      left: "-9999px",
    });
    ta.setAttribute("autocomplete", "off");
    ta.setAttribute("autocorrect", "off");
    ta.setAttribute("autocapitalize", "off");
    ta.setAttribute("spellcheck", "false");
    // aria-hidden on a focused element is invalid — this textarea IS the
    // keyboard/IME bridge, so screen readers must be able to reach it.
    ta.setAttribute("role", "textbox");
    ta.setAttribute("aria-multiline", "true");
    ta.setAttribute("aria-label", "Document editor");
    ta.setAttribute("tabindex", "0");
    return ta;
  }

  /** Private — event wiring */

  private attachListeners(): void {
    const ta = this.textarea!;
    ta.addEventListener("keydown", this.handleKeydown);
    ta.addEventListener("input", this.handleInput);
    ta.addEventListener("compositionend", this.handleCompositionEnd);
    ta.addEventListener("paste", this.handlePaste);
    ta.addEventListener("copy", this.handleCopy);
    ta.addEventListener("cut", this.handleCut);
    ta.addEventListener("focus", this.handleFocus);
    ta.addEventListener("blur", this.handleBlur);
  }

  private detachListeners(): void {
    const ta = this.textarea!;
    ta.removeEventListener("keydown", this.handleKeydown);
    ta.removeEventListener("input", this.handleInput);
    ta.removeEventListener("compositionend", this.handleCompositionEnd);
    ta.removeEventListener("paste", this.handlePaste);
    ta.removeEventListener("copy", this.handleCopy);
    ta.removeEventListener("cut", this.handleCut);
    ta.removeEventListener("focus", this.handleFocus);
    ta.removeEventListener("blur", this.handleBlur);
  }

  /** Private — event handlers */

  private handleFocus = (): void => {
    this.focused = true;
    this.opts.onFocus();
  };

  private handleBlur = (): void => {
    this.focused = false;
    this.pasteWithoutFormattingPending = false;
    this.opts.onBlur();
  };

  private handleKeydown = (e: KeyboardEvent): void => {
    // A key pressed while composing belongs to the input method.
    if (e.isComposing) return;
    this.pasteWithoutFormattingPending =
      e.key.toLowerCase() === "v" &&
      (e.metaKey || e.ctrlKey) &&
      e.shiftKey &&
      !e.altKey;
    if (this.readOnly) {
      // Allow arrow-key navigation and selection-only shortcuts; block all mutations.
      const keyStr = keyEventToString(e);
      // Escape collapses the current selection without moving the cursor.
      if (e.key === "Escape") {
        const state = this.opts.getState();
        const { head } = state.selection;
        this.opts.dispatch(state.tr.setSelection(TextSelection.create(state.doc, head)));
        e.preventDefault();
        return;
      }
      if (this.tryInputHandler(e)) {
        e.preventDefault();
        return;
      }
      // Mod-a (select all) and Mod-c (copy, also handled by clipboard event)
      if ((keyStr === "Mod-a" || keyStr === "Mod-c") && this.tryKeymapCommand(e)) {
        e.preventDefault();
        this.clearTextarea();
      }
      return;
    }
    // A deletion key acts where the caret really stands, so every handler on
    // it sees the caret past the floats beside it, which take no caret stop.
    // When the key then changes nothing, the caret goes back where it was.
    const facing = DELETION_DIRECTION[keyEventToString(e)];
    const cameFrom = facing ? standPastFloats(this.opts.getState(), facing, this.opts.dispatch) : null;
    const stood = this.opts.getState();
    // Standing there selected something, a prompt say: that is what the key did.
    if (cameFrom && !stood.selection.empty) {
      e.preventDefault();
      return;
    }
    this.runKey(e);
    if (cameFrom && this.opts.getState() === stood) {
      this.opts.dispatch(caretAt(stood, cameFrom.pos, cameFrom.storedMarks));
    }
  };

  /** What a key does: its keymap command where one applies, or else its input handler. */
  private runKey(e: KeyboardEvent): void {
    // Tab must always be captured so the browser never shifts focus away.
    if (e.key === "Tab") e.preventDefault();
    // Keymap commands first: each claims a key only where it applies, while an
    // input handler is the key's plain meaning — an arrow always moves.
    if (this.tryKeymapCommand(e)) {
      e.preventDefault();
      this.clearTextarea();
      return;
    }
    if (this.tryInputHandler(e)) e.preventDefault();
  }

  private handleInput = (e: Event): void => {
    if (this.readOnly) return;
    if ((e as InputEvent).isComposing) return;
    const text = this.textarea!.value;
    if (!text) return;
    this.opts.dispatch(insertText(this.opts.getState(), text));
    this.clearTextarea();
  };

  private handleCompositionEnd = (e: CompositionEvent): void => {
    if (this.readOnly) return;
    const text = e.data;
    if (!text) return;
    // Clear BEFORE dispatching: Chrome/Edge fires `input` with isComposing=false
    // immediately after compositionend. Clearing first prevents double-insert.
    this.clearTextarea();
    this.opts.dispatch(insertText(this.opts.getState(), text));
  };

  private handleCopy = (e: ClipboardEvent): void => {
    const state = this.opts.getState();
    if (!e.clipboardData) return;
    // One path for every selection kind: a CellSelection reports non-empty and
    // serializes its cells; a text range serializes its slice.
    const text = serializeSelectionToText(state);
    if (text === null) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", text);
    const html = serializeSelectionToHtml(state, this.opts.getSchema(), this.opts.copyHtmlTransforms);
    if (html) e.clipboardData.setData("text/html", html);
  };

  private handleCut = (e: ClipboardEvent): void => {
    const state = this.opts.getState();
    if (!e.clipboardData) return;
    const text = serializeSelectionToText(state);
    if (text === null) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", text);
    const html = serializeSelectionToHtml(state, this.opts.getSchema(), this.opts.copyHtmlTransforms);
    if (html) e.clipboardData.setData("text/html", html);
    // In read-only mode, honour copy but skip the delete.
    if (this.readOnly) return;
    // The selection deletes itself: a cell selection empties its cells and
    // keeps the grid (`CellSelection.replace`), a range deletes its text.
    const clear = deleteSelection(state);
    // Marked so a plugin can tell a cut from a deletion, as it can a paste.
    if (clear) this.opts.dispatch(clear.setMeta("uiEvent", "cut"));
  };

  private handlePaste = (e: ClipboardEvent): void => {
    if (this.readOnly) return;
    e.preventDefault();
    if (!e.clipboardData) return;
    const preferPlain = this.pasteWithoutFormattingPending;
    this.pasteWithoutFormattingPending = false;
    const tr = this.opts.pasteTransformer.transform(
      e.clipboardData,
      this.opts.getState(),
      { preferPlain },
    );
    // Marked so a plugin can tell pasted content from typing, as it can a cut.
    if (tr) this.opts.dispatch(tr.setMeta("uiEvent", "paste"));

    // "Paste without formatting" means text only — an image is formatting the
    // user opted out of, so the bytes are not read at all.
    if (preferPlain) return;

    // Image bytes resolve asynchronously (read or upload), so this dispatches
    // separately once a src exists. It no-ops whenever the clipboard's markup
    // already described the content — see transformFiles.
    //
    // An upload can take seconds, so the editor may have gone read-only or been
    // unmounted by the time it lands: both are re-checked here rather than only
    // at event time. A rejection is swallowed on purpose — a screenshot that
    // fails to read is not worth tearing down the page over.
    const imagePaste = this.opts.pasteTransformer.prepareImagePaste(
      e.clipboardData,
      this.opts.getState(),
    );
    if (!imagePaste) return;
    this.pendingImagePastes.add(imagePaste);
    this.opts.dispatch(imagePaste.insert.setMeta("uiEvent", "paste"));
    void imagePaste
      .resolve(this.opts.getState)
      .then((fileTr) => {
        this.pendingImagePastes.delete(imagePaste);
        if (!fileTr || this.readOnly || !this.textarea) return;
        this.opts.dispatch(fileTr);
      })
      .catch(() => {
        this.pendingImagePastes.delete(imagePaste);
        const cleanup = imagePaste.cancel(this.opts.getState());
        if (cleanup && !this.readOnly && this.textarea) this.opts.dispatch(cleanup);
      });
  };

  /** Private — helpers */

  private cancelPendingImagePastes(): void {
    for (const pending of this.pendingImagePastes) {
      const cleanup = pending.cancel(this.opts.getState());
      if (cleanup) this.opts.dispatch(cleanup);
    }
    this.pendingImagePastes.clear();
  }

  private tryInputHandler(e: KeyboardEvent): boolean {
    // Try the fully-qualified key first (e.g. "Alt-ArrowLeft" for word-jump),
    // then fall back to the bare key so that handlers which read modifier state
    // directly (like BaseEditing's arrow handlers) still fire.
    const handler =
      this.opts.inputHandlers[keyEventToString(e)] ??
      this.opts.inputHandlers[e.key];
    if (!handler) return false;
    return handler(this.opts.navigator, e);
  }

  private tryKeymapCommand(e: KeyboardEvent): boolean {
    const keyStr = keyEventToString(e);
    const cmd = this.opts.keymap[keyStr];
    if (!cmd) return false;
    return cmd(this.opts.getState(), (tr) => {
      tr.setMeta("uiEvent", keyStr);
      this.opts.dispatch(tr);
    });
  }

  private clearTextarea(): void {
    if (this.textarea) this.textarea.value = "";
  }
}

/** Module-level helpers */

/** The way each deletion key faces from the caret. */
const DELETION_DIRECTION: Partial<Record<string, -1 | 1>> = { Backspace: -1, Delete: 1 };

/**
 * Moves an empty caret past the floats beside it in `dir`, where the caret
 * really stands. Returns where it came from and the marks waiting for the
 * next typed text, or null when it did not move.
 */
function standPastFloats(
  state: EditorState,
  dir: -1 | 1,
  dispatch: (tr: Transaction) => void,
): { pos: number; storedMarks: EditorState["storedMarks"] } | null {
  const { selection, storedMarks } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const at = pastFloats(state.doc, selection.from, dir);
  if (at === selection.from) return null;
  dispatch(caretAt(state, at, storedMarks));
  return { pos: selection.from, storedMarks };
}

/** A caret at `pos`, keeping the marks waiting for the next typed text. */
function caretAt(state: EditorState, pos: number, storedMarks: EditorState["storedMarks"]): Transaction {
  return state.tr.setSelection(TextSelection.create(state.doc, pos)).setStoredMarks(storedMarks);
}

/**
 * New scrollTop that brings the absolute band [top, bottom] into view, or
 * null when it is already fully visible. Ranges that fit are centered —
 * the right feel for a jump (vs the cursor's stay-near-edge banding);
 * ranges taller than the viewport pin their top with 40px breathing room.
 */
export function rangeScrollTarget(
  top: number,
  bottom: number,
  scrollTop: number,
  viewportHeight: number,
): number | null {
  if (top >= scrollTop && bottom <= scrollTop + viewportHeight) return null;
  const height = bottom - top;
  if (height >= viewportHeight) return Math.max(0, top - 40);
  return Math.max(0, top - (viewportHeight - height) / 2);
}

export function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  let current = el.parentElement;
  while (current) {
    const { overflowY } = getComputedStyle(current);
    if (overflowY === "auto" || overflowY === "scroll") return current;
    current = current.parentElement;
  }
  return null;
}
