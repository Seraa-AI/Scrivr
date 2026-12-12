import type { LayoutFontResolver } from "./fonts/layoutResolver";
import { parseFontSizePx, resolveActiveFontSize } from "./fonts/activeFontSize";
import { applyPageFont, blockFontOf, blockStyleOf } from "./layout/FontConfig";
import { parseFont, resolveFont, type ParsedFont } from "./layout/StyleResolver";
import {
	EditorState,
	Transaction,
	NodeSelection,
	type Selection,
} from "prosemirror-state";
import { SelectionController } from "./SelectionController";
import { anchoredOf, placementAttrs } from "./layout/AnchoredObjects";
import type {
	FontModifier,
	MarkDecorator,
	ToolbarItemSpec,
	ToolbarState,
	OverlayRenderHandler,
	PointerCursorResolver,
	IEditor,
} from "./extensions/types";
import type { Mark, Node as PmNode, Schema } from "prosemirror-model";
import { StarterKit } from "./extensions/StarterKit";
import { BlockRegistry } from "./layout/BlockRegistry";
import type { Extension } from "./extensions/Extension";
import type {
	ActiveFontFamily,
	FontFamilyOption,
	FontKey,
	FontProvider,
} from "./fonts/types";
import type { FontResolutionId } from "./fonts/layoutResolver";
import {
	resolvedKeyOf,
	usedResolutions,
	type FontShortfall,
} from "./fonts/collectFontRequests";
import { faceOf, primaryFamily } from "./fonts/layoutResolver";
import { DEFAULT_FONT_FAMILY } from "./layout/FontConfig";
import { CursorManager } from "./renderer/CursorManager";
import { SelectionRegistry } from "./selection/SelectionRegistry";
import {
	builtinSelectionBehaviors,
	defaultSelectionBehavior,
} from "./selection/behaviors";
import type {
	HitTarget,
	HitTester,
	HitTestContext,
	SelectionDescriptor,
	SelectionGesture,
	SelectionGestureProvider,
} from "./selection/types";
import type { HoverEvent, HoverResolver, HoverTarget } from "./hover/types";
import { mapHoverTarget, sameHoverTargets } from "./hover/types";
import { resolveHoverTargets } from "./hover/resolveHoverTargets";
import type { PagePoint } from "./layout/pagePoint";
import { resolvePointOwner, type PointOwner } from "./layout/pointOwnership";
import { regionAtCoords } from "./layout/regionHitTest";
import { nodeFragmentRects } from "./layout/nodeRects";
import { TextMeasurer, type TextMeasurerLike } from "./layout/TextMeasurer";
import { defaultPageConfig } from "./layout/PageLayout";
import { pageSettingsFrom, pageSettingsOf, resolvePageConfig, samePageConfig } from "./model/pageSettings";
import type { RecloneOptions } from "./model/assignBlockIds";
import type { PageConfig, DocumentLayout } from "./layout/PageLayout";
import type { FontConfig } from "./layout/FontConfig";
import { LayoutCoordinator } from "./layout/LayoutCoordinator";
import type { CharacterMap, ObjectRectEntry, RangeRect } from "./layout/CharacterMap";
import { InputBridge } from "./input/InputBridge";
import { PasteTransformer } from "./input/PasteTransformer";
import { BaseEditor } from "./BaseEditor";
import type { EditorEvents } from "./types/augmentation";
import { SurfaceRegistry } from "./surfaces/SurfaceRegistry";
import { NodeActionRegistry } from "./selection/NodeActionRegistry";
import type { NodeActionContext, ResolvedNodeAction } from "./selection/types";
import type { PageChromeContribution } from "./layout/PageMetrics";
import {
	installDragDebugOverlay,
	type DragDebugConfig,
} from "./renderer/DragDebugOverlay";
import { installAnchoredObjectDebugOverlay } from "./renderer/AnchoredObjectDebugOverlay";
import { resolveZoom, type ZoomRequest, type ZoomViewport } from "./renderer/zoom";
import {
	defaultEditorTheme,
	mergeEditorTheme,
	themeContainsCssVars,
	type EditorTheme,
	type ResolvedTheme,
} from "./model/theme";
import { resolveTheme, disposeProbe } from "./model/resolveTheme";

export type EditorChangeHandler = (state: EditorState) => void;

/**
 * Snapshot of the current selection — passed to the rendering layer so it
 * can draw both the cursor and selection highlights without importing
 * ProseMirror types.
 */
export interface SelectionSnapshot extends ToolbarState {
	/** The fixed end of the selection (doesn't move when you Shift+arrow) */
	anchor: number;
	/** The moving end — where the cursor is drawn */
	head: number;
	/** Math.min(anchor, head) — start of the highlighted range */
	from: number;
	/** Math.max(anchor, head) — end of the highlighted range */
	to: number;
	/** True when anchor === head (cursor only, no highlight) */
	empty: boolean;
}

export interface EditorOptions {
	/**
	 * Extensions that define the schema, keymap, and commands.
	 * Defaults to [StarterKit] — paragraph, heading, bold, italic, history.
	 */
	extensions?: Extension[];
	/**
	 * Optional initial document. Strings are parsed as markdown using the
	 * merged token map from all extensions; objects are parsed as ProseMirror
	 * JSON. If omitted, falls back to extensions' `addInitialDoc` (e.g.
	 * `DefaultContent`).
	 */
	content?: string | Record<string, unknown>;
	/**
	 * Clone mode. When set, the initial document is deep-copied into a fresh
	 * `nodeId` space and the old→new mapping is exposed via `cloneIdMap`. Pass a
	 * `RecloneOptions` object to control which nodes/marks re-key and what the new
	 * ids are. See `BaseEditorOptions.clone`.
	 */
	clone?: boolean | RecloneOptions;
	/**
	 * Page dimensions and margins. Defaults to A4 with 1-inch margins.
	 * The editor owns layout — it needs page geometry to run layoutDocument.
	 */
	pageConfig?: PageConfig;
	/**
	 * Called on every state change. Optional when using the React adapter —
	 * the Canvas component subscribes internally via editor.subscribe().
	 */
	onChange?: EditorChangeHandler;
	/**
	 * Called when the editor gains or loses focus.
	 * Use this to show/hide the cursor overlay.
	 * Framework-agnostic — works with React, Vue, plain HTML.
	 */
	onFocusChange?: (focused: boolean) => void;
	/**
	 * Turn an image pasted as raw bytes (a screenshot) into the `src` the
	 * document stores. Defaults to an inline `data:` URL, which works with no
	 * setup but grows the document by the size of the image; supply this to
	 * upload the bytes somewhere and return a URL instead.
	 *
	 * Return null to drop the image. The returned URL still passes the same
	 * ingestion gate as any other URL entering the document.
	 */
	uploadPastedImage?: (file: File) => Promise<string | null>;
	/**
	 * Called on every cursor blink tick (every 530ms) and immediately after
	 * any user interaction that moves the cursor.
	 *
	 * The adapter (e.g. React PageView) should redraw the overlay canvas when
	 * this fires. Receives `isVisible` so the overlay knows whether to draw
	 * or clear the cursor.
	 */
	onCursorTick?: (isVisible: boolean) => void;
	/**
	 * When false, all rAF render flushes are suppressed until setReady(true)
	 * is called. Use this for collaborative documents where a Y.js / HocusPocus
	 * provider will fire hundreds of typeObserver events during initial sync —
	 * suppressing flushes means zero layout work during sync, then one layout
	 * and paint once the document can be shown.
	 *
	 * Example:
	 *   const editor = new Editor({ startReady: false, ... });
	 *   provider.on('synced', () => editor.setReady(true));
	 *
	 * Defaults to true (standard, non-collaborative use).
	 */
	startReady?: boolean;
	/**
	 * Start the editor in read-only / view mode.
	 * Can also be toggled at any time via `editor.setReadOnly(value)`.
	 * Defaults to false.
	 */
	readOnly?: boolean;
	/**
	 * Start sealed: the content loads, then the document refuses every change,
	 * from this client and collaborators alike. There is no unseal. Leave it
	 * off for an editor joining a room — the room's content would be refused;
	 * `Collaboration` seals the editor when the room is sealed.
	 * Defaults to false.
	 */
	sealed?: boolean;
	/**
	 * Diagnostic flags. Currently only `drag` — when true, PointerController
	 * console.debugs structured drag events and DragDebugOverlay paints anchored
	 * vs charMap rects on every page. Mutable at runtime via `editor.debug`;
	 * call `editor.redraw()` after toggling to repaint overlays.
	 */
	debug?: DragDebugConfig;
	/**
	 * Canvas paint colors. Each token accepts any CSS color string, including
	 * `var(--token)` references that resolve against `themeRoot`. Defaults
	 * match the historical hardcoded values, so apps that don't pass `theme`
	 * see zero visual change.
	 *
	 * Toggle dark mode by changing CSS variables on `themeRoot` (the editor
	 * auto-repaints) or by calling `editor.setTheme({...})` with new literals.
	 */
	theme?: EditorTheme;
	/**
	 * Element whose computed CSS variables drive `var(--...)` lookups in the
	 * theme. Defaults to the mounted container (set in `mount()`). For
	 * Tailwind `darkMode: 'class'` setups where the `dark` class is on
	 * `<html>`, set this to `document.documentElement` so toggles are seen.
	 */
	themeRoot?: HTMLElement;
	/**
	 * Advanced measurement injection point. If omitted, the editor creates the
	 * DOM-canvas-backed `TextMeasurer` default. Tests and custom runtimes may
	 * provide any implementation that satisfies the `TextMeasurerLike` API.
	 *
	 * This is not required for normal app usage; use it when text measurement
	 * must be supplied by a specific backend such as a server-side canvas,
	 * deterministic test canvas, or platform-native measurement service.
	 */
	textMeasurer?: TextMeasurerLike;
	/**
	 * Which typefaces this editor may measure and paint in. Without one the
	 * editor asks the host for whatever the family name happens to mean there,
	 * and no lane can say what it got — so an export has to guess a second time.
	 */
	fonts?: FontProvider;
	/**
	 * How large the document is shown: a factor (1 is 100%, clamped to
	 * `MIN_ZOOM`–`MAX_ZOOM`), or a fit to the view the editor scrolls in —
	 * `"fit-width"` or `"fit-page"` — that follows the view as it resizes. A view
	 * scale only: layout and the document are the same at every zoom. 1 by
	 * default.
	 */
	zoom?: ZoomRequest;
}

/**
 * Every face the laid-out document asked for and did not get.
 *
 * Read from the spans rather than from the layout's resolution table: that
 * table accumulates for the life of the coordinator so ids on cached spans stay
 * resolvable, which means a family the user applied and then undid is still in
 * it. What a reader wants is the document in front of them.
 */
function documentShortfalls(layout: DocumentLayout): readonly FontShortfall[] {
	const table = layout.fontResolutions;
	if (!table?.size) return [];

	const used = usedResolutions(layout);

	const missed: FontShortfall[] = [];
	for (const id of used) {
		const entry = table.get(id);
		if (!entry) continue;
		const { request, resolved } = entry;
		if (resolved.source === "requested" && resolved.portable) continue;
		missed.push({
			request,
			resolved: resolvedKeyOf(entry),
			...(entry.synthesis ? { synthesis: entry.synthesis } : {}),
			source: resolved.source,
			portable: resolved.portable,
		});
	}
	return missed;
}

/**
 * The families an inventory can render, each with the faces behind it.
 *
 * Grouped rather than flattened to names: a control that knows a family has no
 * italic, or that nothing owns bytes for it, can say so before the document is
 * set in it. First spelling of a family wins, so the list reads as the
 * application wrote it.
 */
function distinctFamilies(provider: FontProvider | null): readonly FontFamilyOption[] {
	if (!provider) return [];

	const byFamily = new Map<string, { family: string; faces: FontKey[]; portable: boolean }>();
	for (const face of provider.inventory?.() ?? []) {
		const key = face.family.toLowerCase();
		// Asked under the conditions an export imposes, not a weaker pair: a
		// picker that promised a face would survive and then watched the
		// exporter resolve past it would be the disagreement this lane removes.
		const portable =
			provider
				.resolve({ ...face, size: 14 }, { portable: true, embeddable: true })
				.resolved.family.toLowerCase() === key;
		const known = byFamily.get(key);
		if (known) {
			// Any owned face makes the family portable — deciding from the first
			// one alone would call a family unusable because of the order its
			// provider happened to list it in.
			if (portable) {
				known.faces.push(face);
				known.portable = true;
			}
			continue;
		}
		byFamily.set(key, { family: face.family, faces: portable ? [face] : [], portable });
	}
	return [...byFamily.values()];
}

/**
 * Replace the family group with the families this editor holds.
 *
 * An extension's preset list is a guess made before any editor exists. Keeping
 * it once an inventory is known offers choices that all resolve to the same
 * face — a picker where five names produce one typeface. With no inventory the
 * presets are all there is, so they stand.
 */
function withAvailableFamilies(
	items: ToolbarItemSpec[],
	families: readonly FontFamilyOption[],
): ToolbarItemSpec[] {
	if (families.length === 0) return items;

	const template = items.find((item) => item.group === "family");
	if (!template) return items;

	const replacements: ToolbarItemSpec[] = families.map(({ family }) => ({
		...template,
		args: [family],
		label: family,
		title: `Font: ${family}`,
		// No `labelStyle`: owned bytes are installed under a private name, so
		// styling a label `font-family: Inter` asks the browser for a family it
		// does not have and previews every entry in the same fallback.
		isActive: ({ blockAttrs, activeMarkAttrs }) =>
			blockAttrs["fontFamily"] === family ||
			activeMarkAttrs["fontFamily"]?.["family"] === family,
	}));

	const firstAt = items.indexOf(template);
	const kept = items.filter((item) => item.group !== "family");
	return [...kept.slice(0, firstAt), ...replacements, ...kept.slice(firstAt)];
}

/**
 * Editor — the full browser editor. Extends `BaseEditor` with layout,
 * canvas rendering, input capture, and cursor management.
 *
 * Usage:
 *   const editor = new Editor({ extensions: [StarterKit], onChange })
 *   editor.mount(containerElement)
 *   editor.destroy()
 *
 *   // Execute commands
 *   editor.commands.toggleBold()
 *   editor.commands.undo()
 */
export class Editor extends BaseEditor implements IEditor {
	private readonly onChangeHandler: EditorChangeHandler | undefined;
	private readonly onFocusChangeHandler:
		| ((focused: boolean) => void)
		| undefined;

	/**
	 * Incremented by redraw() and setTheme() to signal asset-only or
	 * theme-only repaints. TileManager compares against this to bypass the
	 * layout-version paint guard.
	 */
	renderGeneration = 0;

	// ── Theme ─────────────────────────────────────────────────────────────────

	/** User-provided theme (may contain `var(--token)` strings). */
	private theme: EditorTheme;
	/** Resolved theme — literal colors only. Replaced atomically on setTheme. */
	private resolvedTheme: ResolvedTheme;
	/**
	 * Element used as the CSS-variable resolution root. Set lazily — at
	 * construct if user provided `themeRoot`, else at `mount()` to the mounted
	 * container, else falls back to `document.documentElement`.
	 */
	private themeRoot: HTMLElement | null;
	/** True when the user explicitly passed `themeRoot` — don't override on mount. */
	private readonly explicitThemeRoot: boolean;
	/** MutationObserver watching themeRoot for class/style/data-theme flips. */
	private themeObserver: MutationObserver | null = null;
	/** rAF id for the coalesced theme refresh — tracked so destroy/unmount can cancel it. */
	private themeRefreshRafId: number | null = null;

	/** The page this editor is configured with; a document's own page settings go over it. */
	private readonly configuredPage: PageConfig;
	/** The last page `pageConfig` handed out, kept while the page is unchanged in value. */
	private shownPage: PageConfig;

	/** The text measurer — created once; its internal caches are reused across layouts. */
	readonly measurer: TextMeasurerLike;

	// ── Layout coordinator ────────────────────────────────────────────────────

	/** Owns all layout state: DocumentLayout, CharacterMap, dirty/partial flags,
	 *  measure cache, and idle-callback scheduling. */
	private readonly lc: LayoutCoordinator;

	/**
	 * requestAnimationFrame handle for the pending render flush.
	 * Multiple dispatch() calls within the same frame share a single flush,
	 * collapsing e.g. hundreds of Y.js sync operations into one layout + one paint.
	 */
	private rafId: number | null = null;

	/**
	 * Whether the next coalesced flush should scroll the cursor into view.
	 * Set by local edits/commands (which move the user's caret) and by any
	 * transaction that explicitly called `tr.scrollIntoView()`; left false for
	 * external/programmatic transactions (collab, AI overlays, citation
	 * highlights) so they don't yank the viewport away from an intentional
	 * `scrollRangeIntoView`. OR-accumulated across the frame; consumed by the rAF.
	 */
	private pendingScrollToCursor = false;

	// ── Input bridge ──────────────────────────────────────────────────────────

	/** Owns all cursor movement, selection, and word/line navigation logic. */
	readonly selection: SelectionController;

	/** Owns the hidden textarea, all DOM event listeners, and clipboard handling. */
	private readonly ib: InputBridge;

	/** Owns the cursor blink timer. Public so adapters can read isVisible. */
	readonly cursorManager: CursorManager;

	/**
	 * Multi-surface registry — tracks plugin-owned edit regions (headers,
	 * footnote bodies, etc.). The root editor document is the implicit default
	 * (activeId === null). `editor.getState()` always returns the root editor
	 * state regardless of activation: surfaces re-route input, never document
	 * identity.
	 */
	readonly surfaces: SurfaceRegistry;

	/**
	 * Merged block styles from all extensions — the fontConfig passed to every
	 * layoutDocument call. Built once at construction from ExtensionManager.
	 */
	readonly fontConfig: FontConfig;

	/**
	 * Font modifier map built from all extensions.
	 * Computed once at construction, used by layoutDocument.
	 */
	readonly fontModifiers: Map<string, FontModifier>;

	/**
	 * Mark decorator map built from all extensions.
	 * Pass to renderPage — computed once at construction.
	 */
	readonly markDecorators: Map<string, MarkDecorator>;

	/**
	 * Toolbar item specs from all extensions, in registration order.
	 * Data-only — no React. Computed once at construction.
	 *
	 * Family items are reconciled against the font inventory, because an
	 * extension declares them before an editor exists and therefore cannot
	 * know what this one can render.
	 */
	readonly toolbarItems: ToolbarItemSpec[];

	/**
	 * The families this editor can actually set text in, in inventory order.
	 *
	 * Empty when no provider was supplied: nothing has been claimed, so nothing
	 * can be promised. A picker reading this offers choices that resolve to
	 * themselves rather than choices that all quietly become the default.
	 */
	readonly fontFamilies: readonly FontFamilyOption[];

	private substitutionsCache: readonly FontShortfall[] = [];
	private substitutionsVersion = -1;

	readonly nodeActionRegistry: NodeActionRegistry;

	/**
	 * Resolves the SelectionBehavior for any `state.selection` — extension
	 * behaviors first, then core built-ins, with a default fallback last.
	 * The renderer and pointer controller consult this instead of branching on
	 * selection type.
	 */
	readonly selectionRegistry: SelectionRegistry;

	/** Extension-registered semantic hit testers (highest priority first). */
	private readonly hitTesters: HitTester[];
	private readonly hoverResolvers: HoverResolver[];
	/** What the pointer is over — transient, never editor state. */
	private hoverTargets: readonly HoverTarget[] = [];
	private hoverPoint: PagePoint | null = null;
	/** Extension-registered pointer-gesture providers. */
	private readonly selectionGestures: SelectionGestureProvider[];

	/**
	 * Block registry built from all extensions.
	 * Pass to renderPage — maps node type names to BlockStrategy instances.
	 */
	readonly blockRegistry: BlockRegistry;

	/**
	 * Page chrome contributions from all extensions (headers, footers, etc.).
	 * Passed to renderPage for paint-time dispatch.
	 */
	readonly pageChromeContributions: PageChromeContribution[];

	/**
	 * Overlay render handlers registered by extensions (e.g. CollaborationCursor).
	 * Called by TileManager.paintOverlay() for each visible page.
	 */
	private readonly overlayRenderHandlers = new Set<OverlayRenderHandler>();
	private readonly pointerCursors = new Set<PointerCursorResolver>();

	/**
	 * Diagnostic flags. Mutable — flip `editor.debug.drag = true; editor.redraw()`
	 * to enable the drag debug overlay and structured drag-event logging.
	 */
	debug: DragDebugConfig;

	/** Dispose handle for the always-installed drag debug overlay handler. */
	private readonly disposeDragDebug: () => void;
	/** Dispose handle for the always-installed anchored-object debug overlay. */
	private readonly disposeAnchoredDebug: () => void;

	constructor({
		extensions = [StarterKit],
		content,
		clone = false,
		pageConfig,
		onChange,
		onFocusChange,
		onCursorTick,
		uploadPastedImage,
		startReady = true,
		readOnly = false,
		sealed = false,
		debug = {},
		theme,
		themeRoot,
		textMeasurer,
		fonts,
		zoom = 1,
	}: EditorOptions) {
		// BaseEditor handles: manager, state, commands, storage, event emitter
		super({
			extensions,
			clone,
			...(content !== undefined ? { content } : {}),
			...(fonts ? { fonts } : {}),
		});

		// ── Theme ──────────────────────────────────────────────────────────────
		// Initialise before any paint-related setup so renderers can read it.
		this.theme = mergeEditorTheme({}, theme ?? {});
		this.explicitThemeRoot = themeRoot != null;
		this.themeRoot =
			themeRoot ??
			(typeof document !== "undefined" ? document.documentElement : null);
		this.resolvedTheme = this.themeRoot
			? resolveTheme(this.theme, this.themeRoot)
			: Object.freeze({ ...defaultEditorTheme });

		this.onChangeHandler = onChange;
		this.onFocusChangeHandler = onFocusChange;

		const builtConfig = this.manager.buildPageConfig();
		// User-supplied pageConfig overrides extension-built config so that
		// top-level options like fontFamily are always respected.
		this.configuredPage =
			builtConfig && pageConfig
				? { ...builtConfig, ...pageConfig }
				: (builtConfig ?? pageConfig ?? defaultPageConfig);
		this.shownPage = this.configuredPage;
		if (content === undefined && this.manager.getDocAttrNames().includes("pageSettings")) {
			this.editorState = this.editorState.apply(
				this.editorState.tr.setDocAttribute("pageSettings", pageSettingsFrom(this.configuredPage)).setMeta("addToHistory", false),
			);
		}
		this.zoomAsked = this.zoomAskable(zoom);
		// A fit has no view to fit until TileManager mounts one: 100% until then.
		this.zoomShown = resolveZoom(this.zoomAsked, null, this.pageConfig) ?? 1;

		this.fontConfig = this.manager.buildBlockStyles();
		this.measurer =
			textMeasurer ?? new TextMeasurer({ lineHeightMultiplier: 1.2 });
		this.fontModifiers = this.manager.buildFontModifiers();
		this.markDecorators = this.manager.buildMarkDecorators();
		this.fontFamilies = distinctFamilies(this.fonts);
		this.toolbarItems = withAvailableFamilies(
			this.manager.buildToolbarItems(),
			this.fontFamilies,
		);
		this.nodeActionRegistry = new NodeActionRegistry(
			this.manager.buildNodeActions(),
		);
		this.selectionRegistry = new SelectionRegistry(
			[
				...this.manager.buildSelectionBehaviors(),
				...builtinSelectionBehaviors,
			],
			defaultSelectionBehavior,
		);
		this.hitTesters = this.manager.buildHitTesters();
		this.hoverResolvers = this.manager.buildHoverResolvers();
		this.selectionGestures = this.manager.buildSelectionGestures();
		this.blockRegistry = this.manager.buildBlockRegistry();
		this.pageChromeContributions =
			this.manager.getPageChromeContributions();

		this.cursorManager = new CursorManager(() => {
			onCursorTick?.(this.cursorManager.isVisible);
			this.notifyListeners();
		});

		// ── Surface registry — plugins register their own surfaces lazily.
		this.surfaces = new SurfaceRegistry((state, tr) => this.applyThroughGate(state, tr));
		const owners = this.manager.getSurfaceOwners();
		this.surfaces.setOwnerMediator({
			commit: s => {
				const reg = owners.get(s.owner);
				if (reg?.onCommit) {
					// Throws propagate — commit failures must abort activation so the
					// owner can surface a real error instead of silently discarding edits.
					reg.onCommit(s);
				}
			},
			deactivate: s => {
				const reg = owners.get(s.owner);
				try {
					reg?.onDeactivate?.(s);
				} catch (err) {
					console.error(
						`[Editor] onDeactivate("${s.id}") threw:`,
						err,
					);
				}
			},
			activate: s => {
				const reg = owners.get(s.owner);
				try {
					reg?.onActivate?.(s);
				} catch (err) {
					console.error(`[Editor] onActivate("${s.id}") threw:`, err);
				}
			},
		});

		// Routing helpers — InputBridge + SelectionController read/write via the
		// active surface when one is set, else the root editor document.
		// editor.getState() always refers to the root editor state, never an
		// active surface (Invariant 5); only input routes flip.
		const getRoutedState = (): EditorState =>
			this.surfaces.activeSurface?.state ?? this.editorState;
		const getRoutedCharMap = (): CharacterMap =>
			this.surfaces.activeSurface?.charMap ?? this.lc.charMap;
		const routedDispatch = (tr: Transaction | null): void => {
			if (tr === null) return;
			const active = this.surfaces.activeSurface;
			if (active) active.dispatch(tr);
			else this.viewDispatch(tr);
		};

		this.lc = new LayoutCoordinator({
			pageConfigFor: (doc) => this.pageConfigFor(doc),
			fontConfig: this.fontConfig,
			measurer: this.measurer,
			fontModifiers: this.fontModifiers,
			fonts: this.fonts,
			startReady,
			getDoc: () => this.editorState.doc,
			getHead: () => this.editorState.selection.head,
			onUpdate: () => this.notifyListeners(),
			getPageChromeContributions: () =>
				this.manager.getPageChromeContributions(),
			inlineRegistry: this.inlineRegistry,
		});

		// If startReady:false, cancel the idle layout and suppress all flushes
		// until setReady(true) is called (e.g. from provider.on('synced', ...)).
		if (!startReady) {
			this.lc.setReady(false);
		}

		this.selection = new SelectionController({
			getState: getRoutedState,
			dispatch: routedDispatch,
			ensureLayout: () => this.lc.ensureLayout(),
			getCharMap: getRoutedCharMap,
			focus: () => this.focus(),
		});

		const pasteTransformer = new PasteTransformer(
			this.manager.schema,
			this.manager.buildMarkdownParserTokens(),
			{
				pasteTransforms: this.manager.buildPasteTransforms(),
				pasteHtmlTransforms: this.manager.buildPasteHtmlTransforms(),
				pasteFiles: this.manager.buildPasteFiles(),
				...(uploadPastedImage ? { uploadImage: uploadPastedImage } : {}),
			},
		);

		this.ib = new InputBridge({
			getState: getRoutedState,
			dispatch: routedDispatch,
			getSchema: () => this.manager.schema,
			copyHtmlTransforms: this.getCopyHtmlTransforms(),
			getZoom: () => this.zoom,
			getViewportRect: (from, to) => this.getViewportRect(from, to),
			// TODO(pr7): getViewportRect still resolves positions against the flow
			// layout. When a surface is active, `from`/`to` are surface-doc positions
			// and need surface-aware coordinate lookup. Safe today because no plugin
			// activates a surface yet.
			getCharMap: getRoutedCharMap,
			getAnchoredObjectPosition: (docPos: number) => {
				const f = this.layout.anchoredObjects?.find(
					fl => fl.docPos === docPos,
				);
				if (!f) return null;
				return { page: f.page, y: f.y, height: f.height };
			},
			keymap: this.manager.buildKeymap(),
			inputHandlers: this.manager.buildInputHandlers(),
			navigator: this.selection,
			pasteTransformer,
			onFocus: () => {
				this.cursorManager.start();
				this.notifyListeners();
				this.onFocusChangeHandler?.(true);
				this.emit("focus", undefined as EditorEvents["focus"]);
			},
			onBlur: () => {
				this.cursorManager.stop();
				this.notifyListeners();
				this.onFocusChangeHandler?.(false);
				this.emit("blur", undefined as EditorEvents["blur"]);
			},
		});

		// Apply initial read-only state after infrastructure is ready.
		if (readOnly) this.setReadOnly(true);
		if (sealed) this.seal();

		// Debug overlays — always installed; self-gate on the corresponding
		// `this.debug.<flag>` at paint time so toggling at runtime requires no
		// re-registration.
		this.debug = debug;
		this.disposeDragDebug = installDragDebugOverlay(this);
		this.disposeAnchoredDebug = installAnchoredObjectDebugOverlay(this);

		// Lifecycle: engine-side hooks first (`onEditorReady`), then view-side
		// hooks (`onViewReady`). Both run with all infrastructure available;
		// the split is so view-only extensions can declare `onViewReady` and
		// skip headless contexts without crashing on `addOverlayRenderHandler`
		// / `redraw` / `selection`.
		this.fireEditorReady();
		this.fireViewReady();
	}

	/**
	 * Invoke all `onViewReady` callbacks from extensions. View-only — never
	 * called in `ServerEditor`. Cleanup fns land in the shared
	 * `runtimeCleanup` array so `destroy()` releases both lifecycles in one
	 * sweep.
	 */
	protected fireViewReady(): void {
		const callbacks = this.manager.buildViewReadyCallbacks();
		for (const cb of callbacks) {
			const cleanup = cb(this);
			if (typeof cleanup === "function")
				this.runtimeCleanup.push(cleanup);
		}
	}

	// ── BaseEditor overrides ─────────────────────────────────────────────────

	/**
	 * Override: route through the view-aware dispatch (layout invalidation + rAF).
	 * This ensures external transaction sources (Y.js, AI suggestions) also
	 * trigger layout + paint updates.
	 *
	 * Unlike local input/commands, these programmatic transactions only scroll
	 * the cursor into view when they explicitly asked (`tr.scrollIntoView()`).
	 * A collab/AI/citation-highlight transaction that didn't request it leaves
	 * the viewport where the caller put it — e.g. `revealCitation` sets the
	 * highlight here, then scrolls the cited range into view itself.
	 */
	override applyTransaction(tr: Transaction): boolean {
		return this.viewDispatch(tr, tr.scrolledIntoView);
	}

	/**
	 * Override: commands also go through the view-aware dispatch so every
	 * command triggers layout + paint.
	 */
	protected override getActiveState(): EditorState {
		return this.surfaces.activeSurface?.state ?? this.editorState;
	}

	protected override dispatchToActive(tr: Transaction): boolean {
		const active = this.surfaces.activeSurface;
		return active ? active.dispatch(tr) : this.viewDispatch(tr);
	}

	/**
	 * Override: gate InputBridge mutations and cursor blink in addition to
	 * setting the flag and notifying subscribers.
	 */
	override setReadOnly(value: boolean): void {
		const wasReadOnly = this.readOnly;
		super.setReadOnly(value);
		if (this.readOnly !== wasReadOnly) this.syncInputToWritability();
	}

	override seal(): void {
		const wasReadOnly = this.readOnly;
		super.seal();
		if (this.readOnly !== wasReadOnly) this.syncInputToWritability();
	}

	/** Override to route through active surface when one is set. */
	override setNodeAttrs(
		docPos: number,
		attrs: Record<string, unknown>,
	): void {
		const state = this.getActiveState();
		const node = state.doc.nodeAt(docPos);
		if (!node) return;
		this.dispatchToActive(
			state.tr.setNodeMarkup(docPos, undefined, {
				...node.attrs,
				...attrs,
			}),
		);
	}

	/**
	 * Moves the node at `docPos` to `targetPos` and selects it; false when the
	 * target is on or inside it, or the schema refuses the move. The block it
	 * leaves stays, even empty, as a drag in Word leaves the paragraph behind.
	 */
	moveNode(docPos: number, targetPos: number): boolean {
		const state = this.getActiveState();
		const node = state.doc.nodeAt(docPos);
		if (!node) return false;

		const from = docPos;
		const to = docPos + node.nodeSize;
		if (targetPos >= from && targetPos <= to) return false;

		try {
			let tr = state.tr.delete(from, to);
			const finalInsertPos = Math.max(
				0,
				Math.min(tr.mapping.map(targetPos, -1), tr.doc.content.size),
			);
			tr = tr.insert(finalInsertPos, node);
			tr = tr.setSelection(NodeSelection.create(tr.doc, finalInsertPos));
			return this.dispatchToActive(tr);
		} catch {
			return false;
		}
	}

	/**
	 * Atomically move a node to `targetPos` AND update its attrs in a single
	 * transaction. Used by drag mechanics where a diagonal drag changes both
	 * the structural anchor (vertical) and the placement attrs (horizontal)
	 * in one user action — committing them separately produces two re-layouts
	 * with an inconsistent intermediate state.
	 *
	 * Equivalent to `moveNode` + `setNodeAttrs` but composed in one tr so
	 * layout sees a single consistent post-edit state.
	 */
	moveAndUpdateNode(
		docPos: number,
		targetPos: number,
		attrs: Record<string, unknown>,
	): boolean {
		const state = this.getActiveState();
		const node = state.doc.nodeAt(docPos);
		if (!node) return false;

		const from = docPos;
		const to = docPos + node.nodeSize;
		if (targetPos >= from && targetPos <= to) {
			// Same position — degenerate to plain attrs update.
			this.setNodeAttrs(docPos, attrs);
			return true;
		}

		try {
			const updated = node.type.create(
				{ ...node.attrs, ...attrs },
				node.content,
				node.marks,
			);
			let tr = state.tr.delete(from, to);
			const finalInsertPos = Math.max(
				0,
				Math.min(tr.mapping.map(targetPos, -1), tr.doc.content.size),
			);
			tr = tr.insert(finalInsertPos, updated);
			tr = tr.setSelection(NodeSelection.create(tr.doc, finalInsertPos));
			return this.dispatchToActive(tr);
		} catch {
			return false;
		}
	}

	/**
	 * Put a floating object back into its text, at its current painted
	 * location, its placement written through its own declaration. Floating
	 * modes treat docPos as ownership and attrs as geometry; inline mode is the
	 * opposite, so this is the one place where visual X/Y is resolved back to a
	 * document position.
	 */
	placeInlineAtVisualPosition(docPos: number): boolean {
		const state = this.getActiveState();
		const node = state.doc.nodeAt(docPos);
		const inlineAttrs = node && anchoredOf(node)
			? placementAttrs(node, { wrapMode: "inline", xAlign: "left", x: null, yOffset: 0 })
			: null;
		if (!node || !inlineAttrs) return false;

		const rect = this.getNodeRect(docPos);
		if (!rect) {
			this.setNodeAttrs(docPos, inlineAttrs);
			return true;
		}

		this.ensurePagePopulated(rect.page);
		const targetPos = this.charMap.posAtCoords(
			rect.x + rect.width / 2,
			rect.y + rect.height / 2,
			rect.page,
		);

		const from = docPos;
		const to = docPos + node.nodeSize;
		if (targetPos > 0 && (targetPos < from || targetPos > to)) {
			if (this.moveAndUpdateNode(docPos, targetPos, inlineAttrs))
				return true;
			// moveAndUpdateNode rejected the position (PM placement guard).
			// Falling back to attrs-only update keeps the image inline at its
			// current docPos rather than failing the gesture; logged so the
			// divergence is traceable when debugging "image stayed in place
			// after toggling to inline."
			if (this.debug?.drag) {
				// eslint-disable-next-line no-console
				console.warn(
					"[placeInlineAtVisualPosition] moveAndUpdateNode rejected — falling back to attrs-only update",
					{ from, to, targetPos },
				);
			}
		}

		this.setNodeAttrs(docPos, inlineAttrs);
		return true;
	}

	override destroy(): void {
		if (this.rafId !== null) {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
		super.destroy(); // emits "destroy", fires cleanup callbacks
		// Run owner onDeactivate via implicit activate(null), unregister every
		// surface, clear listeners, and reset the mediator to noop so any stray
		// post-destroy callers can't re-invoke plugin callbacks.
		this.surfaces.destroy();
		this.lc.destroy();
		this.disposeDragDebug();
		this.disposeAnchoredDebug();
		this.overlayRenderHandlers.clear();
		this.cursorManager.stop();
		this.unmount();
		if (this.themeRoot) {
			disposeProbe(this.themeRoot);
			// Null the root so any stray rAF/observer that fires post-destroy
			// bails on the `!_themeRoot` guard instead of recreating the probe.
			this.themeRoot = null;
		}
	}

	// ── Public API ──────────────────────────────────────────────────────────────

	/**
	 * Signal that the editor is (or is no longer) ready to render.
	 *
	 * Pass `false` before a collaborative provider connects to suppress all rAF
	 * render flushes during the initial Y.js document sync — prevents O(N²)
	 * layout work while typeObserver fires hundreds of times.
	 *
	 * Pass `true` once the provider fires its `synced` event. This is one of two
	 * gates — the document's faces are the other — and the layout and paint
	 * follow when the last of them opens.
	 */
	setReady(ready: boolean): void {
		if (!ready && this.rafId !== null) {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
			// Drop any pending scroll intent with the cancelled flush, so a later
			// flush after readiness resumes doesn't consume a stale request.
			this.pendingScrollToCursor = false;
		}
		this.lc.setReady(ready);
	}

	/** The merged ProseMirror Schema built from all extensions. */
	override get schema(): Schema {
		return this.manager.schema;
	}

	/**
	 * The CharacterMap — glyph positions for hit-testing and cursor rendering.
	 */
	get charMap(): CharacterMap {
		return this.surfaces.activeSurface?.charMap ?? this.lc.charMap;
	}

	/**
	 * The page the document is laid out on: the configured page, with the
	 * document's own page settings over it. One object while the page is
	 * unchanged in value, so a consumer may compare it by identity.
	 */
	get pageConfig(): PageConfig {
		return this.pageConfigFor(this.editorState.doc);
	}

	private pageConfigFor(doc: PmNode): PageConfig {
		const page = resolvePageConfig(this.configuredPage, pageSettingsOf(doc));
		if (!samePageConfig(page, this.shownPage)) this.shownPage = page;
		return this.shownPage;
	}

	/**
	 * The current document layout. Calls ensureLayout() so the result
	 * always reflects the latest EditorState.
	 */
	get layout(): DocumentLayout {
		this.lc.ensureLayout();
		return this.lc.current;
	}

	/**
	 * Every face this document asked for and did not get, as laid out.
	 *
	 * The same shape DOCX import and PDF export report, from the one place that
	 * knows continuously rather than at a moment the user may never see. Empty
	 * when no provider was supplied: nothing was claimed, so nothing was missed.
	 *
	 * Memoised per layout so a selector can compare identities and not re-render
	 * on every notification.
	 */
	get fontSubstitutions(): readonly FontShortfall[] {
		const layout = this.layout;
		if (this.substitutionsVersion === layout.version) return this.substitutionsCache;

		this.substitutionsCache = documentShortfalls(layout);
		this.substitutionsVersion = layout.version;
		return this.substitutionsCache;
	}

	/**
	 * The font a run is drawn in: its block's font with the run's marks applied
	 * through the font modifiers, as layout resolves it. A font control that
	 * re-derived it would drift from the thing it describes.
	 */
	private runFont(marks: readonly Mark[], block: PmNode, config: FontConfig): ParsedFont {
		return parseFont(resolveFont(blockFontOf(block, config), marks, this.fontModifiers));
	}

	/**
	 * The font of every run the selection covers, in order; for a collapsed
	 * selection, or one that covers no text, the one the next typed character
	 * takes.
	 */
	private selectedRunFonts(): Array<{ font: ParsedFont; block: PmNode }> {
		const state = this.getActiveState();
		const { from, to, empty, $from } = state.selection;
		const config = applyPageFont(this.fontConfig, this.pageConfig.fontFamily ?? DEFAULT_FONT_FAMILY);
		const runs: Array<{ font: ParsedFont; block: PmNode }> = [];
		let firstTextblock: PmNode | null = null;
		if (!empty) {
			state.doc.nodesBetween(from, to, (node, _pos, parent) => {
				if (node.isTextblock) firstTextblock ??= node;
				if (node.isText && parent) runs.push({ font: this.runFont(node.marks, parent, config), block: parent });
			});
		}
		if (runs.length > 0) return runs;
		// No text: an empty block, an image, or a whole document of empty blocks.
		const block = $from.parent.isTextblock ? $from.parent : (firstTextblock ?? $from.parent);
		return [{ font: this.runFont(state.storedMarks ?? $from.marks(), block, config), block }];
	}

	/**
	 * The family in effect at the selection, and the face it is drawn in.
	 *
	 * Asked of every run rather than the first: a range drawn in two families
	 * is `mixed`, so one family is not named confidently for it.
	 */
	getActiveFontFamily(): ActiveFontFamily {
		const runs = this.selectedRunFonts();
		const families = runs.map((run) => primaryFamily(run.font.family));
		const first = runs[0]?.font;
		const requested = families[0] ?? primaryFamily(this.pageConfig.fontFamily ?? DEFAULT_FONT_FAMILY);
		const mixed = families.some((family) => family !== requested);

		if (!this.fonts || !first) return { requested, resolved: requested, substituted: false, mixed };

		const { resolved } = this.fonts.resolve({
			family: requested,
			...faceOf(first),
			// Size never changes which face answers; the provider's own is the
			// one value guaranteed to be meaningful to it.
			size: this.fonts.defaultRequest().size,
		});
		return {
			requested,
			resolved: resolved.family,
			substituted: resolved.family !== requested,
			mixed,
		};
	}

	/**
	 * The size in effect at the selection, in px — the counterpart to
	 * `getActiveFontFamily`: the size each run is drawn at, or null when the
	 * runs differ. A selection covering a 24px run and an unmarked one has no
	 * single size, and naming either invites the reader to confirm it and
	 * resize the other.
	 */
	getActiveFontSize(): number | null {
		// The textblock itself, not a depth-1 ancestor: layout styles the leaf,
		// so a heading inside a table cell is styled as a heading while its
		// ancestor is the table, which has no style of its own.
		const sizes = this.selectedRunFonts().map(({ font, block }) =>
			resolveActiveFontSize(parseFontSizePx(font.size) ?? undefined, blockStyleOf(block, this.fontConfig)));
		const [first] = sizes;
		if (first === undefined) return null;
		return sizes.every((size) => size === first) ? first : null;
	}

	/** True when the editor is in pageless (infinite-scroll) mode. */
	get isPageless(): boolean {
		return this.pageConfig.pageless === true;
	}

	/**
	 * Whether the document can be shown yet.
	 *
	 * `syncing` — nothing honest to paint: a shared document has not synced, or
	 * the faces it is written in are still installing. `rendering` — on screen,
	 * layout still streaming. `ready` — done.
	 */
	get loadingState(): "syncing" | "rendering" | "ready" {
		return this.lc.loadingState;
	}

	/**
	 * The page number the cursor currently resides on.
	 */
	get cursorPage(): number {
		return this.lc.cursorPage;
	}

	/**
	 * Convert a doc position range to a viewport DOMRect.
	 */
	getViewportRect(from: number, to: number): DOMRect | null {
		this.lc.ensureLayout();

		const fromCoords = this.lc.charMap.coordsAtPos(from);
		if (!fromCoords) return null;

		const toCoords = this.lc.charMap.coordsAtPos(to);

		const sameLine =
			toCoords &&
			toCoords.page === fromCoords.page &&
			Math.abs(toCoords.y - fromCoords.y) < 2;
		const width =
			sameLine && toCoords ? Math.abs(toCoords.x - fromCoords.x) : 1;

		return this.ib.pageToScreen(fromCoords.page, { x: fromCoords.x, y: fromCoords.y, width: Math.max(1, width), height: fromCoords.height });
	}

	getNodeViewportRect(docPos: number): DOMRect | null {
		return this.getNodeViewportRects(docPos)[0] ?? null;
	}

	/**
	 * Every painted fragment of the node at `docPos`, in page order: one rect
	 * for an image, one per page for a paragraph or table split across pages,
	 * the cell's own rect for a table cell. `getNodeRect` stays the
	 * image-only lookup.
	 *
	 * In page units, the same at every zoom — the boxes overlays paint and a
	 * `PagePoint` is tested against. Read from the body's layout, so they
	 * place body positions only; see `getNodeRect`.
	 */
	getNodeRects(docPos: number): ObjectRectEntry[] {
		if (this.surfaces?.activeSurface) return [];
		const object = this.getNodeRect(docPos);
		if (object) return [object];
		return nodeFragmentRects(this.layout.pages, this.getState().doc, docPos);
	}

	getRangeViewportRects(from: number, to: number): DOMRect[] {
		// Body geometry places body positions only, as `getNodeRect` says.
		if (this.surfaces?.activeSurface) return [];
		this.lc.ensureLayout();
		const rects: RangeRect[] = this.lc.charMap.rangeRects(from, to);
		// A floating image is painted off its line: its box is its placement,
		// as a DOM range gives a replaced element's.
		for (const object of this.lc.current.anchoredObjects ?? []) {
			if (object.docPos >= from && object.docPos < to) rects.push(object);
		}
		rects.sort((a, b) => a.page - b.page || a.y - b.y);
		return rects.flatMap((rect) => this.ib.pageToScreen(rect.page, rect) ?? []);
	}

	getNodeViewportRects(docPos: number): DOMRect[] {
		return this.getNodeRects(docPos).flatMap((rect) => this.ib.pageToScreen(rect.page, rect) ?? []);
	}

	/**
	 * Single-source-of-truth rect lookup for image-like nodes.
	 *
	 * Anchored objects (`wrapMode !== "inline"`) are authoritative in
	 * `layout.anchoredObjects` — Stage 3 owns their position. Inline images
	 * register a rect in `charMap.objectRects` during paint. `getNodeRect`
	 * checks the anchored set first, falls back to the charMap.
	 *
	 * Without this consolidation, hitHandleAt and overlay handle painting
	 * could read a stale charMap rect on a virtualized page where Stage 3
	 * already moved the anchor — handles render at the wrong place and the
	 * resize drag pivots on the wrong corner.
	 */
	getNodeRect(docPos: number): ObjectRectEntry | undefined {
		// Body layout places body positions only. While a header or footer is
		// edited a position is that surface's, and the body image sharing its
		// number is not it — its handles, drag and menu must not land there.
		if (this.surfaces?.activeSurface) return undefined;
		this.lc.ensureLayout();
		const anchored = this.lc.current.anchoredObjects?.find(
			o => o.docPos === docPos,
		);
		if (anchored) {
			return {
				docPos: anchored.docPos,
				x: anchored.x,
				y: anchored.y,
				width: anchored.width,
				height: anchored.height,
				page: anchored.page,
			};
		}
		return this.lc.charMap.getObjectRect(docPos);
	}

	/**
	 * Select the inline node at docPos using a NodeSelection.
	 * Falls back to selection.moveCursorTo if the node is not selectable.
	 */
	selectNode(docPos: number): void {
		try {
			const state = this.getActiveState();
			const sel = NodeSelection.create(state.doc, docPos);
			this.dispatchToActive(state.tr.setSelection(sel));
			this.focus();
		} catch {
			this.selection.moveCursorTo(docPos);
		}
	}

	/**
	 * Guarantees the layout reflects the current EditorState.
	 */
	ensureLayout(): void {
		this.lc.ensureLayout();
	}

	/**
	 * Guarantees the layout covers the full document, not just the streamed
	 * first-paint chunk.
	 */
	ensureFullLayout(): void {
		this.lc.ensureFullLayout();
	}

	/**
	 * How this editor turns a font request into a measurement, for anything that
	 * has to lay content out the same way the page was. `fonts` is the inventory;
	 * this is the thing that asks it and remembers the answers.
	 */
	get fontResolver(): LayoutFontResolver | null {
		return this.lc.fontResolver;
	}

	layoutForExport(doc: PmNode, fonts: LayoutFontResolver, measurer?: TextMeasurerLike): DocumentLayout {
		return this.lc.layoutForExport(doc, fonts, measurer);
	}

	/**
	 * Ensures the CharacterMap is populated for the given page.
	 */
	ensurePagePopulated(pageNumber: number): void {
		this.lc.ensurePagePopulated(pageNumber);
	}

	/**
	 * Returns a lightweight snapshot of the current selection state.
	 */
	getSelectionSnapshot(): SelectionSnapshot {
		this.lc.ensureLayout();
		const state = this.surfaces.activeSurface?.state ?? this.editorState;
		const { selection } = state;
		const blockInfo = this.getBlockInfo();
		return {
			anchor: selection.anchor,
			head: selection.head,
			from: selection.from,
			to: selection.to,
			empty: selection.empty,
			activeMarks: this.getActiveMarks(),
			activeMarkAttrs: this.getActiveMarkAttrs(),
			blockType: blockInfo.blockType,
			blockAttrs: blockInfo.blockAttrs,
			ancestors: blockInfo.ancestors,
		};
	}

	/**
	 * The kind-tagged, capability-carrying view of the active selection. UI
	 * (menus, toolbars, clipboard) reads this instead of `instanceof`-ing the
	 * ProseMirror selection, so a table cell range or a Seraa custom-node
	 * selection is described the same way as text or an image.
	 */
	getSelectionDescriptor(): SelectionDescriptor {
		const activeSurface = this.surfaces.activeSurface;
		const state = activeSurface?.state ?? this.editorState;
		return this.describeSelection(state.selection, {
			state,
			surfaceId: activeSurface?.id ?? "body",
		});
	}

	getNodeActions(): ResolvedNodeAction[] {
		const descriptor = this.getSelectionDescriptor();
		const state = this.surfaces.activeSurface?.state ?? this.getState();
		const pos = descriptor.empty ? -1 : descriptor.from;
		const node = pos >= 0 ? state.doc.nodeAt(pos) : null;

		const ctx: NodeActionContext = {
			editor: this,
			descriptor,
			state,
			node: node ?? null,
			pos: node ? descriptor.from : -1,
			readOnly: this.readOnly,
		};

		return this.nodeActionRegistry.resolve(ctx);
	}

	async runNodeAction(id: string): Promise<void> {
		const actions = this.getNodeActions();
		const action = actions.find(a => a.id === id);

		if (!action) {
			throw new Error(
				`NodeAction "${id}" is not applicable to the current selection.`,
			);
		}

		if (action.disabledReason !== false) {
			throw new Error(
				`NodeAction "${id}" is currently disabled: ${action.disabledReason}`,
			);
		}

		const descriptor = this.getSelectionDescriptor();
		const state = this.surfaces.activeSurface?.state ?? this.getState();
		const pos = descriptor.empty ? -1 : descriptor.from;
		const node = pos >= 0 ? state.doc.nodeAt(pos) : null;

		const ctx: NodeActionContext = {
			editor: this,
			descriptor,
			state,
			node: node ?? null,
			pos: node ? descriptor.from : -1,
			readOnly: this.readOnly,
		};

		await action.run(ctx);
	}

	/**
	 * Describe a specific selection (not necessarily the active one) through its
	 * behavior. Pass `owner` when the selection belongs to a surface other than
	 * the active one — the descriptor must be resolved against the state/schema
	 * that owns the selection (a header selection's positions mean nothing in the
	 * body doc). Defaults to the active surface, which is correct for callers that
	 * hold the active selection (e.g. the pointer controller).
	 */
	describeSelection(
		selection: Selection,
		owner?: { state: EditorState; surfaceId: string },
	): SelectionDescriptor {
		const activeSurface = this.surfaces.activeSurface;
		const state = owner?.state ?? activeSurface?.state ?? this.editorState;
		const surfaceId = owner?.surfaceId ?? activeSurface?.id ?? "body";
		return this.selectionRegistry.resolve(selection).describe(selection, {
			state,
			surfaceId,
			// The surface may use a different schema than the root document.
			schema: state.schema,
			readOnly: this.readOnly,
		});
	}

	/**
	 * Mount the editor onto a container element.
	 * Creates the hidden textarea and attaches event listeners.
	 */
	mount(container: HTMLElement): void {
		this.ib.mount(container);
		if (!this.explicitThemeRoot) {
			// Constructor may have created a probe at document.documentElement to
			// resolve the initial theme; dispose it before switching roots so the
			// probe doesn't leak when the editor is later destroyed.
			const previousRoot = this.themeRoot;
			if (previousRoot && previousRoot !== container) {
				disposeProbe(previousRoot);
			}
			this.themeRoot = container;
			this.resolvedTheme = resolveTheme(this.theme, container);
		}
		this.installThemeObserver();
	}

	/**
	 * Tear down the mounted view (textarea + event listeners) without
	 * destroying the Editor itself. Safe to call multiple times.
	 */
	unmount(): void {
		this.uninstallThemeObserver();
		// When themeRoot was implicitly bound to the mount container, drop the
		// probe so a subsequent mount() onto a different container doesn't leak.
		if (!this.explicitThemeRoot && this.themeRoot) {
			disposeProbe(this.themeRoot);
		}
		this.ib.unmount();
	}

	// ── Theme API ──────────────────────────────────────────────────────────────

	/** The current input theme (may contain `var(--token)` strings). */
	getTheme(): EditorTheme {
		return this.theme;
	}

	/** The resolved theme (literal colors only) used by every paint site. */
	getResolvedTheme(): ResolvedTheme {
		return this.resolvedTheme;
	}

	/**
	 * Update the theme. Pass an object with one or more tokens; tokens not
	 * mentioned are left alone. Pass `null` for a token to reset it to the
	 * default. Triggers re-resolution and a redraw.
	 *
	 * @example
	 * editor.setTheme({ pageBg: "#1e1e1e", defaultText: "#e0e0e0" });
	 * editor.setTheme({ pageBg: null });  // reset pageBg to default
	 * editor.setTheme({});                // pure refresh — re-resolve current
	 *
	 * Per-instance precedence: this overrides any extension's theme contribution.
	 */
	setTheme(partial: {
		[K in keyof EditorTheme]?: EditorTheme[K] | null | undefined;
	}): void {
		this.theme = mergeEditorTheme(this.theme, partial);
		if (this.themeRoot) {
			this.resolvedTheme = resolveTheme(this.theme, this.themeRoot);
		}
		this.installThemeObserver();
		this.redraw();
	}

	private installThemeObserver(): void {
		this.uninstallThemeObserver();
		if (!this.themeRoot) return;
		if (!themeContainsCssVars(this.theme)) return;
		if (typeof MutationObserver === "undefined") return;
		const observer = new MutationObserver(() =>
			this.scheduleThemeRefresh(),
		);
		observer.observe(this.themeRoot, {
			attributes: true,
			attributeFilter: ["class", "style", "data-theme"],
		});
		this.themeObserver = observer;
	}

	private uninstallThemeObserver(): void {
		if (this.themeObserver) {
			this.themeObserver.disconnect();
			this.themeObserver = null;
		}
		if (this.themeRefreshRafId !== null) {
			if (typeof cancelAnimationFrame !== "undefined") {
				cancelAnimationFrame(this.themeRefreshRafId);
			} else {
				clearTimeout(this.themeRefreshRafId);
			}
			this.themeRefreshRafId = null;
		}
	}

	private scheduleThemeRefresh(): void {
		if (this.themeRefreshRafId !== null) return;
		const schedule =
			typeof requestAnimationFrame !== "undefined"
				? requestAnimationFrame
				: (cb: FrameRequestCallback) =>
						setTimeout(() => cb(0), 16) as unknown as number;
		this.themeRefreshRafId = schedule(() => {
			this.themeRefreshRafId = null;
			// Guard against post-destroy fire: unmount + destroy null _themeRoot
			// and disposeProbe; without this, the rAF body would recreate a probe
			// via ensureProbe and call redraw() on a torn-down editor.
			if (!this.themeRoot) return;
			this.resolvedTheme = resolveTheme(this.theme, this.themeRoot);
			this.redraw();
		});
	}

	focus(): void {
		this.ib.focus();
	}

	/**
	 * Register a canvas draw function on the overlay layer.
	 * Called by TileManager.paintOverlay() after the local cursor and selection.
	 * Returns an unregister function.
	 */
	addOverlayRenderHandler(handler: OverlayRenderHandler): () => void {
		this.overlayRenderHandlers.add(handler);
		return () => this.overlayRenderHandlers.delete(handler);
	}

	addPointerCursor(resolve: PointerCursorResolver): () => void {
		this.pointerCursors.add(resolve);
		return () => this.pointerCursors.delete(resolve);
	}

	/**
	 * The cursor an extension asked for at `point`, or null.
	 *
	 * @internal — the pointer controller's.
	 */
	pointerCursorAt(point: PagePoint): string | null {
		if (this.pointerCursors.size === 0) return null;
		const owner = this.pointOwnerAt(point.x, point.y, point.page);
		const objectPos = owner.kind === "inlineObject" ? owner.rect.docPos : null;
		for (const resolve of this.pointerCursors) {
			const cursor = resolve({ point, objectPos });
			if (cursor !== null) return cursor;
		}
		return null;
	}

	/**
	 * Resolve a pointer position to a semantic `HitTarget` via extension hit
	 * testers (highest priority first), or null when none claims it — in which
	 * case the pointer controller falls back to a plain text caret.
	 */
	resolveHitTarget(
		docX: number,
		docY: number,
		page: number,
	): HitTarget | null {
		const ctx: HitTestContext = {
			editor: this,
			// Cell hit-testing reads the body page layout, so the owning state is the
			// root doc; a surface-aware pointer layout would pass the surface state.
			state: this.getState(),
			posAtCoords: (x, y, p) => this.charMap.posAtCoords(x, y, p),
		};
		for (const tester of this.hitTesters) {
			const hit = tester.hitTest(docX, docY, page, ctx);
			if (hit) return hit;
		}
		return null;
	}

	/**
	 * What is under `point`, innermost first — `[link, table-cell, table]` for a
	 * link in a cell. Click routing keeps `resolveHitTarget`'s first-wins chain;
	 * hover wants every layer. Empty while a header/footer surface is being
	 * edited: hover resolves against the body only, which is dimmed then.
	 *
	 * @internal — the pointer controller's; read `getHoverTargets` or the
	 * `"hover"` event instead.
	 */
	resolveHoverTargets(point: PagePoint): HoverTarget[] {
		if (this.surfaces?.activeSurface) return [];
		const state = this.getState();
		return resolveHoverTargets({
			point,
			state,
			surfaceId: "body",
			owner: this.pointOwnerAt(point.x, point.y, point.page),
			glyphAt: (x, y, p) => this.charMap.glyphAtPoint(x, y, p),
			hitTarget: () => this.resolveHitTarget(point.x, point.y, point.page),
			resolvers: this.hoverResolvers,
			nodeKind: (pos) => {
				try {
					return this.describeSelection(NodeSelection.create(state.doc, pos)).kind;
				} catch {
					return state.doc.nodeAt(pos)?.type.name ?? "node";
				}
			},
		});
	}

	/**
	 * Who owns a point on a body page — the one answer click routing, hover,
	 * the hover cursor and drags read, so they cannot disagree. See
	 * `resolvePointOwner`.
	 *
	 * @internal — the pointer controller's and hover's.
	 */
	pointOwnerAt(x: number, y: number, page: number): PointOwner {
		return resolvePointOwner(x, y, page, {
			anchoredObjects: this.layout.anchoredObjects ?? [],
			hasTextAt: (px, py, p) => this.charMap.hasTextAt(px, py, p),
			regionAt: (px, py, p) => regionAtCoords(this.layout.pages, px, py, p) !== null,
			objectRectAt: (px, py, p) => this.charMap.objectRectAtPoint(px, py, p),
		});
	}

	/** The current hover stack, innermost first. Empty when over nothing. */
	getHoverTargets(): readonly HoverTarget[] {
		return this.hoverTargets;
	}

	/**
	 * Record what the pointer is over and emit `"hover"` when the stack changed.
	 *
	 * @internal — the pointer controller's; read `getHoverTargets` or the
	 * `"hover"` event instead.
	 */
	reportHover(event: HoverEvent): void {
		const changed = !sameHoverTargets(this.hoverTargets, event.targets);
		// Kept even when unchanged: where in each target the pointer now rests.
		this.hoverTargets = event.targets;
		this.hoverPoint = event.point;
		// A dismissal is news even when nothing was hovered: a peek may be open.
		if (changed || event.dismissed) this.emit("hover", event);
	}

	/**
	 * Carry the hover stack through an edit made while the pointer rests, so a
	 * collaborator typing above a link does not leave its peek on the old
	 * range. A target whose range the edit deleted drops out.
	 */
	protected override mapThroughEdit(tr: Transaction): void {
		super.mapThroughEdit(tr);
		if (this.hoverTargets.length === 0) return;
		const targets: HoverTarget[] = [];
		for (const target of this.hoverTargets) {
			const mapped = mapHoverTarget(target, tr.mapping);
			if (mapped) targets.push(mapped);
		}
		this.reportHover({ targets, point: this.hoverPoint, fromEdit: true });
	}

	/**
	 * Ask each registered gesture provider to begin a drag for `hit`; the first
	 * to return a gesture owns it. Null means no extension claims the target, so
	 * the pointer controller runs its built-in text/image handling.
	 */
	beginSelectionGesture(
		hit: HitTarget,
		event: PointerEvent,
		clickCount = 1,
	): SelectionGesture | null {
		const ctx = {
			editor: this,
			state: this.getState(),
			clickCount,
			posAtCoords: (x: number, y: number, p: number) =>
				this.charMap.posAtCoords(x, y, p),
		};
		for (const provider of this.selectionGestures) {
			const gesture = provider.beginGesture(hit, event, ctx);
			if (gesture) return gesture;
		}
		return null;
	}

	/**
	 * Invoke all registered overlay render handlers for a given page.
	 * Called by TileManager.paintOverlay() — not intended for external use.
	 */
	runOverlayHandlers(
		ctx: CanvasRenderingContext2D,
		pageNumber: number,
		pageConfig: PageConfig,
	): void {
		for (const handler of this.overlayRenderHandlers) {
			handler(
				ctx,
				pageNumber,
				pageConfig,
				this.lc.charMap,
				this.resolvedTheme,
			);
		}
	}

	/**
	 * Trigger a UI redraw without a document/selection change.
	 * Use when external state (e.g. Y.js awareness) changes and the overlay
	 * needs to be repainted with fresh remote cursor positions.
	 */
	redraw(): void {
		this.renderGeneration++;
		this.notifyListeners();
	}

	/**
	 * The screen position of a page's top-left corner. Null when the editor
	 * is not mounted or the page doesn't exist. A page-unit offset from it is
	 * `offset × zoom` screen pixels — `getViewportRect` and its siblings do
	 * that for a document range.
	 */
	getPageScreenPosition(
		page: number,
	): { screenLeft: number; screenTop: number } | null {
		return this.ib.lookupPageScreenRect(page);
	}

	/**
	 * Invalidate the layout cache so the next paint triggers a full re-layout.
	 * Use when external factors change chrome heights (e.g. live surface editing
	 * grows the header band). `remeasure` measures every block again too — for
	 * a change to what a strategy measures that the document doesn't show.
	 */
	invalidateLayout(options: { remeasure?: boolean } = {}): void {
		if (options.remeasure) this.lc.remeasure();
		else this.lc.invalidate();
		this.redraw();
	}

	/**
	 * Register a function that returns the screen-space top-left corner of
	 * page N, at the zoom: where the page is drawn now. Used by
	 * scrollCursorIntoView, getViewportRect, and getNodeViewportRect — no DOM
	 * element per page needed.
	 */
	setPageTopLookup(
		fn:
			| ((
					page: number,
			  ) => { screenLeft: number; screenTop: number } | null)
			| null,
	): void {
		this.ib.setPageScreenRectLookup(fn);
	}

	private scrollContainerLookup: (() => DOMRect | null) | null = null;

	/**
	 * Register a function that returns the current DOMRect of the scrollable
	 * container holding the editor. Popovers use this to hide when their
	 * anchor scrolls above/below the visible content area — without it, a
	 * position:fixed popover renders over surrounding chrome (e.g. a toolbar)
	 * as the user scrolls past it. TileManager wires this on construction.
	 */
	setScrollContainerLookup(fn: (() => DOMRect | null) | null): void {
		this.scrollContainerLookup = fn;
	}

	/**
	 * Current viewport DOMRect of the scrollable container, or null if none
	 * is registered (SSR, ServerEditor, or editor not yet mounted).
	 */
	getScrollContainerRect(): DOMRect | null {
		return this.scrollContainerLookup?.() ?? null;
	}

	private zoomAsked: ZoomRequest;
	private zoomShown = 1;
	private viewportSizeLookup: (() => ZoomViewport | null) | null = null;

	/** The factor the document is shown at: 1 is 100%. A fit resolves to the factor that fits. */
	get zoom(): number {
		return this.zoomShown;
	}

	/** The zoom asked for — a factor, or a fit the view follows as it resizes. */
	get zoomRequest(): ZoomRequest {
		return this.zoomAsked;
	}

	/**
	 * Show the document at `request`: a factor, or `"fit-width"` / `"fit-page"`.
	 * Repaints, never re-lays-out. Fires `"zoom"` when the request or the
	 * factor changes, and `"viewport"` when the factor does.
	 */
	setZoom(request: ZoomRequest): void {
		const asked = this.zoomAsked;
		this.zoomAsked = this.zoomAskable(request);
		this.applyZoom(this.zoomAsked !== asked);
	}

	/** A factor as the range holds it — 6.1 asks for 5 — so a request past an end changes nothing. */
	private zoomAskable(request: ZoomRequest): ZoomRequest {
		return typeof request === "number" ? (resolveZoom(request, null, this.pageConfig) ?? 1) : request;
	}

	/**
	 * @internal Register the size, in CSS pixels, of the view a fit fills — the scroll
	 * container's content box. TileManager wires this on construction, and
	 * calls `refitZoom` once it finds the view and whenever it resizes.
	 */
	setViewportSizeLookup(fn: (() => ZoomViewport | null) | null): void {
		this.viewportSizeLookup = fn;
	}

	/**
	 * @internal Fit the zoom asked for to the view as it is now: a fit follows
	 * the view, a factor stays. TileManager calls it as its view mounts and resizes.
	 */
	refitZoom(): void {
		this.applyZoom(false);
	}

	private applyZoom(requestChanged: boolean): void {
		const previous = this.zoomShown;
		// A fit with no view to measure — hidden, say — keeps the factor it had.
		const zoom = resolveZoom(this.zoomAsked, this.viewportSizeLookup?.() ?? null, this.pageConfig) ?? previous;
		if (zoom === previous && !requestChanged) return;
		this.zoomShown = zoom;
		this.emit("zoom", { zoom, previous, request: this.zoomAsked });
		if (zoom === previous) return;
		this.emit("viewport", undefined);
		// After the view has moved for the zoom: the hidden input follows the
		// caret, where the IME bar and the browser's scroll-to-input look for it.
		this.syncInputBridge();
	}

	/**
	 * Positions the hidden textarea at the cursor's visual location.
	 * Skipped while a surface is active: the textarea's current anchor path
	 * resolves `head` against flow layout, and surface-doc positions would
	 * produce garbage coordinates. TODO(pr7): surface-aware viewport lookup.
	 */
	syncInputBridge(): void {
		if (this.surfaces.activeSurface !== null) return;
		this.ib.syncPosition();
	}

	/**
	 * Scrolls the nearest scrollable ancestor so the cursor is visible.
	 */
	scrollCursorIntoView(): void {
		this.ib.scrollCursorIntoView();
	}

	/**
	 * Scrolls so the doc range [from, to] is visible — centered when it fits
	 * the viewport, top-pinned when taller. Completes a partial streamed
	 * layout first if the target lies beyond the laid-out region. Returns
	 * false when the range cannot be located (not mounted, no coords).
	 */
	scrollRangeIntoView(from: number, to: number = from): boolean {
		this.lc.ensureLayout();
		if (!this.lc.ensureRangePopulated(from, to)) return false;
		// An explicit range scroll supersedes any cursor scroll a local edit
		// coalesced into this frame — otherwise the pending flush would scroll the
		// caret back and undo the jump (the revealCitation case).
		this.pendingScrollToCursor = false;
		return this.ib.scrollRangeIntoView(from, to);
	}

	/** Whether the editor's textarea currently has focus. */
	get isFocused(): boolean {
		return this.ib.isFocused;
	}

	/**
	 * Returns the current ProseMirror EditorState.
	 * Used as the getSnapshot function for useSyncExternalStore.
	 */
	getSnapshot(): EditorState {
		return this.editorState;
	}

	// ── Private ─────────────────────────────────────────────────────────────────

	/**
	 * The view-aware dispatch: applies state + invalidates layout + resets
	 * cursor blink + calls onChange + schedules rAF flush.
	 *
	 * All transaction paths in Editor (commands, input, external) converge here.
	 */
	private viewDispatch(tr: Transaction, scrollToCursor = true): boolean {
		// Stale first, publish second. applyState emits "update" and notifies
		// listeners synchronously, so anything it wakes reads the new document —
		// and would read the old layout with it, because a coordinator that still
		// believes it is clean hands back the previous pass untouched. That pair
		// is not detectably wrong from the outside: the charmap's generation
		// matches the stale layout it came from, so the geometry looks coherent
		// while describing text that has already moved.
		this.lc.invalidate();
		const pageBefore = this.pageConfig;
		if (!this.applyState(tr)) return false;
		// A fit zoom fits the page: a document that changed its page refits.
		if (this.pageConfig !== pageBefore) this.applyZoom(false);
		// resetSilent: reset blink state WITHOUT calling onTick (which fires notifyListeners).
		// Calling reset() here was the root cause of O(N²) repaints during Y.js initial sync.
		this.cursorManager.resetSilent();
		this.onChangeHandler?.(this.editorState);
		if (scrollToCursor) this.pendingScrollToCursor = true;
		this.scheduleFlush();
		return true;
	}

	/** Input and caret follow `readOnly`, which a seal also makes true. */
	private syncInputToWritability(): void {
		this.ib.setReadOnly(this.readOnly);
		if (this.readOnly) {
			this.cursorManager.stop();
		} else if (this.ib.isFocused) {
			this.cursorManager.start();
		}
	}

	/**
	 * Schedules a layout + render flush for the next animation frame.
	 * Idempotent — calling it multiple times before the frame fires is free.
	 */
	private scheduleFlush(): void {
		// Suppressed until the document can be shown: synced, and written in
		// faces that are installed.
		if (!this.lc.isReady) return;
		if (this.rafId !== null) return;
		this.rafId = requestAnimationFrame(() => {
			this.rafId = null;
			this.lc.ensureLayout();
			// Scroll first so the viewport is settled, then notify subscribers —
			// but only when a local edit / explicit scroll asked for it. External
			// transactions (collab, AI overlays, citation highlights) must not steal
			// the viewport from an intentional scrollRangeIntoView.
			if (this.pendingScrollToCursor) {
				this.pendingScrollToCursor = false;
				this.scrollCursorIntoView();
			}
			this.syncInputBridge();
			this.notifyListeners();
		});
	}
}
