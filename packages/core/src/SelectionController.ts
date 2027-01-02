import { NodeSelection, Selection, TextSelection } from "prosemirror-state";
import type { EditorState, Transaction } from "prosemirror-state";
import type { Node as PmNode, ResolvedPos } from "prosemirror-model";
import type { CharacterMap } from "./layout/CharacterMap";
import { floats, pastFloats } from "./layout/AnchoredObjects";
import { breakOf } from "./layout/BlockRegistry";
import type { EditorNavigator } from "./extensions/types";

/**
 * Dependencies injected into SelectionController — no direct coupling to Editor.
 * All callbacks are read at call time, never cached.
 */
export interface SelectionControllerDeps {
  /** Current ProseMirror state. */
  getState: () => EditorState;
  /** View-aware dispatch — triggers layout invalidation + rAF paint. */
  dispatch: (tr: Transaction) => void;
  /** Ensure layout is up to date before CharacterMap queries. */
  ensureLayout: () => void;
  /** The CharacterMap for vertical movement and line start/end lookups. */
  getCharMap: () => CharacterMap;
  /** Focus the hidden textarea (re-captures keyboard input). */
  focus: () => void;
}

/** How a key moved the caret: a step or a word either way, or to the end or start of a line or the document. */
export type CaretMove = "backward" | "forward" | "lineOrDocEnd";

/**
 * Set on every keyed move but Up and Down. A field's edge is one position with
 * two sides, and only the way the caret came says which it lands on.
 */
export const CARET_MOVE_META = "caretMove";

/**
 * SelectionController — owns all cursor movement, selection, and word/line
 * navigation logic.
 *
 * Extracted from Editor to keep it a thin orchestrator. This class is
 * independently testable and reusable for mobile, collaborative cursors,
 * and accessibility.
 *
 * Implements EditorNavigator so it can be passed directly to InputBridge
 * as the navigator for keyboard input handlers.
 */
export class SelectionController implements EditorNavigator {
  constructor(private readonly deps: SelectionControllerDeps) {}

  // ── Atomic movement primitives ──────────────────────────────────────────────

  /** Collapse the cursor to a specific doc position. */
  moveCursorTo(docPos: number): void {
    this.applyMovement(docPos, false);
    this.deps.focus();
  }

  /** Set an explicit anchor + head, creating a non-collapsed selection. */
  setSelection(anchor: number, head: number): void {
    this.dispatchTextSelection(anchor, head);
    this.deps.focus();
  }

  /**
   * The one place a `TextSelection` is built from raw anchor/head positions, so
   * pointer drag and keyboard extension normalize identically at a table
   * boundary. Each endpoint is snapped out of any isolating node the other isn't
   * in — a text selection can't end inside an isolating cell reached from
   * outside, so a selection crossing a table includes the whole table (Word/Docs)
   * instead of sticking at its edge.
   */
  private dispatchTextSelection(anchor: number, head: number, move?: CaretMove): void {
    const state = this.deps.getState();
    const doc = state.doc;
    const size = doc.content.size;
    const $a0 = doc.resolve(Math.max(0, Math.min(anchor, size)));
    const $h0 = doc.resolve(Math.max(0, Math.min(head, size)));
    const $h = snapOutOfIsolating($h0, $a0);
    const $a = snapOutOfIsolating($a0, $h);
    const tr = state.tr.setSelection(TextSelection.between($a, $h));
    this.deps.dispatch(move ? tr.setMeta(CARET_MOVE_META, move) : tr);
  }

  // ── Direction-based movement ────────────────────────────────────────────────

  /** Move left one position. Pass extend=true to grow the selection (Shift+←). */
  moveLeft(extend = false): void {
    this.moveHorizontally(-1, extend);
  }

  /** Move right one position. Pass extend=true to grow the selection (Shift+→). */
  moveRight(extend = false): void {
    this.moveHorizontally(1, extend);
  }

  private moveHorizontally(dir: -1 | 1, extend: boolean): void {
    this.deps.ensureLayout();
    const state = this.deps.getState();
    const doc = state.doc;
    // An arrow collapses a selected node to that side of it, instead of stepping
    // a character from it.
    if (!extend && state.selection instanceof NodeSelection) {
      const edge = doc.resolve(dir < 0 ? state.selection.from : state.selection.to);
      const caret = Selection.findFrom(edge, dir, true);
      if (caret) this.applyMovement(caret.head, false, toward(dir));
      return;
    }
    let head = state.selection.head;
    const size = state.doc.content.size;
    if ((dir < 0 && head <= 0) || (dir > 0 && head >= size)) return;

    while (head >= 0 && head <= size) {
      const stand = pastFloats(doc, head, dir);
      const $pos = doc.resolve(Math.max(0, Math.min(stand + dir, size)));
      const sel = TextSelection.findFrom($pos, dir);
      if (!sel || sel.head === stand) return;

      if (this.deps.getCharMap().coordsAtPos(sel.head)) {
        this.applyMovement(sel.head, extend, toward(dir));
        return;
      }

      head = sel.head;
    }
  }

  /** Move up one line preserving x. Pass extend=true for Shift+↑. */
  moveUp(extend = false): void {
    this.deps.ensureLayout();
    const head = this.deps.getState().selection.head;
    const coords = this.deps.getCharMap().coordsAtPos(head);
    if (!coords) return;
    const pos = this.deps.getCharMap().posAbove(head, coords.x);
    if (pos !== null) this.applyMovement(pos, extend);
  }

  /** Move down one line preserving x. Pass extend=true for Shift+↓. */
  moveDown(extend = false): void {
    this.deps.ensureLayout();
    const head = this.deps.getState().selection.head;
    const coords = this.deps.getCharMap().coordsAtPos(head);
    if (!coords) return;
    const pos = this.deps.getCharMap().posBelow(head, coords.x);
    if (pos !== null) this.applyMovement(pos, extend);
  }

  /** Move cursor to the previous word boundary. */
  moveWordLeft(extend = false): void {
    const head = this.deps.getState().selection.head;
    const pos = findWordBoundary(this.deps.getState().doc, head, -1);
    if (pos !== head) this.applyMovement(pos, extend, "backward");
  }

  /** Move cursor to the next word boundary. */
  moveWordRight(extend = false): void {
    const head = this.deps.getState().selection.head;
    const pos = findWordBoundary(this.deps.getState().doc, head, 1);
    if (pos !== head) this.applyMovement(pos, extend, "forward");
  }

  /** Move to start of the current visual line. */
  moveToLineStart(extend = false): void {
    this.deps.ensureLayout();
    const head = this.deps.getState().selection.head;
    const pos = this.deps.getCharMap().lineStartPos(head);
    if (pos !== null) this.applyMovement(pos, extend, "lineOrDocEnd");
  }

  /** Move to end of the current visual line. */
  moveToLineEnd(extend = false): void {
    this.deps.ensureLayout();
    const head = this.deps.getState().selection.head;
    const pos = this.deps.getCharMap().lineEndPos(head);
    if (pos !== null) this.applyMovement(pos, extend, "lineOrDocEnd");
  }

  /** Move to start of document. */
  moveToDocStart(extend = false): void {
    const $pos = this.deps.getState().doc.resolve(0);
    const sel = TextSelection.findFrom($pos, 1);
    if (sel) this.applyMovement(sel.head, extend, "lineOrDocEnd");
  }

  /** Move to end of document. */
  moveToDocEnd(extend = false): void {
    const size = this.deps.getState().doc.content.size;
    const $pos = this.deps.getState().doc.resolve(size);
    const sel = TextSelection.findFrom($pos, -1);
    if (sel) this.applyMovement(sel.head, extend, "lineOrDocEnd");
  }

  // ── Selection by unit ───────────────────────────────────────────────────────

  /**
   * Select the word at the given doc position.
   * Returns { from, to } of the word boundaries.
   */
  selectWordAt(pos: number): { from: number; to: number } {
    const from = findWordBoundary(this.deps.getState().doc, pos, -1);
    const to = findWordBoundary(this.deps.getState().doc, pos, 1);
    this.setSelection(from, to);
    return { from, to };
  }

  /** Select the entire block (paragraph/heading) containing the given position. */
  selectBlockAt(pos: number): void {
    const $pos = this.deps.getState().doc.resolve(pos);
    const blockStart = $pos.start($pos.depth);
    const blockEnd = $pos.end($pos.depth);
    this.setSelection(blockStart, blockEnd);
  }

  /** Public access to word boundary scanning, for word-granularity drag after a double-click. */
  wordBoundary(pos: number, dir: -1 | 1): number {
    return findWordBoundary(this.deps.getState().doc, pos, dir);
  }

  // ── Deletion by unit ────────────────────────────────────────────────────────

  /** Delete from cursor to previous word boundary. */
  deleteWordBackward(): void {
    const state = this.deps.getState();
    const { head, empty } = state.selection;
    if (!empty) {
      this.deps.dispatch(state.tr.deleteSelection());
      return;
    }
    const wordStart = findWordBoundary(this.deps.getState().doc, head, -1);
    if (wordStart < head) {
      this.deps.dispatch(deleteWord(state.tr, wordStart, head));
    }
  }

  /** Delete from cursor to next word boundary. */
  deleteWordForward(): void {
    const state = this.deps.getState();
    const { head, empty } = state.selection;
    if (!empty) {
      this.deps.dispatch(state.tr.deleteSelection());
      return;
    }
    const wordEnd = findWordBoundary(this.deps.getState().doc, head, 1);
    if (wordEnd > head) {
      this.deps.dispatch(deleteWord(state.tr, head, wordEnd));
    }
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  /**
   * Core movement primitive.
   * extend=false → collapsed cursor at newHead
   * extend=true  → selection from current anchor to newHead (Shift+arrow)
   */
  private applyMovement(newHead: number, extend: boolean, move?: CaretMove): void {
    const state = this.deps.getState();
    const size = state.doc.content.size;
    const h = Math.max(0, Math.min(newHead, size));
    const a = extend ? state.selection.anchor : h;
    // Same normalization as pointer selection, so Shift+arrow across a table
    // boundary matches a drag across it.
    this.dispatchTextSelection(a, h, move);
  }
}

// ── Module-level helpers ────────────────────────────────────────────────────

/**
 * Find the next word boundary from `pos` in `dir` (-1 = left, 1 = right).
 * Matches native text editor behaviour: skip whitespace, then a run of word
 * characters or of punctuation. A position outside text has no word.
 */
export function findWordBoundary(doc: PmNode, pos: number, dir: -1 | 1): number {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.inlineContent) return pos;
  const blockStart = $pos.start();
  // The block's characters and where each sits. A float is left out: it
  // neither splits a word nor counts as one. A line break reads as a space;
  // any other inline leaf (an image, a field) reads as one punctuation mark.
  const chars: string[] = [];
  const positions: number[] = [];
  $pos.parent.forEach((child, offset) => {
    const start = blockStart + offset;
    if (child.isText) {
      const text = child.text ?? "";
      for (let i = 0; i < text.length; i++) {
        chars.push(text.charAt(i));
        positions.push(start + i);
      }
    } else if (!floats(child)) {
      chars.push(breakOf(child.type) === "line" ? "\n" : "\uFFFC");
      positions.push(start);
    }
  });

  // Indices into `chars`: where the caret is, and where the scan stops.
  const caret = positions.filter((charPos) => charPos < pos).length;
  let index = caret;
  const ch = (i: number): string => chars[i] ?? "";

  if (dir === -1) {
    while (index > 0 && isWhitespace(ch(index - 1))) index--;
    if (index > 0 && isWordChar(ch(index - 1))) {
      while (index > 0 && isWordChar(ch(index - 1))) index--;
    } else {
      while (index > 0 && !isWordChar(ch(index - 1)) && !isWhitespace(ch(index - 1))) index--;
    }
  } else {
    const len = chars.length;
    while (index < len && isWhitespace(ch(index))) index++;
    if (index < len && isWordChar(ch(index))) {
      while (index < len && isWordChar(ch(index))) index++;
    } else {
      while (index < len && !isWordChar(ch(index)) && !isWhitespace(ch(index))) index++;
    }
  }

  if (index === caret) return pos;
  // A word starts at its first character and ends just past its last, so
  // the floats beside it stay outside.
  const edge = dir < 0 ? positions[index] : positions[index - 1];
  if (edge === undefined) return pos;
  return dir < 0 ? edge : edge + 1;
}

/**
 * Deletes a word's range as Word does: a float inside the word goes with it,
 * but one at either end, beside the caret, stays.
 */
function deleteWord(tr: Transaction, from: number, to: number): Transaction {
  const start = pastFloats(tr.doc, from, 1);
  const end = pastFloats(tr.doc, to, -1);
  return start < end ? tr.delete(start, end) : tr;
}

/**
 * Move `$pos` out of any `isolating` ancestor node that `$other` is not also
 * inside, to that node's near/far boundary depending on drag direction. Generic
 * (tables today, isolating embeds tomorrow): a `TextSelection` endpoint can't
 * live inside an isolating node the other endpoint sits outside of, so a range
 * that crosses the node must include it whole. Returns `$pos` unchanged when the
 * two positions share every isolating ancestor (e.g. within one cell).
 */
function snapOutOfIsolating($pos: ResolvedPos, $other: ResolvedPos): ResolvedPos {
  const doc = $pos.node(0);
  // Outermost first, so a nested cell snaps past the whole enclosing table.
  for (let d = 1; d <= $pos.depth; d++) {
    const node = $pos.node(d);
    if (!node.type.spec.isolating) continue;
    const shared = $other.depth >= d && $other.node(d) === node;
    if (shared) continue;
    const forward = $pos.pos >= $other.pos;
    // The position just before/after a block isolating node isn't inline
    // content, so walk on to the nearest real text position in the drag
    // direction — the last caret before the table, or the first one after it.
    const boundary = doc.resolve(forward ? $pos.after(d) : $pos.before(d));
    const found = Selection.findFrom(boundary, forward ? 1 : -1, true);
    return found ? found.$head : boundary;
  }
  return $pos;
}

/** Word character: letters, digits, underscore (matches \w). */
function isWordChar(ch: string): boolean {
  return /\w/.test(ch);
}

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

const toward = (dir: -1 | 1): CaretMove => (dir < 0 ? "backward" : "forward");
