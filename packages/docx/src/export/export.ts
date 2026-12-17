/**
 * DOCX export entry point.
 *
 * Pipeline:
 *   1. Collect handlers from extensions via `addExports().docx` (+ overrides).
 *   2. Create `DocxContext` + backing `DocxBuildState`.
 *   3. Run `onBeforeExport` hooks (precompute headings, footnotes, etc.).
 *   4. Walk the ProseMirror tree → body XML.
 *   5. Run `onBuildTreeComplete` hooks (bookmarks, cross-refs).
 *   6. Run `onFinalize` or default packager → `DocxPackage`.
 *   7. Serialize to ZIP → `Uint8Array`.
 *
 * Does NOT call `ensureLayout()` — DOCX is a semantic export. Reads
 * persistent doc attrs only; never CharacterMap, fragments, or tile state.
 *
 * Returns `bytes`, `diagnostics` and `report` because DOCX export is
 * inherently lossy: unsupported nodes, marks without handlers, and
 * approximations during lossy mappings all surface as `level: "warning"`
 * entries, and the report counts what was kept and dropped. It returns the
 * `documentId` the file carries too, so a host can match a returning copy
 * to its record. Fatal failures throw `DocxExportError` with the same
 * diagnostics attached.
 */

import type { DocxReport, IBaseEditor } from "@scrivr/core";
import { walkDocument, type WalkerHandlers } from "./walker";
import { createDocxContext } from "./createContext";
import { buildDocxPackage, buildDocumentRoot } from "./defaults";
import { zipDocxPackage } from "./package";
import { DocxExportError } from "./error";
import { readDocumentIdFrom } from "../import/documentId";
import { readPackagePart } from "../import/opc";
import { attr, childElements, parseOoxml, stripNamespace, type OoxmlElement } from "../import/xml";
import { CUSTOM_PROPERTIES_PART } from "../customProperties";
import { survivesWriting } from "./xml";
import type {
  DocxDiagnostic,
  DocxHandlers,
  DocxMarkHandler,
  DocxNodeHandler,
  DocxRunWrapper,
} from "./handlers";
import type {
  DocxFidelity,
  DocxUnsupportedPolicy,
} from "./context";
import {
  assignOwned,
  ownedBundles,
  reportRecorderOf,
  type HandlerOwner,
  type OwnedHook,
} from "../report";

export interface DocxExportOptions {
  /** Override or supplement extension-contributed handlers. */
  overrides?: DocxHandlers;
  /** Behavior for unsupported nodes. Default: `"drop"`. */
  unsupported?: DocxUnsupportedPolicy;
  /** Fidelity dial. Default: `"compatible"`. */
  fidelity?: DocxFidelity;
  /**
   * The id the file carries, so a copy that comes back — from a drive, signed
   * in Word — can be matched to the host's record with `readDocumentId`
   * before it is imported. Without one, a new UUID is written. Copying the
   * file copies its id; telling such copies apart is left to the host.
   *
   * It must be a non-blank string a file can give back as given: no
   * character XML cannot hold, no lone surrogate. Anything else throws.
   */
  documentId?: string;
}

export interface DocxExportResult {
  bytes: Uint8Array;
  diagnostics: DocxDiagnostic[];
  /** What the export wrote and what it could not — see `DocxReporter`. */
  report: DocxReport;
  /**
   * The id the file carries — the one given, or the one made — for a host to
   * store. `null` when an `onFinalize` packager left it out of the file.
   */
  documentId: string | null;
}

/**
 * Export the editor's current document to DOCX format.
 *
 * Returns `{ bytes, diagnostics, report, documentId }` so callers can
 * surface fidelity warnings ("exported with 2 warnings: ...") and say what
 * was carried across. Throws `DocxExportError` on fatal failures: the
 * `unsupported: "throw"` policy hits an unknown node, or `documentId`
 * is refused: not a string, blank, or not readable back as given (see
 * `DocxExportOptions.documentId`).
 */
export async function exportDocx(
  editor: IBaseEditor,
  options: DocxExportOptions = {},
): Promise<DocxExportResult> {
  const documentId = writableDocumentId(options.documentId);
  const handlers = collectHandlers(editor, options.overrides);
  const walkerHandlers: WalkerHandlers = {
    nodes: handlers.nodes,
    marks: handlers.marks,
    markWrappers: handlers.markWrappers,
    owners: handlers.owners,
  };

  // Hand the merged handlers to the context so `ctx.walkContent` renders
  // sub-documents (headers/footers) through the exact same node/mark handlers
  // as the body.
  const contextInit: Parameters<typeof createDocxContext>[0] = {
    editor,
    handlers: walkerHandlers,
  };
  if (options.unsupported !== undefined) {
    contextInit.unsupported = options.unsupported;
  }
  if (options.fidelity !== undefined) {
    contextInit.fidelity = options.fidelity;
  }
  const { ctx, state } = createDocxContext({ ...contextInit, documentId });
  const recorder = reportRecorderOf(ctx);

  const lifecycleHooks = collectLifecycleHooks(editor, options.overrides);

  try {
    for (const { owner, hook } of lifecycleHooks.onBeforeExport) {
      await recorder.fileUnderAsync(owner, () => hook(ctx));
    }

    const body = walkDocument(editor.getState().doc, ctx, walkerHandlers);

    // Publish the assembled document tree so onBuildTreeComplete + onFinalize
    // hooks can read or mutate it (bookmarks, cross-refs, custom packagers).
    ctx.document = buildDocumentRoot(body, state.page);

    for (const { owner, hook } of lifecycleHooks.onBuildTreeComplete) {
      await recorder.fileUnderAsync(owner, () => hook(ctx));
    }

    const finalize = lifecycleHooks.onFinalize;
    const pkg = finalize
      ? await recorder.fileUnderAsync(finalize.owner, () => finalize.hook(ctx))
      : buildDocxPackage(ctx.document, state);

    const bytes = zipDocxPackage(pkg);
    // A host's own packager writes what it chooses, from `ctx.documentId`;
    // the id is only claimed when the file it made reads back with it.
    const written = !finalize || carriesDocumentId(bytes, documentId);
    if (!written) {
      ctx.diagnostics.warn({
        code: "document-id-not-written",
        message: "The onFinalize packager did not write this export's document id (ctx.documentId); the file cannot be matched to its record",
      });
    }
    return {
      bytes,
      diagnostics: ctx.diagnostics.list(),
      report: recorder.snapshot(),
      documentId: written ? documentId : null,
    };
  } catch (err) {
    if (err instanceof DocxExportError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new DocxExportError(message, ctx.diagnostics.list());
  }
}

/**
 * Whether the package reads back with `documentId`, its custom properties
 * declared in `[Content_Types].xml` too: without that override Word repairs
 * the file by dropping the part, and the id with it.
 */
function carriesDocumentId(bytes: Uint8Array, documentId: string): boolean {
  const reading = readDocumentIdFrom((path) => readPackagePart(bytes, path));
  if (reading.id !== documentId || reading.part === undefined) return false;
  const partName = `/${reading.part}`.toLowerCase();
  let types: OoxmlElement | null;
  try {
    types = parseOoxml(readPackagePart(bytes, "[Content_Types].xml") ?? "");
  } catch {
    return false;
  }
  // OPC part names compare case-insensitively.
  return !!types && childElements(types).some((el) =>
    stripNamespace(el.name) === "Override" &&
    attr(el, "PartName")?.toLowerCase() === partName &&
    attr(el, "ContentType") === CUSTOM_PROPERTIES_PART.contentType);
}

/**
 * The host's id, refused unless a file can carry it and give it back as
 * given; a new UUID without one. Checked as a value, not only as a type: a
 * record read from JSON or a database can hand over a number.
 */
function writableDocumentId(given: string | undefined): string {
  if (given === undefined) return crypto.randomUUID();
  if (typeof given !== "string") throw new DocxExportError("documentId must be a string", []);
  if (given.trim() === "") throw new DocxExportError("documentId is blank; a file with it could not be matched to a record", []);
  if (!survivesWriting(given)) throw new DocxExportError("documentId holds a character a .docx cannot store", []);
  return given;
}

/**
 * Ergonomic helper — returns just the bytes. Diagnostics and the document id
 * are dropped, so use this only when you need neither the fidelity warnings
 * nor the id; without `documentId`, the one made is lost to the caller.
 */
export async function exportDocxBytes(
  editor: IBaseEditor,
  options?: DocxExportOptions,
): Promise<Uint8Array> {
  const result = await exportDocx(editor, options);
  return result.bytes;
}

interface ResolvedHandlers {
  nodes: Record<string, DocxNodeHandler>;
  marks: Record<string, DocxMarkHandler>;
  markWrappers: Record<string, DocxRunWrapper>;
  owners: {
    nodes: Record<string, HandlerOwner>;
    marks: Record<string, HandlerOwner>;
    markWrappers: Record<string, HandlerOwner>;
  };
}

interface LifecycleHooks {
  onBeforeExport: Array<OwnedHook<NonNullable<DocxHandlers["onBeforeExport"]>>>;
  onBuildTreeComplete: Array<OwnedHook<NonNullable<DocxHandlers["onBuildTreeComplete"]>>>;
  /** Last-writer-wins — overrides.onFinalize beats extension contributions. */
  onFinalize?: OwnedHook<NonNullable<DocxHandlers["onFinalize"]>>;
}

function docxExportBundles(
  editor: IBaseEditor,
  overrides: DocxHandlers | undefined,
): Array<{ owner: HandlerOwner; bundle: DocxHandlers }> {
  return ownedBundles(editor.getFormatContributions(), (c) => c.exports.docx, overrides);
}

function collectHandlers(
  editor: IBaseEditor,
  overrides?: DocxHandlers,
): ResolvedHandlers {
  // Each node + mark contributes its DOCX export via the owning extension's
  // `addExports().docx`. Overrides win per-call. There's no defaults layer
  // in this package — see Bold.ts, Image.ts, Heading.ts, etc.
  const resolved: ResolvedHandlers = {
    nodes: {},
    marks: {},
    markWrappers: {},
    owners: { nodes: {}, marks: {}, markWrappers: {} },
  };

  for (const { owner, bundle: docx } of docxExportBundles(editor, overrides)) {
    assignOwned(resolved.nodes, resolved.owners.nodes, docx.nodes, owner);
    assignOwned(resolved.marks, resolved.owners.marks, docx.marks, owner);
    assignOwned(resolved.markWrappers, resolved.owners.markWrappers, docx.markWrappers, owner);
  }

  return resolved;
}

function collectLifecycleHooks(
  editor: IBaseEditor,
  overrides?: DocxHandlers,
): LifecycleHooks {
  const hooks: LifecycleHooks = {
    onBeforeExport: [],
    onBuildTreeComplete: [],
  };

  for (const { owner, bundle: docx } of docxExportBundles(editor, overrides)) {
    if (docx.onBeforeExport) hooks.onBeforeExport.push({ owner, hook: docx.onBeforeExport });
    if (docx.onBuildTreeComplete) {
      hooks.onBuildTreeComplete.push({ owner, hook: docx.onBuildTreeComplete });
    }
    if (docx.onFinalize) hooks.onFinalize = { owner, hook: docx.onFinalize };
  }

  return hooks;
}
