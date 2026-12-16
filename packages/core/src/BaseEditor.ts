import { EditorState, Plugin, Transaction } from "prosemirror-state";
import type { FontProvider } from "./fonts/types";
import type { FontConfig } from "./layout/FontConfig";
import { defaultPageConfig, type PageConfig } from "./layout/PageLayout";
import { pageSettingsOf, resolvePageConfig, samePageConfig } from "./model/pageSettings";
import type { InlineRegistry } from "./layout/BlockRegistry";
import type { MarkerPainter } from "./layout/markers";
import { DocumentMarkdownSerializer } from "./exports/markdown";
import { Node, type Schema } from "prosemirror-model";

import { ExtensionManager } from "./extensions/ExtensionManager";
import { StarterKit } from "./extensions/StarterKit";
import type { Extension } from "./extensions/Extension";
import type {
  BlockInfo,
  CopyHtmlTransform,
  FontModifier,
  IBaseEditor,
  MarkdownParserTokenSpec,
  SlashCommandSpec,
} from "./extensions/types";
import { DEFAULT_SLASH_ORDER } from "./extensions/types";
import type { ExportContributionMap, FormatContribution, ImportContributionMap } from "./extensions/export";
import type { SafeFlatCommands, EditorEvents, ExtensionStorage } from "./types/augmentation";
import { parseMarkdownToDoc } from "./model/parseMarkdown";
import { holdStill, lockOn, mutationDenial } from "./mutationGate";
import {
  normalizeDocument,
  type NormalizeResult,
} from "./model/normalizeDocument";
import {
  recordCustomCloneId,
  recloneDocumentIds,
  type CloneIdMap,
  type RecloneOptions,
} from "./model/assignBlockIds";

/** Why a deferred edit never reached the document. */
export type DeferredEditAbandonment =
  /** The work rejected. */
  | "failed"
  /** The text the edit was anchored to was removed while the work ran. */
  | "anchor-removed"
  /** The editor stopped accepting writes before the work finished. */
  | "read-only"
  /** The document was sealed before the work finished. */
  | "sealed"
  /** The editor was destroyed before the work finished. */
  | "destroyed"
  /** The work succeeded and `edit` threw. */
  | "edit-failed";

export interface DeferredEditOptions<T> {
  /**
   * Where the edit belongs, captured now and mapped through everything that
   * happens while `work` runs. Defaults to the selection head.
   */
  at?: number;
  /** The asynchronous part. */
  work: () => Promise<T>;
  /**
   * Write the result. Called with the anchor as it now stands, and only when
   * the editor still accepts writes and the anchor survived.
   */
  edit: (result: T, at: number) => void;
  /** Told why, when the edit does not happen. */
  onAbandoned?: (reason: DeferredEditAbandonment, error?: unknown) => void;
}

/** A position held across transactions. `pos` is null once its text is gone. */
interface PendingAnchor {
  pos: number | null;
}

export interface BaseEditorOptions {
  /** The page this editor is configured with, over what its extensions contribute. */
  pageConfig?: PageConfig;
  /**
   * Extensions that define the schema, plugins, and commands.
   * Defaults to [StarterKit].
   */
  extensions?: Extension[];
  /**
   * Where font requests are answered. Scrivr ships no typeface, so an editor
   * without one cannot say what its text is set in — resolution falls through
   * to whatever the host picks, which is exactly the ambiguity a provider
   * exists to remove. Supply one to make that answer yours.
   */
  fonts?: FontProvider;
  /**
   * Optional initial document. Strings are parsed as markdown using the
   * merged token map from all extensions; objects are parsed as ProseMirror
   * JSON. If omitted, falls back to extensions' `addInitialDoc` (e.g.
   * `DefaultContent`), then the schema default empty document.
   *
   * Per-instance precedence: this option overrides any extension's
   * `addInitialDoc` contribution.
   */
  content?: string | Record<string, unknown>;
  /**
   * Clone mode. When set, the initial document is deep-copied into a fresh
   * `nodeId` space: every node/mark that carries a `nodeId` is re-minted and the
   * old→new mapping is exposed via `cloneIdMap`, so references held outside the
   * doc (comment stores, citation indexes, semantic chunks) can be remapped onto
   * the clone. The source content is never mutated. No-op with no initial doc.
   *
   * Pass `true` for defaults, or a `RecloneOptions` object to control which
   * nodes/marks are re-keyed (`shouldReclone`) and what the new ids are
   * (`generate`). Extensions can additionally hook clone via `addCloneHandlers`
   * to re-key their own id spaces.
   */
  clone?: boolean | RecloneOptions;
}

/**
 * BaseEditor — the headless core shared by `Editor` (browser) and
 * `ServerEditor` (Node.js / tests).
 *
 * Owns:
 *   - The ExtensionManager (schema, plugins, commands)
 *   - The ProseMirror EditorState
 *   - The typed event emitter (on/off/emit)
 *   - The subscriber set (subscribe / notifyListeners)
 *   - Commands and storage
 *
 * Does NOT own:
 *   - Layout (LayoutCoordinator) — view only
 *   - Canvas rendering / overlay handlers — view only
 *   - Input capture (InputBridge / textarea) — view only
 *   - Cursor blink timer (CursorManager) — view only
 *
 * Subclasses call `_fireEditorReady()` at the END of their own constructor
 * once all infrastructure (including view infrastructure for `Editor`) is set up.
 */
export class BaseEditor implements IBaseEditor {
  protected readonly manager: ExtensionManager;
  /**
   * Inline node strategies, by node type name. Pass to `renderPage`.
   *
   * On the base editor rather than the view, because measuring an inline atom is
   * layout and not paint: an atom that sizes itself from a font can only do so
   * if whatever lays it out reaches its strategy, headless included.
   * `InlineStrategy.render` takes a canvas context and stays browser-only — the
   * box is layout, the paint is a surface.
   */
  readonly inlineRegistry: InlineRegistry;
  /** The page this editor is configured with; a document's own page settings go over it. */
  protected readonly configuredPage: PageConfig;
  /** The page `pageConfig` last handed out, kept while it is unchanged in value. */
  private pageHandedOut: PageConfig;
  /**
   * The root editor's state.
   *
   * Root-is-identity invariant (load-bearing): this field MUST always
   * reference the root editor document. Never reassign it to an active
   * EditorSurface's state. Input routing is re-targeted at the Editor level
   * via wrapped `getState` callbacks; document identity lives here and must
   * not move. Save hooks, commands, subscribers, and collaborative adapters
   * all read through this — if it ever points at a surface they silently
   * target the wrong document.
   */
  protected editorState: EditorState;

  private readOnlyValue = false;
  private sealedValue = false;
  /** True only while the gate applies a caret move to a locked document. */
  private holdingStill = false;
  private destroyed = false;
  /**
   * Anchors for edits whose work has not finished. Mapped on every document
   * change so a deferred edit lands where it was asked for, not where the
   * caret has since gone.
   */
  private readonly pendingAnchors = new Set<PendingAnchor>();
  private readonly listeners = new Set<() => void>();
  /**
   * Outcome of the most recent ingestion-time normalization — either
   * from the constructor's initial doc or from a subclass-specific
   * `setContent`. `null` when no doc was ever supplied (the editor was
   * created with no `content` and no extension's `addInitialDoc`).
   *
   * AI consumers inspect this to decide whether to accept a document
   * (e.g. reject when `warnings` contains `urls-sanitized`).
   */
  protected lastNormalizeResultValue: NormalizeResult | null = null;

  /** Backing store for `cloneIdMap`; null unless created with `clone: true`. */
  protected cloneIdMapValue: CloneIdMap | null = null;

  /**
   * Bound command map. Type is `SafeFlatCommands` — augment
   * `Commands<ReturnType>` in your extension to get typed entries.
   */
  readonly commands: SafeFlatCommands;
  /**
   * `commands` under a looser type — the same object, not a copy. Spreading an
   * argument list into `commands` does not typecheck, because it is a union of
   * fixed-arity signatures; `runCommand` reads this instead.
   */
  private readonly boundCommands: Record<string, (...args: unknown[]) => boolean> = {};

  /**
   * Per-extension storage. Augment `ExtensionStorage` in your extension
   * to get typed entries.
   */
  readonly storage: ExtensionStorage = {} as ExtensionStorage;

  private readonly eventHandlers = new Map<
    keyof EditorEvents,
    Set<(payload: EditorEvents[keyof EditorEvents]) => void>
  >();

  /**
   * Cleanup functions registered by `onEditorReady` and (in `Editor`)
   * `onViewReady`. Run in registration order on `destroy()`. Subclasses
   * push into this array when they fire their own lifecycle hooks.
   */
  protected runtimeCleanup: Array<() => void> = [];

  /** Where font requests are answered, or null when the app supplied nobody. */
  readonly fonts: FontProvider | null;

  constructor({
    extensions = [StarterKit],
    content,
    clone = false,
    fonts,
    pageConfig,
  }: BaseEditorOptions = {}) {
    this.fonts = fonts ?? null;
    this.manager = new ExtensionManager(extensions, () => this);
    const builtConfig = this.manager.buildPageConfig();
    // A host's own pageConfig goes over what extensions contribute, so
    // top-level options like fontFamily are always respected.
    this.configuredPage = builtConfig && pageConfig
      ? { ...builtConfig, ...pageConfig }
      : (builtConfig ?? pageConfig ?? defaultPageConfig);
    this.pageHandedOut = this.configuredPage;
    this.inlineRegistry = this.manager.buildInlineRegistry();

    const rawInitialDoc =
      typeof content === "string"
        ? parseMarkdownToDoc(
            this.manager.schema,
            this.manager.buildMarkdownParserTokens(),
            content,
          )
        : content != null
          ? this.manager.schema.nodeFromJSON(content)
          : this.manager.buildInitialDoc();

    // Single ingestion-time normalization for every entry path —
    // JSON load, markdown parse, and extension-supplied initial docs.
    // The parseDOM gate still covers HTML paste; this covers everything
    // structured. See model/normalizeDocument.ts for the full pipeline
    // (URL allow-list, table repair, block-ID assignment, fingerprint).
    let initialDoc: Node | undefined = rawInitialDoc;
    if (rawInitialDoc) {
      // Clone mode re-keys the whole id space itself, so skip load-time id
      // assignment — its throwaway ids would otherwise pollute the clone map.
      const result = normalizeDocument(rawInitialDoc, {
        schema: this.manager.schema,
        pasteFiles: this.manager.buildPasteFiles(),
        assignIds: clone ? false : this.assignsBlockIdsOnLoad(),
      });
      this.lastNormalizeResultValue = result;
      initialDoc = result.doc;

      if (clone) {
        // Explicit write: mint a fresh nodeId space so the clone is an
        // independent document. This is not the load-time read path — reads
        // never fabricate ids; an intentional clone does.
        const recloneOptions = clone === true ? {} : clone;
        const recloned = recloneDocumentIds(result.doc, recloneOptions);
        let clonedDoc = recloned.doc;
        // Shared accumulator: extension handlers read it to rewrite nodeId
        // references and add their own typed id spaces through recordId(), which
        // validates and records into the same map exposed as cloneIdMap.
        const idMap = recloned.idMap;
        for (const handler of this.manager.getCloneHandlers()) {
          const out = handler({
            doc: clonedDoc,
            idMap,
            newId: (typeName = "custom", oldId = "") =>
              recloneOptions.generate?.({ kind: "custom", typeName, oldId }) ?? crypto.randomUUID(),
            recordId: (typeName, oldId, newId) => recordCustomCloneId(idMap, typeName, oldId, newId),
            schema: this.manager.schema,
          });
          if (out !== undefined) {
            if (!(out instanceof Node)) {
              throw new TypeError("[BaseEditor] clone handler must return a ProseMirror Node or undefined");
            }
            clonedDoc = out;
          }
        }
        // Treat extension output as another ingestion boundary: assert schema
        // validity and repeat normalization so handlers cannot accidentally
        // reintroduce unsafe URLs or malformed tables.
        if (clonedDoc.type.schema !== this.manager.schema) {
          throw new TypeError("[BaseEditor] clone handler returned a node from a different schema");
        }
        clonedDoc.check();
        const postClone = normalizeDocument(clonedDoc, {
          schema: this.manager.schema,
          pasteFiles: this.manager.buildPasteFiles(),
          assignIds: false,
        });
        initialDoc = postClone.doc;
        this.lastNormalizeResultValue = {
          ...postClone,
          warnings: [...result.warnings, ...postClone.warnings],
          changed: result.changed || postClone.changed || postClone.doc !== result.doc,
        };
        this.cloneIdMapValue = idMap;
      }
    }

    this.editorState = EditorState.create({
      schema: this.manager.schema,
      plugins: this.buildStatePlugins(),
      ...(initialDoc ? { doc: initialDoc } : {}),
    });

    this.commands = this.buildCommands();
  }

  /**
   * Whether ingestion stamps block ids on load. The interactive editor does —
   * a live session persists its edits, so a fresh anchor per new doc is fine.
   * Read/emit surfaces (`ServerEditor`) override this to `false` so a headless
   * load never fabricates non-deterministic identity: it preserves persisted
   * `nodeId`s and lets absent ones fall back deterministically downstream (e.g.
   * the semantic emitter's positional ids). Ongoing edits still get stable ids
   * from the `UniqueId` extension, which persists them.
   */
  protected assignsBlockIdsOnLoad(): boolean {
    return true;
  }

  /** The merged ProseMirror Schema built from all extensions. */
  get schema(): Schema {
    return this.manager.schema;
  }

  /**
   * Look up a registered extension by name. Returns `null` when the
   * extension is not present — useful for cross-package consumers (e.g.
   * React adapter hooks) that want to read another extension's options
   * without coupling to its presence.
   *
   * The return type is the un-parameterised `Extension`; callers that
   * need typed options should narrow with a runtime guard.
   */
  findExtension(name: string): Extension | null {
    return this.manager.findExtension(name);
  }

  /**
   * Run a command named by a declared spec — a `ToolbarItemSpec` or a
   * `SlashCommandSpec` — with the arguments it carries.
   *
   * Those specs are data: they name a command rather than closing over one, so
   * the surface that renders them has to dispatch by name. Doing that through
   * `commands` means spreading `unknown[]` into a union of fixed-arity
   * signatures, which only typechecks behind a cast — so every such surface
   * grew its own. This is that dispatch, once, where the loose map already is.
   *
   * Unknown names report false, like any command that did not run: a spec can
   * name a command from an extension this editor was not built with.
   */
  runCommand(name: keyof SafeFlatCommands, args: unknown[] = []): boolean {
    // `hasOwn`, not a plain lookup: a name that happens to match something on
    // Object.prototype would otherwise be invoked rather than reporting false.
    if (!Object.hasOwn(this.boundCommands, name)) return false;
    return this.boundCommands[name]?.(...args) ?? false;
  }

  /**
   * The listable half of the slash menu, ordered by `group` then `order`.
   *
   * A host renders these rather than enumerating the formatting commands
   * itself, so an extension owns the entry that inserts its own node.
   */
  getSlashCommands(): SlashCommandSpec[] {
    return sortSlashCommands(
      this.manager.buildSlashCommands().flatMap((c) => c.items ?? []),
    );
  }

  /**
   * Ask every registered resolver what matches `query` — the entries that have
   * to be searched rather than listed, ordered the same way.
   *
   * The signal is checked twice: before the resolvers run, so an abandoned
   * query costs nothing, and again once they answer, so a resolver that
   * ignores its own signal still cannot hand back entries for a query the
   * reader has typed past. Either way the call throws `signal.reason` instead
   * of resolving, which is what lets a caller trust the result it holds.
   *
   * A resolver that rejects is dropped from the round with a warning. One
   * source being down must not empty a menu whose formatting entries are fine.
   */
  async resolveSlashCommands(
    query: string,
    signal: AbortSignal,
  ): Promise<SlashCommandSpec[]> {
    signal.throwIfAborted();
    const resolvers = this.manager
      .buildSlashCommands()
      .flatMap((c) => (c.resolve ? [c.resolve] : []));
    if (resolvers.length === 0) return [];

    // Raced against the signal: `allSettled` waits for the slowest resolver, so
    // a resolver that ignores its own signal would leave an abandoned query
    // pending forever — and the caller awaiting it never learns it was
    // cancelled.
    const rounds = await Promise.race([
      Promise.allSettled(resolvers.map((resolve) => resolve(query, signal))),
      aborted(signal),
    ]);
    signal.throwIfAborted();

    const found: SlashCommandSpec[] = [];
    for (const round of rounds) {
      if (round.status === "rejected") {
        console.warn("[ExtensionManager] A slash-command resolver failed:", round.reason);
      } else if (Array.isArray(round.value)) {
        found.push(...round.value);
      } else {
        // Answering with something that is not a list is a failure like any
        // other: degrade to the resolvers that did answer, never to an error.
        console.warn(
          "[ExtensionManager] A slash-command resolver answered with something that is not a list:",
          round.value,
        );
      }
    }
    return sortSlashCommands(found);
  }

  /**
   * The result of the most recent ingestion-time normalization. Set when
   * the constructor receives `content` (or an extension contributes an
   * initial doc) and refreshed by subclass-specific `setContent`
   * methods. `null` only when the editor was created with no doc at all.
   */
  get lastNormalizeResult(): NormalizeResult | null {
    return this.lastNormalizeResultValue;
  }

  /**
   * old nodeId → new nodeId produced by clone mode, or `null` when the editor
   * was not created with `clone: true`. Only ids present in the source document
   * appear as keys. Remap references held outside the doc (comments, citations,
   * semantic chunks) through this map to point them at the clone.
   */
  get cloneIdMap(): CloneIdMap | null {
    return this.cloneIdMapValue;
  }

  getState(): EditorState {
    return this.editorState;
  }

  /** True when this viewer may not author — set by the host, or by a seal. */
  get readOnly(): boolean {
    return this.readOnlyValue || this.sealedValue;
  }

  /** True once the document is sealed. A sealed document never changes again. */
  get sealed(): boolean {
    return this.sealedValue;
  }

  /**
   * Enable or disable read-only mode. A read-only editor refuses edits made on
   * this client but still receives a collaborator's, and the cursor is hidden.
   * Has no effect on a sealed editor's writability. Notifies subscribers so UI
   * can react.
   *
   * Subclasses (Editor) override this to also gate InputBridge + CursorManager.
   */
  setReadOnly(value: boolean): void {
    if (this.readOnlyValue === value) return;
    this.readOnlyValue = value;
    this.notifyListeners();
  }

  /**
   * Seal the document: from now on it refuses every change, from this client
   * and from collaborators alike. Selection still moves. There is no unseal —
   * a change to a sealed revision is a new revision.
   */
  seal(): void {
    if (this.sealedValue) return;
    this.sealedValue = true;
    this.notifyListeners();
  }

  /** Merge attrs into the node at docPos. No-op if no node exists there. */
  setNodeAttrs(docPos: number, attrs: Record<string, unknown>): void {
    const node = this.editorState.doc.nodeAt(docPos);
    if (!node) return;
    this.applyTransaction(
      this.editorState.tr.setNodeMarkup(docPos, undefined, { ...node.attrs, ...attrs }),
    );
  }

  /**
   * Apply a ProseMirror transaction through the full dispatch pipeline.
   *
   * Use this for any state mutation not covered by commands — e.g. plugin
   * metadata via `tr.setMeta()`, programmatic `deleteSelection`, custom
   * transforms, or external sources (Y.js remote sync, AI suggestions).
   * The transaction goes through the same path as command-dispatched
   * transactions: plugin appendTransaction hooks run, layout is invalidated,
   * subscribers are notified, and (in `Editor`) a render flush is scheduled.
   *
   * Subclasses override this to layer view side-effects on top (Editor's
   * override routes through the view-aware dispatch). `BaseEditor`'s
   * implementation runs the headless apply pipeline only.
   *
   * Returns `false` when the editor refused the change — read-only to a local
   * edit, or sealed — and emits `"mutationDenied"` saying why.
   */
  applyTransaction(tr: Transaction): boolean {
    return this.applyState(tr);
  }

  getMarkdown(): string {
    return this.getMarkdownSerializer().serialize(this.editorState.doc);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Register a typed event handler. Returns an unsubscribe function.
   *
   * @example
   * const off = editor.on("update", ({ docChanged }) => { ... });
   */
  on<K extends keyof EditorEvents>(
    event: K,
    handler: (payload: EditorEvents[K]) => void,
  ): () => void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, new Set());
    }
    const handlers = this.eventHandlers.get(event)!;
    handlers.add(handler as (p: EditorEvents[keyof EditorEvents]) => void);
    return () => this.off(event, handler);
  }

  /** Unregister a typed event handler. */
  off<K extends keyof EditorEvents>(
    event: K,
    handler: (payload: EditorEvents[K]) => void,
  ): void {
    this.eventHandlers
      .get(event)
      ?.delete(handler as (p: EditorEvents[keyof EditorEvents]) => void);
  }

  /** Emit a typed editor event. Called internally — extensions may also call this. */
  emit<K extends keyof EditorEvents>(event: K, payload: EditorEvents[K]): void {
    this.eventHandlers.get(event)?.forEach((h) => h(payload));
  }

  getExportContributions(): ExportContributionMap[] {
    return this.manager.getExportContributions();
  }

  getImportContributions(): ImportContributionMap[] {
    return this.manager.getImportContributions();
  }

  getMarkerPainters(): ReadonlyMap<string, MarkerPainter> {
    return this.manager.getMarkerPainters();
  }

  getFontModifiers(): ReadonlyMap<string, FontModifier> {
    return this.manager.buildFontModifiers();
  }

  getBlockStyles(): FontConfig {
    return this.manager.buildBlockStyles();
  }

  getCopyHtmlTransforms(): CopyHtmlTransform[] {
    return this.manager.buildCopyHtmlTransforms();
  }

  getFormatContributions(): FormatContribution[] {
    return this.manager.getFormatContributions();
  }

  /**
   * The page the document is laid out on: the configured page, with the
   * document's own page settings over it. One object while the page is
   * unchanged in value, so a consumer may compare it by identity.
   */
  get pageConfig(): PageConfig {
    const page = this.pageConfigFor(this.editorState.doc);
    if (!samePageConfig(page, this.pageHandedOut)) this.pageHandedOut = page;
    return this.pageHandedOut;
  }

  /** The page `doc` is laid out on in this editor. */
  protected pageConfigFor(doc: Node): PageConfig {
    return resolvePageConfig(this.configuredPage, pageSettingsOf(doc));
  }

  getDocAttrNames(): string[] {
    return this.manager.getDocAttrNames();
  }

  getMarkdownSerializer(): DocumentMarkdownSerializer {
    const { nodes, marks } = this.manager.buildMarkdownSerializerRules();
    // A mark Markdown cannot write, such as a colour or a tracked change,
    // keeps its words and drops only the formatting.
    const plain = Object.fromEntries(
      Object.keys(this.manager.schema.marks).filter((name) => !(name in marks)).map((name) => [name, { open: "", close: "" }]),
    );
    return new DocumentMarkdownSerializer(nodes, { ...plain, ...marks });
  }

  /** Returns the merged markdown parser token map from all extensions. */
  getMarkdownParserTokens(): Record<string, MarkdownParserTokenSpec> {
    return this.manager.buildMarkdownParserTokens();
  }

  /**
   * Parse a markdown string into a ProseMirror document node.
   *
   * Uses the same parser tokens registered by extensions via
   * `addMarkdownParserTokens()`, so all custom node/mark mappings
   * are included automatically.
   */
  parseMarkdown(text: string): Node {
    return parseMarkdownToDoc(this.schema, this.getMarkdownParserTokens(), text);
  }

  /** Plain text content of the document. */
  getText(): string {
    return this.editorState.doc.textContent;
  }

  /** Serialize the document to ProseMirror JSON. */
  toJSON(): Record<string, unknown> {
    return this.editorState.doc.toJSON() as Record<string, unknown>;
  }

  /**
   * Returns the names of marks active at the current cursor/selection.
   *
   * - Collapsed cursor: uses stored marks or the marks of the text node before the cursor.
   * - Range selection: a mark is active only if it spans every text node in the range.
   */
  getActiveMarks(): string[] {
    const state = this.getActiveState();
    const { selection, storedMarks } = state;
    const { from, to, empty } = selection;

    if (empty) {
      const marks = storedMarks ?? selection.$from.marks();
      return marks.map((m) => m.type.name);
    }

    return Object.keys(this.schema.marks).filter((name) => {
      const markType = this.schema.marks[name]!;
      let hasText = false;
      let allHaveMark = true;
      state.doc.nodesBetween(from, to, (node) => {
        if (node.isText) {
          hasText = true;
          if (!markType.isInSet(node.marks)) allHaveMark = false;
        }
      });
      return hasText && allHaveMark;
    });
  }

  /**
   * Attributes of each active mark at the current cursor/selection.
   * For a range selection, only marks active across the entire range are included.
   */
  getActiveMarkAttrs(): Record<string, Record<string, unknown>> {
    const state = this.getActiveState();
    const { selection, storedMarks } = state;
    const { from, to, empty } = selection;
    const result: Record<string, Record<string, unknown>> = {};

    if (empty) {
      const marks = storedMarks ?? selection.$from.marks();
      for (const mark of marks) {
        result[mark.type.name] = mark.attrs as Record<string, unknown>;
      }
    } else {
      for (const name of this.getActiveMarks()) {
        const markType = this.schema.marks[name]!;
        state.doc.nodesBetween(from, to, (node) => {
          if (node.isText && !(name in result)) {
            const found = markType.isInSet(node.marks);
            if (found) result[name] = found.attrs as Record<string, unknown>;
          }
        });
      }
    }

    return result;
  }

  /**
   * The node holding the selection's start — its textblock for a text
   * selection — and the nodes around it up to the doc, innermost first.
   */
  getBlockInfo(): BlockInfo {
    const { $from } = this.getActiveState().selection;
    const ancestors: BlockInfo["ancestors"] = [];
    for (let d = $from.depth - 1; d >= 1; d--) {
      const node = $from.node(d);
      ancestors.push({ type: node.type.name, attrs: node.attrs });
    }
    return { blockType: $from.parent.type.name, blockAttrs: $from.parent.attrs, ancestors };
  }

  /**
   * Returns true when the named mark is active at the cursor, or the named
   * node is the cursor's textblock or around it (the nearest one's attrs are
   * matched). Mirrors TipTap's `editor.isActive()` signature.
   */
  isActive(name: string, attrs?: Record<string, unknown>): boolean {
    if (this.schema.marks[name]) {
      const active = this.getActiveMarks().includes(name);
      if (!active || !attrs) return active;
      const ma = this.getActiveMarkAttrs()[name];
      if (!ma) return false;
      return Object.entries(attrs).every(([k, v]) => ma[k] === v);
    }
    const { blockType, blockAttrs, ancestors } = this.getBlockInfo();
    const nodeAttrs = blockType === name ? blockAttrs : ancestors.find((node) => node.type === name)?.attrs;
    if (!nodeAttrs) return false;
    if (!attrs) return true;
    return Object.entries(attrs).every(([k, v]) => nodeAttrs[k] === v);
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  destroy(): void {
    this.destroyed = true;
    this.pendingAnchors.clear();
    this.emit("destroy", undefined as EditorEvents["destroy"]);
    // Tear down in reverse of setup so view cleanup (which may read engine
    // state — Y.Doc bindings, plugin state, subscriptions) runs before the
    // engine layer it depends on is released. Matches the docs in
    // `ExtensionConfig.onEditorReady` / `onViewReady` ("invoked in reverse").
    for (let i = this.runtimeCleanup.length - 1; i >= 0; i--) {
      this.runtimeCleanup[i]!();
    }
    this.runtimeCleanup = [];
    this.eventHandlers.clear();
    this.listeners.clear();
  }

  // ── Protected helpers ────────────────────────────────────────────────────────

  /**
   * Apply a transaction to state, emit "update", and notify subscribers.
   * Called by `applyTransaction` (base) and `dispatch` (in Editor). Every
   * change to the body document passes here, so this is where a refusal is
   * decided; a refused transaction leaves state exactly as it was.
   */
  protected applyState(tr: Transaction): boolean {
    const state = this.applyThroughGate(this.editorState, tr);
    if (!state) return false;
    this.editorState = state;
    if (tr.docChanged) this.mapThroughEdit(tr);
    this.emit("update", { docChanged: tr.docChanged, mapping: tr.mapping });
    this.notifyListeners();
    return true;
  }

  /**
   * Applies `tr` to `state` as the locks allow — the body's and every
   * surface's. Returns `null` when it is refused, reported through
   * `"mutationDenied"`. A caret move or a selection is never refused.
   */
  protected applyThroughGate(state: EditorState, tr: Transaction): EditorState | null {
    const locks = { readOnly: this.readOnlyValue, sealed: this.sealedValue };
    this.holdingStill = !tr.docChanged && lockOn(tr, locks) !== null;
    let result: { state: EditorState; transactions: readonly Transaction[] };
    try {
      result = state.applyTransaction(tr);
    } finally {
      this.holdingStill = false;
    }
    // A plugin's filter turned it away: nothing was applied.
    if (result.transactions.length === 0) return null;
    const denied = mutationDenial(tr, result.transactions, locks);
    if (denied) this.emit("mutationDenied", denied);
    return denied ? null : result.state;
  }

  /** The body's plugins, and the gate's own. */
  protected buildStatePlugins(): Plugin[] {
    return [...this.manager.buildPlugins(), holdStill(() => this.holdingStill)];
  }

  /**
   * Carry the positions the editor holds through an edit, before anything
   * hears of it: whoever wakes on `"update"` reads them against the new doc.
   */
  protected mapThroughEdit(tr: Transaction): void {
    for (const anchor of this.pendingAnchors) {
      if (anchor.pos === null) continue;
      const mapped = tr.mapping.mapResult(anchor.pos);
      anchor.pos = mapped.deleted ? null : mapped.pos;
    }
  }

  /**
   * Run asynchronous work and write its result at a position that survives
   * whatever happens meanwhile.
   *
   * Three things go wrong when an extension does this itself, and all three
   * are silent: the position it captured is stale by the time the answer
   * arrives, so the write lands on text the author has since selected and
   * replaces it; the editor may have gone read-only, so the write vanishes
   * with nothing said; and the editor may be destroyed, so the write lands on
   * a state nobody will ever save. `onAbandoned` is how a caller learns which.
   */
  deferEdit<T>(options: DeferredEditOptions<T>): void {
    const { at, work, edit, onAbandoned } = options;
    const anchor: PendingAnchor = {
      pos: at ?? this.getActiveState().selection.head,
    };
    this.pendingAnchors.add(anchor);

    const abandon = (reason: DeferredEditAbandonment, error?: unknown): void => {
      onAbandoned?.(reason, error);
    };

    work().then(
      (result) => {
        this.pendingAnchors.delete(anchor);
        if (this.destroyed) return abandon("destroyed");
        if (this.sealedValue) return abandon("sealed");
        if (this.readOnlyValue) return abandon("read-only");
        if (anchor.pos === null) return abandon("anchor-removed");
        try {
          edit(result, anchor.pos);
        } catch (error: unknown) {
          abandon("edit-failed", error);
        }
      },
      (error: unknown) => {
        this.pendingAnchors.delete(anchor);
        abandon("failed", error);
      },
    );
  }

  protected notifyListeners(): void {
    this.listeners.forEach((l) => l());
  }

  /**
   * Invoke all `onEditorReady` callbacks from extensions and accumulate
   * their cleanup fns into `runtimeCleanup`. Engine-only — fires in both
   * `Editor` and `ServerEditor`. Subclasses call this from their
   * constructor after the engine is initialised. The browser `Editor`
   * additionally fires `onViewReady` after view infrastructure exists;
   * both cleanups land in the same array.
   */
  protected fireEditorReady(): void {
    const callbacks = this.manager.buildEditorReadyCallbacks();
    for (const cb of callbacks) {
      const cleanup = cb(this);
      if (typeof cleanup === "function") this.runtimeCleanup.push(cleanup);
    }
  }

  /**
   * The dispatch function used by the command builder.
   * `BaseEditor` routes through `applyTransaction` (no view side-effects).
   * `Editor` overrides this to route through `dispatch()` (full view updates).
   */
  protected dispatchToActive(tr: Transaction): boolean {
    return this.applyTransaction(tr);
  }

  // ── Private ──────────────────────────────────────────────────────────────────

  /** State for the active editing target — body or surface. Editor overrides to route. */
  protected getActiveState(): EditorState {
    return this.editorState;
  }

  private buildCommands(): SafeFlatCommands {
    const rawCommands = this.manager.buildCommands();
    for (const [name, factory] of Object.entries(rawCommands)) {
      this.boundCommands[name] = (...args: unknown[]) => {
        // Read-only is a refusal like any other, not an absent answer.
        if (this.readOnly) return false;
        const cmd = factory(...args);
        return cmd(this.getActiveState(), (tr) => this.dispatchToActive(tr));
      };
    }
    return this.boundCommands as SafeFlatCommands;
  }
}

/** Rejects with the signal's reason the moment it aborts, and never resolves. */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * Order slash entries by `group`, then `order`.
 *
 * Groups keep the order they were first contributed in — registration order,
 * which is what puts an extension's own entries where the kit author placed
 * them — rather than sorting group names alphabetically, which would reorder a
 * menu whenever a group was renamed.
 */
/**
 * A spec's sort position. Anything that is not a real number sorts as if it
 * stated none: a comparator returning `NaN` reads as "equal to everything",
 * which breaks the ordering of every sibling rather than just the one entry.
 */
function orderOf(spec: SlashCommandSpec): number {
  return Number.isFinite(spec.order) ? spec.order! : DEFAULT_SLASH_ORDER;
}

function sortSlashCommands(specs: SlashCommandSpec[]): SlashCommandSpec[] {
  const groupRank = new Map<string, number>();
  for (const spec of specs) {
    const group = spec.group ?? "";
    if (!groupRank.has(group)) groupRank.set(group, groupRank.size);
  }
  // Every group in `specs` was ranked above, so a lookup always hits.
  const rank = (spec: SlashCommandSpec): number => groupRank.get(spec.group ?? "") ?? 0;
  return [...specs].sort((a, b) => {
    const byGroup = rank(a) - rank(b);
    if (byGroup !== 0) return byGroup;
    return orderOf(a) - orderOf(b);
  });
}
