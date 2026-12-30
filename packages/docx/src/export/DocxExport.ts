/**
 * DocxExport — extension that adds a "⬇ DOCX" toolbar button and
 * `exportDocx` command to any Scrivr editor instance.
 *
 * Usage:
 *   import { DocxExport } from "@scrivr/docx";
 *
 *   new Editor({
 *     extensions: [
 *       StarterKit,
 *       DocxExport.configure({ filename: "my-doc" }),
 *     ],
 *   });
 *
 * The toolbar command triggers a browser download. On the server, call
 * `exportDocx(editor, opts)` directly instead — it returns the bytes plus
 * the diagnostics list so the caller can decide what to do with them.
 *
 * Diagnostics from the export run are logged via `console.warn` for visibility
 * during dogfooding. An app that wants the result — its diagnostics, the id
 * the file carries — passes `onExported`.
 */

import { Extension } from "@scrivr/core";
import { exportDocx as runExportDocx } from "./export";
import type { DocxExportOptions, DocxExportResult } from "./export";

/** Options for `DocxExport.configure({...})`: the toolbar button's, and defaults for a call that leaves them out. */
export interface DocxExportExtensionOptions {
  /** Downloaded file name (without `.docx`). Default: `"document"`. */
  filename?: string;
  /** Default unsupported-node policy. Overridden per-call. Default: `"drop"`. */
  unsupported?: DocxExportOptions["unsupported"];
  /** Default fidelity. Overridden per-call. Default: `"compatible"`. */
  fidelity?: DocxExportOptions["fidelity"];
  /**
   * The id for an export that passes none, such as the toolbar button's.
   * Asked at each export the call gives no id for, so a document the host
   * already knows (one it imported with `onImported`, say) keeps its id.
   * Return `undefined` for none yet: a UUID is made and handed to
   * `onExported`.
   */
  documentId?: () => string | undefined;
  /**
   * Told of each export once its download has started, for the toolbar button:
   * `result.documentId` is the id the file carries, for the host to store.
   * A call's own `onExported` takes its place.
   */
  onExported?: (result: DocxExportResult) => void;
}

/** Per-call options for `editor.commands.exportDocx({...})`. */
export interface ExportDocxCallOptions {
  filename?: string;
  unsupported?: DocxExportOptions["unsupported"];
  fidelity?: DocxExportOptions["fidelity"];
  /** The id the exported file carries. Without one, the extension's `documentId` is asked; with neither, a UUID is made and handed to `onExported`. */
  documentId?: DocxExportOptions["documentId"];
  /** Told of this export once its download has started, with the id it carries. */
  onExported?: (result: DocxExportResult) => void;
}

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const DocxExport = Extension.create<DocxExportExtensionOptions>({
  name: "docxExport",

  defaultOptions: {
    filename: "document",
  },

  addCommands() {
    return {
      exportDocx:
        (callOptions?: ExportDocxCallOptions) =>
        (_state, dispatch) => {
          if (typeof document === "undefined") {
            // Toolbar command is browser-only. Server callers should use the
            // bare `exportDocx(editor, opts)` function.
            if (dispatch) {
              console.warn(
                "[DocxExport] editor.commands.exportDocx requires a browser environment; " +
                  "use exportDocx(editor, opts) directly on the server.",
              );
            }
            return false;
          }
          if (dispatch) {
            const editor = this.editor();
            const filename =
              callOptions?.filename ?? this.options.filename ?? "document";
            const onExported = callOptions?.onExported ?? this.options.onExported;
            startExport(() => runExportDocx(editor, resolveOptions(callOptions, this.options)))
              .then((result) => {
                const { bytes, diagnostics } = result;
                for (const d of diagnostics) {
                  const prefix = `[DocxExport] ${d.level}: ${d.code}`;
                  const suffix = d.nodeType ? ` (${d.nodeType})` : "";
                  console.warn(`${prefix}${suffix} — ${d.message}`);
                }
                triggerDownload(bytes, `${filename}.docx`);
                // The download has started by now: a host's handler failing is not a failed export.
                try {
                  onExported?.(result);
                } catch (err) {
                  console.error("[DocxExport] onExported threw:", err);
                }
              })
              .catch((err: unknown) => {
                console.error("[DocxExport] export failed:", err);
              });
          }
          return true;
        },
    };
  },

  addToolbarItems() {
    return [
      {
        command: "exportDocx",
        label: "⬇ DOCX",
        title: "Export as DOCX",
        group: "export",
        isActive: () => false,
      },
    ];
  },
});

function resolveOptions(
  call: ExportDocxCallOptions | undefined,
  ext: DocxExportExtensionOptions,
): DocxExportOptions {
  const out: DocxExportOptions = {};
  const unsupported = call?.unsupported ?? ext.unsupported;
  if (unsupported !== undefined) out.unsupported = unsupported;
  const fidelity = call?.fidelity ?? ext.fidelity;
  if (fidelity !== undefined) out.fidelity = fidelity;
  // `!== undefined`, not `??`: a call's `null` is refused by the export, not swapped for the extension's id.
  const documentId = call?.documentId !== undefined ? call.documentId : ext.documentId?.();
  if (documentId !== undefined) out.documentId = documentId;
  return out;
}

function triggerDownload(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: DOCX_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    docxExport: {
      /**
       * Export the current document as a `.docx` and trigger a browser download.
       * Diagnostics from the run are logged via `console.warn`, and the whole
       * result, its `documentId` included, goes to `onExported`. For
       * server-side export, call `exportDocx(editor)` directly.
       */
      exportDocx: (options?: ExportDocxCallOptions) => ReturnType;
    };
  }
}

/**
 * Runs `run` at once, since the export starts on the click, and turns a
 * synchronous throw (a host's `documentId` function failing) into a
 * rejection, so the one `.catch` logs every failed export and the click
 * never throws.
 */
function startExport<T>(run: () => Promise<T>): Promise<T> {
  try {
    return run();
  } catch (err) {
    return Promise.reject(err);
  }
}
