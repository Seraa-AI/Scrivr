/**
 * DocxImport — extension that adds a "⬆ DOCX" toolbar button and
 * `importDocxFromFile` command to any Scrivr editor instance.
 *
 * Usage:
 *   import { DocxImport } from "@scrivr/docx";
 *
 *   new Editor({
 *     extensions: [
 *       StarterKit,
 *       DocxImport,
 *     ],
 *   });
 *
 * The toolbar command opens a native `<input type="file">` picker, reads
 * the chosen `.docx`, runs `importDocx`, and replaces the editor's doc
 * content. On the server, call `importDocx(editor, bytes)` directly — it
 * returns the parsed `Node` plus the diagnostics list.
 *
 * Diagnostics from the import run are logged via `console.warn` for
 * visibility during dogfooding. An app that wants the result — its
 * diagnostics, the file's `documentId`, its `fieldValues` — passes
 * `onImported`.
 */

import { Extension, applyImportedDocument, pickFile } from "@scrivr/core";
import { importDocx as runImportDocx } from "./import";
import type { DocxImportOptions, DocxImportResult } from "./import";

/** Options for `DocxImport.configure({...})`: the toolbar button's, and defaults for a call that leaves them out. */
export interface DocxImportExtensionOptions {
  /** Default unsupported-node policy. Overridden per-call. Default: `"drop"`. */
  unsupported?: DocxImportOptions["unsupported"];
  /** Default fidelity. Overridden per-call. Default: `"compatible"`. */
  fidelity?: DocxImportOptions["fidelity"];
  /**
   * How to materialize image bytes. See `DocxImportOptions.media`.
   * Default: `"data-url"`.
   */
  media?: DocxImportOptions["media"];
  /**
   * Told of each import once its document is applied, for the toolbar button:
   * `result.documentId` matches the file to its record, and
   * `result.fieldValues` holds what its fields were filled with. A call's own
   * `onImported` takes its place.
   */
  onImported?: (result: DocxImportResult) => void;
}

/** Per-call options for `editor.commands.importDocxFromFile({...})`. */
export interface ImportDocxCallOptions {
  unsupported?: DocxImportOptions["unsupported"];
  fidelity?: DocxImportOptions["fidelity"];
  media?: DocxImportOptions["media"];
  /** Told of this import once its document is applied, with the file's id and field values. */
  onImported?: (result: DocxImportResult) => void;
}

const DOCX_TYPES =
  ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const DocxImport = Extension.create<DocxImportExtensionOptions>({
  name: "docxImport",

  defaultOptions: {},

  addCommands() {
    return {
      importDocxFromFile:
        (callOptions?: ImportDocxCallOptions) =>
        (_state, dispatch) => {
          if (typeof document === "undefined") {
            if (dispatch) {
              console.warn(
                "[DocxImport] editor.commands.importDocxFromFile requires a " +
                  "browser environment; use importDocx(editor, bytes) directly " +
                  "on the server.",
              );
            }
            return false;
          }
          if (dispatch) {
            const editor = this.editor();
            const opts = resolveOptions(callOptions, this.options);
            const onImported = callOptions?.onImported ?? this.options.onImported;
            pickFile(DOCX_TYPES)
              .then(async (file) => {
                if (!file) return;
                const bytes = new Uint8Array(await file.arrayBuffer());
                const result = await runImportDocx(editor, bytes, opts);
                const { doc, diagnostics } = result;
                for (const d of diagnostics) {
                  const prefix = `[DocxImport] ${d.level}: ${d.code}`;
                  const suffix = d.nodeType ? ` (${d.nodeType})` : "";
                  console.warn(`${prefix}${suffix} — ${d.message}`);
                }
                applyImportedDocument(editor, doc);
                // The document is applied by now: a host's handler failing is not a failed import.
                try {
                  onImported?.(result);
                } catch (err) {
                  console.error("[DocxImport] onImported threw:", err);
                }
              })
              .catch((err: unknown) => {
                console.error("[DocxImport] import failed:", err);
              });
          }
          return true;
        },
    };
  },

  addToolbarItems() {
    return [
      {
        command: "importDocxFromFile",
        label: "⬆ DOCX",
        title: "Import from DOCX",
        group: "export",
        isActive: () => false,
      },
    ];
  },
});

function resolveOptions(
  call: ImportDocxCallOptions | undefined,
  ext: DocxImportExtensionOptions,
): DocxImportOptions {
  const out: DocxImportOptions = {};
  const unsupported = call?.unsupported ?? ext.unsupported;
  if (unsupported !== undefined) out.unsupported = unsupported;
  const fidelity = call?.fidelity ?? ext.fidelity;
  if (fidelity !== undefined) out.fidelity = fidelity;
  const media = call?.media ?? ext.media;
  if (media !== undefined) out.media = media;
  return out;
}

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    docxImport: {
      /**
       * Open a file picker and import the chosen `.docx` into the editor.
       * Diagnostics from the run are logged via `console.warn`, and the whole
       * result, its `documentId` and `fieldValues` included, goes to
       * `onImported`. For server-side import, call `importDocx(editor, bytes)`
       * directly.
       */
      importDocxFromFile: (options?: ImportDocxCallOptions) => ReturnType;
    };
  }
}
