import type { TextMeasurerLike } from "../layout/TextMeasurer";
import type { InlineRegistry } from "../layout/BlockRegistry";
import type { LayoutFontResolver } from "../fonts/layoutResolver";
/**
 * Extension system types.
 *
 * An Extension bundles everything needed to add a capability to the editor:
 *   - Schema contribution  (ProseMirror nodes/marks)
 *   - Behaviour            (commands, keymap, ProseMirror plugins)
 *   - Layout               (measure strategy for block nodes)
 *   - Render               (mark decorators for canvas)
 *
 * Three-phase resolution:
 *   Phase 1 — addNodes / addMarks      → ExtensionManager builds the Schema
 *   Phase 2 — addKeymap / addCommands  → called with the built Schema in context
 *   Phase 3 — addLayoutHandler / addMarkDecorators → wired into BlockRegistry + renderer
 */

import type { Extension } from "./Extension";
import type { FontProvider } from "../fonts/types";

/**
 * Named keybinding precedences. Higher wins first refusal for a key.
 *
 * The ladder is "most specific context first": a binding only applies in
 * or beside a field or an inline object, then inside a table, then inside a
 * code block, then inside a list, then anywhere. Each declines by returning
 * `false`, delegating down the chain.
 *
 * Extensions may use any number; these names exist so built-ins read as intent
 * rather than magic constants, and so third parties can slot in relative to
 * them (e.g. `KeymapPriority.list + 10`).
 */
export const KeymapPriority = {
  /** Bindings that only apply in or beside a field or an inline object, wherever it sits. */
  inlineObject: 500,
  /** Bindings that only apply inside a table cell. */
  table: 400,
  /** Bindings that only apply inside a code block. */
  codeBlock: 300,
  /** Bindings that only apply inside a list item. */
  list: 200,
  /** Everything else: block-level and document-wide fallbacks. */
  default: 100,
} as const;

import type { NodeSpec, MarkSpec, AttributeSpec, Schema, Node, Mark, Slice } from "prosemirror-model";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { DocumentMarkdownSerializer } from "../exports/markdown";
import type { Command, Plugin, Transaction, EditorState, Selection } from "prosemirror-state";
import type { EditorEvents, SafeFlatCommands } from "../types/augmentation";
import type { DeferredEditOptions } from "../BaseEditor";
import type { InputRule } from "prosemirror-inputrules";
import type { CharacterMap, ObjectRectEntry } from "../layout/CharacterMap";
import type { PagePoint } from "../layout/pagePoint";
import type { PageConfig, DocumentLayout } from "../layout/PageLayout";
import type { BlockStrategy, InlineStrategy, NodeLayout } from "../layout/BlockRegistry";
import type { AnchoredSpec } from "../layout/AnchoredObjects";
import type { MarkerPainter } from "../layout/markers";
import type { BlockStyle, FontConfig } from "../layout/FontConfig";
import type { ParsedFont } from "../layout/StyleResolver";
import type { PageChromeContribution } from "../layout/PageMetrics";
import type { SurfaceOwnerRegistration } from "../surfaces/types";
import type { SurfaceRegistry } from "../surfaces/SurfaceRegistry";
import type { ExportContributionMap, FormatContribution, ImportContributionMap } from "./export";
import type { SelectionController } from "../SelectionController";
import type { CursorManager } from "../renderer/CursorManager";
import type { ResolvedTheme } from "../model/theme";
import type { CloneIdMap } from "../model/assignBlockIds";
import type { HoverResolver, HoverTarget } from "../hover/types";
import type {
  SelectionBehavior,
  HitTester,
  SelectionGestureProvider,
  SelectionDescriptor,
  NodeActionContribution,
  ResolvedNodeAction,
} from "../selection/types";

// ── Node spec ─────────────────────────────────────────────────────────────────

/**
 * A ProseMirror node spec plus the Scrivr-side declarations that go with it.
 *
 * `layout` says how the node participates in the visual flow — a dimension
 * independent of what it means in the document tree. Omit it and a node that
 * holds inline content or nothing behaves as `{ kind: "block" }`, while a node
 * whose content is blocks behaves as `{ kind: "transparent" }`; declare
 * `{ kind: "block" }` to give such a node its own box and painter.
 */
export type ScrivrNodeSpec = NodeSpec & {
  layout?: NodeLayout;
  /**
   * The node ends a section, when it is a leaf with a `settings` attr, which
   * holds the settings of the section it ends (see `deriveSections`). Only one
   * between the document's own blocks ends a section.
   */
  sectionBoundary?: boolean;
  /**
   * The node's level in the document outline, 1 at the top, or null when it
   * heads no section: read by the PDF bookmarks and the semantic outline.
   * Called for every block those visit, so it must be pure and must not throw.
   */
  outlineLevel?: (node: Node) => number | null;
  /**
   * How an inline node is placed as an anchored object, both ways: `read`
   * gives its placement (floated beside or around the text, or `wrapMode:
   * "inline"` to sit in its line), `write` the attrs that store a placement
   * patch. Read through `anchoredOf` and written through `placementAttrs` by
   * layout, hit-testing, drag, resize and the exporters.
   */
  anchored?: AnchoredSpec;
};

// ── Overlay render handler ─────────────────────────────────────────────────────

/**
 * A function registered via editor.addOverlayRenderHandler() that draws
 * additional content on the overlay canvas for a specific page.
 *
 * Called once per visible page after the built-in cursor/selection are drawn.
 * The ctx is already scaled to draw in page units, at the view's zoom. Something that should keep its size on screen at every
 * zoom, as the caret and resize handles do, sizes itself with `screenPixels`.
 *
 * @example
 * // CollaborationCursor uses this to draw remote users' cursors
 * editor.addOverlayRenderHandler((ctx, pageNumber, pageConfig, charMap) => { ... });
 */
export type OverlayRenderHandler = (
  ctx: CanvasRenderingContext2D,
  pageNumber: number,
  pageConfig: PageConfig,
  charMap: CharacterMap,
  theme: ResolvedTheme,
) => void;

// ── Editor interfaces (avoids circular import Editor ↔ extensions) ────────────

/**
 * The base editor interface — everything that works without a visual surface.
 * Implemented by both `Editor` (browser) and `ServerEditor` (Node.js).
 *
 * Use this type in extensions that need to work in both environments:
 * `onEditorReady(editor: IBaseEditor)` — fires in both `Editor` and
 * `ServerEditor`.
 *
 * Extensions that require canvas overlays, layout, redraw, selection, or
 * surfaces should declare `onViewReady(editor: IEditor)` instead — the engine
 * only fires it in browser `Editor`, so no runtime guard or cast is needed.
 */
export interface IBaseEditor {
  /** Where font requests are answered, or null when none was supplied. */
  readonly fonts: FontProvider | null;
  /** The page the document is laid out on: the editor's, with the document's own page settings over it. */
  readonly pageConfig: PageConfig;
  /** Subscribe to all editor notifications (state change, focus, cursor tick). */
  subscribe(listener: () => void): () => void;
  /** Subscribe to a typed editor event. Returns an unsubscribe function. */
  on<K extends keyof EditorEvents>(event: K, handler: (payload: EditorEvents[K]) => void): () => void;
  /** Current ProseMirror state. */
  getState(): EditorState;
  /** True when this viewer may not author — set by the host, or by a seal. */
  get readOnly(): boolean;
  /** Enable or disable read-only / view mode. Notifies subscribers. */
  setReadOnly(value: boolean): void;
  /** True once the document is sealed and refuses every change. */
  get sealed(): boolean;
  /** Seal the document. One-way: there is no unseal. */
  seal(): void;
  /**
   * Update the attrs of the node at docPos, merging with its current attrs.
   * No-op if there is no node at that position.
   */
  setNodeAttrs(docPos: number, attrs: Record<string, unknown>): void;
  /**
   * Apply a ProseMirror transaction through the full dispatch pipeline.
   * Use for state mutations not covered by commands (e.g. `tr.setMeta`,
   * `deleteSelection`, custom transforms, external sources like Y.js
   * remote sync or AI suggestions). Routes through the same path as
   * command-dispatched transactions: plugin appendTransaction hooks run,
   * layout is invalidated, subscribers are notified, and (in `Editor`) a
   * render flush is scheduled. Returns `false` when the editor refused the
   * change (read-only to a local edit, or sealed).
   */
  applyTransaction(tr: Transaction): boolean;
  /** The merged ProseMirror Schema built from all extensions. */
  readonly schema: Schema;
  /** Typed old→new identity map produced during document cloning. */
  readonly cloneIdMap: CloneIdMap | null;
  /** Serialize the full document to Markdown. Used by AiToolkitAPI. */
  getMarkdown(): string;
  /**
   * The MarkdownSerializer built from all extensions' serializer rules. Lets
   * consumers serialize arbitrary nodes/fragments (not just the whole doc) —
   * e.g. the semantic export lane rendering one block group at a time.
   */
  getMarkdownSerializer(): DocumentMarkdownSerializer;
  /** Returns the merged markdown parser token map from all extensions. */
  getMarkdownParserTokens(): Record<string, MarkdownParserTokenSpec>;
  /** Parse a markdown string into a ProseMirror document node. */
  parseMarkdown(text: string): Node;
  /** Export contributions from all extensions, in registration order. */
  getExportContributions(): ExportContributionMap[];
  /** Import contributions from all extensions, in registration order. */
  getImportContributions(): ImportContributionMap[];
  /** Marker painters from all extensions, by key; a later extension's replaces an earlier one's. */
  getMarkerPainters(): ReadonlyMap<string, MarkerPainter>;
  /** Font modifiers from all extensions, by mark name: how each mark changes a run's face. */
  getFontModifiers(): ReadonlyMap<string, FontModifier>;
  /** Block styles from all extensions, by style key, before the document's family is applied. */
  getBlockStyles(): FontConfig;
  /**
   * Rewrites of copied markup from all extensions, in registration order:
   * pass them to `serializeSelectionToHtml` to serialize what a copy would.
   */
  getCopyHtmlTransforms(): CopyHtmlTransform[];
  /**
   * Both directions' contributions, each with the name of the extension that
   * made it, in registration order. For a format package that reports which
   * extension handled what; one that only needs the handlers reads
   * `getExportContributions()` or `getImportContributions()`.
   */
  getFormatContributions(): FormatContribution[];
  /**
   * Names of doc-level attributes declared by extensions via `addDocAttrs()`.
   *
   * Used by collab bindings as a whitelist of syncable attrs — attrs not in
   * this list are private to the local editor and must not cross the wire.
   * Returned as a fresh array; callers may mutate the result.
   */
  getDocAttrNames(): string[];
  /**
   * Inline node strategies, by node type name. On the base contract because
   * measuring an inline atom is layout, not paint — a headless caller that lays
   * a document out must be able to reach a strategy, and it holds this interface
   * rather than the class.
   */
  readonly inlineRegistry: InlineRegistry;
  /**
   * Look up a registered extension by name. Returns `null` when the
   * extension is not present. Callers that need typed options should narrow
   * with a runtime guard — the return type widens to the un-parameterised
   * `Extension` because the manager has no compile-time link from `name`
   * to option shape.
   */
  findExtension(name: string): Extension | null;
  /**
   * Run asynchronous work and write its result at a position that survives
   * whatever happens meanwhile.
   *
   * The seam for an extension that must fetch before it can edit. Without it
   * the position captured at dispatch is stale when the answer arrives — so
   * the write lands on text the author has since selected, and replaces it —
   * and a write into a read-only or destroyed editor vanishes or lands on a
   * state nobody will save. `onAbandoned` says which of those happened.
   */
  deferEdit<T>(options: DeferredEditOptions<T>): void;
  /**
   * Run a command named by a declared spec — a `ToolbarItemSpec` or a
   * `SlashCommandSpec` — with the arguments it carries.
   *
   * Those specs are data: they name a command rather than closing over one, so
   * the surface that renders them dispatches by name. An unknown name returns
   * false, like any command that did not run — a spec can name a command from
   * an extension this editor was not built with.
   */
  runCommand(name: keyof SafeFlatCommands, args?: unknown[]): boolean;
  /**
   * The listable half of the menu, ordered by `group` then `order`.
   *
   * Entries that must be searched come from `resolveSlashCommands` instead.
   */
  getSlashCommands(): SlashCommandSpec[];
  /**
   * Ask every registered resolver what matches `query`.
   *
   * Throws `signal.reason` if the query was abandoned — before the resolvers
   * run, and again once they answer, so a resolver that ignores its signal
   * still cannot replace the entries for the query the reader is now on.
   * A caller that holds the result is holding entries for a live query.
   *
   * A resolver that rejects is dropped from the round with a warning. One
   * provider being down must not empty the menu — the formatting commands have
   * to still be there when the network is not.
   */
  resolveSlashCommands(query: string, signal: AbortSignal): Promise<SlashCommandSpec[]>;
}

/**
 * The full view editor interface — adds canvas overlay and DOM methods.
 * Implemented only by `Editor` (browser).
 *
 * Extensions receive this in `onViewReady(editor: IEditor)`, which the engine
 * only fires in browser `Editor`. Never reach for view APIs from
 * `onEditorReady`; declare `onViewReady` instead.
 */
export interface IEditor extends IBaseEditor {
  /** Surface registry — plugins register and activate surfaces for multi-surface editing. */
  readonly surfaces: SurfaceRegistry;
  /** Register a canvas draw function for the overlay layer. Returns unregister. */
  addOverlayRenderHandler(handler: OverlayRenderHandler): () => void;
  /**
   * Say what the pointer looks like at a point — over something an extension
   * paints or owns, such as a field a viewer can complete. The first resolver
   * to answer wins; answer `null` to defer. Returns unregister.
   */
  addPointerCursor(resolve: PointerCursorResolver): () => void;
  /**
   * The kind-tagged, capability-carrying view of the active selection. UI reads
   * this instead of `instanceof`-ing the ProseMirror selection.
   */
  getSelectionDescriptor(): SelectionDescriptor;
  /**
   * Node actions for the active selection, resolved and filtered against the
   * current surface state. Used by UI to render node gutters / context menus.
   */
  getNodeActions(): ResolvedNodeAction[];
  /**
   * Execute a NodeAction by ID against the current selection context.
   * Throws if the action is not applicable or is currently disabled.
   */
  runNodeAction(id: string): Promise<void>;
  /**
   * Describe a specific selection (not necessarily the active one). Pass `owner`
   * when the selection belongs to a surface other than the active one, so it is
   * resolved against the state/schema that owns it. Defaults to the active
   * surface.
   */
  describeSelection(
    selection: Selection,
    owner?: { state: EditorState; surfaceId: string },
  ): SelectionDescriptor;
  /** Current document layout (lazily recomputed when dirty). */
  get layout(): DocumentLayout;
  /**
   * Convert a doc position range to a viewport DOMRect.
   * Returns null if the positions are not in the CharacterMap yet or if no
   * page element lookup has been registered (i.e. editor not mounted).
   */
  getViewportRect(from: number, to: number): DOMRect | null;
  /**
   * The first of `getNodeViewportRects(docPos)`, or null when the node has no
   * fragment on a mounted page. For an image this is its full render bounds —
   * not the cursor-sized glyph `getViewportRect` gives — so rect.bottom is the
   * correct anchor for a popover.
   */
  getNodeViewportRect(docPos: number): DOMRect | null;
  /**
   * Viewport rects for every painted fragment of the node at `docPos`, in page
   * order — a table split across pages has one per page. Image-like nodes have
   * one. Empty when the node is not laid out.
   */
  getNodeViewportRects(docPos: number): DOMRect[];
  /**
   * The same fragments in page units, each with its page — what to test a
   * `PagePoint` (a `"press"`, say) against, at any zoom.
   */
  getNodeRects(docPos: number): ObjectRectEntry[];
  /**
   * Viewport rects for each line the range `[from, to)` paints on, in page and
   * line order — `Range.getClientRects()` for the canvas. A link wrapped onto
   * two lines, or across a page, has one per line. Empty when nothing in the
   * range is painted on a mounted page.
   */
  getRangeViewportRects(from: number, to: number): DOMRect[];
  /** What the pointer is over, innermost first. Empty when over nothing. */
  getHoverTargets(): readonly HoverTarget[];
  /**
   * Current viewport DOMRect of the scrollable container, or null when no
   * scroll container is attached. Popover controllers use this to hide when
   * the anchor scrolls above/below the visible content area.
   */
  getScrollContainerRect(): DOMRect | null;
  /**
   * Select the inline node at docPos using a ProseMirror NodeSelection.
   * Falls back to selection.moveCursorTo if the position is not selectable.
   */
  selectNode(docPos: number): void;
  /**
   * The screen position of a page's top-left corner. Null when not mounted.
   * A page-unit offset from it is `offset × zoom` screen pixels.
   */
  getPageScreenPosition(page: number): { screenLeft: number; screenTop: number } | null;
  /** The factor the document is shown at: 1 is 100%. Screen pixels per page unit. */
  readonly zoom: number;
  /**
   * Scroll so the doc range [from, to] is visible — centered when it fits
   * the viewport, top-pinned when taller. Completes a partial streamed
   * layout first if the target lies beyond the laid-out region. Returns
   * false when the range cannot be located (not mounted, no coords).
   */
  scrollRangeIntoView(from: number, to?: number): boolean;
  /** Trigger a redraw without a state change (e.g. on awareness update). */
  redraw(): void;
  /**
   * Invalidate the layout cache and trigger a re-layout on next paint.
   * `remeasure` measures every block again — what a strategy measures from
   * changed outside the document.
   */
  invalidateLayout(options?: { remeasure?: boolean }): void;
  /**
   * Synchronously complete any streamed partial layout.
   * Serialization paths should call this before reading `layout.pages`.
   */
  ensureFullLayout(): void;
  /** Build an isolated full layout using the export's resolved faces and metrics. */
  layoutForExport?(doc: Node, fonts: LayoutFontResolver, measurer?: TextMeasurerLike): DocumentLayout;
  /**
   * Signal that the editor is (or is no longer) ready to render.
   * Call setReady(false) before a collaborative provider connects to suppress
   * layout/paint during Y.js sync. Call setReady(true) from onSynced to do
   * one fast chunked layout of the complete document.
   */
  setReady(ready: boolean): void;
  /**
   * Whether the document can be shown yet. Changes are surfaced via subscribe() so
   * useEditorState() picks them up automatically:
   *
   *   const loadingState = useEditorState({
   *     editor,
   *     selector: (ctx) => ctx.editor.loadingState,
   *     equalityFn: Object.is,
   *   });
   *
   *  'syncing'   — nothing honest to paint yet: a shared document has not
 *                 synced, or the faces it is written in are still installing
   *  'rendering' — first pages visible, idle layout running in background
   *  'ready'     — fully loaded
   */
  get loadingState(): "syncing" | "rendering" | "ready";
  /** Selection controller — cursor movement, word/line navigation, selection. */
  readonly selection: SelectionController;
  /**
   * Cursor blink controller. Use `cursorManager.isVisible` to gate overlay
   * painting on the current blink phase, and `cursorManager.resetSilent()` to
   * restart the cycle after a programmatic edit so the caret shows immediately
   * without an extra repaint. Only exposed on `IEditor` because blink is a
   * view-layer concern — `ServerEditor` has no cursor.
   */
  readonly cursorManager: CursorManager;
}

/**
 * Declares how a mark extension modifies the CSS font string.
 * Called by resolveFont for each mark on a text node.
 */
export type FontModifier = (parsed: ParsedFont, attrs: Record<string, unknown>) => void;

// ── Markdown parser / serializer types ────────────────────────────────────────

/**
 * Minimal markdown-it Token interface.
 * Avoids @types/markdown-it as a hard peer dep — covers all attributes used
 * by built-in token handlers (tag, info, attrGet).
 */
export interface MarkdownToken {
  attrGet(name: string): string | null;
  /** e.g. "h1", "h2" for heading tokens */
  tag: string;
  /** Fenced code block language hint */
  info: string;
}

/**
 * ParseSpec for prosemirror-markdown's MarkdownParser.
 * Maps a markdown-it token name to a ProseMirror node or mark.
 */
export interface MarkdownParserTokenSpec {
  /** Map to a self-closing ProseMirror node (e.g. "horizontalRule") */
  node?: string;
  /** Map to a ProseMirror block node — the parser looks for <name>_open / <name>_close tokens */
  block?: string;
  /** Map to a ProseMirror mark — the parser looks for <name>_open / <name>_close tokens */
  mark?: string;
  attrs?: Record<string, unknown> | null;
  getAttrs?: (tok: MarkdownToken) => Record<string, unknown> | null;
  /** Silently skip this token (for self-closing tokens without a schema equivalent) */
  ignore?: boolean;
  /** Token has no separate close token (e.g. code_block) */
  noCloseToken?: boolean;
}

/** Node serializer function for prosemirror-markdown's MarkdownSerializer. */
export type MarkdownNodeSerializer = (
  state: MarkdownSerializerState,
  node: Node,
  parent: Node,
  index: number,
) => void;

/** Mark serializer spec for prosemirror-markdown's MarkdownSerializer. */
export interface MarkdownMarkSerializer {
  open:
    | string
    | ((
        state: MarkdownSerializerState,
        mark: Mark,
        parent: Node,
        index: number,
      ) => string);
  close:
    | string
    | ((
        state: MarkdownSerializerState,
        mark: Mark,
        parent: Node,
        index: number,
      ) => string);
  mixable?: boolean;
  expelEnclosingWhitespace?: boolean;
  escape?: boolean;
}

/** Combined serializer rules contributed by one extension. */
export interface MarkdownSerializerRules {
  nodes?: Record<string, MarkdownNodeSerializer>;
  marks?: Record<string, MarkdownMarkSerializer>;
}

/**
 * A single block-level markdown pattern contributed by an extension.
 * PasteTransformer tries custom rules before its built-in heading/list handlers.
 *
 * @example
 * // HorizontalRule contributing "---" → horizontalRule node
 * {
 *   pattern: /^---+$/,
 *   createNode(match, schema) { return schema.nodes.horizontalRule?.create() ?? null; },
 * }
 */
/**
 * Rewrites a pasted slice before it is inserted. Contributed via
 * `addPasteTransforms`; return the slice unchanged to decline.
 */
export type PasteTransform = (slice: Slice) => Slice;

/**
 * Rewrites pasted HTML in place, before it is parsed into a slice. Contributed
 * via `addPasteHtmlTransforms`; leave the tree untouched to decline.
 */
export type PasteHtmlTransform = (root: HTMLElement) => void;

/**
 * Rewrites copied HTML in place, before it reaches the clipboard. Contributed
 * via `addCopyHtmlTransforms`; leave the tree untouched to decline. `root`
 * wraps the copied markup: edit what it holds, since a selection that writes
 * its own form (a cell selection's table) is copied without the wrapper.
 * Must not throw — copy has already claimed the clipboard when it runs.
 */
export type CopyHtmlTransform = (root: HTMLElement, copied: CopiedRange) => void;

/**
 * Where copied markup came from: the document, the ranges of it the
 * selection covered, in document order, and the span of the document the
 * markup's outermost node covers: the whole document for a copied slice,
 * which carries the selection's parents, or a table for copied cells.
 */
export interface CopiedRange {
  readonly doc: Node;
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
  readonly within: { readonly from: number; readonly to: number };
}

/**
 * How pasted files of one kind become a node, declared by the extension that
 * owns the node (`addPasteFiles`, keyed by node type name). Core reads or
 * uploads each file to a `src`, gates it as an image URL and measures it; a
 * placeholder holds its place meanwhile.
 */
export interface PasteFileSpec {
  /** Whether this node takes a pasted file. */
  accepts(file: File): boolean;
  /** The placeholder's attrs while the file resolves; `id` marks it. */
  pending(id: string): Record<string, unknown>;
  /** The placeholder's `id`, or null for any other node. */
  pendingIdOf(node: Node): string | null;
  /** The node's attrs once the file has a `src` and a size. */
  resolved(file: { src: string; width: number; height: number }): Record<string, unknown>;
}

/** A node type and the pasted files it takes. */
export interface PasteFileHandler {
  node: string;
  spec: PasteFileSpec;
}

/**
 * Describes a toolbar button declared by an extension.
 * Core data only — no React, no DOM.
 */
export interface ToolbarItemSpec {
  /**
   * The command name to call on editor.commands.
   *
   * Typed against the augmented `Commands<ReturnType>` interface — extensions
   * that contribute toolbar items must also `declare module "@scrivr/core"`
   * to add their commands. Without an augmented Commands interface this falls
   * back to `string`.
   */
  command: keyof SafeFlatCommands;
  /** Extra arguments passed verbatim to the command when this item is activated */
  args?: unknown[];
  /** Display content, e.g. "B" or "I" */
  label: string;
  /** Tooltip text, e.g. "Bold (⌘B)" */
  title: string;
  /** Inline style applied to the label element — useful for color swatches */
  labelStyle?: Record<string, string | number>;
  /**
   * Logical group name — the Toolbar renders a divider between adjacent items
   * that belong to different groups. Extensions in the same visual section
   * should share a group name (e.g. "format", "heading", "size", "family").
   */
  group?: string;
  /** Returns true when this item should appear active/pressed. */
  isActive: (state: ToolbarState) => boolean;
}

/** A node around the caret's block: its type name and attrs. */
export interface BlockAncestor {
  type: string;
  attrs: Record<string, unknown>;
}

/**
 * The node holding the selection's start — its textblock for a text
 * selection, the cell for a cell selection — and the nodes around it,
 * innermost first.
 */
export interface BlockInfo {
  blockType: string;
  blockAttrs: Record<string, unknown>;
  ancestors: BlockAncestor[];
}

/**
 * What a toolbar item reads to show itself pressed: the marks at the caret
 * (on every character of a range) and its block: `blockType`/`blockAttrs` the
 * caret's own textblock, `ancestors` the nodes around it, innermost first (a
 * list item, its list, a table cell…).
 */
export interface ToolbarState extends BlockInfo {
  activeMarks: string[];
  /** Attrs of each active mark, by mark name, e.g. `{ color: { color: "#dc2626" } }`. */
  activeMarkAttrs: Record<string, Record<string, unknown>>;
}

// ── Slash commands ─────────────────────────────────────────────────────────────

/**
 * An entry in the "/" menu, declared by the extension that owns what it
 * inserts. A command name and arguments, never a closure — the same refusal
 * `ToolbarItemSpec` makes, and what lets a host sort, filter and render these
 * without holding editor internals.
 */
export interface SlashCommandSpec {
  /** Namespaced, stable, unique across extensions — e.g. "clause.insert". */
  id: string;
  /** The entry's name, as the reader reads it. */
  label: string;
  /** Longer text under the label. */
  description?: string;
  /** Logical grouping; renderers draw dividers between groups. */
  group?: string;
  /** Lower sorts first within a group. Defaults to `DEFAULT_SLASH_ORDER`. */
  order?: number;
  /**
   * The command name to call on editor.commands, typed against the augmented
   * `Commands<ReturnType>` interface the same way `ToolbarItemSpec.command` is.
   */
  command: keyof SafeFlatCommands;
  /** Extra arguments passed verbatim to the command when the entry is chosen. */
  args?: unknown[];
}

/** Where a spec sorts within its group when it states no `order`. */
export const DEFAULT_SLASH_ORDER = 100;

/**
 * Answers the entries that have to be searched rather than listed — a clause
 * library, a document index, anything whose set is not known up front.
 *
 * `signal` is required rather than optional: an author typing `conf` issues
 * four searches, and without cancellation the menu shows whichever response
 * happens to arrive last.
 */
export type SlashCommandResolver = (
  query: string,
  signal: AbortSignal,
) => Promise<SlashCommandSpec[]>;

/**
 * What one extension contributes to the slash menu.
 *
 * Two fields rather than one async function. `items` is known up front and
 * paints on the first frame; `resolve` is I/O, and only that half needs a
 * spinner. Folding them together would push the formatting commands through a
 * promise for no reason, or weaken the synchronous guarantee the static path
 * gives a renderer.
 *
 * An extension returns a list of these, so one fronting several sources gives
 * each source its own resolver.
 */
export interface SlashCommandContribution {
  /** Always offered; the host filters them against the query. */
  items?: SlashCommandSpec[];
  /** Query-driven. Called as the author types; may be cancelled. */
  resolve?: SlashCommandResolver;
}

// ── Mark decorator ─────────────────────────────────────────────────────────────

/**
 * The bounding box of a text span as rendered on the canvas.
 * Coordinates are page-local (not scroll-adjusted).
 */
export interface SpanRect {
  x: number;
  y: number;        // baseline y
  width: number;
  ascent: number;   // pixels above baseline
  descent: number;  // pixels below baseline
  /** Attributes from the mark that triggered this decorator */
  markAttrs: Record<string, unknown>;
}

/**
 * Visual hooks for a mark — runs during canvas rendering.
 *
 * The renderer draws glyphs in this order for each span:
 *   1. decoratePre  (all marks)    — backgrounds, highlights
 *   2. fillText                    — the actual text
 *   3. decoratePost (all marks)    — overlays, strikethrough, underline
 *
 * Both methods are optional. A mark that only affects font metrics (bold, italic)
 * doesn't need a decorator at all — StyleResolver handles those via font string.
 */
export interface MarkDecorator {
  /**
   * Decorations painted before the text. Receives the resolved theme and the
   * effective text color for this span (color mark wins, theme.defaultText
   * falls through). Use `effectiveTextColor` for decorations that should
   * follow the underlying text color (underline, strikethrough); use
   * specific `theme.*` tokens for decorations that have their own colors
   * (highlight, link).
   */
  decoratePre?(
    ctx: CanvasRenderingContext2D,
    rect: SpanRect,
    theme: ResolvedTheme,
    effectiveTextColor: string,
  ): void;
  /**
   * Returns a CSS color string to use as fillStyle when drawing this span's text,
   * or undefined to keep the default. Called before decoratePre, so the
   * effectiveTextColor passed to decoratePre/decoratePost reflects this
   * decorator's choice. This is the *authored* colour: it beats any
   * `decorateDefaultFill` on the same span. Between two authored fills the
   * last colour accepted by the drawing context wins. Invalid colours are
   * ignored so they cannot suppress a valid default or inherit stale ink.
   *
   * Receives `theme` so decorators that map to a theme token (Link → theme.link)
   * can resolve at paint time without capturing the editor instance.
   */
  decorateFill?(rect: SpanRect, theme: ResolvedTheme): string | undefined;
  /**
   * The colour this mark gives a span when nobody chose one — a link's blue,
   * say. Loses to any `decorateFill`, whatever order the marks arrive in, so
   * a coloured link keeps its colour. Implement this rather than
   * `decorateFill` when the colour expresses what the mark *is* rather than
   * what the author picked. Invalid colours are ignored, as for decorateFill.
   */
  decorateDefaultFill?(rect: SpanRect, theme: ResolvedTheme): string | undefined;
  decoratePost?(
    ctx: CanvasRenderingContext2D,
    rect: SpanRect,
    theme: ResolvedTheme,
    effectiveTextColor: string,
  ): void;
}

// ── Input handler ─────────────────────────────────────────────────────────────

/**
 * Narrow interface for editor-level navigation.
 * Extensions import this instead of the full Editor class to avoid circular deps.
 */
export interface EditorNavigator {
  moveLeft(extend?: boolean): void;
  moveRight(extend?: boolean): void;
  moveUp(extend?: boolean): void;
  moveDown(extend?: boolean): void;
  moveWordLeft(extend?: boolean): void;
  moveWordRight(extend?: boolean): void;
  moveToLineStart(extend?: boolean): void;
  moveToLineEnd(extend?: boolean): void;
  moveToDocStart(extend?: boolean): void;
  moveToDocEnd(extend?: boolean): void;
  deleteWordBackward(): void;
  deleteWordForward(): void;
}

/**
 * Handler for an editor-level key event.
 * Receives a navigator (the Editor) and the raw KeyboardEvent.
 * Return true when handled — the caller will preventDefault().
 */
export type InputHandler = (nav: EditorNavigator, e: KeyboardEvent) => boolean;

/**
 * A CSS cursor for a point on a page, or `null` to defer. `objectPos` is the
 * document position of the inline object under the point, if any.
 */
export type PointerCursorResolver = (at: { point: PagePoint; objectPos: number | null }) => string | null;

// ── Extension context ─────────────────────────────────────────────────────────

/**
 * Context available in Phase 1 callbacks (addNodes, addMarks).
 * Schema is not available yet — it's still being built.
 */
export interface Phase1Context<Options = object> {
  readonly name: string;
  readonly options: Options;
}

/**
 * Context passed as `this` to Phase 2 callbacks (addKeymap, addCommands, addProseMirrorPlugins).
 * The Schema is available because Phase 1 has already run for all extensions.
 */
export interface ExtensionContext<Options = object> extends Phase1Context<Options> {
  readonly schema: Schema;
  /**
   * The editor these contributions belong to.
   *
   * A thunk, not a value: contexts are built while the editor is still being
   * constructed, so this is valid inside a command body — which runs later —
   * and not while `addCommands()` itself is executing.
   *
   * Reach for it only when a contribution genuinely needs the editor rather
   * than the `state` it is handed; the case it exists for is work that
   * finishes after an await, where the state a command received is stale.
   * Throws when no editor owns the manager, which is only true in a test that
   * built one directly.
   */
  readonly editor: () => IBaseEditor;
}

/**
 * Context passed as `this` to `addInitialDoc()`. Runs after every extension has
 * fully resolved, so the merged markdown parser tokens are available — letting
 * extensions seed the document from markdown without an editor instance.
 */
export interface InitialDocContext<Options = object> extends Phase1Context<Options> {
  readonly schema: Schema;
  /**
   * Parse a markdown string into a ProseMirror document using the merged token
   * map from all registered extensions. Same algorithm as `editor.parseMarkdown()`.
   */
  parseMarkdown(text: string): Node;
}

/**
 * Runtime context handed to an extension's clone handler. See
 * `ExtensionConfig.addCloneHandlers`.
 */
export interface CloneHandlerContext {
  /** The document after core `nodeId` re-key on nodes/marks + prior handlers. */
  doc: Node;
  /**
   * old id → new id accumulated so far (core `nodeId` re-keys first, then each
   * handler in registration order). Read it (`get` / `getByType`) to rewrite
   * references that point at a nodeId. To add your OWN id space, call
   * `recordId()` — it keeps the map complete and typed for `getByType()`.
   */
  idMap: CloneIdMap;
  /**
   * Mint a fresh extension-owned id. Supplying its type and old value also
   * routes the request through the caller's `clone.generate` function.
   */
  newId(typeName?: string, oldId?: string): string;
  /** Record an extension-owned mapping for typed lookup as `kind: "custom"`. */
  recordId(typeName: string, oldId: string, newId: string): void;
  /** The built schema, for constructing replacement nodes/marks. */
  schema: Schema;
}

/**
 * A document-clone participation hook. Runs when an editor is created with
 * `clone`, AFTER core has re-minted every `nodeId` on nodes and marks. Use it
 * to re-key id spaces the `nodeId` convention doesn't cover, or to rewrite
 * references that point at a nodeId. Return a transformed doc, or nothing to
 * leave it unchanged. Contributed via `addCloneHandlers`.
 */
export type CloneHandler = (ctx: CloneHandlerContext) => Node | void;

// ── Extension config (what you pass to Extension.create) ─────────────────────

/** An attribute of the document itself, as `addDocAttrs` declares it. */
export interface DocAttributeSpec extends AttributeSpec {
  /**
   * The attribute helps an editor work and is no part of what the document
   * says: a seal leaves it out of the content and its hash, and in a shared
   * document it reaches everyone but no undo takes it back.
   */
  bookkeeping?: boolean;
  /**
   * A seal leaves the attribute out while it holds its default. Set it on an
   * attribute added once documents may have been sealed without it, so an
   * untouched one still matches its seal.
   */
  omittedWhenUnset?: boolean;
}

export interface ExtensionConfig<Options = object> {
  name: string;

  /** Default options — shallow-merged with consumer overrides via configure() */
  defaultOptions?: Partial<Options>;

  // ── Phase 1: Schema ─────────────────────────────────────────────────────────
  // Called with `this = Phase1Context` — options available, schema is not yet built.

  /** Contribute ProseMirror node specs. Keys become schema node type names. */
  /**
   * Precedence for this extension's keybindings. Higher runs first.
   *
   * Colliding bindings are **chained**, not overridden: a command returning
   * `false` means "not applicable here" and delegates to the next binding for
   * that key. Priority decides who gets first refusal, which is how one key
   * carries several meanings — Tab is cell navigation inside a table, code
   * indentation inside a code block, and list indentation inside a list.
   *
   * Context-specific handlers outrank general fallbacks. Use `KeymapPriority`
   * rather than bare numbers. Ties resolve by registration order.
   *
   * This is deliberately separate from the extension list's order: that order
   * already means something for the schema (ProseMirror fills `block+` with the
   * first registered block type), and one list cannot encode two orderings.
   *
   * @default KeymapPriority.default (100)
   */
  keymapPriority?: number;

  /**
   * Sub-extensions this extension is composed of. The manager flattens them
   * into its own list before any other phase runs, so a bundle never has to
   * forward its children's contributions by hand — every `add*` hook a child
   * declares is collected exactly as if the consumer had listed it directly.
   *
   * Children resolve in the order returned, immediately after their parent, so
   * an extension listed after the bundle still layers on top of everything the
   * bundle brought. Flattening is recursive: a bundle may contain a bundle.
   *
   * This is the hook that keeps `StarterKit` honest — without it, each new
   * contribution seam has to be re-plumbed through the bundle or it silently
   * vanishes for everyone using the default kit.
   */
  addExtensions?(this: Phase1Context<Options>): Extension[];

  /**
   * Contribute ProseMirror node specs. Keys become schema node type names.
   *
   * Alongside the ProseMirror spec, a node declares how it participates in
   * layout via `layout` (see `NodeLayout`) — a dimension independent of what
   * the node means in the document tree. A node that occupies its own box is
   * `{ kind: "block" }` (the default) and registers a painter through
   * `addLayoutHandlers`. A node that exists structurally but has no visual box
   * of its own is `{ kind: "transparent" }`: it stays in the tree, and its
   * children are laid out into the enclosing flow as if it weren't there. A
   * node whose content is blocks must declare `{ kind: "block" }` explicitly to
   * keep its own box and painter; left undeclared, its blocks are laid out in
   * its place.
   */
  addNodes?(this: Phase1Context<Options>): Record<string, ScrivrNodeSpec>;

  /** Contribute ProseMirror mark specs. Keys become schema mark type names. */
  addMarks?(this: Phase1Context<Options>): Record<string, MarkSpec>;

  /**
   * Contribute attributes to the `doc` node at schema-build time.
   * Duplicate attr names across extensions throw at build time.
   * Write attrs via `tr.setDocAttribute(name, value)`.
   *
   * Example:
   *   addDocAttrs() { return { headerFooter: { default: null } }; }
   */
  addDocAttrs?(this: Phase1Context<Options>): Record<string, DocAttributeSpec>;

  /**
   * Contribute a page chrome band (header, footer, footnote strip, margin notes).
   * The aggregator calls `measure()` every layout iteration and `render()` per
   * page during paint. Extensions that want multiple bands split into multiple
   * extensions (one contribution per extension).
   *
   * Example:
   *   addPageChrome() {
   *     return {
   *       name: "headerFooter",
   *       measure(input, ctx) { return { topForPage: () => 36, bottomForPage: () => 24, stable: true }; },
   *       render(ctx) { ctx.ctx.fillText("header", 72, ctx.metrics.headerTop); },
   *     };
   *   }
   */
  addPageChrome?(this: Phase1Context<Options>): PageChromeContribution;

  /**
   * Contribute the page-level layout config (size, margins, pageless toggle).
   * Phase 1 — runs before schema is built; read `this.options` to derive the
   * config. Return `undefined` when this extension shouldn't contribute (e.g.
   * StarterKit when `pagination: false` is set).
   *
   * Resolution: first non-undefined contribution wins. Multiple registered
   * extensions trigger a console warning naming all candidates.
   *
   * Future: when page config moves to `doc.attrs.pageSettings` (see
   * `project_page_config_to_docattrs` memory), this hook becomes the bridge —
   * an extension closes over the editor and returns `state.doc.attrs.pageSettings`
   * from a runtime variant of this lane. For now, it's static per editor build.
   *
   * Example:
   *   addPageConfig() {
   *     return { pageWidth: 816, pageHeight: 1056, margins: { top: 72, right: 72, bottom: 72, left: 72 } };
   *   }
   */
  addPageConfig?(this: Phase1Context<Options>): PageConfig | undefined;

  /**
   * Register the plugin as owner of one or more EditorSurfaces (headers,
   * footnote bodies, etc.). `owner` must be unique across extensions; the
   * ExtensionManager throws on collisions. Surfaces themselves are created
   * lazily by the plugin (e.g. on first activation) and registered via
   * `editor.surfaces.register(...)`.
   *
   * Lifecycle callbacks fired by SurfaceRegistry during `activate()`:
   *   - onCommit(prev)    — prev is dirty; persist to flow doc. Throws abort activation.
   *   - onDeactivate(prev) — prev is leaving; tear down editing state. Throws are logged.
   *   - onActivate(next)   — next just became active; focus/init. Throws are logged.
   */
  addSurfaceOwner?(this: Phase1Context<Options>): SurfaceOwnerRegistration;

  /**
   * Contribute format-specific export handlers as a format-keyed map. Each
   * key must match a `FormatHandlers` augmentation from a format package.
   * Without any format package imported the map type resolves to `{}` and no
   * keys can be added (type-safe). Extensions only contribute to formats
   * they care about — no need to list every format.
   */
  addExports?(this: Phase1Context<Options>): ExportContributionMap;

  /**
   * Contribute format-specific import handlers as a format-keyed map. Same
   * shape as `addExports` but for the inverse direction — `@scrivr/docx`
   * walks each loaded extension's `addImports().docx` when reading bytes
   * back into ProseMirror content. Keeping import and export on the same
   * extension means a single source of truth for what e.g. "Heading 1"
   * means in both directions.
   */
  addImports?(this: Phase1Context<Options>): ImportContributionMap;

  /**
   * Participate in document clone. Return handlers that re-key the extension's
   * own id spaces (custom attrs/marks the `nodeId` convention doesn't cover) or
   * rewrite references that point at a nodeId. Handlers run at clone time with
   * the schema and the accumulated old→new map in context. See `CloneHandler`.
   */
  addCloneHandlers?(this: Phase1Context<Options>): CloneHandler[];

  // ── Phase 2: Behaviour ──────────────────────────────────────────────────────
  // Called with `this = ExtensionContext` — the built schema is available.

  /** Return ProseMirror plugins (input rules, decorations, state fields, etc.) */
  addProseMirrorPlugins?(this: ExtensionContext<Options>): Plugin[];

  /**
   * Return an initial ProseMirror document to seed EditorState.create().
   * Called after every extension is fully resolved — `this.parseMarkdown(text)`
   * is available, useful when seeding from markdown. Used by ySyncPlugin to
   * match its internal doc mapping, and by `DefaultContent` for app-supplied
   * initial content. Return null to use the schema default.
   */
  addInitialDoc?(this: InitialDocContext<Options>): Node | null;

  /**
   * Keymap bindings. Keys are platform-agnostic shortcuts: "Mod-b", "Shift-Enter".
   * "Mod" resolves to Cmd on Mac, Ctrl elsewhere (handled by prosemirror-keymap).
   */
  addKeymap?(this: ExtensionContext<Options>): Record<string, Command>;

  /**
   * Named commands exposed on editor.commands.
   * Commands are functions that return a ProseMirror Command (state, dispatch, view?).
   *
   * @example
   * addCommands() {
   *   return {
   *     toggleBold: () => toggleMark(this.schema.marks.bold),
   *   };
   * }
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addCommands?(this: ExtensionContext<Options>): Record<string, (...args: any[]) => Command>;

  // ── Phase 3: Layout ─────────────────────────────────────────────────────────
  // Block extensions only. Inline extensions use addMarkDecorators instead.

  /**
   * Map of node type name → BlockStrategy.
   * Each entry is registered in BlockRegistry so PageRenderer can dispatch
   * rendering to the correct strategy per block type.
   *
   * Simple extensions (one block type) return `{ [this.name]: strategy }`.
   * Aggregating extensions like StarterKit merge strategies from inner extensions.
   *
   * @example
   * addLayoutHandlers() {
   *   return { paragraph: TextBlockStrategy };
   * }
   */
  addLayoutHandlers?(this: Phase1Context<Options>): Record<string, BlockStrategy>;

  /**
   * Map of node type name → InlineStrategy.
   * Each entry is registered in InlineRegistry so TextBlockStrategy can dispatch
   * rendering of inline object spans (images, widgets) to the correct strategy.
   *
   * @example
   * addInlineHandlers() {
   *   return { image: createInlineImageStrategy() };
   * }
   */
  addInlineHandlers?(this: Phase1Context<Options>): Record<string, InlineStrategy>;

  /**
   * Painters for the markers this extension's wrappers hang (see
   * `WrapperLayout`), by the key a `BlockMarker` names: canvas and PDF side by
   * side, so a marker draws the same on screen and in the file.
   *
   * @example
   * addMarkerPainters() {
   *   return { checkbox: { canvas: (ctx, marker) => …, pdf: (marker, ctx) => … } };
   * }
   */
  addMarkerPainters?(this: Phase1Context<Options>): Record<string, MarkerPainter>;

  /**
   * Block styles contributed by this extension.
   * Merged into the FontConfig used by layoutDocument.
   * Keys are node type names or compound keys like "heading_1".
   */
  addBlockStyles?(this: Phase1Context<Options>): Record<string, BlockStyle>;

  // ── Phase 4: Render ─────────────────────────────────────────────────────────

  /**
   * Visual decorators for mark types.
   * Keys are mark type names (e.g. "highlight", "strikethrough").
   *
   * Bold and italic don't need decorators — they're handled by StyleResolver
   * changing the font string. Use decorators for visual-only effects.
   */
  addMarkDecorators?(this: Phase1Context<Options>): Record<string, MarkDecorator>;

  /**
   * Declares how this extension's marks modify the font string.
   * Keys are mark type names, values are FontModifier functions.
   *
   * Only implement for mark extensions that affect text metrics (bold, italic,
   * font size, font family). Visual-only effects use addMarkDecorators instead.
   */
  addFontModifiers?(this: Phase1Context<Options>): Map<string, FontModifier>;

  /**
   * Toolbar buttons this extension contributes.
   * Data only — the UI layer renders them however it wants.
   */
  addToolbarItems?(this: Phase1Context<Options>): ToolbarItemSpec[];

  /**
   * Slash-menu entries this extension contributes — declared where the node is
   * defined, so the menu that inserts a thing is owned by whoever owns it.
   * Data only, like `addToolbarItems`.
   */
  addSlashCommands?(this: Phase1Context<Options>): SlashCommandContribution[];

  /**
   * Node actions this extension contributes (contextual operations on its nodes).
   * Actions are registered against a selection kind, evaluated on selection
   * changes, and exposed via `editor.getNodeActions()`.
   */
  addNodeActions?(this: Phase1Context<Options>): NodeActionContribution[];

  /**
   * Selection behaviors this extension owns — how its selection kind is
   * described, painted, and dragged. Lets tables, images, and custom nodes
   * drive selection on their own terms without patching the renderer or pointer
   * controller. Registered before core built-ins, so an extension can override.
   */
  addSelectionBehavior?(this: Phase1Context<Options>): SelectionBehavior[];

  /**
   * Semantic hit testers — turn a pointer position into a `HitTarget` (e.g. a
   * table adds a "table-cell" target). Consulted by descending priority; the
   * pointer controller delegates the gesture based on the winning target.
   */
  addHitTester?(this: Phase1Context<Options>): HitTester[];

  /**
   * Hover resolvers — claim a mark (link) or a node (table cell) under the
   * pointer as a `HoverTarget`. Unlike hit testers, every claim is kept: the
   * pointer over a link in a cell is over the link, the cell and the table.
   */
  addHoverResolvers?(this: Phase1Context<Options>): HoverResolver[];

  /**
   * Pointer-gesture providers — begin a drag for a `HitTarget` this extension
   * owns (e.g. cell drag-select). Kept separate from `addSelectionBehavior` so
   * non-pointer selection kinds need not implement one.
   */
  addSelectionGesture?(this: Phase1Context<Options>): SelectionGestureProvider[];

  /**
   * Rewrite pasted content before it enters the document.
   *
   * Runs in `PasteTransformer` on the parsed slice, whatever the clipboard
   * flavour was — this is the engine's equivalent of ProseMirror's
   * `transformPasted` view prop, which never fires here because Scrivr has no
   * `EditorView`. Use it for anything that must not survive a copy verbatim:
   * re-minting identity attrs, stripping host-specific state.
   *
   * Transforms run in registration order, each seeing the previous one's output.
   */
  addPasteTransforms?(this: Phase1Context<Options>): PasteTransform[];

  /**
   * Rewrite pasted HTML before it is parsed.
   *
   * The slice-level `addPasteTransforms` runs after parsing, which is too late
   * for markup whose meaning lives in the tree shape — a `rowspan` says which
   * cells the row below does not have, and once parsed that row is merely
   * short. Use this for structure that has to be restated before ProseMirror
   * reads it; use `addPasteTransforms` for everything else.
   *
   * Transforms run in registration order, each seeing the previous one's edits.
   */
  addPasteHtmlTransforms?(this: Phase1Context<Options>): PasteHtmlTransform[];

  /**
   * Rewrite copied HTML before it reaches the clipboard.
   *
   * The counterpart to `addPasteHtmlTransforms`: what the schema states one
   * way and other editors read another (a merge as a cell per row versus one
   * `rowspan` cell) is restated here, or state that must stay in the editor is
   * stripped. Runs on every copy and cut, including a selection's own form
   * (a cell selection's table).
   *
   * Transforms run in registration order, each seeing the previous one's edits.
   */
  addCopyHtmlTransforms?(this: Phase1Context<Options>): CopyHtmlTransform[];

  /**
   * Pasted files this extension's nodes take, keyed by node type name: which
   * files, and the attrs of the placeholder and of the resolved node.
   */
  addPasteFiles?(this: Phase1Context<Options>): Record<string, PasteFileSpec>;

  /**
   * ProseMirror input rules (auto-format while typing).
   * Collected by ExtensionManager and wrapped in a single inputRules() plugin.
   * Phase 2 — schema is available via this.schema.
   *
   * @example
   * // Heading: "# " at start of block → heading level 1
   * textblockTypeInputRule(/^#\s$/, this.schema.nodes.heading, { level: 1 })
   */
  addInputRules?(this: ExtensionContext<Options>): InputRule[];

  /**
   * Token handlers for prosemirror-markdown's MarkdownParser.
   * Maps markdown-it token names to ProseMirror node/mark names.
   * Called during paste to parse incoming markdown text.
   * Phase 1 — no schema needed; schema is used at parse time.
   */
  addMarkdownParserTokens?(this: Phase1Context<Options>): Record<string, MarkdownParserTokenSpec>;

  /**
   * Serializer rules for prosemirror-markdown's MarkdownSerializer.
   * Used by exportToMarkdown() to convert this extension's nodes/marks to markdown text.
   * Phase 1 — no schema needed.
   */
  addMarkdownSerializerRules?(this: Phase1Context<Options>): MarkdownSerializerRules;

  /**
   * Engine lifecycle hook — called once after the editor's document engine
   * is fully initialised (EditorState created, all ProseMirror plugins
   * active). Runs in **both** browser `Editor` and headless `ServerEditor`.
   *
   * Use this for setup that operates on the document / commands / events /
   * plugin state — anything that doesn't need a view. Connect collaboration
   * providers, subscribe to state changes, register engine-side listeners.
   *
   * The editor parameter is `IBaseEditor` — the view-side APIs (overlays,
   * layout, redraw, selection, surfaces) are NOT available here. If your
   * extension also needs those, declare an `onViewReady` hook alongside this
   * one; the editor will call it after view infrastructure exists.
   *
   * Return a cleanup function that will be called when `editor.destroy()`
   * runs. Cleanup is collected in registration order and invoked in reverse.
   *
   * @example
   * onEditorReady(editor) {
   *   const unsub = editor.subscribe(() => syncDocToServer(editor.getState()));
   *   return unsub;
   * }
   */
  onEditorReady?(this: Phase1Context<Options>, editor: IBaseEditor): (() => void) | void;

  /**
   * View lifecycle hook — called once after the browser `Editor`'s view
   * infrastructure (layout, input bridge, surface registry, overlay layer)
   * is ready. **Never called on `ServerEditor`.**
   *
   * Use this for setup that touches view-only surface: `addOverlayRenderHandler`,
   * `redraw`, `selection`, `layout`, `surfaces`, `getViewportRect`,
   * `setReady`. The editor parameter is `IEditor` so all of those are
   * type-safe — no cast, no runtime guard.
   *
   * Fires after `onEditorReady`. Return a cleanup function; both hooks'
   * cleanups run together on `editor.destroy()`.
   *
   * @example
   * onViewReady(editor) {
   *   const unregister = editor.addOverlayRenderHandler(paintAiCaret);
   *   return unregister;
   * }
   */
  onViewReady?(this: Phase1Context<Options>, editor: IEditor): (() => void) | void;

  /**
   * Editor-level input handlers — for keys that need access to the editor
   * instance rather than just the ProseMirror state.
   *
   * Use this for navigation (arrow keys, Home/End) where visual line positions
   * from CharacterMap are needed. For document mutations, use addKeymap() instead;
   * where both bind a key, the input handler runs only if the keymap command
   * declines. A read-only editor runs input handlers, and no editing command.
   *
   * Return true to indicate the key was handled (prevents default + stops propagation).
   */
  addInputHandlers?(this: Phase1Context<Options>): Record<string, InputHandler>;
}

/** The name of an `ExtensionConfig` hook: every key but `name`, `defaultOptions` and `keymapPriority`. */
export type ExtensionHookName = Exclude<keyof ExtensionConfig, "name" | "defaultOptions" | "keymapPriority">;

/**
 * `this` inside a hook given to `extend`: the hook's usual context, plus
 * `parent` — the original extension's hook, called with the same context and
 * arguments, or `undefined` when the original declares none.
 */
export type ExtendHookContext<Context, Args extends unknown[], Result> = Context & {
  readonly parent: ((...args: Args) => Result) | undefined;
};

type ExtendHook<Hook> = Hook extends (this: infer Context, ...args: infer Args) => infer Result
  ? (this: ExtendHookContext<Context, Args, Result>, ...args: Args) => Result
  : never;

/**
 * What `Extension.extend` takes: any part of an `ExtensionConfig`. A hook
 * declared here replaces the original's and can reach it through
 * `this.parent`; one left out stays the original's.
 */
export type ExtendConfig<Options = object> = {
  /** The extended extension's name. Keys its hooks write literally stay; one built from `this.name` follows it. */
  name?: string;
  /** Merged over the extended extension's current, configured options. */
  defaultOptions?: Partial<Options>;
  keymapPriority?: number;
} & {
  [K in ExtensionHookName]?: ExtendHook<NonNullable<ExtensionConfig<Options>[K]>>;
};

// ── Resolved extension (internal — produced by Extension.resolve()) ───────────

export interface ResolvedExtension {
  name: string;
  /** Resolved keybinding precedence. See `ExtensionConfig.keymapPriority`. */
  keymapPriority: number;
  nodes: Record<string, ScrivrNodeSpec>;
  marks: Record<string, MarkSpec>;
  /**
   * Doc-level attribute contributions. See `ExtensionConfig.addDocAttrs`.
   */
  docAttrs: Record<string, DocAttributeSpec>;
  /** Page chrome contribution (header/footer/etc.) or null when absent. */
  pageChrome: PageChromeContribution | null;
  /**
   * Page-level layout config contribution (size, margins, pageless). `undefined`
   * when the extension chose not to contribute — either it didn't define
   * `addPageConfig`, or the hook returned `undefined`. The manager counts
   * actual non-undefined values for both the resolution and the multi-provider
   * warning, so an extension that opts out (e.g. `StarterKit.configure({
   * pagination: false })`) doesn't show up as a phantom provider.
   */
  pageConfig: PageConfig | undefined;
  /** Surface owner registration (plugin-owned edit regions) or null when absent. */
  surfaceOwner: SurfaceOwnerRegistration | null;
  /** Format-specific export handler contributions. Empty map when absent. */
  exports: ExportContributionMap;
  /** Format-specific import handler contributions. Empty map when absent. */
  imports: ImportContributionMap;
  /** Document-clone participation hooks. Empty when absent. */
  cloneHandlers: CloneHandler[];
  plugins: Plugin[];
  keymap: Record<string, Command>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  commands: Record<string, (...args: any[]) => Command>;
  /** Map of node type name → BlockStrategy, contributed by this extension. */
  layoutHandlers: Record<string, BlockStrategy>;
  /** Map of node type name → InlineStrategy, contributed by this extension. */
  inlineHandlers: Record<string, InlineStrategy>;
  /** Map of marker key → MarkerPainter, contributed by this extension. */
  markerPainters: Record<string, MarkerPainter>;
  /** Block styles contributed by this extension (merged into FontConfig). */
  blockStyles: Record<string, BlockStyle>;
  markDecorators: Map<string, MarkDecorator>;
  fontModifiers: Map<string, FontModifier>;
  toolbarItems: ToolbarItemSpec[];
  slashCommands: SlashCommandContribution[];
  nodeActions: NodeActionContribution[];
  selectionBehaviors: SelectionBehavior[];
  hitTesters: HitTester[];
  hoverResolvers: HoverResolver[];
  selectionGestures: SelectionGestureProvider[];
  inputHandlers: Record<string, InputHandler>;
  pasteTransforms: PasteTransform[];
  pasteHtmlTransforms: PasteHtmlTransform[];
  copyHtmlTransforms: CopyHtmlTransform[];
  pasteFiles: Record<string, PasteFileSpec>;
  inputRules: InputRule[];
  markdownParserTokens: Record<string, MarkdownParserTokenSpec>;
  markdownSerializerRules: MarkdownSerializerRules;
  /** Engine lifecycle callback — undefined when extension has no `onEditorReady`. */
  editorReadyCallback?: (editor: IBaseEditor) => (() => void) | void;
  /** View lifecycle callback — undefined when extension has no `onViewReady`. */
  viewReadyCallback?: (editor: IEditor) => (() => void) | void;
  /**
   * Lazy initial-doc factory — undefined when the extension has no
   * addInitialDoc(). The manager invokes this after every extension has
   * resolved, passing the schema + a shared parseMarkdown helper. The factory
   * closure injects the extension's own name/options before calling user code.
   */
  initialDocFactory?: (env: {
    schema: Schema;
    parseMarkdown(text: string): Node;
  }) => Node | null;
}
