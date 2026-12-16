/**
 * Import context factory + re-exports.
 *
 * `DocxImportContext` lives in `@scrivr/core` so extensions can author
 * handlers against it. This file holds the runtime factory.
 */

import type { Schema } from "@scrivr/core/pm";
import type {
  DocxDiagnostic,
  DocxImportContext,
  DocxImportResolvedOptions,
  DocxMediaSink,
  DocxFidelity,
  DocxUnsupportedPolicy,
} from "@scrivr/core";
import { bindReportRecorder, createReportRecorder } from "../report";

export interface DocxImportOptions {
  unsupported?: DocxUnsupportedPolicy;
  fidelity?: DocxFidelity;
  /**
   * How to materialize image bytes:
   *   - `"data-url"` — base64 `data:` URL. Default. Works everywhere.
   *   - `"object-url"` — `URL.createObjectURL(blob)`. Browser-only.
   *   - `"drop"` — emit no `src`; record a diagnostic. Caller handles
   *     uploads.
   */
  media?: DocxMediaSink;
  /**
   * Report the Word XML the import never read, in `report.unread`. Off by
   * default: every element is watched while it is on, which costs time on a
   * large file.
   */
  trackUnread?: boolean;
}

export interface CreateDocxImportContextInput extends DocxImportOptions {
  schema: Schema;
  /** Materialized-src lookup for image rels. Built by `buildImageResolver`. */
  resolveImage?: (relId: string) => string | undefined;
  /** Hyperlink target lookup. */
  resolveHyperlink?: (relId: string) => string | undefined;
}

export function createDocxImportContext(
  input: CreateDocxImportContextInput,
): DocxImportContext {
  const options: DocxImportResolvedOptions = {
    unsupported: input.unsupported ?? "drop",
    fidelity: input.fidelity ?? "compatible",
    media: input.media ?? "data-url",
  };
  const diagnostics: DocxDiagnostic[] = [];
  const sharedStore = new Map<string, unknown>();
  const resolveImage = input.resolveImage ?? (() => undefined);
  const resolveHyperlink = input.resolveHyperlink ?? (() => undefined);
  const recorder = createReportRecorder({
    warn: (d) => diagnostics.push({ level: "warning", ...d }),
  });
  const ctx: DocxImportContext = {
    options,
    schema: input.schema,
    diagnostics: {
      warn(d) { diagnostics.push({ level: "warning", ...d }); },
      error(d) { diagnostics.push({ level: "error", ...d }); },
      list() { return diagnostics.slice(); },
    },
    report: recorder.reporter,
    media: {
      resolveImage,
    },
    rels: {
      resolveHyperlink,
    },
    // Replaced by `importDocx` once the package is open. A context built on
    // its own resolves every style to nothing, which is what a document with
    // no `styles.xml` genuinely means.
    styles: { runMarks: () => [], raw: () => undefined, paragraphDefaults: null },
    // Defaults — `importDocx` assigns the real section refs, part walker and
    // block walker once the OPC package and handlers are available (same
    // pattern as resolveImage).
    section: { headers: [], footers: [], titlePg: false, evenAndOdd: false, page: null },
    settings: { defaultTabStop: null },
    walkPart: () => null,
    // Reading nested blocks needs the handler set, which a context built on its
    // own does not have. Answering with an empty list would drop the caller's
    // content without saying so.
    walkBlocks: (blocks) => {
      if (blocks.length > 0) {
        diagnostics.push({
          level: "warning",
          code: "walk-blocks-unavailable",
          message: "walkBlocks was called on a context that importDocx has not prepared — no blocks were read",
        });
      }
      return [];
    },
    shared: {
      // Contained generic cast — Map stores unknown, caller owns the type.
      getOrInit<T>(key: string, init: () => T): T {
        if (!sharedStore.has(key)) sharedStore.set(key, init());
        return sharedStore.get(key) as T;
      },
      get<T>(key: string): T | undefined {
        const v = sharedStore.get(key);
        return v === undefined ? undefined : (v as T);
      },
    },
  };
  bindReportRecorder(ctx, recorder);
  return ctx;
}

export type {
  DocxImportContext,
  DocxImportResolvedOptions,
  DocxMediaSink,
} from "@scrivr/core";
