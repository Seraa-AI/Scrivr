import { Extension } from "../Extension";
import { fnv1aHex, stableStringify } from "../../model/hash";
import { Slice, Fragment, Node } from "prosemirror-model";
import { insertPoint } from "prosemirror-transform";
import {
	Plugin,
	PluginKey,
	type EditorState,
	type Transaction,
} from "prosemirror-state";
import type {
	CloneHandler,
	IBaseEditor,
	IEditor,
	SlashCommandContribution,
} from "../types";
import type {
	NodeActionContext,
	NodeActionContribution,
} from "../../selection/types";
import type { SemanticNodeHandler } from "../../exports/semantic";
import type { LayoutBlock } from "../../layout/BlockLayout";
import { blocksInRegion, contentRegionsOf } from "../../layout/pageRegions";
import { DOCX_TAG_MAX_LENGTH, xml, type DocxNodeHandler, type DocxBlockTransform } from "../../exports/docx";

export type SourceCapability =
	| "update"
	| "detach"
	| "compare"
	| "saveVersion"
	| "reset";

export interface SourceSearchResult<TMeta = unknown> {
	resourceId: string;
	versionId: string;
	label: string;
	meta?: TMeta;
}

export interface SourceContent {
	resourceId: string;
	versionId: string;
	/** A Scrivr fragment as JSON — parsed against the editor's own schema. */
	contentJSON: unknown;
	label: string;
}

export interface SourcedBlockEvent {
	instanceId: string;
	resourceId: string;
	versionId: string;
	kind: string;
}

/**
 * A block's relationship to its source changed.
 *
 * The two facts have different owners. `modified` is the document's: the editor
 * hashes the block's content and compares it to the base it was inserted with.
 * A block with no recorded base is never modified.
 * `outdated` is the library's — whether the source moved on past `versionId` is
 * not knowable from this document, so the host sets it (from a server check, or
 * from a collaborator who ran one) via `setSourcedBlockOutdated`, and the
 * editor stores and relays it rather than guessing.
 */
export interface SourcedBlockChangedEvent extends SourcedBlockEvent {
	modified: boolean;
	outdated: boolean;
}

export interface SourceProvider<TMeta = unknown> {
	kind: string;
	search(
		query: string,
		signal?: AbortSignal,
	): Promise<SourceSearchResult<TMeta>[]>;
	/** Full content for insertion. */
	fetch(resourceId: string, versionId?: string): Promise<SourceContent>;
	/** Called after a block is inserted/created, so the host can index it. */
	registerInstance(event: SourcedBlockEvent): Promise<void>;
	/** Called when divergence state changes. Host persists/indexes as it likes. */
	onInstanceChanged?(event: SourcedBlockChangedEvent): Promise<void>;
	/** Host authority for gating node actions. */
	can?(capability: SourceCapability, resourceId: string): boolean;
}

export const NORMALIZER_VERSION = 1;

/** The diverged bar sits this far into the left margin, like Word's change bar. */
const DIVERGED_GUTTER_INSET = 12;
const DIVERGED_GUTTER_WIDTH = 3;

interface BlockExtent {
	nodePos: number;
	top: number;
	bottom: number;
}

/**
 * The vertical extent of every block on a page, in page coordinates. A table
 * cell's blocks are measured from their row's top, so they are lifted out here.
 */
function blockExtents(blocks: readonly LayoutBlock[], rowTop = 0): BlockExtent[] {
	return blocks.flatMap(block => {
		const top = rowTop + block.y;
		const regionBlocks = (block.regions ?? []).flatMap(region => blockExtents(region.blocks, top));
		return [{ nodePos: block.nodePos, top, bottom: top + block.height }, ...regionBlocks];
	});
}

export function normalizeSourcedBlock(fragment: Fragment): unknown[] {
	const walkNode = (node: Node): unknown => {
		// 1. Strip out transient attributes (like nodeId)
		const cleanAttrs = { ...node.attrs };
		if ("nodeId" in cleanAttrs) delete cleanAttrs.nodeId;
		if ("selectionId" in cleanAttrs) delete cleanAttrs.selectionId;

		// 2. Filter out Tracked Changes
		const cleanMarks = node.marks
			.filter(
				mark =>
					mark.type.name !== "trackedInsert" &&
					mark.type.name !== "trackedDelete",
			)
			.map(mark => ({ type: mark.type.name, attrs: mark.attrs }));

		if (node.isText) {
			return {
				type: "text",
				text: node.text,
				...(cleanMarks.length > 0 ? { marks: cleanMarks } : {}),
			};
		}

		// Recursively walk children
		const children: unknown[] = [];
		node.content.forEach(child => children.push(walkNode(child)));

		return {
			type: node.type.name,
			...(Object.keys(cleanAttrs).length > 0
				? { attrs: cleanAttrs }
				: {}),
			...(children.length > 0 ? { content: children } : {}),
			...(cleanMarks.length > 0 ? { marks: cleanMarks } : {}),
		};
	};

	const content: unknown[] = [];
	fragment.forEach(child => content.push(walkNode(child)));
	return content;
}

export function computeBlockHash(fragment: Fragment): string {
	const normalizedJSON = normalizeSourcedBlock(fragment);
	return fnv1aHex(stableStringify(normalizedJSON));
}

/**
 * Which sourced blocks currently differ from the source they were inserted
 * from, keyed by `instanceId`.
 *
 * Identity, not position: an instanceId survives every edit that moves the
 * block, so nothing has to be re-mapped when the document shifts around it.
 * A stale id left behind by a deleted block is inert — lookups go through the
 * live document — and instanceIds are re-minted on paste and clone, so an id
 * never comes back attached to different content.
 */
export interface SourcedBlockDivergenceState {
	diverged: Set<string>;
}

export const sourcedBlockDivergenceKey =
	new PluginKey<SourcedBlockDivergenceState>("sourcedBlockDivergence");

/**
 * True when the block holds nothing but empty text blocks.
 *
 * `textContent` is not enough: it is `""` for a block wrapping only an image,
 * a table or a horizontal rule, and unwrapping those destroys provenance on
 * every unrelated edit in the document.
 */
export function isEmptyShell(node: Node): boolean {
	let empty = true;
	node.forEach(child => {
		if (!child.isTextblock || child.content.size > 0) empty = false;
	});
	return empty;
}

/** The hash the block was inserted with. `""` is no base: earlier DOCX imports wrote it. */
function recordedBaseHash(node: Node): string | null {
	const baseHash: unknown = node.attrs["baseHash"];
	return typeof baseHash === "string" && baseHash !== "" ? baseHash : null;
}

/** A block with no recorded base has nothing to diverge from. */
function isDiverged(node: Node): boolean {
	const baseHash = recordedBaseHash(node);
	return baseHash !== null && computeBlockHash(node.content) !== baseHash;
}

function instanceIdOf(node: Node): string | null {
	const id = node.attrs["instanceId"];
	return typeof id === "string" ? id : null;
}

/**
 * Document ranges this transaction touched, in post-transaction coordinates.
 */
function changedRanges(tr: Transaction): Array<[number, number]> {
	const ranges: Array<[number, number]> = [];
	tr.mapping.maps.forEach((map, i) => {
		const rest = tr.mapping.slice(i + 1);
		map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
			ranges.push([rest.map(newStart, -1), rest.map(newEnd, 1)]);
		});
	});
	return ranges;
}

/**
 * Tracks divergence in plugin state, recomputed from the steps of each
 * transaction.
 *
 * Only blocks overlapping a changed range are re-hashed, so the cost is
 * proportional to the edit rather than to the document. It runs synchronously
 * inside `apply` — an earlier draft debounced the hashing behind
 * `Plugin.spec.view`, which never fires here: Scrivr paints to canvas and has
 * no `EditorView`, so the state stayed permanently empty.
 */
export function sourcedBlockDivergencePlugin() {
	return new Plugin({
		key: sourcedBlockDivergenceKey,
		state: {
			init(_config, state: EditorState) {
				const diverged = new Set<string>();
				state.doc.descendants(node => {
					if (node.type.name !== "sourcedBlock") return true;
					const id = instanceIdOf(node);
					if (id && isDiverged(node)) diverged.add(id);
					return false;
				});
				return { diverged };
			},
			apply(tr, value, _oldState, newState) {
				if (!tr.docChanged) return value;

				const diverged = new Set(value.diverged);
				let changed = false;

				for (const [from, to] of changedRanges(tr)) {
					newState.doc.nodesBetween(from, to, node => {
						if (node.type.name !== "sourcedBlock") return true;
						const id = instanceIdOf(node);
						if (!id) return false;

						if (isDiverged(node)) {
							if (!diverged.has(id)) {
								diverged.add(id);
								changed = true;
							}
						} else if (diverged.delete(id)) {
							changed = true;
						}
						return false;
					});
				}

				return changed ? { diverged } : value;
			},
		},
	});
}

/**
 * Re-key sourcedBlock identity during document clone.
 * Ensures a cloned document does not share instanceIds with the original.
 */
const cloneSourcedBlocks: CloneHandler = ({ doc, newId, recordId }) => {
	const walk = (node: Node): Node => {
		if (node.isText) {
			return node;
		}

		let childrenChanged = false;
		const children: Node[] = [];
		node.forEach(child => {
			const newChild = walk(child);
			if (newChild !== child) {
				childrenChanged = true;
			}
			children.push(newChild);
		});

		let newAttrs = node.attrs;
		if (node.type.name === "sourcedBlock") {
			const oldId = newAttrs.instanceId;
			if (typeof oldId === "string" && oldId.length > 0) {
				const replacement = newId("sourcedBlock", oldId);
				recordId("sourcedBlock", oldId, replacement);
				newAttrs = { ...newAttrs, instanceId: replacement };
			}
		}

		if (!childrenChanged && newAttrs === node.attrs) {
			return node;
		}

		return node.type.create(
			newAttrs,
			Fragment.fromArray(children),
			node.marks,
		);
	};

	return walk(doc);
};

export interface SourcedBlockOptions {
	providers?: SourceProvider[];
}

declare module "@scrivr/core" {
	interface Commands<ReturnType> {
		sourcedBlock: {
			insertSourcedBlock: (options: {
				kind: string;
				content: SourceContent;
				/**
				 * Where to put it. Defaults to replacing the selection, which
				 * is what a direct insertion means. Content that arrived
				 * asynchronously passes the position it was asked for, because
				 * by then the selection is somewhere else.
				 */
				at?: number;
			}) => ReturnType;
			/**
			 * Insert by identity rather than content, resolving through
			 * `provider.fetch` — the method whose own comment already promises
			 * "full content for insertion".
			 *
			 * The sibling that takes full content cannot be named by a menu
			 * entry, because somebody has to fetch before dispatching; that is
			 * what turns a contribution back into a callback. This one lets
			 * `{ kind, resourceId, versionId }` be the whole entry.
			 *
			 * Returns true once the request is under way, not once the block
			 * is in the document. The insert is abandoned, with a reason, if
			 * the text it was anchored to is gone, the editor has stopped
			 * accepting writes, or the editor is destroyed.
			 */
			insertSourcedBlockFromSource: (options: {
				kind: string;
				resourceId: string;
				versionId: string;
			}) => ReturnType;
			/**
			 * Record which instances hold a version their source has moved past
			 * — the host's answer, stored on the blocks so collaborators and
			 * reloads see it too. Takes a list because a library check answers
			 * for every instance at once, and one transaction means one undo
			 * step and one repaint. Pass `outdated: false` to clear them after
			 * an update. Ids not in the document are ignored.
			 */
			setSourcedBlocksOutdated: (options: {
				instanceIds: readonly string[];
				outdated: boolean;
			}) => ReturnType;
		};
	}
}

export function remintSourcedBlockIdentity(slice: Slice): Slice {
	function flattenFragment(
		fragment: Fragment,
		depth: number,
		openStart: number,
		openEnd: number,
	): Node[] {
		const nodes: Node[] = [];
		fragment.forEach((node, offset, index) => {
			const isOpenStartEdge = index === 0 && depth < openStart;
			const isOpenEndEdge =
				index === fragment.childCount - 1 && depth < openEnd;

			if (node.type.name === "sourcedBlock") {
				if (isOpenStartEdge || isOpenEndEdge) {
					// Partial copy. Unwrap it entirely.
					nodes.push(
						...flattenFragment(
							node.content,
							depth + 1,
							openStart,
							openEnd,
						),
					);
				} else {
					// Full copy. Remint instanceId.
					const newId = `src_pasted_${crypto.randomUUID()}`;
					nodes.push(
						node.type.create(
							{ ...node.attrs, instanceId: newId },
							Fragment.from(
								flattenFragment(
									node.content,
									depth + 1,
									openStart,
									openEnd,
								),
							),
						),
					);
				}
			} else if (node.content.size > 0) {
				nodes.push(
					node.copy(
						Fragment.from(
							flattenFragment(
								node.content,
								depth + 1,
								openStart,
								openEnd,
							),
						),
					),
				);
			} else {
				nodes.push(node);
			}
		});
		return nodes;
	}

	return new Slice(
		Fragment.from(
			flattenFragment(slice.content, 0, slice.openStart, slice.openEnd),
		),
		slice.openStart,
		slice.openEnd,
	);
}

// Reconciler
export interface SourcedBlockRecord {
	instanceId: string | null;
	kind: string | null;
	resourceId: string | null;
	versionId: string | null;
	baseHash: string | null;
	baseNormalizer: number | null;
	/** Host-set: the source moved on past `versionId`. */
	outdated: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStringOrNull(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

function parseNumberOrNull(value: unknown): number | null {
	return typeof value === "number" ? value : null;
}

export function collectSourcedBlocks(doc: Node): SourcedBlockRecord[] {
	const records: SourcedBlockRecord[] = [];

	doc.descendants(node => {
		if (node.type.name !== "sourcedBlock") {
			return true;
		}

		const attrs: unknown = node.attrs;

		if (isRecord(attrs)) {
			records.push({
				instanceId: parseStringOrNull(attrs["instanceId"]),
				kind: parseStringOrNull(attrs["kind"]),
				resourceId: parseStringOrNull(attrs["resourceId"]),
				versionId: parseStringOrNull(attrs["versionId"]),
				baseHash: recordedBaseHash(node),
				baseNormalizer: parseNumberOrNull(attrs["baseNormalizer"]),
				outdated: attrs["outdated"] === true,
			});
		}

		return false;
	});

	return records;
}

export const SourcedBlockExtension = Extension.create<SourcedBlockOptions>({
	name: "sourcedBlock",

	addNodes() {
		return {
			sourcedBlock: {
				content: "block+",
				group: "block",
				defining: true,
				isolating: false,
				// No visual box of its own: the boundary matters to the model, not
				// to the page. Its children lay out into the enclosing flow.
				layout: { kind: "transparent" },
				attrs: {
					instanceId: { default: null },
					kind: { default: null },
					resourceId: { default: null },
					versionId: { default: null },
					baseHash: { default: null },
					baseNormalizer: { default: null },
					/**
					 * Set by the host when it learns the source has moved on
					 * past `versionId`. An attr rather than plugin state so it
					 * syncs to collaborators and survives a reload: one peer
					 * runs the check, everyone sees the result.
					 */
					outdated: { default: false },
				},
				parseDOM: [
					{
						tag: "div[data-sourced-block]",
						getAttrs: dom => {
							const normalizerAttr = dom.getAttribute(
								"data-base-normalizer",
							);
							return {
								instanceId: dom.getAttribute("data-instance-id"),
								kind: dom.getAttribute("data-kind"),
								resourceId: dom.getAttribute("data-resource-id"),
								versionId: dom.getAttribute("data-version-id"),
								baseHash: dom.getAttribute("data-base-hash"),
								baseNormalizer: normalizerAttr
									? parseInt(normalizerAttr, 10)
									: 1,
								outdated:
									dom.getAttribute("data-outdated") === "true",
							};
						},
					},
				],
				toDOM: node => {
					return [
						"div",
						{
							"data-sourced-block": "true",
							"data-instance-id": node.attrs["instanceId"],
							"data-kind": node.attrs["kind"],
							"data-resource-id": node.attrs["resourceId"],
							"data-version-id": node.attrs["versionId"],
							"data-base-hash": node.attrs["baseHash"],
							"data-base-normalizer":
								node.attrs["baseNormalizer"],
							"data-outdated": String(node.attrs["outdated"] === true),
						},
						0,
					];
				},
			},
		};
	},

	addCommands() {
		return {
			setSourcedBlocksOutdated:
				(options: { instanceIds: readonly string[]; outdated: boolean }) =>
				(state, dispatch) => {
					const wanted = new Set(options.instanceIds);
					if (wanted.size === 0) return false;

					const targets: Array<{ pos: number; node: Node }> = [];
					state.doc.descendants((node, pos) => {
						if (node.type.name !== "sourcedBlock") return true;
						const id = instanceIdOf(node);
						if (id && wanted.has(id) && node.attrs["outdated"] !== options.outdated) {
							targets.push({ pos, node });
						}
						return false;
					});
					if (targets.length === 0) return false;

					if (dispatch) {
						const tr = state.tr;
						for (const { pos, node } of targets) {
							// Positions come from the pre-write document and
							// setNodeMarkup does not resize the node, so no
							// mapping is needed — unlike the unwrap paths.
							tr.setNodeMarkup(pos, undefined, {
								...node.attrs,
								outdated: options.outdated,
							});
						}
						dispatch(tr);
					}
					return true;
				},

			insertSourcedBlock:
				(options: { kind: string; content: SourceContent; at?: number }) =>
				(state, dispatch) => {
					const { kind, content, at } = options;
					const schema = state.schema;

					try {
						// Assume contentJSON is a Node (e.g. { type: "doc", content: [...] })
						// or at least a block node containing the actual content
						const parsedNode = schema.nodeFromJSON(
							content.contentJSON,
						);
						const fragment = parsedNode.content;

						if (dispatch) {
							const tr = state.tr;
							const instanceId = `src_${crypto.randomUUID()}`;
							const baseHash = computeBlockHash(fragment);

							const blockType = schema.nodes["sourcedBlock"];
							if (!blockType) return false;

							const blockNode = blockType.create(
								{
									instanceId,
									kind,
									resourceId: content.resourceId,
									versionId: content.versionId,
									baseHash,
									baseNormalizer: NORMALIZER_VERSION,
								},
								fragment,
							);

							if (at === undefined) {
								tr.replaceSelectionWith(blockNode);
							} else {
								// Where a block can legally go near `at` — a
								// raw insert at a text offset would split the
								// paragraph the position happened to land in.
								const point = insertPoint(tr.doc, at, blockType);
								if (point === null) return false;
								tr.insert(point, blockNode);
							}
							dispatch(tr);

							const providers = this.options.providers ?? [];
							const provider = providers.find(
								p => p.kind === kind,
							);

							if (provider) {
								provider
									.registerInstance({
										instanceId,
										resourceId: content.resourceId,
										versionId: content.versionId,
										kind,
									})
									.catch((error: unknown) => {
										console.error(
											"[SourcedBlock] Failed to register instance:",
											error,
										);
									});
							}
						}

						return true;
					} catch (error: unknown) {
						console.error(
							"[SourcedBlock] Invalid contentJSON provided to insertSourcedBlock",
							error,
						);
						return false;
					}
				},

			insertSourcedBlockFromSource:
				(options: {
					kind: string;
					resourceId: string;
					versionId: string;
				}) =>
				() => {
					const { kind, resourceId, versionId } = options;
					const provider = (this.options.providers ?? []).find(
						p => p.kind === kind,
					);
					if (!provider) {
						console.error(
							`[SourcedBlock] No provider registered for kind "${kind}"`,
						);
						return false;
					}
					// `deferEdit` owns the three things that go wrong between
					// asking for content and holding it: the position moves,
					// the editor may stop accepting writes, and it may be gone.
					// The insert itself still runs through the content-taking
					// sibling, so there is one insertion path.
					const editor = this.editor();
					editor.deferEdit({
						work: () => provider.fetch(resourceId, versionId),
						edit: (content, at) => {
							editor.runCommand("insertSourcedBlock", [
								{ kind, content, at },
							]);
						},
						onAbandoned: (reason, error) => {
							console.error(
								`[SourcedBlock] Did not insert ${kind} ${resourceId} — ${reason}`,
								error ?? "",
							);
						},
					});

					return true;
				},
		};
	},

	/**
	 * One resolver per provider, so a query reaches each source's own `search`.
	 *
	 * Entries carry identity and a label, never a body: `SourceSearchResult` is
	 * already `{ resourceId, versionId, label }`, and that only pays off once
	 * something fetches on select instead of pulling full text for twenty rows
	 * to render twenty labels.
	 */
	addSlashCommands(): SlashCommandContribution[] {
		return (this.options.providers ?? []).map(provider => ({
			async resolve(query: string, signal: AbortSignal) {
				const hits = await provider.search(query, signal);
				return hits.map(hit => ({
					id: `${provider.kind}.insert.${hit.resourceId}`,
					label: hit.label,
					group: provider.kind.toUpperCase(),
					command: "insertSourcedBlockFromSource" as const,
					args: [
						{
							kind: provider.kind,
							resourceId: hit.resourceId,
							versionId: hit.versionId,
						},
					],
				}));
			},
		}));
	},

	/**
	 * Tell the provider when a block's relationship to its source changes, so a
	 * host can persist it without polling the document.
	 *
	 * Both facts are watched: `modified`, computed from plugin state, and
	 * `outdated`, read from the attr the host set. Divergence is computed in
	 * plugin state, which must stay pure, so this observes the result rather
	 * than firing from inside it. Whatever is true when the editor opens is the
	 * baseline, not news — a document loaded with three already-edited clauses
	 * should not fire three writes on open.
	 */
	onEditorReady(editor: IBaseEditor) {
		const providers = this.options.providers ?? [];
		if (!providers.some(provider => provider.onInstanceChanged)) return;

		const snapshot = (): Map<string, SourcedBlockChangedEvent> => {
			const state = editor.getState();
			const diverged =
				sourcedBlockDivergenceKey.getState(state)?.diverged ?? new Set<string>();
			const byInstance = new Map<string, SourcedBlockChangedEvent>();
			for (const record of collectSourcedBlocks(state.doc)) {
				if (!record.instanceId || !record.resourceId || !record.kind) continue;
				byInstance.set(record.instanceId, {
					instanceId: record.instanceId,
					resourceId: record.resourceId,
					versionId: record.versionId ?? "",
					kind: record.kind,
					modified: diverged.has(record.instanceId),
					outdated: record.outdated,
				});
			}
			return byInstance;
		};

		let previous = snapshot();

		return editor.on("update", ({ docChanged }) => {
			if (!docChanged) return;

			const current = snapshot();
			const changed: SourcedBlockChangedEvent[] = [];
			for (const [instanceId, event] of current) {
				const before = previous.get(instanceId);
				// A block that just appeared is reported only if it arrives
				// already off its source — pasting a clean clause is not news.
				if (!before) {
					if (event.modified || event.outdated) changed.push(event);
					continue;
				}
				if (before.modified !== event.modified || before.outdated !== event.outdated) {
					changed.push(event);
				}
			}
			previous = current;

			for (const event of changed) {
				const provider = providers.find(candidate => candidate.kind === event.kind);
				if (!provider?.onInstanceChanged) continue;
				void provider.onInstanceChanged(event).catch((error: unknown) => {
					// A host that throws here must not take the editor with it.
					console.error("[SourcedBlock] onInstanceChanged failed:", error);
				});
			}
		});
	},

	onViewReady(editor: IEditor) {
		const unregister = editor.addOverlayRenderHandler(
			(ctx, pageNumber, _pageConfig, _charMap, theme) => {
				const state = editor.getState();
				const divergenceState =
					sourcedBlockDivergenceKey.getState(state);

				if (!divergenceState || divergenceState.diverged.size === 0)
					return;

				const page = editor.layout.pages[pageNumber - 1];
				if (!page) return;

				state.doc.descendants((node, pos) => {
					if (node.type.name !== "sourcedBlock") return true;

					const id = instanceIdOf(node);
					if (!id || !divergenceState.diverged.has(id)) return false;

					// Layout blocks, not charMap lines: the caret positions of a rule or
					// image next to the block fall inside its range, so its lines would
					// stretch the bar over them.
					// One bar per region: a single one would span the height of every column
					// the block is in.
					for (const [index, region] of contentRegionsOf(editor.layout, pageNumber).entries()) {
						const extents = blockExtents(blocksInRegion(page.blocks, index)).filter(
							extent => extent.nodePos > pos && extent.nodePos < pos + node.nodeSize,
						);
						if (extents.length === 0) continue;

						const top = Math.min(...extents.map(extent => extent.top));
						const bottom = Math.max(...extents.map(extent => extent.bottom));

						ctx.save();
						ctx.fillStyle = theme.divergedGutter;
						ctx.fillRect(region.x - DIVERGED_GUTTER_INSET, top, DIVERGED_GUTTER_WIDTH, bottom - top);
						ctx.restore();
					}
					return false;
				});
			},
		);

		return () => unregister();
	},

	addNodeActions(): NodeActionContribution[] {
		const isTarget = (ctx: NodeActionContext): boolean => {
			return ctx.node !== null && ctx.node.type.name === "sourcedBlock";
		};

		const isModified = (ctx: NodeActionContext): boolean => {
			if (!isTarget(ctx) || !ctx.node) return false;
			const id = instanceIdOf(ctx.node);
			if (!id) return false;
			const state = sourcedBlockDivergenceKey.getState(ctx.state);
			return state?.diverged.has(id) ?? false;
		};

		const getProvider = (
			ctx: NodeActionContext,
		): SourceProvider | undefined => {
			if (!isTarget(ctx) || !ctx.node) return undefined;
			const kind = ctx.node.attrs["kind"];
			if (typeof kind !== "string") return undefined;
			const providers = this.options.providers ?? [];
			return providers.find(p => p.kind === kind);
		};

		const checkPermission = (
			ctx: NodeActionContext,
			capability: SourceCapability,
		): string | false => {
			if (!ctx.node) return "No node selected";
			const resourceId = ctx.node.attrs["resourceId"];
			if (typeof resourceId !== "string") return "Missing resource ID";

			const provider = getProvider(ctx);
			if (!provider) return "No provider registered";
			if (!provider.can) return false;

			return provider.can(capability, resourceId)
				? false
				: "Requires permission";
		};

		return [
			{
				kind: "node",
				actions: [
					{
						id: "source.update",
						label: "Update to Latest",
						group: "source",
						order: 30,
						when: isTarget,
						disabled: ctx => checkPermission(ctx, "update"),
						run: async ctx => {
							const provider = getProvider(ctx);
							const node = ctx.node;
							if (!provider || !node) return;

							const resourceId = node.attrs["resourceId"];
							if (typeof resourceId !== "string") return;

							try {
								const latest = await provider.fetch(resourceId);
								const schema = ctx.editor.schema;
								const parsed = schema.nodeFromJSON(
									latest.contentJSON,
								);

								const tr = ctx.state.tr.replaceWith(
									ctx.pos + 1,
									ctx.pos + node.nodeSize - 1,
									parsed.content,
								);
								ctx.editor.applyTransaction(tr);
							} catch (error: unknown) {
								console.error(
									"[SourcedBlock] Failed to update block:",
									error,
								);
							}
						},
					},
					{
						id: "source.reset",
						label: "Discard Local Edits",
						group: "source",
						order: 40,
						danger: true,
						when: isModified,
						disabled: ctx => checkPermission(ctx, "reset"),
						run: async ctx => {
							const provider = getProvider(ctx);
							const node = ctx.node;
							if (!provider || !node) return;

							const resourceId = node.attrs["resourceId"];
							const versionId = node.attrs["versionId"];
							if (
								typeof resourceId !== "string" ||
								typeof versionId !== "string"
							)
								return;

							try {
								const original = await provider.fetch(
									resourceId,
									versionId,
								);
								const schema = ctx.editor.schema;
								const parsed = schema.nodeFromJSON(
									original.contentJSON,
								);

								const tr = ctx.state.tr.replaceWith(
									ctx.pos + 1,
									ctx.pos + node.nodeSize - 1,
									parsed.content,
								);
								ctx.editor.applyTransaction(tr);
							} catch (error: unknown) {
								console.error(
									"[SourcedBlock] Failed to reset block:",
									error,
								);
							}
						},
					},
					{
						id: "source.detach",
						label: "Detach from Library",
						group: "source",
						order: 50,
						danger: true,
						when: isTarget,
						disabled: ctx => checkPermission(ctx, "detach"),
						run: ctx => {
							const node = ctx.node;
							if (!node) return;

							// Replace the entire block node with just its inner content
							const tr = ctx.state.tr.replaceWith(
								ctx.pos,
								ctx.pos + node.nodeSize,
								node.content,
							);
							ctx.editor.applyTransaction(tr);
						},
					},
				],
			},
		];
	},

	addCloneHandlers() {
		return [cloneSourcedBlocks];
	},

	addPasteTransforms() {
		// A pasted block is a second instance of the same source, not the same
		// instance twice — the host's registry keys on instanceId.
		return [remintSourcedBlockIdentity];
	},

	addProseMirrorPlugins() {
		return [
			sourcedBlockDivergencePlugin(),
			new Plugin({
				key: new PluginKey("sourcedBlockNormalization"),
				appendTransaction(transactions, _oldState, newState) {
					const hasDocChange = transactions.some(tr => tr.docChanged);
					if (!hasDocChange) return null;

					const tr = newState.tr;
					let modified = false;

					// Positions come from `newState.doc`, but each write shifts
					// everything after it — map through the steps accumulated so
					// far before writing, or the second edit lands on a stale
					// range and eats the content next to it.
					const unwrap = (pos: number, node: Node): void => {
						const from = tr.mapping.map(pos);
						const to = tr.mapping.map(pos + node.nodeSize);
						tr.replaceWith(from, to, node.content);
						modified = true;
					};

					newState.doc.descendants((node, pos) => {
						if (node.type.name !== "sourcedBlock") return true;

						// Rule 1: a wrapper holding nothing but empty text blocks
						// is a shell — the user deleted the content, so the
						// provenance goes with it. An image, table or rule is
						// content even though it contributes no `textContent`.
						if (isEmptyShell(node)) {
							unwrap(pos, node);
							return false;
						}

						// Rule 2: No nested sourcedBlocks
						node.forEach((child, offset) => {
							if (child.type.name === "sourcedBlock") {
								unwrap(pos + 1 + offset, child);
							}
						});
						return false;
					});

					if (modified) {
						tr.setStoredMarks(newState.storedMarks);
						return tr;
					}
					return null;
				},
			}),
		];
	},

	addMarkdownParserTokens() {
		return {
			sourcedBlock: { block: "sourcedBlock" },
		};
	},

	addMarkdownSerializerRules() {
		return {
			nodes: {
				sourcedBlock(state, node) {
					state.renderContent(node);
				},
			},
		};
	},

	addExports() {
		const semanticHandler: SemanticNodeHandler = () => ({
			type: "sourcedBlock"
		});

		const docxHandler: DocxNodeHandler = (node, children, ctx) => {
			const attrs = node.attrs;
			const params = new URLSearchParams();

			// Serialize strictly non-empty primitives
			for (const [key, value] of Object.entries(attrs)) {
				if (typeof value === "string" && value) {
					params.set(key, value);
				} else if (typeof value === "number") {
					params.set(key, value.toString());
				}
			}

			const tagValue = `scrivr:sourcedBlock:${params.toString()}`;

			if (tagValue.length > DOCX_TAG_MAX_LENGTH) {
				// `w:tag/@w:val` is ST_String, capped at 255 characters — Word
				// rejects a document that exceeds it. Emit the block without
				// provenance rather than an unopenable file; the content still
				// round-trips, the source link does not.
				ctx.diagnostics.warn({
					code: "sourced-block-tag-too-long",
					nodeType: "sourcedBlock",
					message:
						`Sourced block provenance is ${tagValue.length} characters, over the ` +
						`${DOCX_TAG_MAX_LENGTH}-character OOXML limit for w:tag. The block was ` +
						`exported as plain content, without its source link.`,
				});
				ctx.report.changed("sourcedBlock", `source link not written: over ${DOCX_TAG_MAX_LENGTH} characters`);
				return children;
			}
			// Use the 'kind' attribute as the label for MS Word, fallback to "Sourced Block"
			const aliasValue = typeof attrs["kind"] === "string" && attrs["kind"] ? attrs["kind"] : "Sourced Block";

			return xml("w:sdt", undefined, [
				xml("w:sdtPr", undefined, [
					xml("w:alias", { "w:val": aliasValue }),
					xml("w:tag", { "w:val": tagValue }),
				]),
				xml("w:sdtContent", undefined, children),
			]);
		};

		return {
			semantic: {
				nodes: {
					sourcedBlock: semanticHandler,
				},
			},
			docx: {
				nodes: {
					sourcedBlock: docxHandler,
				},
			},
		};
	},

	addImports() {
		const importer: DocxBlockTransform = (block, content, ctx) => {
			if (block.type !== "sdt" || !block.tag) return null;
			if (!block.tag.startsWith("scrivr:sourcedBlock:")) return null;

			const t = ctx.schema.nodes["sourcedBlock"];
			if (!t) return null;

			const query = block.tag.slice("scrivr:sourcedBlock:".length);
			const params = new URLSearchParams(query);

			const attrs = {
				instanceId: params.get("instanceId") ?? "",
				kind: params.get("kind") ?? "",
				resourceId: params.get("resourceId") ?? "",
				versionId: params.get("versionId") ?? "",
				// Absent stays null: no recorded base, not an empty one.
				baseHash: params.get("baseHash"),
				baseNormalizer: Number(params.get("baseNormalizer")) || 1,
			};

			return t.create(attrs, content);
		};

		return {
			docx: {
				blocks: {
					sdt: importer,
				},
			},
		};
	},
});
