import {
  Extension,
  renderTrackedInsert,
  renderTrackedDelete,
  renderTrackedConflict,
  renderTrackedAttrChange,
  renderTrackedObject,
  renderTrackedFormatting,
  renderTrackedMove,
  renderTrackedRow,
  spansToFragment,
} from "@scrivr/core";
import type {
  CharacterMap,
  GlyphEntry,
  IEditor,
  LineEntry,
  OverlayRenderHandler,
} from "@scrivr/core";
import type { EditorState, Node, Transaction } from "@scrivr/core/pm";

import { setAction, TrackChangesAction } from "./actions";
import { trackChangesPlugin, trackChangesPluginKey } from "./engine/trackChangesPlugin";
import { lastCutPlugin } from "./lib/cutAndPaste";
import { proposedForDeletion } from "./helpers";
import { dispatchSuggestion } from "./suggestionBlocked";
import { CHANGE_OPERATION, CHANGE_STATUS, TrackChangesOptions, TrackChangesStatus, type ReplacementView, type TrackedChange } from "./types";
import { planReviewOfState } from "./reviewChanges";
import { changeActs } from "./reviewPlan";
import { authorOrder, authorOrderPlugin, AUTHOR_COLORS, AUTHOR_ORDER_ATTR, authorStyles, UNKNOWN_AUTHOR, type AuthorStyle } from "./authorStyles";
import { innermostFirst, insertionTints, isRowAddedOrRemoved, type Tint } from "./changeCovering";
import type { ChangeSet } from "./ChangeSet";
import { cloneTrackedChanges } from "./cloneTrackedChanges";
import { documentIn, proposedDocument } from "./reviewViews";
import { dropDeleted, isMarkRemoved, keepInserted, nodeChanges } from "./semanticChanges";

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    trackChanges: {
      /**
       * Toggle or explicitly set the track-changes status.
       * Pass no argument to toggle between enabled/disabled.
       */
      setTrackingStatus: (status?: TrackChangesStatus) => ReturnType;
      /**
       * Accept or reject a set of tracked changes by their IDs. Returns false,
       * deciding nothing, when the plan is blocked — dependent work included. A
       * host that needs to know why calls `reviewChanges`.
       */
      setChangeStatuses: (status: "accepted" | "rejected", ids: string[]) => ReturnType;
      /** Update the userID attributed to future tracked changes. */
      setTrackChangesUserID: (userID: string) => ReturnType;
      /** Show replacements as one card (`"paired"`) or split as Word shows them (`"split"`). */
      setReplacementView: (view: ReplacementView) => ReturnType;
      /** Force a refresh of the tracked-changes decoration state. */
      refreshChanges: () => ReturnType;
      /**
       * Suggest `text` in place of [from, to], as `authorID` typing it in
       * suggesting mode. A "\n" is a line break. `operationId` is the host's
       * name for the suggestion, stored on every change it writes. Returns
       * false, writing nothing, when the suggestion would not be recorded
       * (`suggestionBlocked`).
       */
      insertAsSuggestion: (text: string, from: number, to: number, authorID: string, operationId?: string) => ReturnType;
    };
  }

  interface MarkAttributes {
    trackedInsert: {
      dataTracked: Record<string, unknown> | null;
    };
    trackedDelete: {
      dataTracked: Record<string, unknown> | null;
    };
  }
}


/**
 * Attribute-change color — amber. Distinct from every author's colour so
 * reviewers immediately recognise "formatting was changed here".
 */
export const ATTR_CHANGE_COLOR = "#d97706";
/** Moves are one colour whoever made them, as Word marks moved text. */
export const MOVE_COLOR = "#15803d";

const FORMATTING_STYLE: AuthorStyle = { color: ATTR_CHANGE_COLOR, dash: [] };

const stylesCache = new WeakMap<ChangeSet, ReadonlyMap<string, AuthorStyle>>();

/** The styles of the document's authors, worked out once per change set, which every page of a paint shares. */
function stylesOf(doc: Node, changeSet: ChangeSet): ReadonlyMap<string, AuthorStyle> {
  const cached = stylesCache.get(changeSet);
  if (cached) return cached;
  const styles = authorStyles(authorOrder(doc, changeSet.changes));
  stylesCache.set(changeSet, styles);
  return styles;
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * Where a leaf node — an image, a rule, a page break — is drawn on this page: an
 * anchored image's own box, an inline object's painted box, or a block leaf's line.
 */
function objectBox(
  pos: number,
  node: Node,
  placements: ReadonlyArray<Box & { docPos: number }>,
  charMap: CharacterMap,
  pageNumber: number,
  lines: LineEntry[],
): Box | null {
  const placed = placements.find(placement => placement.docPos === pos);
  if (placed) return { x: placed.x, y: placed.y, width: placed.width, height: placed.height };
  const painted = charMap.getObjectRect(pos);
  if (node.isInline && painted?.page === pageNumber) return painted;
  const line = lines[0];
  if (node.isBlock && line) return { x: line.x, y: line.y, width: line.contentWidth, height: line.height };
  return null;
}

const rowRecordsCache = new WeakMap<ChangeSet, ReadonlySet<string>>();

/**
 * The records that are part of adding or removing a row, besides the row's
 * own: its cells, paragraphs and words. The change loop gives them no marks,
 * as the row's box shows them. Where no box is drawn for the row, as in a
 * nested table, the row's own record marks its words: the tints underline an
 * added row's, and a removed row's record strikes them.
 * Cached per change set, which every page of a paint shares.
 */
function recordsInsideRowChanges(changeSet: ChangeSet): ReadonlySet<string> {
  const cached = rowRecordsCache.get(changeSet);
  if (cached) return cached;
  const ids = new Set(
    changeActs(changeSet.pending)
      .filter(({ primary }) => isRowAddedOrRemoved(primary))
      .flatMap(({ primary, records }) => records.filter((record) => record !== primary).map((record) => record.id)),
  );
  rowRecordsCache.set(changeSet, ids);
  return ids;
}

const tintsCache = new WeakMap<ChangeSet, readonly Tint[]>();

/**
 * The change set's insertion tints, worked out once per change set. Always the
 * paired view, whatever the popover's: colour follows the act's author, and a
 * replacement's halves share one.
 */
function tintsOf(changeSet: ChangeSet): readonly Tint[] {
  const cached = tintsCache.get(changeSet);
  if (cached) return cached;
  const tints = insertionTints(changeSet.pending);
  tintsCache.set(changeSet, tints);
  return tints;
}

/**
 * The operations that frame an object: added, moved, removed or changed. A
 * set of strings, as every operation table here is: a synced record may name
 * `__proto__` or `toString`.
 */
const FRAMED_OPERATIONS: ReadonlySet<string> = new Set([
  CHANGE_OPERATION.insert,
  CHANGE_OPERATION.move,
  CHANGE_OPERATION.delete,
  CHANGE_OPERATION.set_node_attributes,
]);

/**
 * The style an object's change is framed in: its author's, or amber for a
 * change to its attributes alone. None when the operation frames nothing.
 */
export const objectStyle = (operation: string, author: AuthorStyle): AuthorStyle | undefined =>
  !FRAMED_OPERATIONS.has(operation) ? undefined
    : operation === CHANGE_OPERATION.set_node_attributes ? FORMATTING_STYLE : author;

/**
 * Changes to a block rather than its text — its attributes, the break that ends
 * it, its place in a list — have no glyphs of their own to colour, so they are
 * marked with a bar beside the block.
 */
const BLOCK_CHANGES: ReadonlySet<CHANGE_OPERATION> = new Set([
  CHANGE_OPERATION.set_node_attributes,
  CHANGE_OPERATION.node_split,
  CHANGE_OPERATION.node_join,
  CHANGE_OPERATION.list_change,
  CHANGE_OPERATION.wrap_with_node,
  CHANGE_OPERATION.structure,
]);

/** Glyphs and lines to draw in one style. */
interface Strokes {
  style: AuthorStyle;
  glyphs: GlyphEntry[];
  lines: LineEntry[];
}

/** Gathers glyphs and lines by style, so each style is drawn in one call; those with no style are left out. */
function byStyle(
  glyphs: Iterable<{ glyph: GlyphEntry; style: AuthorStyle | null }>,
  lines: Iterable<{ line: LineEntry; style: AuthorStyle | null }>,
): Strokes[] {
  const groups = new Map<string, Strokes>();
  const groupOf = (style: AuthorStyle): Strokes => {
    const key = `${style.color} ${style.dash.join(",")}`;
    const group = groups.get(key) ?? { style, glyphs: [], lines: [] };
    groups.set(key, group);
    return group;
  };
  for (const { glyph, style } of glyphs) if (style) groupOf(style).glyphs.push(glyph);
  for (const { line, style } of lines) if (style) groupOf(style).lines.push(line);
  return [...groups.values()];
}

/** The owners, as keys, whose conflicting insertions and deletions cover one glyph or line. */
interface Contested<T> {
  item: T;
  inserting: Set<string>;
  deleting: Set<string>;
}

/** Adds a conflicting change to each of `items` it covers. */
function contest<T>(entries: Map<number, Contested<T>>, items: readonly T[], keyOf: (item: T) => number, change: TrackedChange): void {
  const { authorID, operationId, operation } = change.dataTracked;
  const owner = JSON.stringify([authorID ?? null, operationId ?? null]);
  for (const item of items) {
    const entry = entries.get(keyOf(item)) ?? { item, inserting: new Set<string>(), deleting: new Set<string>() };
    entries.set(keyOf(item), entry);
    (operation === CHANGE_OPERATION.delete ? entry.deleting : entry.inserting).add(owner);
  }
}

/** The glyphs or lines one owner inserts and another deletes. */
const inConflict = <T,>(entries: Iterable<Contested<T>>): T[] =>
  [...entries]
    .filter(({ inserting, deleting }) => [...inserting].some((owner) => [...deleting].some((other) => other !== owner)))
    .map(({ item }) => item);

/** What the painter reads of the editor: the state, and where each page's blocks and objects are drawn. */
export interface TrackedChangesCanvas {
  getState(): EditorState;
  layout: {
    pages: ReadonlyArray<{ pageNumber: number; blocks: ReadonlyArray<Box & { nodePos: number }> }>;
    anchoredObjects?: ReadonlyArray<Box & { docPos: number; page: number }>;
  };
}

/** Paints every tracked change on a page: exported for the canvas test, which has no editor view. */
export function trackedChangesOverlay(editor: TrackedChangesCanvas): OverlayRenderHandler {
  return (ctx, pageNumber, _pageConfig, charMap) => {
    const state = editor.getState();
    const pluginState = trackChangesPluginKey.getState(state);
    if (!pluginState) return;

    const { changeSet } = pluginState;
    const styles = stylesOf(state.doc, changeSet);
    // Every record's author is in the styles; the fallback only satisfies the type.
    const styleOf = (authorID: string | undefined): AuthorStyle =>
      styles.get(authorID ?? UNKNOWN_AUTHOR) ?? { color: AUTHOR_COLORS[0], dash: [] };

    // Several changes can cover one glyph; filling each would stack and darken
    // it, so each glyph and line is filled once, in the style of the innermost
    // change over it, as `changeCovering` orders them: among insertions for an
    // underline, among deletions for a strike. An inserted letter has none
    // where a row's box shows it.
    const insertGlyphs = new Map<number, { glyph: GlyphEntry; style: AuthorStyle | null }>();
    const deleteGlyphs = new Map<number, { glyph: GlyphEntry; style: AuthorStyle }>();
    const insertLines = new Map<number, { line: LineEntry; style: AuthorStyle | null }>();
    const deleteLines = new Map<number, { line: LineEntry; style: AuthorStyle }>();
    const deletions: Array<{ change: TrackedChange; glyphs: GlyphEntry[]; lines: LineEntry[]; style: AuthorStyle }> = [];
    const movedTo = { glyphs: new Map<number, GlyphEntry>(), lines: new Map<number, LineEntry>() };
    const movedFrom = { glyphs: new Map<number, GlyphEntry>(), lines: new Map<number, LineEntry>() };
    const rows: Array<{ box: Box; style: AuthorStyle; removed: boolean }> = [];
    const boxedRows = new Set<string>();
    const pageBlocks = editor.layout.pages.find(page => page.pageNumber === pageNumber)?.blocks ?? [];
    // A conflict is amber only where one owner's insertion and another's
    // deletion overlap, not over the whole of either.
    const conflictGlyphs = new Map<number, Contested<GlyphEntry>>();
    const conflictLines = new Map<number, Contested<LineEntry>>();
    // Block changes: keyed by lineIndex to avoid duplicate bars.
    const blockChangeLines = new Map<number, LineEntry>();

    const objects: Array<{ box: Box; style: AuthorStyle; removed: boolean }> = [];
    // Records framed on this page, which the tints leave to their frame.
    const framed = new Set<string>();
    // Formatting changes how text looks, not whether it is there: washed and
    // barred in the margin as Word marks it, never struck or underlined.
    const formattedGlyphs = new Map<number, GlyphEntry>();
    const placements = (editor.layout.anchoredObjects ?? []).filter(placement => placement.page === pageNumber);

    const partOfRow = recordsInsideRowChanges(changeSet);

    for (const change of changeSet.changes) {
      const { operation } = change.dataTracked;
      const style = styleOf(change.dataTracked.authorID);

      const glyphs = charMap.glyphsInRange(change.from, change.to)
        .filter(g => g.page === pageNumber);
      const lines = charMap.linesInRange(change.from, change.to)
        .filter(l => l.page === pageNumber);

      // Every conflicting change counts, however its own record is drawn below.
      if (change.dataTracked.isConflict) {
        contest(conflictGlyphs, glyphs, (glyph) => glyph.docPos, change);
        contest(conflictLines, lines, (line) => line.lineIndex, change);
      }
      if (partOfRow.has(change.id)) continue;

      // An object has no text to underline or strike, so it is framed where it
      // is drawn: added or moved in, removed or moved out, or only changed.
      const frameStyle = objectStyle(operation, style);
      const node = change.type === "node-change" || change.type === "node-attr-change" ? change.node : null;
      const box = frameStyle && node?.isLeaf ? objectBox(change.from, node, placements, charMap, pageNumber, lines) : null;
      if (frameStyle && box) {
        objects.push({ box, style: frameStyle, removed: operation === CHANGE_OPERATION.delete });
        framed.add(change.id);
        continue;
      }
      if (change.type === "mark-change") {
        for (const g of glyphs) formattedGlyphs.set(g.docPos, g);
        for (const l of lines) if (!blockChangeLines.has(l.lineIndex)) blockChangeLines.set(l.lineIndex, l);
        continue;
      }

      // Moved content is marked as a move wherever it is, not as an insertion
      // or deletion; edits made inside a moved block draw over it.
      const moved = !!(change.dataTracked.moveNodeId || change.dataTracked.moveId);
      if (moved && (operation === CHANGE_OPERATION.move || operation === CHANGE_OPERATION.insert ||
        operation === CHANGE_OPERATION.delete)) {
        const into = operation === CHANGE_OPERATION.delete ? movedFrom : movedTo;
        for (const g of glyphs) into.glyphs.set(g.docPos, g);
        for (const l of lines) into.lines.set(l.lineIndex, l);
        continue;
      }

      if (isRowAddedOrRemoved(change)) {
        const row = pageBlocks.find(block => block.nodePos === change.from);
        if (row) {
          rows.push({ box: { x: row.x, y: row.y, width: row.width, height: row.height }, style, removed: operation === CHANGE_OPERATION.delete });
          boxedRows.add(change.id);
          continue;
        }
      }

      // An insertion falls through here: it is drawn after this loop, from the tints.
      if (operation === CHANGE_OPERATION.delete) {
        deletions.push({ change, glyphs, lines, style });
      } else if (BLOCK_CHANGES.has(operation)) {
        // Draw a left-margin bar for every line of the changed block.
        for (const l of lines) {
          if (!blockChangeLines.has(l.lineIndex)) blockChangeLines.set(l.lineIndex, l);
        }
      }
    }

    for (const { glyphs, lines, style } of innermostFirst(deletions, ({ change }) => change)) {
      for (const g of glyphs) {
        if (!deleteGlyphs.has(g.docPos)) deleteGlyphs.set(g.docPos, { glyph: g, style });
      }
      for (const l of lines) {
        if (!deleteLines.has(l.lineIndex)) deleteLines.set(l.lineIndex, { line: l, style });
      }
    }

    // Innermost first: the first tint to reach a glyph or line keeps it. A
    // row's words are left to its box where one is drawn here; a row with no
    // box on this page, such as one in a nested table, is marked by its words.
    for (const { record, change } of tintsOf(changeSet)) {
      if (framed.has(record.id)) continue;
      const style = boxedRows.has(change.id) ? null : styleOf(change.dataTracked.authorID);
      for (const g of charMap.glyphsInRange(record.from, record.to)) {
        if (g.page === pageNumber && !insertGlyphs.has(g.docPos)) insertGlyphs.set(g.docPos, { glyph: g, style });
      }
      for (const l of charMap.linesInRange(record.from, record.to)) {
        if (l.page === pageNumber && !insertLines.has(l.lineIndex)) insertLines.set(l.lineIndex, { line: l, style });
      }
    }

    for (const { box, style, removed } of rows) renderTrackedRow(ctx, box, style.color, removed, style.dash);
    renderTrackedMove(ctx, [...movedTo.glyphs.values()], [...movedTo.lines.values()], MOVE_COLOR, false);
    renderTrackedMove(ctx, [...movedFrom.glyphs.values()], [...movedFrom.lines.values()], MOVE_COLOR, true);

    for (const { style, glyphs, lines } of byStyle(insertGlyphs.values(), insertLines.values())) {
      renderTrackedInsert(ctx, glyphs, lines, style.color, style.dash);
    }
    for (const { style, glyphs, lines } of byStyle(deleteGlyphs.values(), deleteLines.values())) {
      renderTrackedDelete(ctx, glyphs, lines, style.color, style.dash);
    }

    // Conflict overlay — rendered on top of the insert and delete colours.
    const amberGlyphs = inConflict(conflictGlyphs.values());
    const amberLines = inConflict(conflictLines.values());
    if (amberGlyphs.length > 0 || amberLines.length > 0) renderTrackedConflict(ctx, amberGlyphs, amberLines);

    for (const { box, style, removed } of objects) renderTrackedObject(ctx, box, style.color, removed, style.dash);
    if (formattedGlyphs.size > 0) renderTrackedFormatting(ctx, [...formattedGlyphs.values()], ATTR_CHANGE_COLOR);

    // Block-change bars — rendered last so they're always visible
    if (blockChangeLines.size > 0) {
      renderTrackedAttrChange(ctx, [...blockChangeLines.values()], ATTR_CHANGE_COLOR);
    }
  };
}

/**
 * TrackChanges — opt-in track-changes plugin for @scrivr/plugins.
 *
 * Adds `trackedInsert` and `trackedDelete` marks to the schema (opt-in),
 * intercepts all transactions via appendTransaction, and exposes commands
 * for toggling tracking status and accepting/rejecting changes.
 *
 * Commands:
 *   setTrackingStatus(status?)  — toggle or set tracking status
 *   setChangeStatuses(status, ids) — accept or reject changes; false when the plan is blocked
 *   setTrackChangesUserID(userID) — update the current user ID
 *   setReplacementView(view)     — one card per replacement, or split as Word shows it
 *   refreshChanges()             — force-rebuild the ChangeSet
 */
export const TrackChanges = Extension.create<TrackChangesOptions>({
  name: "trackChanges",

  defaultOptions: {
    initialStatus: TrackChangesStatus.disabled,
    userID: "anonymous:Anonymous",
    canAcceptReject: false,
  },

  addMarks() {
    return {
      trackedInsert: {
        attrs: {
          dataTracked: { default: null },
        },
        inclusive: false,
        // Allow multiple trackedInsert marks on the same text node segment
        // so that overlapping suggestions from different authors can coexist.
        // Each mark instance still carries a single author in dataTracked.
        excludes: "",
        parseDOM: [{ tag: "ins[data-tracked]" }],
        toDOM() {
          return ["ins", { "data-tracked": "insert" }, 0];
        },
      },
      trackedDelete: {
        attrs: {
          dataTracked: { default: null },
        },
        inclusive: false,
        // Same as trackedInsert — allow stacking from multiple authors.
        excludes: "",
        parseDOM: [{ tag: "del[data-tracked]" }],
        toDOM() {
          return ["del", { "data-tracked": "delete" }, 0];
        },
      },
    };
  },

  addDocAttrs() {
    return { [AUTHOR_ORDER_ATTR]: { default: null, bookkeeping: true } };
  },

  addCloneHandlers() {
    return [cloneTrackedChanges];
  },

  addExports() {
    return {
      semantic: {
        marks: { trackedDelete: dropDeleted, trackedInsert: keepInserted },
        isRemoved: proposedForDeletion,
        nodeChanges,
        isMarkRemoved,
        documentIn,
        proposedDocument,
      },
    };
  },

  // Markdown has no tracked changes of its own; CriticMarkup keeps a pending
  // suggestion readable rather than failing to serialize the document.
  addMarkdownSerializerRules() {
    return {
      marks: {
        trackedInsert: { open: "{++", close: "++}" },
        trackedDelete: { open: "{--", close: "--}" },
      },
    };
  },

  addProseMirrorPlugins() {
    const { userID } = this.options;
    const opts: TrackChangesOptions = { userID };
    if (this.options.initialStatus !== undefined) opts.initialStatus = this.options.initialStatus;
    if (this.options.canAcceptReject !== undefined) opts.canAcceptReject = this.options.canAcceptReject;
    if (this.options.skipTrsWithMetas !== undefined) opts.skipTrsWithMetas = this.options.skipTrsWithMetas;
    if (this.options.onRefused !== undefined) opts.onRefused = this.options.onRefused;
    if (this.options.replacementView !== undefined) opts.replacementView = this.options.replacementView;
    return [
      trackChangesPlugin(opts),
      // After the engine, so it reads the change set the engine leaves.
      authorOrderPlugin(),
      lastCutPlugin(),
    ];
  },

  addCommands() {
    return {
      setTrackingStatus:
        (status?: TrackChangesStatus) =>
        (state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => {
          const currentStatus = trackChangesPluginKey.getState(state)?.status;
          if (!currentStatus) return false;

          let newStatus = status;
          if (newStatus === undefined) {
            newStatus =
              currentStatus === TrackChangesStatus.enabled
                ? TrackChangesStatus.disabled
                : TrackChangesStatus.enabled;
          }

          dispatch?.(
            setAction(state.tr, TrackChangesAction.setPluginStatus, newStatus),
          );

          return true;
        },

      setChangeStatuses:
        (status: CHANGE_STATUS, ids: string[]) =>
        (state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => {
          if (status === CHANGE_STATUS.pending) return false;
          const decisions = status === CHANGE_STATUS.accepted
            ? { accepted: ids, rejected: [] }
            : { accepted: [], rejected: ids };
          // Asks the shared rule rather than re-deriving it. A caller needing to
          // know *why* a decision was refused reads `reviewChanges` instead; a
          // command can only say whether it dispatched.
          if (planReviewOfState(state, decisions).status === "blocked") return false;

          dispatch?.(setAction(state.tr, TrackChangesAction.setChangeStatuses, decisions));
          return true;
        },

      setTrackChangesUserID:
        (userID: string) =>
        (state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => {
          dispatch?.(setAction(state.tr, TrackChangesAction.setUserID, userID));
          return true;
        },

      setReplacementView:
        (view: ReplacementView) =>
        (state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => {
          dispatch?.(setAction(state.tr, TrackChangesAction.setReplacementView, view));
          return true;
        },

      refreshChanges:
        () =>
        (state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => {
          dispatch?.(
            setAction(state.tr, TrackChangesAction.refreshChanges, true),
          );
          return true;
        },

      /**
       * Insert text as a pending suggestion by `authorID`, whatever the
       * tracking status. Writes nothing and returns false when the suggestion
       * would not be recorded (`suggestionBlocked`). It is a plain edit the
       * engine records, so a replaced selection and the text typed over it are
       * one replacement.
       *
       * This is the correct way for AI assistants to propose edits — they always
       * show up as suggestions the user can accept or reject, never as direct edits.
       *
       * args: [text: string, from: number, to: number, authorID: string, operationId?: string]
       */
      insertAsSuggestion:
        (text: string, from: number, to: number, authorID: string, operationId?: string) =>
        (state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => {
          const content = spansToFragment([{ text, marks: [] }], state.schema, { parentType: state.doc.resolve(from).parent.type });
          return dispatchSuggestion(state, state.tr.replaceWith(from, to, content), authorID, dispatch, operationId);
        },
    };
  },

  onViewReady(editor: IEditor) {
    // Paint-only — tracked-changes data lives in plugin state regardless
    // of view. Headless editors never reach this hook.
    if (this.options.renderMode === "none") return;
    return editor.addOverlayRenderHandler(trackedChangesOverlay(editor));
  },
});
