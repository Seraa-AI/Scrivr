import { Schema } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { keymap } from "prosemirror-keymap";
import { chainCommands } from "prosemirror-commands";
import { inputRules } from "prosemirror-inputrules";
import type { Plugin, Command } from "prosemirror-state";
import type { Node as ProseMirrorNode, AttributeSpec, NodeSpec, MarkSpec } from "prosemirror-model";
import type { Extension } from "./Extension";
import type {
  MarkDecorator,
  ResolvedExtension,
  FontModifier,
  ToolbarItemSpec,
  SlashCommandContribution,
  InputHandler,
  PasteTransform,
  PasteHtmlTransform,
  CopyHtmlTransform,
  PasteFileHandler,
  PasteFileSpec,
  MarkdownParserTokenSpec,
  MarkdownSerializerRules,
  MarkdownNodeSerializer,
  MarkdownMarkSerializer,
  CloneHandler,
} from "./types";
import type { IBaseEditor, IEditor } from "./types";
import type { SelectionBehavior, HitTester, SelectionGestureProvider, NodeActionContribution } from "../selection/types";
import type { HoverResolver } from "../hover/types";
import { BlockRegistry, InlineRegistry } from "../layout/BlockRegistry";
import type { MarkerPainter } from "../layout/markers";
import type { FontConfig } from "../layout/FontConfig";
import type { PageConfig } from "../layout/PageLayout";
import type { PageChromeContribution } from "../layout/PageMetrics";
import type { SurfaceOwnerRegistration } from "../surfaces/types";
import type { ExportContributionMap, FormatContribution, ImportContributionMap } from "./export";
import { parseMarkdownToDoc } from "../model/parseMarkdown";
import { isTrackedMark } from "../model/spansToFragment";

interface Phase1SchemaContributions {
  nodes: Record<string, NodeSpec>;
  marks: Record<string, MarkSpec>;
  docAttrs: Record<string, AttributeSpec>;
  docAttrOwners: Record<string, string>;
}

/**
 * One key contributed by one extension. Bundles spec + owner so they stay in
 * lockstep — there's no way to update the spec without also setting the owner.
 */
interface Contribution<T> {
  spec: T;
  owner: string;
}

/**
 * Collision policy applied to each merger:
 *   `"warn"`  — later contribution overrides earlier, console.warn names both
 *               extensions. Used for nodes, marks, keymaps, commands, input
 *               handlers, markdown serializer rules, etc. — anywhere
 *               customization is legitimate but accidents need surfacing.
 *   `"throw"` — collision is a configuration error. Used for doc attrs and
 *               surface owners, where two extensions interpreting the same
 *               key would corrupt state silently.
 */
type CollisionPolicy = "warn" | "throw";

/**
 * Fold an extension's contributions into the accumulating map. On collision,
 * applies the chosen policy: warn-and-override (later wins) or throw with a
 * rename hint.
 *
 * Used everywhere the manager merges per-extension Record<string, T>
 * contributions — schema (nodes/marks/doc-attrs), runtime (commands/input
 * handlers/keymap), markdown (parser tokens/serializer rules). One merge
 * pattern, one diagnostic surface, one place to evolve.
 */
function mergeContributions<T>(
  target: Map<string, Contribution<T>>,
  incoming: Record<string, T>,
  newOwner: string,
  kind: string,
  policy: CollisionPolicy = "warn",
): void {
  for (const [key, spec] of Object.entries(incoming)) {
    const prev = target.get(key);
    if (prev) {
      if (policy === "throw") {
        throw new Error(
          `[ExtensionManager] ${kind} "${key}" is contributed by both ` +
            `"${prev.owner}" and "${newOwner}". ${kind}s must be unique across ` +
            `all extensions. Rename one (e.g. "${newOwner}_${key}") or remove ` +
            `the duplicate extension.`,
        );
      }
      console.warn(
        `[ExtensionManager] ${kind} "${key}" from extension "${newOwner}" silently overrides previous contribution from "${prev.owner}". ` +
          `If intentional, ignore this warning. If accidental, rename one or remove the duplicate.`,
      );
    }
    target.set(key, { spec, owner: newOwner });
  }
}

/**
 * Pluck specs out of a contribution map into a plain Record for downstream
 * consumers (ProseMirror Schema, MarkdownSerializer, etc.) that take plain
 * objects, not contribution wrappers.
 */
function specsOf<T>(target: Map<string, Contribution<T>>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, { spec }] of target) out[key] = spec;
  return out;
}

/**
 * Expand every extension that declares `addExtensions()` into a flat list:
 * each parent is followed immediately by its children, depth-first.
 *
 * Everything downstream — schema build, keymap, commands, layout handlers,
 * clone handlers, and every seam added later — then sees a bundle's children
 * as ordinary extensions. That is the whole point: a bundle can never drop a
 * contribution it forgot to forward, because it does not forward anything.
 *
 * Parent-before-children keeps the composition rule consumers already rely on:
 * anything listed after a bundle still layers on top of everything inside it,
 * and a later version of an extension the bundle holds replaces it.
 */
export function flattenExtensions(extensions: Extension[]): Extension[] {
  const out: Extension[] = [];
  const seen = new Set<Extension>();

  const visit = (ext: Extension): void => {
    // Guards against a bundle that (directly or transitively) lists itself.
    // Without this the recursion never terminates and the failure surfaces as
    // a stack overflow far from the misconfigured extension.
    if (seen.has(ext)) {
      console.warn(
        `[ExtensionManager] Extension "${ext.name}" appears more than once in the extension tree; ` +
          `the duplicate is ignored. Check for a bundle that includes itself or a doubly-listed extension.`,
      );
      return;
    }
    seen.add(ext);
    out.push(ext);
    for (const child of ext.children()) visit(child);
  };

  for (const ext of extensions) visit(ext);
  // A later version of an extension replaces the earlier one where the earlier
  // one stood, so a kit's order — Paragraph first — survives a caller's override.
  const kept = new Set<Extension>();
  const replaced: Extension[] = [];
  for (const ext of out) {
    const latest = lastVersionOf(ext, out);
    if (kept.has(latest)) continue;
    kept.add(latest);
    replaced.push(latest);
  }
  return replaced;
}

function lastVersionOf(ext: Extension, all: readonly Extension[]): Extension {
  for (let i = all.length - 1; i >= 0; i--) {
    const other = all[i]!;
    if (other.name === ext.name && other.isVersionOf(ext)) return other;
  }
  return ext;
}

/**
 * Walk extensions once for Phase 1 schema contributions. This keeps
 * addNodes/addMarks/addDocAttrs in the same resolution pass and avoids
 * re-running phase-1 extension hooks just to expose doc-attr ownership.
 */
function collectPhase1SchemaContributions(extensions: Extension[]): Phase1SchemaContributions {
  // Track contributions with their owner. Baselines (`doc`, `text`) live at
  // output time, not in ownership state, so the warning message never has to
  // reference a synthetic "<baseline>" owner.
  const nodes = new Map<string, Contribution<NodeSpec>>();
  const marks = new Map<string, Contribution<MarkSpec>>();
  const docAttrs = new Map<string, Contribution<AttributeSpec>>();

  for (const ext of extensions) {
    const partial = ext.resolve(); // Phase 1 only — no schema yet
    mergeContributions(nodes, partial.nodes, partial.name, "Node", "warn");
    mergeContributions(marks, partial.marks, partial.name, "Mark", "warn");
    mergeContributions(docAttrs, partial.docAttrs, partial.name, "Doc attribute", "throw");
  }

  // Baseline override: an extension that contributes `doc` or `text` directly
  // bypasses the `addDocAttrs()` lane. The override is allowed (some plugins
  // genuinely need a custom doc shape), but it surfaces as a distinct warning
  // pointing at the supported path. We never overwrite ownership with the
  // baseline placeholder, so collisions between two real extensions still
  // attribute correctly.
  for (const baseline of ["doc", "text"] as const) {
    const contributor = nodes.get(baseline);
    if (contributor) {
      console.warn(
        `[ExtensionManager] Node "${baseline}" from extension "${contributor.owner}" overrides the ProseMirror baseline. ` +
          `If you wanted to add doc-level data, use addDocAttrs() — that's the supported path and it sync-checks across extensions.`,
      );
    }
  }

  // Project the contribution maps onto plain spec maps for Schema construction,
  // overlaying ProseMirror's required baselines.
  const nodeSpecs: Record<string, NodeSpec> = {
    doc: { content: "block+" },
    text: { group: "inline" },
    ...specsOf(nodes),
  };
  const markSpecs: Record<string, MarkSpec> = specsOf(marks);

  const docAttrSpecs: Record<string, AttributeSpec> = specsOf(docAttrs);
  const docAttrOwners: Record<string, string> = {};
  for (const [key, { owner }] of docAttrs) docAttrOwners[key] = owner;

  return { nodes: nodeSpecs, marks: markSpecs, docAttrs: docAttrSpecs, docAttrOwners };
}

function buildSchemaFromPhase1(contribs: Phase1SchemaContributions): Schema {
  // Defensive copy: callers (e.g. tests, or `getSchema` reading the snapshot
  // returned by `collectPhase1SchemaContributions`) shouldn't observe their
  // input mutated when the Schema is constructed.
  const nodes: Record<string, NodeSpec> = { ...contribs.nodes };
  const marks: Record<string, MarkSpec> = { ...contribs.marks };

  // Merge doc attrs into the doc node spec additively. The baseline `doc`
  // is always seeded by collectPhase1SchemaContributions, so `?? {}` is a
  // defensive fallback that satisfies noUncheckedIndexedAccess without a cast.
  if (Object.keys(contribs.docAttrs).length > 0) {
    const baseDoc: NodeSpec = nodes["doc"] ?? {};
    nodes["doc"] = {
      ...baseDoc,
      attrs: { ...(baseDoc.attrs ?? {}), ...contribs.docAttrs },
    };
  }

  // A node's `marks` restricts formatting. Review marks record who changed the
  // text rather than how it looks, so an edit inside a node that forbids
  // formatting — a code block — can still be recorded.
  const reviewMarks = Object.keys(marks).filter(isTrackedMark);
  if (reviewMarks.length) {
    for (const [name, spec] of Object.entries(nodes)) {
      if (typeof spec.marks !== "string" || spec.marks === "_") continue;
      nodes[name] = { ...spec, marks: [spec.marks, ...reviewMarks].join(" ").trim() };
    }
  }

  return new Schema({ nodes, marks });
}

/**
 * Build a ProseMirror Schema from an array of extensions.
 *
 * This is the standalone equivalent of TipTap's `getSchema()` — it runs only
 * Phase 1 resolution (addNodes/addMarks/addDocAttrs) and returns the merged
 * schema without instantiating an Editor or ExtensionManager.
 *
 * @example
 *   import { getSchema, StarterKit } from "@inscribe/core";
 *   const schema = getSchema([StarterKit]);
 */
export function getSchema(extensions: Extension[]): Schema {
  return buildSchemaFromPhase1(collectPhase1SchemaContributions(flattenExtensions(extensions)));
}

/**
 * ExtensionManager — orchestrates all registered extensions.
 *
 * Responsibilities:
 *  1. Build a single merged ProseMirror Schema from all extension node/mark contributions
 *  2. Collect ProseMirror plugins (including merged keymap)
 *  3. Build the BlockRegistry from layout handlers
 *  4. Build the mark decorator map for the renderer
 *  5. Expose the merged command map
 *
 * Resolution order matters — later extensions win on key conflicts.
 * StarterKit should always be first so built-in defaults can be overridden.
 */
export class ExtensionManager {
  readonly schema: Schema;
  private resolved: ResolvedExtension[];
  private readonly extensions: Extension[];
  /**
   * Map of doc-attr name → owning extension name, populated during schema
   * build. Used by collab bindings to whitelist syncable attrs and by future
   * error messages that need to attribute a problem to its owner.
   */
  private readonly docAttrOwners: Record<string, string>;

  constructor(extensions: Extension[], editor?: () => IBaseEditor) {
    // Phase 0: expand bundles. From here on there are no bundles, only
    // extensions — every later phase treats a StarterKit child exactly like an
    // extension the consumer listed themselves.
    this.extensions = flattenExtensions(extensions);

    // Phase 1: build schema and capture doc-attr ownership in one pass.
    const phase1 = collectPhase1SchemaContributions(this.extensions);
    this.schema = buildSchemaFromPhase1(phase1);
    this.docAttrOwners = phase1.docAttrOwners;

    // Phase 2+: resolve everything else with the built schema in context
    this.resolved = this.extensions.map((ext) => ext.resolve(this.schema, editor));
  }

  /**
   * Names of doc-level attributes declared by extensions via `addDocAttrs()`.
   * Returned as a fresh array — callers may mutate the result.
   *
   * Consumed by collab bindings as the whitelist of attrs that may be synced
   * across peers; attrs not in this list are private to the local editor.
   */
  getDocAttrNames(): string[] {
    return Object.keys(this.docAttrOwners);
  }

  /**
   * Look up a registered extension by `name`. Returns `null` when no
   * extension with that name is in the manager — useful for cross-package
   * code that wants to read another extension's options (e.g. the React
   * `HeaderFooterRibbon` hook reading `HeaderFooter.options.activeEditingGap`
   * to size itself) without coupling to its presence.
   *
   * The return type is the un-parameterised `Extension` (options widen to
   * `object`); callers that need typed options should narrow with a runtime
   * guard, since the manager has no compile-time link from `name` → option
   * shape.
   */
  findExtension(name: string): Extension | null {
    // Last match wins, matching how every other contribution resolves: a name
    // listed after a bundle overrides the bundle's own copy. `[StarterKit,
    // Heading.configure({levels:[1]})]` must resolve to the caller's Heading,
    // not the kit's — the kit's child is registered under the same name and
    // comes first.
    for (let i = this.extensions.length - 1; i >= 0; i--) {
      const ext = this.extensions[i];
      if (ext && ext.name === name) return ext;
    }
    return null;
  }

  /**
   * Map of doc-attr name → owning extension name. Returned as a fresh object —
   * callers may mutate the result. Useful for error messages that need to
   * attribute a problem to the extension that contributed an attr.
   */
  getDocAttrOwners(): Record<string, string> {
    return { ...this.docAttrOwners };
  }

  /**
   * Create an EditorState using this manager's schema and plugins.
   * Optionally seed with an existing doc (e.g. when restoring from JSON).
   *
   * Consumers use this instead of importing EditorState from prosemirror-state.
   */
  createState(doc?: ProseMirrorNode): EditorState {
    return EditorState.create({
      schema: this.schema,
      plugins: this.buildPlugins(),
      ...(doc ? { doc } : {}),
    });
  }

  /**
   * Returns the first non-null initial doc contributed by any extension.
   * Used by Editor to seed EditorState.create() with a doc that matches
   * a plugin's internal mapping (e.g. initProseMirrorDoc for ySyncPlugin)
   * or app-supplied content (e.g. DefaultContent).
   *
   * Factories are invoked here — *after* every extension has resolved — so
   * the merged markdown parser tokens are available via `env.parseMarkdown`.
   */
  buildInitialDoc(): ProseMirrorNode | undefined {
    const tokens = this.buildMarkdownParserTokens();
    const env = {
      schema: this.schema,
      parseMarkdown: (text: string) => parseMarkdownToDoc(this.schema, tokens, text),
    };

    // Inspect registrations without executing them. Executing every factory
    // just to count "winners" would fire side effects on extensions whose
    // result was about to be ignored — e.g. DefaultContent's `addInitialDoc`
    // throws on invalid config and used to be skipped silently when an
    // earlier provider supplied a doc. The warning here surfaces multi-
    // provider registrations regardless of runtime outcome; the loop below
    // preserves the original short-circuit semantics.
    const registered = this.resolved.filter((ext) => ext.initialDocFactory);
    if (registered.length > 1) {
      console.warn(
        `[ExtensionManager] Multiple extensions contributed initial docs: ` +
          `${registered.map((ext) => ext.name).join(", ")}. ` +
          `The first non-null provider wins; the rest are ignored. ` +
          `Disable addInitialDoc() on the others or reorder so the intended provider runs first.`,
      );
    }

    for (const ext of registered) {
      const doc = ext.initialDocFactory!(env);
      if (doc != null) return doc;
    }
    return undefined;
  }

  /**
   * Resolve the PageConfig contributed by extensions through the `addPageConfig`
   * lane. Returns undefined when no extension contributes a value, in which
   * case Editor falls back to `EditorOptions.pageConfig`, then to
   * `defaultPageConfig`.
   *
   * Resolution: the first extension in registration order whose
   * `addPageConfig()` returns a non-undefined value wins. StarterKit holds
   * no opinion unless its `pagination` option is set, so the common
   * `[StarterKit, Pagination.configure(...)]` pattern resolves to the
   * standalone Pagination contribution without ambiguity. When two
   * extensions both contribute explicit configs, the first wins and a
   * warning surfaces the conflict.
   */
  buildPageConfig(): PageConfig | undefined {
    // Count contributors by actual return value, not by hook presence — an
    // extension whose `addPageConfig` returned undefined chose not to
    // contribute and shouldn't appear in the warning. Safe to inspect the
    // cached `pageConfig` here (resolved once at construction) because
    // addPageConfig is Phase 1 / side-effect-free; no re-execution.
    const contributors = this.resolved.filter((ext) => ext.pageConfig !== undefined);
    if (contributors.length > 1) {
      console.warn(
        `[ExtensionManager] Multiple extensions contributed page configs: ` +
          `${contributors.map((ext) => ext.name).join(", ")}. ` +
          `The first contribution wins; the rest are ignored. ` +
          `Disable addPageConfig() on the others or reorder so the intended provider runs first.`,
      );
    }
    return contributors[0]?.pageConfig;
  }

  /**
   * Returns all ProseMirror plugins to pass to EditorState.create().
   * Includes a merged keymap plugin.
   */
  buildPlugins(): Plugin[] {
    const plugins: Plugin[] = [];
    for (const ext of this.resolved) {
      plugins.push(...ext.plugins);
    }
    const km = this.buildKeymap();
    if (Object.keys(km).length > 0) {
      plugins.push(keymap(km));
    }
    const rules = this.buildInputRules();
    if (rules.length > 0) {
      plugins.push(inputRules({ rules }));
    }
    return plugins;
  }

  /**
   * Returns the merged keymap from all extensions.
   * Used by the Editor to dispatch key events without a ProseMirror EditorView.
   */
  buildKeymap(): Record<string, Command> {
    // Keybindings compose; they don't override. A ProseMirror command returning
    // `false` declares "not applicable here" and delegates to the next binding
    // for that key — that is how one key carries several meanings: Tab is cell
    // navigation in a table, code indentation in a code block, and list
    // indentation in a list. Last-wins would keep one meaning and silently
    // delete the rest.
    //
    // Precedence comes from `keymapPriority`, NOT from the extension list's
    // order. That order already means something else — ProseMirror fills
    // `block+` with the first registered block type — and one list cannot
    // encode two orderings. Only keymap contributions are sorted here; schema
    // and command collisions keep their own semantics.
    interface KeyBinding {
      command: Command;
      priority: number;
      /** Registration index — the stable tie-break within a priority. */
      index: number;
      owner: string;
    }
    const byKey = new Map<string, KeyBinding[]>();

    this.resolved.forEach((ext, index) => {
      for (const [key, command] of Object.entries(ext.keymap)) {
        const list = byKey.get(key) ?? [];
        list.push({ command, priority: ext.keymapPriority, index, owner: ext.name });
        byKey.set(key, list);
      }
    });

    const merged: Record<string, Command> = {};
    for (const [key, bindings] of byKey) {
      bindings.sort((a, b) => b.priority - a.priority || a.index - b.index);
      const commands = bindings.map((b) => b.command);
      merged[key] = commands.length === 1 ? commands[0]! : chainCommands(...commands);
    }
    return merged;
  }

  /**
   * Merged command map from all extensions.
   * Exposed on the Editor as editor.commands.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  buildCommands(): Record<string, (...args: any[]) => Command> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const merged = new Map<string, Contribution<(...args: any[]) => Command>>();
    for (const ext of this.resolved) {
      mergeContributions(merged, ext.commands, ext.name, "Command", "warn");
    }
    return specsOf(merged);
  }

  /**
   * Page chrome contributions (headers, footers, footnote bands, etc.) in
   * extension registration order. Passed into runChromeLoop each layout run.
   */
  getPageChromeContributions(): PageChromeContribution[] {
    const contribs: PageChromeContribution[] = [];
    for (const ext of this.resolved) {
      if (ext.pageChrome !== null) contribs.push(ext.pageChrome);
    }
    return contribs;
  }

  /**
   * Surface owner registrations keyed by `owner`. Throws if two extensions
   * claim the same owner namespace — the SurfaceRegistry needs a single
   * lifecycle mediator per owner or callbacks would collide silently.
   * Installed onto SurfaceRegistry via `setOwnerMediator()` during Editor
   * construction.
   */
  getSurfaceOwners(): Map<string, SurfaceOwnerRegistration> {
    const map = new Map<string, SurfaceOwnerRegistration>();
    const sources = new Map<string, string>(); // owner → extension name
    for (const ext of this.resolved) {
      if (ext.surfaceOwner === null) continue;
      const { owner } = ext.surfaceOwner;
      if (map.has(owner)) {
        const prev = sources.get(owner)!;
        throw new Error(
          `[ExtensionManager] Surface owner "${owner}" is contributed by ` +
            `both "${prev}" and "${ext.name}". Owner namespaces must be ` +
            `unique across all extensions. Rename the owner in one of the ` +
            `two extensions (e.g. "${owner}2") or remove the duplicate.`,
        );
      }
      map.set(owner, ext.surfaceOwner);
      sources.set(owner, ext.name);
    }
    return map;
  }

  /**
   * Export contributions from all extensions, in registration order.
   * Format packages call this at export time to collect handler contributions.
   */
  getExportContributions(): ExportContributionMap[] {
    return this.resolved.map((ext) => ext.exports);
  }

  /** Marker painters from all extensions, by key; a later extension's replaces an earlier one's. */
  getMarkerPainters(): ReadonlyMap<string, MarkerPainter> {
    return new Map(this.resolved.flatMap((ext) => Object.entries(ext.markerPainters)));
  }

  /**
   * Import contributions from all extensions, in registration order.
   * Format packages call this at import time to collect parse handlers.
   */
  getImportContributions(): ImportContributionMap[] {
    return this.resolved.map((ext) => ext.imports);
  }

  /**
   * Both directions' contributions with the extension each came from, in
   * registration order — the same order as `getExportContributions` and
   * `getImportContributions`. The DOCX converter reads this so its report can
   * name the extension behind each handler.
   */
  getFormatContributions(): FormatContribution[] {
    return this.resolved.map((ext) => ({
      extension: ext.name,
      exports: ext.exports,
      imports: ext.imports,
    }));
  }

  /**
   * Clone participation hooks from all extensions, in registration order.
   * BaseEditor runs these after the core nodeId re-key when cloning a document,
   * so extensions can re-key their own id spaces or rewrite nodeId references.
   */
  getCloneHandlers(): CloneHandler[] {
    return this.resolved.flatMap((ext) => ext.cloneHandlers);
  }

  /**
   * Builds a BlockRegistry from all extensions' addLayoutHandlers() and
   * addMarkerPainters(). `paintBlock` dispatches each block and its marker through it.
   */
  buildBlockRegistry(): BlockRegistry {
    const registry = new BlockRegistry();
    for (const ext of this.resolved) {
      for (const [nodeTypeName, strategy] of Object.entries(
        ext.layoutHandlers,
      )) {
        registry.register(nodeTypeName, strategy);
      }
    }
    for (const [key, painter] of this.getMarkerPainters()) {
      registry.registerMarkerPainter(key, painter);
    }
    return registry;
  }

  /**
   * Builds an InlineRegistry from all extensions that implement addInlineHandlers().
   * TextBlockStrategy uses this to dispatch rendering of inline object spans.
   */
  buildInlineRegistry(): InlineRegistry {
    const registry = new InlineRegistry();
    for (const ext of this.resolved) {
      for (const [nodeTypeName, strategy] of Object.entries(
        ext.inlineHandlers,
      )) {
        registry.register(nodeTypeName, strategy);
      }
    }
    return registry;
  }

  /**
   * Merged block styles from all extensions.
   * Pass as fontConfig to layoutDocument so heading/paragraph fonts come from extensions.
   */
  buildBlockStyles(): FontConfig {
    const merged: FontConfig = {};
    for (const ext of this.resolved) {
      Object.assign(merged, ext.blockStyles);
    }
    return merged;
  }

  /**
   * Map of mark type name → MarkDecorator.
   * Consumed by the renderer to run pre/post paint hooks per mark.
   */
  buildMarkDecorators(): Map<string, MarkDecorator> {
    const decorators = new Map<string, MarkDecorator>();
    for (const ext of this.resolved) {
      for (const [markName, decorator] of ext.markDecorators) {
        decorators.set(markName, decorator);
      }
    }
    return decorators;
  }

  /**
   * Returns a map of mark name → FontModifier from all extensions.
   * Pass this to layoutDocument so resolveFont uses extension-declared modifiers.
   */
  buildFontModifiers(): Map<string, FontModifier> {
    const merged = new Map<string, FontModifier>();
    for (const ext of this.resolved) {
      for (const [name, modifier] of ext.fontModifiers) {
        merged.set(name, modifier);
      }
    }
    return merged;
  }

  /**
   * Returns all toolbar item specs from all extensions, in registration order.
   */
  buildToolbarItems(): ToolbarItemSpec[] {
    return this.resolved.flatMap((ext) => ext.toolbarItems);
  }

  /**
   * Slash-menu contributions from all extensions, in registration order.
   */
  buildSlashCommands(): SlashCommandContribution[] {
    return this.resolved.flatMap((ext) => ext.slashCommands);
  }

  /**
   * Node actions from all extensions, in registration order.
   */
  buildNodeActions(): NodeActionContribution[] {
    return this.resolved.flatMap((ext) => ext.nodeActions);
  }

  /**
   * Selection behaviors from all extensions, in registration order. The Editor
   * appends core built-ins after these and a default fallback last, so an
   * extension's behavior wins for its own selection kind.
   */
  buildSelectionBehaviors(): SelectionBehavior[] {
    return this.resolved.flatMap((ext) => ext.selectionBehaviors);
  }

  /** Semantic hit testers from all extensions, sorted by descending priority. */
  buildHitTesters(): HitTester[] {
    return this.resolved
      .flatMap((ext) => ext.hitTesters)
      .sort((a, b) => b.priority - a.priority);
  }

  /** Hover resolvers from all extensions, in registration order. */
  buildHoverResolvers(): HoverResolver[] {
    return this.resolved.flatMap((ext) => ext.hoverResolvers);
  }

  /** Pointer-gesture providers from all extensions, in registration order. */
  buildSelectionGestures(): SelectionGestureProvider[] {
    return this.resolved.flatMap((ext) => ext.selectionGestures);
  }

  /**
   * Returns the merged input handler map from all extensions.
   * Later extensions override earlier ones on key conflicts.
   */
  buildInputHandlers(): Record<string, InputHandler> {
    const merged = new Map<string, Contribution<InputHandler>>();
    for (const ext of this.resolved) {
      mergeContributions(merged, ext.inputHandlers, ext.name, "InputHandler", "warn");
    }
    return specsOf(merged);
  }

  /**
   * All paste transforms from all extensions, in registration order.
   * Passed to PasteTransformer, which applies them to every parsed slice.
   */
  buildPasteTransforms(): PasteTransform[] {
    return this.resolved.flatMap((ext) => ext.pasteTransforms);
  }

  /**
   * All paste HTML transforms from all extensions, in registration order.
   * Passed to PasteTransformer, which runs them on pasted markup before it
   * is parsed.
   */
  buildPasteHtmlTransforms(): PasteHtmlTransform[] {
    return this.resolved.flatMap((ext) => ext.pasteHtmlTransforms);
  }

  /**
   * All copy HTML transforms from all extensions, in registration order.
   * Run by the clipboard serializer on copied markup.
   */
  buildCopyHtmlTransforms(): CopyHtmlTransform[] {
    return this.resolved.flatMap((ext) => ext.copyHtmlTransforms);
  }

  /**
   * The pasted files each node type takes, most recently registered first: a
   * file goes to the first that accepts it, so a later extension takes a file
   * an earlier one would, and its declaration for a node replaces an earlier
   * one's.
   */
  buildPasteFiles(): PasteFileHandler[] {
    const byNode = new Map<string, PasteFileSpec>();
    for (const ext of this.resolved) {
      for (const [node, spec] of Object.entries(ext.pasteFiles)) {
        byNode.delete(node);
        byNode.set(node, spec);
      }
    }
    return [...byNode].reverse().map(([node, spec]) => ({ node, spec }));
  }

  /**
   * All input rules from all extensions, in registration order.
   * Consumed by buildPlugins() — exposed here for testing.
   */
  buildInputRules() {
    return this.resolved.flatMap((ext) => ext.inputRules);
  }

  /**
   * Merged markdown parser token map from all extensions.
   * Passed to PasteTransformer to build a prosemirror-markdown MarkdownParser.
   */
  buildMarkdownParserTokens(): Record<string, MarkdownParserTokenSpec> {
    const merged = new Map<string, Contribution<MarkdownParserTokenSpec>>();
    for (const ext of this.resolved) {
      mergeContributions(
        merged,
        ext.markdownParserTokens,
        ext.name,
        "MarkdownParserToken",
        "warn",
      );
    }
    return specsOf(merged);
  }

  /**
   * Returns the `onEditorReady` callbacks from all extensions that define
   * one. Fires in both `Editor` (browser) and `ServerEditor` (headless) —
   * engine-only setup belongs here (collaboration document binding,
   * subscribers, plugin-state bootstrap).
   */
  buildEditorReadyCallbacks(): Array<
    (editor: IBaseEditor) => (() => void) | void
  > {
    return this.resolved
      .filter((ext) => ext.editorReadyCallback !== undefined)
      .map((ext) => ext.editorReadyCallback!);
  }

  /**
   * Returns the `onViewReady` callbacks from all extensions that define
   * one. Fires **only** in browser `Editor`, after view infrastructure
   * (layout / input bridge / surfaces / overlay layer) is initialised.
   * View-only setup belongs here (overlay handlers, redraw triggers,
   * selection wiring, layout reads).
   */
  buildViewReadyCallbacks(): Array<
    (editor: IEditor) => (() => void) | void
  > {
    return this.resolved
      .filter((ext) => ext.viewReadyCallback !== undefined)
      .map((ext) => ext.viewReadyCallback!);
  }

  /**
   * Merged markdown serializer rules from all extensions.
   * Used by Editor.getMarkdownSerializer() to build a MarkdownSerializer.
   */
  buildMarkdownSerializerRules(): Required<MarkdownSerializerRules> {
    const nodes = new Map<string, Contribution<MarkdownNodeSerializer>>();
    const marks = new Map<string, Contribution<MarkdownMarkSerializer>>();
    for (const ext of this.resolved) {
      mergeContributions(
        nodes,
        ext.markdownSerializerRules.nodes ?? {},
        ext.name,
        "MarkdownSerializerNode",
        "warn",
      );
      mergeContributions(
        marks,
        ext.markdownSerializerRules.marks ?? {},
        ext.name,
        "MarkdownSerializerMark",
        "warn",
      );
    }
    return { nodes: specsOf(nodes), marks: specsOf(marks) };
  }
}
