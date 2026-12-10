import type { DocxIndent, DocxMark, DocxSpacing } from "@scrivr/core";
import { layerIndent, readIndent } from "./indent";
import { layerSpacing, readSpacing } from "./spacing";
import { attr, findChild, findChildren, parsePart, type OoxmlElement, type ReadTracker } from "./xml";
import { parseRunProperties } from "./parser";

/**
 * What `word/styles.xml` says a run looks like before anything is written on it
 * directly.
 *
 * Word records most formatting once, in a style, and then says nothing on the
 * runs that use it. A reader that only looks at `<w:rPr>` therefore loses every
 * property the author set through a style — which in a real agreement is most
 * of them, including the document's own default typeface. The MSA's `Normal`
 * style is where `Aptos` at 10.5pt is declared; no run in the file repeats it.
 */
export interface DocxStyleSheet {
  /**
   * The run marks a paragraph style contributes, with `docDefaults` and the
   * whole `basedOn` ancestry already folded in. A paragraph naming no style, or
   * one the document lacks, is in the default paragraph style, and its runs
   * take that style's, as Word's do. Direct `<w:rPr>` on a run layers over the
   * result.
   */
  runMarks(styleId: string | undefined): readonly DocxMark[];
  /**
   * The style element itself. For properties no generic reader can interpret —
   * a table style's `<w:tblStylePr w:type="band1Horz">` means nothing without
   * knowing which rows band — so the extension that owns them reads them here.
   */
  raw(styleId: string): OoxmlElement | undefined;
  /**
   * The list numbering a paragraph style puts its paragraphs in — Word's
   * built-in heading numbering lives here. `numId` and `ilvl` are each the
   * nearest `basedOn` ancestor's that names one, and absent when none does;
   * `numId` 0 is the style turning numbering off.
   */
  numbering(styleId: string): { numId?: number; ilvl?: number };
  /**
   * The indents a paragraph style sets, with `docDefaults` and the whole
   * `basedOn` ancestry folded in, each length on its own.
   */
  paragraphIndent(styleId: string | undefined): DocxIndent;
  /**
   * The spacing a paragraph style sets, with `docDefaults` and the whole
   * `basedOn` ancestry folded in, each attribute on its own. In a table, the
   * table style's sits between the two, as Word layers them.
   */
  paragraphSpacing(styleId: string | undefined, tableStyleId?: string): DocxSpacing;
  /** The table style a table naming none has (`w:default="1"`). */
  defaultTableStyle: string | undefined;
  /** The paragraph style a paragraph naming none has (`w:default="1"`). */
  defaultParagraphStyle: string | undefined;
}

const EMPTY: DocxStyleSheet = {
  runMarks: () => [],
  raw: () => undefined,
  numbering: () => ({}),
  paragraphIndent: () => ({}),
  paragraphSpacing: () => ({}),
  defaultParagraphStyle: undefined,
  defaultTableStyle: undefined,
};

export function readStyleSheet(xml: string | undefined, tracker?: ReadTracker): DocxStyleSheet {
  if (xml === undefined) return EMPTY;
  const root = parsePart(xml, "word/styles.xml", tracker);
  if (!root || root.name !== "w:styles") return EMPTY;

  const byId = new Map<string, OoxmlElement>();
  for (const style of findChildren(root, "w:style")) {
    const id = attr(style, "w:styleId");
    if (id !== undefined) byId.set(id, style);
  }

  const defaults = documentDefaults(root);
  const resolved = new Map<string, readonly DocxMark[]>();

  // Outermost ancestor first, so each style layers over the one it is based
  // on. `seen` stops a `basedOn` cycle — malformed, but a document we are
  // reading is not a document we control.
  const chainOf = (styleId: string): OoxmlElement[] => {
    const chain: OoxmlElement[] = [];
    const seen = new Set<string>();
    let id: string | undefined = styleId;
    while (id !== undefined && !seen.has(id)) {
      seen.add(id);
      const style = byId.get(id);
      if (!style) break;
      chain.unshift(style);
      id = attr(findChild(style, "w:basedOn") ?? emptyElement, "w:val");
    }
    return chain;
  };

  const defaultStyleOf = (type: string) => {
    const style = findChildren(root, "w:style").find((s) => attr(s, "w:type") === type && attr(s, "w:default") === "1");
    return style && attr(style, "w:styleId");
  };
  const defaultParagraphStyle = defaultStyleOf("paragraph");
  const defaultTableStyle = defaultStyleOf("table");
  const runMarks = (named: string | undefined): readonly DocxMark[] => {
    const styleId = named !== undefined && byId.has(named) ? named : defaultParagraphStyle;
    if (styleId === undefined) return defaults;
    const cached = resolved.get(styleId);
    if (cached) return cached;

    let marks = defaults;
    for (const style of chainOf(styleId)) {
      const rPr = findChild(style, "w:rPr");
      if (rPr) marks = layer(marks, parseRunProperties(rPr));
    }
    resolved.set(styleId, marks);
    return marks;
  };

  const numbering = (styleId: string): { numId?: number; ilvl?: number } => {
    let numId: number | undefined;
    let ilvl: number | undefined;
    const seen = new Set<string>();
    let id: string | undefined = styleId;
    while (id !== undefined && !seen.has(id) && (numId === undefined || ilvl === undefined)) {
      seen.add(id);
      const style = byId.get(id);
      if (!style) break;
      const numPr = findChild(findChild(style, "w:pPr") ?? emptyElement, "w:numPr");
      numId ??= wholeNumber(numPr && findChild(numPr, "w:numId"));
      ilvl ??= wholeNumber(numPr && findChild(numPr, "w:ilvl"));
      id = attr(findChild(style, "w:basedOn") ?? emptyElement, "w:val");
    }
    return { ...(numId !== undefined ? { numId } : {}), ...(ilvl !== undefined ? { ilvl } : {}) };
  };

  const defaultIndent = indentOf(findChild(findChild(root, "w:docDefaults") ?? emptyElement, "w:pPrDefault"));
  const paragraphIndent = (styleId: string | undefined): DocxIndent =>
    layerIndent(defaultIndent, ...(styleId === undefined ? [] : chainOf(styleId).map(indentOf)));

  const pPrDefault = findChild(findChild(root, "w:docDefaults") ?? emptyElement, "w:pPrDefault");
  const defaultSpacing = readSpacing(pPrDefault && findChild(pPrDefault, "w:pPr"));
  const spacingOf = (styleId: string | undefined): DocxSpacing[] =>
    styleId === undefined ? [] : chainOf(styleId).map((style) => readSpacing(findChild(style, "w:pPr")));
  const paragraphSpacing = (styleId: string | undefined, tableStyleId?: string): DocxSpacing =>
    layerSpacing(defaultSpacing, ...spacingOf(tableStyleId), ...spacingOf(styleId));


  return {
    runMarks,
    raw: (styleId) => byId.get(styleId),
    numbering,
    paragraphIndent,
    paragraphSpacing,
    defaultParagraphStyle,
    defaultTableStyle,
  };
}

/** The `<w:pPr><w:ind>` an element (a style, `w:pPrDefault`) sets. */
function indentOf(el: OoxmlElement | undefined): DocxIndent {
  const ind = findChild(findChild(el ?? emptyElement, "w:pPr") ?? emptyElement, "w:ind");
  return ind ? readIndent(ind) : {};
}

/** An element's `w:val` as a whole number of 0 or more, or undefined. */
function wholeNumber(el: OoxmlElement | undefined): number | undefined {
  const value = el ? Number(attr(el, "w:val")) : NaN;
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** `<w:docDefaults><w:rPrDefault><w:rPr>` — what every style starts from. */
function documentDefaults(root: OoxmlElement): readonly DocxMark[] {
  const docDefaults = findChild(root, "w:docDefaults");
  const rPrDefault = docDefaults && findChild(docDefaults, "w:rPrDefault");
  const rPr = rPrDefault && findChild(rPrDefault, "w:rPr");
  return rPr ? parseRunProperties(rPr) : [];
}

/**
 * `over` wins per property. One `<w:rPr>` child kind is one property, so a
 * style that sets `sz` replaces the inherited `sz` and leaves `rFonts` alone.
 */
export function layer(
  under: readonly DocxMark[],
  over: readonly DocxMark[],
): readonly DocxMark[] {
  if (over.length === 0) return under;
  const byKind = new Map<string, DocxMark>();
  for (const mark of under) byKind.set(mark.kind, mark);
  for (const mark of over) byKind.set(mark.kind, mark);
  return [...byKind.values()];
}

/** A stand-in so a missing `<w:basedOn>` reads as "no value" rather than branching. */
const emptyElement: OoxmlElement = { name: "", attrs: {}, children: [] };
