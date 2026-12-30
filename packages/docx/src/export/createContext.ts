/**
 * Factory for `DocxContext` + its internal build state.
 *
 * The public `DocxContext` only exposes producer APIs (`getOrCreate`, `warn`,
 * `add`) so handlers can't read or mutate package internals. The build state
 * is the backing store the OPC builder walks when assembling the ZIP parts.
 */

import { DOCX_DEFAULT_PARAGRAPH_STYLE, pxToTwips, type DocumentParagraphSpacing, type IBaseEditor, type PageSettings } from "@scrivr/core";
import type { Node as PmNode } from "@scrivr/core/pm";
import { xml, serializeXml } from "./xml";
import { walkDocument, type WalkerHandlers } from "./walker";
import { WORD_DEFAULT_PAGE } from "../wordPage";
import type {
  DocxContext,
  DocxFidelity,
  DocxMediaPart,
  DocxNumberingLevel,
  DocxResolvedOptions,
  DocxStyleSpec,
  DocxUnsupportedPolicy,
  XmlNode,
} from "./context";
import type { DocxDiagnostic } from "./handlers";
import { bindReportRecorder, createReportRecorder } from "../report";

/** Content types + relationship types for header/footer parts. */
const HEADER_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";
const FOOTER_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml";

export interface CreateContextOptions {
  editor: IBaseEditor;
  /**
   * Merged node/mark handlers — `walkContent` reuses them for sub-documents.
   * Optional so unit tests can build a bare context; the real export pipeline
   * always supplies them (an empty set drops all content).
   */
  handlers?: WalkerHandlers;
  unsupported?: DocxUnsupportedPolicy;
  fidelity?: DocxFidelity;
  /** The id the package carries; see `DocxBuildState.documentId`. */
  documentId?: string;
}

export type DocxStyleType = "paragraph" | "character" | "table";

export interface StyleEntry {
  id: string;
  type: DocxStyleType;
  name: string;
  spec: DocxStyleSpec;
}

export interface NumberingEntry {
  numId: number;
  /** The definition (`w:abstractNum`) this numbering counts by; entries with equal levels share one. */
  abstractId: number;
  config: { type: "bullet" | "ordered" | "task"; levels: DocxNumberingLevel[] };
  /** The list this numbering is for, when it is one list's own. */
  instance?: object;
  /** The sequence it counts in: every entry of one sequence shares one `abstractId`, and no other does. */
  sequence?: string;
  /** Where the count starts over, by level, written as `startOverride`s, when this is one list's own. */
  overrides?: ReadonlyMap<number, number>;
}

export interface RelEntry {
  id: string;
  type: "image" | "hyperlink" | "header" | "footer";
  target: string;
  /** "External" for hyperlinks; absent for internal (image/header/footer) refs. */
  mode?: "External";
}

/** An extra OPC part (a header/footer XML document) plus its content type. */
export interface ExtraPart {
  /** ZIP-relative path, e.g. `word/header1.xml`. */
  path: string;
  contentType: string;
  data: string;
  /**
   * Part-scoped relationships (images/hyperlinks referenced from this part).
   * Emitted as `word/_rels/{basename}.rels`; empty when the part has none.
   */
  rels: RelEntry[];
}

export interface DocxBuildState {
  styles: StyleEntry[];
  numbering: NumberingEntry[];
  rels: RelEntry[];
  media: DocxMediaPart[];
  parts: ExtraPart[];
  evenAndOddHeaders: boolean;
  /** `<w:defaultTabStop>` in twips, or null to leave Word's own. */
  defaultTabStop: number | null;
  /** The body section's page: Word's default until a handler sets one. */
  page: PageSettings;
  /** `<w:pPrDefault>`'s spacing, or null for Scrivr's own. */
  paragraphDefaults: DocumentParagraphSpacing | null;
  diagnostics: DocxDiagnostic[];
  /**
   * The id the package carries as its `ScrivrDocumentId` custom property, so
   * a returning file can be matched to its record. Absent, none is written.
   */
  documentId?: string;
}

export interface CreateContextResult {
  ctx: DocxContext;
  state: DocxBuildState;
}

export function createDocxContext(
  opts: CreateContextOptions,
): CreateContextResult {
  const options: DocxResolvedOptions = {
    unsupported: opts.unsupported ?? "drop",
    fidelity: opts.fidelity ?? "compatible",
  };

  const state: DocxBuildState = {
    styles: [],
    numbering: [],
    rels: [],
    media: [],
    parts: [],
    evenAndOddHeaders: false,
    defaultTabStop: null,
    page: WORD_DEFAULT_PAGE,
    paragraphDefaults: null,
    diagnostics: [],
    ...(opts.documentId === undefined ? {} : { documentId: opts.documentId }),
  };

  const sharedStore = new Map<string, unknown>();
  const recorder = createReportRecorder({
    warn: (d) => state.diagnostics.push({ level: "warning", ...d }),
  });

  // OOXML relationships are part-scoped: a rel referenced from header1.xml must
  // live in word/_rels/header1.xml.rels, not the document's. `currentRels` is
  // the bucket `rels.addImage`/`addHyperlink` write to; it defaults to the
  // document bucket and is swapped to a part's own bucket while `parts.add`
  // walks that part's content.
  let currentRels: RelEntry[] = state.rels;

  const getOrCreateStyle = (
    type: DocxStyleType,
    name: string,
    spec: DocxStyleSpec,
  ): string => {
    const existing = state.styles.find(
      (s) => s.type === type && s.name === name,
    );
    if (existing) return existing.id;
    const id = uniqueStyleId(sanitizeStyleId(name), state.styles);
    state.styles.push({ id, type, name, spec });
    return id;
  };

  const ctx: DocxContext = {
    editor: opts.editor,
    options,
    // Read from the build state, as `textWidthTwips` reads `state.page`: one owner for the id.
    get documentId() {
      return state.documentId ?? null;
    },
    get textWidthTwips() {
      const { pageWidth, margins } = state.page;
      return pxToTwips(pageWidth - margins.left - margins.right);
    },
    section: {
      setPage(page) {
        state.page = page;
      },
      get page() {
        return state.page;
      },
    },
    styles: {
      paragraph: { getOrCreate: (n, s) => getOrCreateStyle("paragraph", n, s) },
      character: { getOrCreate: (n, s) => getOrCreateStyle("character", n, s) },
      table: { getOrCreate: (n, s) => getOrCreateStyle("table", n, s) },
      setParagraphDefaults(spacing) {
        state.paragraphDefaults = spacing;
      },
    },
    numbering: {
      getOrCreate({ instance, start, level, sequence, restartAt, ...config }) {
        const key = numberingKey(config);
        // One definition per sequence; without one, per look.
        const ofDefinition = (entry: NumberingEntry) =>
          sequence === undefined ? entry.sequence === undefined && numberingKey(entry.config) === key : entry.sequence === sequence;
        const sameDefinition = state.numbering.find(ofDefinition);
        const existing = state.numbering.find((entry) =>
          instance ? entry.instance === instance : !entry.instance && ofDefinition(entry));
        if (existing) return { numId: existing.numId };
        const numId = state.numbering.length + 1;
        const abstractId = sameDefinition?.abstractId ?? Math.max(0, ...state.numbering.map((entry) => entry.abstractId)) + 1;
        const overrides = restartAt ?? new Map([[level ?? 0, start ?? 1]]);
        state.numbering.push({
          numId,
          abstractId,
          config,
          ...(sequence !== undefined ? { sequence } : {}),
          ...(instance ? { instance, overrides } : {}),
        });
        return { numId };
      },
    },
    rels: {
      addImage(mediaFilename) {
        // Dedup within the current part: the same media file referenced twice
        // in one part reuses its relationship (media is a global pool).
        const target = `media/${mediaFilename}`;
        const existing = currentRels.find(
          (r) => r.type === "image" && r.target === target,
        );
        if (existing) return existing.id;
        const id = `rId${currentRels.length + 1}`;
        currentRels.push({ id, type: "image", target });
        return id;
      },
      addHyperlink(url) {
        const id = `rId${currentRels.length + 1}`;
        currentRels.push({ id, type: "hyperlink", target: url, mode: "External" });
        return id;
      },
    },
    media: {
      add({ data, contentType, ext }) {
        const filename = `image${state.media.length + 1}.${ext}`;
        state.media.push({ filename, contentType, data });
        return filename;
      },
      list() {
        return state.media.slice();
      },
    },
    diagnostics: {
      warn(d) {
        state.diagnostics.push({ level: "warning", ...d });
      },
      error(d) {
        state.diagnostics.push({ level: "error", ...d });
      },
      list() {
        return state.diagnostics.slice();
      },
    },
    report: recorder.reporter,
    document: xml("w:document"),
    walkContent(doc: PmNode): XmlNode[] {
      return walkDocument(doc, ctx, opts.handlers ?? { nodes: {}, marks: {} });
    },
    parts: {
      add({ kind, build }) {
        // The document-bucket rel that references this part from the sectPr.
        const relId = `rId${state.rels.length + 1}`;
        const index = state.parts.filter((p) => p.path.includes(`/${kind}`)).length + 1;
        const filename = `${kind}${index}.xml`;
        state.rels.push({ id: relId, type: kind, target: filename });

        // Walk the part's content with rels scoped to its own bucket, so any
        // images/hyperlinks it emits land in word/_rels/{filename}.rels.
        const partRels: RelEntry[] = [];
        const previous = currentRels;
        currentRels = partRels;
        let content: XmlNode;
        try {
          content = build();
        } finally {
          currentRels = previous;
        }

        state.parts.push({
          path: `word/${filename}`,
          contentType: kind === "header" ? HEADER_CONTENT_TYPE : FOOTER_CONTENT_TYPE,
          data: serializeXml(content, { declaration: true }),
          rels: partRels,
        });
        return { relId };
      },
    },
    settings: {
      enableEvenAndOddHeaders() {
        state.evenAndOddHeaders = true;
      },
      setDefaultTabStop(px) {
        state.defaultTabStop = pxToTwips(px);
      },
    },
    shared: {
      // Contained generic cast — the map stores `unknown` and the caller
      // owns the type via the generic parameter. Single use, inside impl,
      // not at call sites — same rule as a contained `as` inside a guard.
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
  return { ctx, state };
}

function sanitizeStyleId(name: string): string {
  // A style ID is any string (ST_String); Word derives one from a name by
  // dropping its spaces, so an imported ID such as "Sub-Header" goes out as it came.
  return name.replace(/\s+/g, "") || "Style";
}

function uniqueStyleId(
  base: string,
  styles: StyleEntry[],
): string {
  // The default paragraph style is written whatever the document registers.
  const used = new Set([DOCX_DEFAULT_PARAGRAPH_STYLE, ...styles.map((s) => s.id)]);
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}${i}`)) i++;
  return `${base}${i}`;
}

function numberingKey(config: NumberingEntry["config"]): string {
  return JSON.stringify({
    type: config.type,
    levels: config.levels.map((level) => ({
      level: level.level,
      format: level.format,
      text: level.text,
      start: level.start,
      restart: level.restart,
      legal: level.legal,
      left: level.left,
      hanging: level.hanging,
    })),
  });
}
