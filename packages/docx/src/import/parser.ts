/**
 * Stage 1: parse `word/document.xml` into a `DocxImportModel` of normalized
 * paragraphs and inline runs. Knows nothing about ProseMirror — that's
 * Stage 2's job.
 *
 * Design notes (carried over from a review pass):
 *   - Preserve semantic intent. Hyperlinks survive as `hyperlink` marks
 *     carrying `relId` (or a HYPERLINK field's `target`) and `anchor`; Stage
 *     2's Link extension resolves them to a URL.
 *   - Degrade explicitly. When an anchored drawing has no recognized wrap
 *     element we default to `"square"` AND emit a diagnostic instead of
 *     silently picking.
 *   - Tolerate real Word output. Word interleaves bookmarks, proof errors,
 *     permission ranges, comment refs and similar metadata between/
 *     inside runs. The page-break detector ignores those rather than
 *     refusing to classify the paragraph.
 *   - Normalize boolean run properties at the boundary — `<w:b w:val="false"/>`
 *     drops the bold mark, never reaches Stage 2 as a phantom `b`.
 */

import {
  attr,
  findChild,
  findChildren,
  findDescendant,
  hasChild,
  markRead,
  stripNamespace,
  type OoxmlElement,
} from "./xml";
import { isIgnored } from "./ignored";
import { readIndent } from "./indent";
import { readSpacing } from "./spacing";
import type {
  DocxBlock,
  DocxDiagnostic,
  DocxImageInline,
  DocxImportModel,
  DocxInline,
  DocxMark,
  DocxParagraphAttrs,
  DocxSectionPage,
  DocxSectionRef,
  DocxSdtListItem,
  DocxTableCell,
  DocxTableRow,
  WrapDistance,
} from "@scrivr/core";
import { emuToPx, fieldArguments, twipsToPx } from "@scrivr/core";
import { NO_PARSER } from "../report";
import { HEADER_FOOTER_DISTANCE_TWIPS, PAGE_HEIGHT_TWIPS, PAGE_MARGIN_TWIPS, PAGE_WIDTH_TWIPS } from "../wordPage";

/** Matches the bound the paste path applies in `@scrivr/core`. */
const MAX_GRID_SPAN = 64;

/**
 * Where the parser reports what it could not read: warnings for the
 * diagnostics, and drops for the import's report. A standalone argument so
 * parser tests can supply a no-op without spinning up a full context.
 */
export interface ParserDiagnostics {
  warn(d: Omit<DocxDiagnostic, "level">): void;
  /**
   * Record a Word element the parser has no reading for, or could not keep
   * as written: a top-level body element, a page break inside a content
   * control. What it skips inside a paragraph or run is not seen here.
   */
  dropped(element: string, reason: string): void;
}

const NULL_DIAGNOSTICS: ParserDiagnostics = { warn: () => {}, dropped: () => {} };

export function parseDocumentBody(
  documentRoot: OoxmlElement,
  diagnostics: ParserDiagnostics = NULL_DIAGNOSTICS,
): DocxImportModel {
  const body = findChild(documentRoot, "w:body");
  if (!body) return { blocks: [] };
  return parseBlockContainer(body, diagnostics);
}

function parseSdt(el: OoxmlElement, diag: ParserDiagnostics): DocxBlock {
  const sdtPr = findChild(el, "w:sdtPr");
  let tag: string | null = null;
  if (sdtPr) {
    const tagEl = findChild(sdtPr, "w:tag");
    if (tagEl) {
      tag = attr(tagEl, "w:val") ?? null;
    }
  }

  const contentEl = findChild(el, "w:sdtContent");
  const content = contentEl ? parseBlockContainer(contentEl, diag).blocks : [];

  return { type: "sdt", tag, content };
}

/**
 * Parse the block children of a container element (`<w:body>`, `<w:hdr>`,
 * `<w:ftr>`, …) into the intermediate model. Header/footer parts reuse this
 * through `ctx.walkPart` so their content runs through the exact same
 * paragraph/table/page-break logic as the body.
 */
export function parseBlockContainer(
  container: OoxmlElement,
  diagnostics: ParserDiagnostics = NULL_DIAGNOSTICS,
): DocxImportModel {
  const blocks: DocxBlock[] = [];
  for (const child of container.children) {
    if (typeof child === "string") continue;
    if (child.name === "w:p") {
      if (isPageBreakParagraph(child)) {
        blocks.push({ type: "pageBreak" });
        continue;
      }
      if (isHorizontalRuleParagraph(child)) {
        blocks.push({ type: "horizontalRule" });
        continue;
      }
      // A paragraph with mid-text `<w:br w:type="page"/>` splits into:
      // {paragraph-before, pageBreak, paragraph-after}. parseParagraph
      // returns an array so the structural break survives Stage 2 as a
      // real `pageBreak` block instead of a stray inline.
      blocks.push(...parseParagraph(child, diagnostics));
    } else if (child.name === "w:tbl") {
      blocks.push(parseTable(child, diagnostics));
    } else if (child.name === "w:sdt") {
      blocks.push(parseSdt(child, diagnostics));
    } else if (child.name === "w:sectPr") {
      // The body's own section: read separately, by parseSectionPage and
      // parseSectionReferences.
      continue;
    } else if (isIgnored("w:body", child.name)) {
      continue;
    } else {
      diagnostics.warn({
        code: "unsupported-docx-element",
        message: `No parser for top-level body element <${child.name}> — dropped`,
        nodeType: child.name,
      });
      diagnostics.dropped(child.name, NO_PARSER);
    }
  }
  return { blocks };
}

/**
 * Read the header/footer references from the body `<w:sectPr>`. Word records
 * each as `<w:headerReference w:type="default|first|even" r:id="…"/>`; the
 * inverse of the export-side sectPr injection. Missing / unknown types are
 * skipped rather than guessed.
 */
export function parseSectionReferences(documentRoot: OoxmlElement): {
  headers: DocxSectionRef[];
  footers: DocxSectionRef[];
  /** `<w:titlePg/>` present — the flag that actually activates first-page chrome. */
  titlePg: boolean;
} {
  const headers: DocxSectionRef[] = [];
  const footers: DocxSectionRef[] = [];
  const body = findChild(documentRoot, "w:body");
  const sectPr = body ? findChild(body, "w:sectPr") : undefined;
  if (!sectPr) return { headers, footers, titlePg: false };

  let titlePg = false;
  for (const child of sectPr.children) {
    if (typeof child === "string") continue;
    if (child.name === "w:titlePg") {
      // A `<w:titlePg/>` with no `w:val`, or a truthy val, is on.
      titlePg = isOoxmlOn(attr(child, "w:val"));
      continue;
    }
    const bucket =
      child.name === "w:headerReference" ? headers :
      child.name === "w:footerReference" ? footers :
      undefined;
    if (!bucket) continue;
    const relId = attr(child, "r:id");
    const type = normalizeSectionType(attr(child, "w:type"));
    if (relId) bucket.push({ type, relId });
  }
  return { headers, footers, titlePg };
}


/** What a section's page loses on import: a document has one page for all its sections. */
export interface SectionPageLosses {
  gutter: boolean;
  fixedTop: boolean;
  fixedBottom: boolean;
  /** Sections before the body's own, each ended by a paragraph's `<w:sectPr>`. */
  earlierSections: number;
  /** `w:pgNumType w:fmt` other than plain numbers: roman, letters. Page numbers show as plain numbers. */
  numberFormat: string | null;
  /** Attributes that hold no length, or a negative one where Word allows none, each with what was used instead. */
  unreadable: string[];
}

/** Twips per unit of an ECMA-376 universal measure, as `2.5cm` or `72pt`. */
const TWIPS_PER_UNIT: Readonly<Record<string, number>> = { in: 1440, cm: 1440 / 2.54, mm: 144 / 2.54, pt: 20, pc: 240, pi: 240 };

/** A twips measure: whole twips, or a number with a unit. Undefined for anything else. */
function twipsMeasure(raw: string): number | undefined {
  if (/^-?\d+$/.test(raw)) return Number(raw);
  const [, value, unit] = /^(-?\d+(?:\.\d+)?)(mm|cm|in|pt|pc|pi)$/.exec(raw) ?? [];
  const perUnit = unit === undefined ? undefined : TWIPS_PER_UNIT[unit];
  return value === undefined || perUnit === undefined ? undefined : Number(value) * perUnit;
}

/** The paragraphs directly in a block container, through the content controls that wrap them. */
function containedParagraphs(container: OoxmlElement): OoxmlElement[] {
  return container.children.flatMap((child) => {
    if (typeof child === "string") return [];
    if (child.name === "w:p") return [child];
    const content = child.name === "w:sdt" ? findChild(child, "w:sdtContent") : undefined;
    return content ? containedParagraphs(content) : [];
  });
}

/**
 * The body section's page: `<w:pgSz>`, `<w:pgMar>` and `<w:pgNumType>` of the
 * body's `<w:sectPr>`, the last section's, in px. A width or height is taken
 * as given, landscape included: `w:orient` only tells a printer which way to
 * feed. A negative top or bottom margin is Word's "exactly" — the body starts
 * there even under a taller header; the document keeps it as a minimum.
 */
export function parseSectionPage(documentRoot: OoxmlElement): { page: DocxSectionPage; losses: SectionPageLosses } {
  const body = findChild(documentRoot, "w:body");
  const sectPr = body ? findChild(body, "w:sectPr") : undefined;
  const pgSz = sectPr ? findChild(sectPr, "w:pgSz") : undefined;
  const pgMar = sectPr ? findChild(sectPr, "w:pgMar") : undefined;
  const pgNumType = sectPr ? findChild(sectPr, "w:pgNumType") : undefined;
  const unreadable: string[] = [];
  const twips = (el: OoxmlElement | undefined, name: string, fallback: number, { allowNegative = false } = {}): number => {
    const raw = el ? attr(el, name) : undefined;
    if (el === undefined || raw === undefined) return fallback;
    const value = twipsMeasure(raw);
    if (value !== undefined && (allowNegative || value >= 0)) return value;
    unreadable.push(`${el.name} ${name}="${raw}" unreadable: Word's default used`);
    return fallback;
  };
  // Read in ECMA-376's attribute order, so the report lists unreadable lengths in that order.
  const pageWidth = twipsToPx(twips(pgSz, "w:w", PAGE_WIDTH_TWIPS));
  const pageHeight = twipsToPx(twips(pgSz, "w:h", PAGE_HEIGHT_TWIPS));
  const top = twips(pgMar, "w:top", PAGE_MARGIN_TWIPS, { allowNegative: true });
  const right = twipsToPx(twips(pgMar, "w:right", PAGE_MARGIN_TWIPS));
  const bottom = twips(pgMar, "w:bottom", PAGE_MARGIN_TWIPS, { allowNegative: true });
  const left = twipsToPx(twips(pgMar, "w:left", PAGE_MARGIN_TWIPS));
  const header = twipsToPx(twips(pgMar, "w:header", HEADER_FOOTER_DISTANCE_TWIPS));
  const footer = twipsToPx(twips(pgMar, "w:footer", HEADER_FOOTER_DISTANCE_TWIPS));
  const gutter = twips(pgMar, "w:gutter", 0);
  const rawStart = pgNumType ? attr(pgNumType, "w:start") : undefined;
  const start = rawStart !== undefined && /^\d+$/.test(rawStart) ? Number(rawStart) : undefined;
  if (rawStart !== undefined && start === undefined) unreadable.push(`w:pgNumType w:start="${rawStart}" unreadable: numbered from 1`);
  const format = pgNumType ? attr(pgNumType, "w:fmt") : undefined;
  const page: DocxSectionPage = {
    pageWidth,
    pageHeight,
    margins: { top: twipsToPx(Math.abs(top)), right, bottom: twipsToPx(Math.abs(bottom)), left },
    header,
    footer,
    ...(start === undefined ? {} : { pageNumberStart: start }),
  };
  const earlierSections = body
    ? containedParagraphs(body).filter((p) => {
      const pPr = findChild(p, "w:pPr");
      return pPr !== undefined && findChild(pPr, "w:sectPr") !== undefined;
    }).length
    : 0;
  return {
    page,
    losses: {
      gutter: gutter !== 0,
      fixedTop: top < 0,
      fixedBottom: bottom < 0,
      earlierSections,
      numberFormat: format && format !== "decimal" ? format : null,
      unreadable,
    },
  };
}

/** OOXML on/off toggle: absent val = on; `"false"`/`"0"`/`"off"` = off. */
export function isOoxmlOn(val: string | undefined): boolean {
  return val !== "false" && val !== "0" && val !== "off";
}

function normalizeSectionType(raw: string | undefined): DocxSectionRef["type"] {
  return raw === "first" || raw === "even" ? raw : "default";
}

// ── Page-break detection ────────────────────────────────────────────────────

/**
 * A paragraph child that is not content: its properties, or metadata Word
 * interleaves between runs and the import drops on purpose. Looked past so the
 * page-break and rule detectors work on real files, not just clean fixtures.
 */
function isParagraphMetadata(name: string): boolean {
  return name === "w:pPr" || isIgnored("w:p", name);
}

/** The same, for a run's children. */
function isRunMetadata(name: string): boolean {
  return name === "w:rPr" || isIgnored("w:r", name);
}

/**
 * Detect Word's "horizontal rule" convention — an otherwise empty
 * paragraph whose pPr carries a bottom border. Scrivr's HR exporter
 * emits exactly this shape; round-tripping needs the inverse.
 *
 * Only matches when the paragraph has no actual run content, so a real
 * paragraph that happens to have a bottom border (a styled callout, say)
 * stays a paragraph instead of collapsing to an HR.
 */
function isHorizontalRuleParagraph(el: OoxmlElement): boolean {
  const pPr = findChild(el, "w:pPr");
  if (!pPr) return false;
  const pBdr = findChild(pPr, "w:pBdr");
  if (!pBdr) return false;
  if (!findChild(pBdr, "w:bottom")) return false;
  return isEffectivelyEmpty(el);
}

/**
 * True when the paragraph carries no text/break/drawing content — only
 * pPr and metadata children. Shared between the page-break and HR
 * detectors; both need to look past the same set of Word interleavings.
 */
function isEffectivelyEmpty(el: OoxmlElement): boolean {
  for (const child of el.children) {
    if (typeof child === "string") {
      if (child.trim().length > 0) return false;
      continue;
    }
    if (isParagraphMetadata(child.name)) continue;
    if (child.name !== "w:r") return false;
    for (const inner of child.children) {
      if (typeof inner === "string") {
        if (inner.trim().length > 0) return false;
        continue;
      }
      if (isRunMetadata(inner.name)) continue;
      return false; // any non-ignorable run child counts as content
    }
  }
  return true;
}

function isPageBreakParagraph(el: OoxmlElement): boolean {
  let foundPageBreak = false;
  for (const child of el.children) {
    if (typeof child === "string") {
      if (child.trim().length > 0) return false;
      continue;
    }
    if (isParagraphMetadata(child.name)) continue;
    if (child.name !== "w:r") return false;
    for (const inner of child.children) {
      if (typeof inner === "string") {
        if (inner.trim().length > 0) return false;
        continue;
      }
      if (isRunMetadata(inner.name)) continue;
      if (inner.name === "w:br" && attr(inner, "w:type") === "page") {
        foundPageBreak = true;
        continue;
      }
      // Any other content (text, tab, normal break) — not a page break.
      return false;
    }
  }
  return foundPageBreak;
}

// ── Paragraph + inline-page-break split ────────────────────────────────────

/**
 * Parse a `<w:p>`. May return multiple blocks when a mid-paragraph
 * `<w:br w:type="page"/>` splits content. Most paragraphs yield exactly
 * one element.
 */
function parseParagraph(el: OoxmlElement, diag: ParserDiagnostics): DocxBlock[] {
  const attrs = parseParagraphProperties(el);
  const inlines = assembleFields(parseParagraphInlines(el, diag), diag);
  return splitOnInlinePageBreaks(attrs, inlines);
}

/**
 * Parse a `<w:tbl>` into the intermediate table block. Mirrors the export in
 * `@scrivr/core`'s `table/docxExport.ts`: `<w:tblGrid>` → px column widths,
 * `<w:tr>` → rows, `<w:tc>` → cells with gridSpan / vMerge / shaded fill.
 * Cell content reuses the paragraph/table parsers so nested blocks round-trip.
 */
function parseTable(el: OoxmlElement, diag: ParserDiagnostics): DocxBlock {
  const grid: number[] = [];
  const tblGrid = findChild(el, "w:tblGrid");
  if (tblGrid) {
    for (const col of findChildren(tblGrid, "w:gridCol")) {
      const w = Number(attr(col, "w:w"));
      grid.push(Number.isFinite(w) ? Math.round(twipsToPx(w)) : 100);
    }
  }

  const rows: DocxTableRow[] = [];
  for (const tr of findChildren(el, "w:tr")) {
    const trPr = findChild(tr, "w:trPr");
    const repeatHeader = trPr ? hasChild(trPr, "w:tblHeader") : false;

    const cells: DocxTableCell[] = [];
    for (const tc of findChildren(tr, "w:tc")) {
      cells.push(parseTableCell(tc, diag));
    }
    rows.push({ repeatHeader, cells });
  }

  const styleId = tableStyleIdOf(el);
  return { type: "table", grid, rows, ...(styleId ? { styleId } : {}) };
}

/** The style a `<w:tbl>` names (`<w:tblPr><w:tblStyle>`), if any. */
export function tableStyleIdOf(tbl: OoxmlElement): string | undefined {
  const tblPr = findChild(tbl, "w:tblPr");
  const tblStyle = tblPr && findChild(tblPr, "w:tblStyle");
  return tblStyle && attr(tblStyle, "w:val");
}

function parseTableCell(tc: OoxmlElement, diag: ParserDiagnostics): DocxTableCell {
  const tcPr = findChild(tc, "w:tcPr");

  let gridSpan = 1;
  let vMerge: DocxTableCell["vMerge"] = "none";
  let background: string | null = null;
  if (tcPr) {
    const gridSpanEl = findChild(tcPr, "w:gridSpan");
    if (gridSpanEl) {
      const span = Number(attr(gridSpanEl, "w:val"));
      // Every column a span claims becomes a real cell in every row once the
      // grid is padded, so a file claiming 100000 of them would be opened as a
      // document of empty cells. Word's own limit is 63 columns.
      if (Number.isInteger(span) && span >= 1) gridSpan = Math.min(span, MAX_GRID_SPAN);
    }

    const vm = findChild(tcPr, "w:vMerge");
    // OOXML quirk: a `<w:vMerge>` with no `w:val` means "continue".
    if (vm) vMerge = attr(vm, "w:val") === "restart" ? "restart" : "continue";

    const shd = findChild(tcPr, "w:shd");
    const fill = shd ? attr(shd, "w:fill") : undefined;
    if (fill && /^[0-9a-fA-F]{6}$/.test(fill)) background = `#${fill.toLowerCase()}`;
  }

  const content: DocxBlock[] = [];
  for (const child of tc.children) {
    if (typeof child === "string") continue;
    if (child.name === "w:p") content.push(...parseParagraph(child, diag));
    else if (child.name === "w:tbl") content.push(parseTable(child, diag));
  }
  // A `<w:tc>` always holds at least one block in Word; guarantee it so the
  // schema's `block+` content requirement holds even for an empty cell.
  if (content.length === 0) content.push({ type: "paragraph", attrs: {}, content: [] });

  return { gridSpan, vMerge, background, isHeader: false, content };
}

function parseParagraphProperties(el: OoxmlElement): DocxParagraphAttrs {
  const attrs: DocxParagraphAttrs = {};
  const pPr = findChild(el, "w:pPr");
  if (!pPr) return attrs;

  const pStyle = findChild(pPr, "w:pStyle");
  const styleId = pStyle && attr(pStyle, "w:val");
  if (styleId) attrs.styleId = styleId;

  const jc = findChild(pPr, "w:jc");
  const jcVal = jc && attr(jc, "w:val");
  const aligned = jcVal ? normalizeAlign(jcVal) : undefined;
  if (aligned) attrs.align = aligned;

  const numPr = findChild(pPr, "w:numPr");
  if (numPr) {
    const ilvlEl = findChild(numPr, "w:ilvl");
    const numIdEl = findChild(numPr, "w:numId");
    const ilvlRaw = ilvlEl && attr(ilvlEl, "w:val");
    const numIdRaw = numIdEl && attr(numIdEl, "w:val");
    // Guard against malformed XML — `Number("abc") = NaN` would otherwise
    // poison every downstream comparison.
    const ilvl = ilvlRaw !== undefined ? Number(ilvlRaw) : NaN;
    const numId = numIdRaw !== undefined ? Number(numIdRaw) : NaN;
    // Each half is kept on its own, since the style supplies a missing one;
    // numId 0 is Word's "no numbering", kept so it outranks the style's.
    // Word has nine levels, 0–8; a level outside them is read as the nearest.
    const numbering = {
      ...(Number.isInteger(numId) && numId >= 0 ? { numId } : {}),
      ...(Number.isInteger(ilvl) ? { ilvl: Math.min(Math.max(ilvl, 0), 8) } : {}),
    };
    if (numbering.numId !== undefined || numbering.ilvl !== undefined) attrs.numbering = numbering;
  }

  const markProperties = findChild(pPr, "w:rPr");
  if (markProperties) attrs.mark = parseRunProperties(markProperties);
  const vanish = markProperties && findChild(markProperties, "w:vanish");
  if (vanish && isOoxmlOn(attr(vanish, "w:val"))) attrs.hiddenMark = true;

  const ind = findChild(pPr, "w:ind");
  if (ind) attrs.indent = readIndent(ind);

  const spacing = readSpacing(pPr);
  if (Object.keys(spacing).length > 0) attrs.spacing = spacing;

  return attrs;
}

/**
 * Inline content or a page break. A paragraph splits at a page break; a
 * content control or a field, which cannot split, keeps a line break there.
 */
type ParagraphItem = DocxInline | { type: "pageBreak"; marks: DocxMark[] };

/** What a run yields, with a complex field's markers, which `assembleFields` turns into fields. */
type RunItem =
  | ParagraphItem
  | { type: "fieldChar"; kind: "begin" | "separate" | "end"; marks: DocxMark[] }
  | { type: "instrText"; text: string; marks: DocxMark[] };

function parseParagraphInlines(el: OoxmlElement, diag: ParserDiagnostics): RunItem[] {
  const content: RunItem[] = [];
  for (const child of el.children) {
    if (typeof child === "string") continue;
    if (child.name === "w:r") {
      content.push(...parseRun(child, diag));
    } else if (child.name === "w:fldSimple") {
      // A simple field, e.g. `<w:fldSimple w:instr=" PAGE ">`: its inner
      // runs are what Word last showed for it.
      const instr = attr(child, "w:instr");
      const result = inlinesOnly(assembleFields(parseParagraphInlines(child, diag), diag), diag, "inside a field");
      if (instr !== undefined) content.push(...fieldInlines(instr, [], result, diag));
    } else if (child.name === "w:sdt") {
      content.push(parseInlineSdt(child, diag));
    } else if (child.name === "w:smartTag") {
      // A tag Word put on recognised text (a place, a date): the runs inside
      // are the document's text, and the tag adds nothing the editor shows.
      content.push(...parseParagraphInlines(child, diag));
    } else if (child.name === "w:hyperlink") {
      // Preserve hyperlink identity by attaching a `link` mark to every
      // inline produced by its inner runs. Stage 2 (Link extension)
      // resolves the relId → URL via `ctx.rels.resolveHyperlink`.
      const linkMark = buildHyperlinkMark(child);
      // Everything a link holds — runs, smart tags, content controls, simple
      // fields — is read as a paragraph's content is, under the link.
      for (const item of parseParagraphInlines(child, diag)) {
        content.push(addMark(item, linkMark));
      }
    }
  }
  return content;
}

function parseInlineSdt(el: OoxmlElement, diag: ParserDiagnostics): DocxInline {
  const sdtPr = findChild(el, "w:sdtPr");
  const tagEl = sdtPr ? findChild(sdtPr, "w:tag") : undefined;
  const contentEl = findChild(el, "w:sdtContent");
  const signatureLine = contentEl ? findDescendant(contentEl, "o:signatureline") : undefined;
  return {
    type: "sdt",
    tag: (tagEl && attr(tagEl, "w:val")) ?? null,
    placeholder: sdtPr ? hasChild(sdtPr, "w:showingPlcHdr") : false,
    listItems: sdtPr ? sdtListItems(sdtPr) : [],
    signatureLineId: (signatureLine && attr(signatureLine, "id")) ?? null,
    content: contentEl ? inlinesOnly(assembleFields(parseParagraphInlines(contentEl, diag), diag), diag, "inside a content control") : [],
    marks: [],
  };
}

function sdtListItems(sdtPr: OoxmlElement): DocxSdtListItem[] {
  const list = findChild(sdtPr, "w:dropDownList") ?? findChild(sdtPr, "w:comboBox");
  if (!list) return [];
  const items: DocxSdtListItem[] = [];
  for (const item of list.children) {
    if (typeof item === "string" || item.name !== "w:listItem") continue;
    // Word writes both; either alone stands for the other.
    const value = attr(item, "w:value") ?? attr(item, "w:displayText");
    const displayText = attr(item, "w:displayText") ?? value;
    if (value !== undefined && displayText !== undefined) items.push({ value, displayText });
  }
  return items;
}

function buildHyperlinkMark(hyperlink: OoxmlElement): DocxMark {
  const attrs: Record<string, unknown> = {};
  const relId = attr(hyperlink, "r:id");
  const anchor = attr(hyperlink, "w:anchor");
  const history = attr(hyperlink, "w:history");
  if (relId) attrs["relId"] = relId;
  if (anchor) attrs["anchor"] = anchor;
  if (history) attrs["history"] = history;
  return { kind: "hyperlink", attrs };
}

/** `inline` under `mark`, and a field's last result under it with it. */
function addMark<T extends RunItem>(inline: T, mark: DocxMark): T {
  const marked = { ...inline, marks: [...inline.marks, mark] };
  if (marked.type !== "field" || !marked.result) return marked;
  return { ...marked, result: marked.result.map((item) => addMark(item, mark)) };
}

/** Inline content that cannot split, as a content control's or a field's: a page break inside it becomes a line break, reported. */
function inlinesOnly(items: readonly ParagraphItem[], diag: ParserDiagnostics, where: string): DocxInline[] {
  return items.map((item): DocxInline => {
    if (item.type !== "pageBreak") return item;
    diag.dropped("pageBreak", `${where}; a line break stands in`);
    return { type: "hardBreak", marks: item.marks };
  });
}

/** A complex field being read: its instruction so far, and its result once `separate` starts it. */
interface OpenField {
  instr: string;
  result: ParagraphItem[] | null;
  marks: DocxMark[];
}

/**
 * A paragraph's items with each complex field — the runs from its `begin`
 * marker to its `end` — made one field. A field nested in another's
 * instruction gives that instruction the text it shows, as Word evaluates it.
 * A field still open where the paragraph ends (a table of contents running on
 * over many) closes there, and the paragraphs after it keep their text. A
 * stray marker is nothing.
 */
function assembleFields(items: readonly RunItem[], diag: ParserDiagnostics): ParagraphItem[] {
  const out: ParagraphItem[] = [];
  const open: OpenField[] = [];
  const place = (...placed: ParagraphItem[]) => {
    const top = open[open.length - 1];
    if (!top) out.push(...placed);
    else if (top.result) top.result.push(...placed);
    // Word reads all it holds before `separate` as its instruction, and shows none of it.
    else for (const item of placed) diag.dropped(item.type, "inside a field's instruction");
  };
  const close = () => {
    const field = open.pop();
    if (!field) return;
    const result = inlinesOnly(field.result ?? [], diag, "inside a field");
    const parent = open[open.length - 1];
    if (parent && !parent.result) parent.instr += textOf(result);
    else place(...fieldInlines(field.instr, field.marks, result, diag));
  };
  for (const item of items) {
    const top = open[open.length - 1];
    if (item.type === "fieldChar") {
      if (item.kind === "begin") open.push({ instr: "", result: null, marks: item.marks });
      else if (item.kind === "separate" && top && !top.result) top.result = [];
      else if (item.kind === "end") close();
    } else if (item.type === "instrText") {
      if (top && !top.result) top.instr += item.text;
    } else {
      place(item);
    }
  }
  while (open.length > 0) close();
  return out;
}

const textOf = (items: readonly DocxInline[]): string => items.map((item) => (item.type === "text" ? item.text : "")).join("");

/**
 * What a field puts in its paragraph: the field, or for a HYPERLINK field its
 * result, linked to the target it names as a `w:hyperlink` would be.
 */
function fieldInlines(instr: string, marks: DocxMark[], result: DocxInline[], diag: ParserDiagnostics): DocxInline[] {
  const args = fieldArguments(instr);
  if (args[0]?.toUpperCase() === "HYPERLINK") {
    const link = hyperlinkFieldMark(args.slice(1));
    if (link) return result.map((item) => addMark(item, link));
    diag.dropped("hyperlink", "a HYPERLINK field naming no target; its text is kept");
    return result;
  }
  return [{ type: "field", instr, marks, ...(result.length > 0 ? { result } : {}) }];
}

/** The link a HYPERLINK field's arguments name: its target, and `\l`'s place in it. */
function hyperlinkFieldMark(args: readonly string[]): DocxMark | null {
  let target: string | undefined;
  let anchor: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "\\l") anchor = args[++i];
    // A tooltip and a frame take an argument this link does not use; \n and \m take none.
    else if (arg === "\\o" || arg === "\\t") i++;
    else if (!arg.startsWith("\\") && target === undefined) target = arg;
  }
  if (target === undefined && anchor === undefined) return null;
  return { kind: "hyperlink", attrs: { ...(target !== undefined ? { target } : {}), ...(anchor !== undefined ? { anchor } : {}) } };
}

/**
 * Split a paragraph's inline stream at inline page-break sentinels and
 * emit `{ paragraph-before, pageBreak, paragraph-after, … }`. When no
 * page-break sentinels are present this returns a single-element array.
 *
 */
function splitOnInlinePageBreaks(
  attrs: DocxParagraphAttrs,
  inlines: readonly ParagraphItem[],
): DocxBlock[] {
  const splits: DocxInline[][] = [[]];
  for (const item of inlines) {
    if (item.type === "pageBreak") splits.push([]);
    else splits[splits.length - 1]!.push(item);
  }
  if (splits.length === 1) {
    return [{ type: "paragraph", attrs, content: splits[0]! }];
  }
  const out: DocxBlock[] = [];
  for (let i = 0; i < splits.length; i++) {
    const slice = splits[i]!;
    // Empty slices around a page break still need a paragraph so the
    // visual rhythm matches Word — an empty paragraph before/after the
    // page break is what the user wrote.
    out.push({ type: "paragraph", attrs, content: slice });
    if (i < splits.length - 1) out.push({ type: "pageBreak" });
  }
  return out;
}

// ── Run parsing ─────────────────────────────────────────────────────────────

/**
 * Parse a `<w:r>` into a sequence of inline events. A single run can
 * produce multiple `DocxInline` items because text + break + text
 * inside one run becomes three events sharing the same mark stack.
 *
 * A page break comes out as a `RunItem` page break, for the paragraph to
 * split around.
 */
function parseRun(el: OoxmlElement, diag: ParserDiagnostics): RunItem[] {
  const rPr = findChild(el, "w:rPr");
  const marks: DocxMark[] = rPr ? parseRunProperties(rPr) : [];
  const out: RunItem[] = [];
  for (const child of el.children) {
    if (typeof child === "string") continue;
    if (isRunMetadata(child.name)) continue;
    if (child.name === "w:t") {
      const text = readWordText(child);
      if (text.length > 0) out.push({ type: "text", text, marks });
    } else if (child.name === "w:br") {
      const breakType = attr(child, "w:type");
      if (breakType === "page") {
        out.push({ type: "pageBreak", marks });
      } else {
        out.push({ type: "hardBreak", marks });
      }
    } else if (child.name === "w:tab") {
      markRead(child);
      out.push({ type: "text", text: "\t", marks });
    } else if (child.name === "w:drawing") {
      const image = parseDrawing(child, marks, diag);
      if (image) out.push(image);
    } else if (child.name === "w:fldChar") {
      markRead(child);
      const kind = attr(child, "w:fldCharType");
      if (kind === "begin" || kind === "separate" || kind === "end") out.push({ type: "fieldChar", kind, marks });
    } else if (child.name === "w:instrText") {
      markRead(child);
      out.push({ type: "instrText", text: readWordText(child), marks });
    }
  }
  return out;
}

// ── Drawing / image parsing ────────────────────────────────────────────────

/**
 * Parse a `<w:drawing>` into a `DocxImageInline`. Handles both
 * `<wp:inline>` and `<wp:anchor>` wrappers. Reads:
 *   - `<a:blip r:embed="rId5"/>` → relId (deep lookup so OOXML
 *     variations like `<mc:AlternateContent>` don't break detection)
 *   - `<wp:extent cx cy/>` → width / height (EMU → px)
 *   - anchor's wrap element → wrapMode (square/top-bottom/behind/front)
 *   - `<wp:positionH>` / `<wp:positionV>` → xAlign / x / yOffset
 *   - position `relativeFrom` preserved verbatim for future fidelity
 */
function parseDrawing(
  el: OoxmlElement,
  marks: DocxMark[],
  diag: ParserDiagnostics,
): DocxImageInline | null {
  const wrapper = findChild(el, "wp:inline") ?? findChild(el, "wp:anchor");
  if (!wrapper) return null;

  const blip = findDescendant(wrapper, "a:blip");
  const relId = blip && attr(blip, "r:embed");
  if (!relId) return null;

  const extent = findChild(wrapper, "wp:extent");
  const cx = extent ? Number(attr(extent, "cx") ?? "") : NaN;
  const cy = extent ? Number(attr(extent, "cy") ?? "") : NaN;
  const width = Number.isFinite(cx) && cx > 0 ? Math.round(emuToPx(cx)) : undefined;
  const height = Number.isFinite(cy) && cy > 0 ? Math.round(emuToPx(cy)) : undefined;

  if (wrapper.name === "wp:inline") {
    const image: DocxImageInline = { type: "image", relId, marks, wrapMode: "inline" };
    if (width !== undefined) image.width = width;
    if (height !== undefined) image.height = height;
    return image;
  }

  // Anchored — five-mode mapping mirrors the export side.
  const behindDoc = attr(wrapper, "behindDoc") === "1";
  let wrapMode: DocxImageInline["wrapMode"] | undefined;
  if (hasChild(wrapper, "wp:wrapSquare")) wrapMode = "square";
  else if (hasChild(wrapper, "wp:wrapTopAndBottom")) wrapMode = "top-bottom";
  // tight → square fallback. Left `examined`, not read: its wrap polygon is lost.
  else if (findChild(wrapper, "wp:wrapTight")) wrapMode = "square";
  else if (hasChild(wrapper, "wp:wrapNone")) wrapMode = behindDoc ? "behind" : "front";
  if (!wrapMode) {
    wrapMode = "square";
    diag.warn({
      code: "docx.image.missingWrapMode",
      message: "Anchored image had no recognized wrap element; defaulted to square",
      nodeType: "image",
    });
  }

  const horizontal = parsePositionH(findChild(wrapper, "wp:positionH"));
  const vertical = parsePositionV(findChild(wrapper, "wp:positionV"));

  const image: DocxImageInline = { type: "image", relId, marks, wrapMode };
  if (width !== undefined) image.width = width;
  if (height !== undefined) image.height = height;
  if (horizontal.xAlign) image.xAlign = horizontal.xAlign;
  if (horizontal.x !== undefined) image.x = horizontal.x;
  if (horizontal.relativeFrom) image.xRelativeFrom = horizontal.relativeFrom;
  if (vertical.yOffset !== undefined) image.yOffset = vertical.yOffset;
  if (vertical.relativeFrom) image.yRelativeFrom = vertical.relativeFrom;
  image.margin = parseWrapDistance(wrapper);
  return image;
}

/** Word's wrap distance for a side an anchor leaves out, in EMU: none above or below, 0.125" beside. */
const WORD_DEFAULT_DIST = { distT: 0, distR: 114300, distB: 0, distL: 114300 } as const;

/**
 * An anchor's wrap distance in px, one number when every side is the same. A
 * side it leaves out takes Word's default; one Word wrote negative, or as an
 * unsigned overflow of a negative, is 0.
 */
function parseWrapDistance(anchor: OoxmlElement): number | WrapDistance {
  const side = (name: keyof typeof WORD_DEFAULT_DIST): number => {
    const raw = attr(anchor, name);
    const emu = raw === undefined ? WORD_DEFAULT_DIST[name] : Number(raw);
    return Number.isFinite(emu) && emu > 0 && emu <= 2147483647 ? emuToPx(emu) : 0;
  };
  const distance = { top: side("distT"), right: side("distR"), bottom: side("distB"), left: side("distL") };
  const { top, right, bottom, left } = distance;
  return top === right && right === bottom && bottom === left ? top : distance;
}

interface ParsedPositionH {
  xAlign?: DocxImageInline["xAlign"];
  x?: number;
  relativeFrom?: string;
}

function parsePositionH(el: OoxmlElement | undefined): ParsedPositionH {
  if (!el) return {};
  const out: ParsedPositionH = {};
  const relativeFrom = attr(el, "relativeFrom");
  if (relativeFrom) out.relativeFrom = relativeFrom;
  const align = findChild(el, "wp:align");
  const posOffset = findChild(el, "wp:posOffset");
  if (align) {
    const txt = readTextChildren(align).trim();
    if (txt === "left" || txt === "center" || txt === "right") out.xAlign = txt;
  } else if (posOffset) {
    const emu = Number(readTextChildren(posOffset).trim());
    if (Number.isFinite(emu)) {
      out.xAlign = "custom";
      out.x = Math.round(emuToPx(emu));
    }
  }
  return out;
}

interface ParsedPositionV {
  yOffset?: number;
  relativeFrom?: string;
}

function parsePositionV(el: OoxmlElement | undefined): ParsedPositionV {
  if (!el) return {};
  const out: ParsedPositionV = {};
  const relativeFrom = attr(el, "relativeFrom");
  if (relativeFrom) out.relativeFrom = relativeFrom;
  const posOffset = findChild(el, "wp:posOffset");
  if (posOffset) {
    const emu = Number(readTextChildren(posOffset).trim());
    if (Number.isFinite(emu)) out.yOffset = Math.round(emuToPx(emu));
  }
  return out;
}

function readTextChildren(el: OoxmlElement): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c === "string") out += c;
  }
  return out;
}

// ── Run properties → DocxMark ──────────────────────────────────────────────

/**
 * `<w:rPr>` children that are toggle properties (on/off booleans).
 * `<w:b w:val="false"/>` means "explicitly NOT bold" — it is carried as an
 * `off` mark so it can outrank the same formatting coming from a style, and
 * never becomes an editor mark, whichever extension claims the kind.
 */
const TOGGLE_RPR_KINDS = new Set([
  "b", "bCs",
  "i", "iCs",
  "strike", "dstrike",
  "u",         // val="none" handled the same way
  "caps", "smallCaps",
  "shadow", "outline", "emboss", "imprint",
  "vanish",
]);

function parseOnOff(value: string | undefined): boolean {
  if (value === undefined) return true;
  return value !== "false" && value !== "0" && value !== "off";
}

export function parseRunProperties(rPr: OoxmlElement): DocxMark[] {
  const marks: DocxMark[] = [];
  for (const child of rPr.children) {
    if (typeof child === "string") continue;
    const kind = stripNamespace(child.name);

    if (TOGGLE_RPR_KINDS.has(kind)) {
      const val = attr(child, "w:val");
      // `<w:u w:val="none"/>` explicitly cancels underline; same pattern for
      // the rest. Carried as an `off` mark rather than dropped, because a
      // paragraph style may supply the same formatting and this is what
      // outranks it. Stage 2 resolves it away before making editor marks.
      const cancelled = (kind === "u" && val === "none") || !parseOnOff(val);
      // Once a toggle is on, its val says nothing more — except an underline's,
      // which names its style (double, dotted, wave), and its colour, for the
      // handler to keep or report.
      const attrs: Record<string, string> = {};
      if (kind === "u" && !cancelled) {
        if (val !== undefined) attrs.val = val;
        const color = attr(child, "w:color");
        if (color !== undefined) attrs.color = color;
      }
      marks.push(cancelled ? { kind, attrs: {}, off: true } : { kind, attrs });
      continue;
    }

    const attrs: Record<string, unknown> = {};
    for (const k of Object.keys(child.attrs)) attrs[stripNamespace(k)] = child.attrs[k];
    marks.push({ kind, attrs });
  }
  return marks;
}

/**
 * Read the raw text of a `<w:t>`. The underlying XML parser is configured
 * with `trimValues: false` so leading / trailing whitespace already
 * survives the parse step — Word's explicit `xml:space="preserve"` is
 * effectively a no-op for us. Kept as a function so the call site stays
 * readable and the contract has somewhere to grow if we ever swap parsers.
 */
function readWordText(t: OoxmlElement): string {
  let out = "";
  for (const c of t.children) {
    if (typeof c === "string") out += c;
  }
  return out;
}

function normalizeAlign(jc: string): DocxParagraphAttrs["align"] {
  if (jc === "center") return "center";
  if (jc === "right" || jc === "end") return "right";
  if (jc === "both" || jc === "distribute" || jc === "justify") return "justify";
  return "left";
}

// Helpers re-exported for tests + extension parsers.
export { findChild, findChildren, attr };
export type { OoxmlElement };
