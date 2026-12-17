/**
 * Public DOCX export contract — types + a few unit helpers.
 *
 * Lives in `@scrivr/core` so both built-in extensions (which contribute
 * handlers via `addExports().docx`) and `@scrivr/docx` (which runs the
 * pipeline) can import the same canonical definitions. Keeping the
 * dependency direction one-way (docx → core) means no runtime cycle.
 *
 * `@scrivr/docx` re-exports these for convenience, so callers using
 * `import { DocxContext } from "@scrivr/docx"` still resolve.
 */

import type { Node as PmNode, Mark as PmMark, Schema } from "prosemirror-model";
import type { WrapDistance } from "../layout/AnchoredObjects";
import type { PageSettings } from "../model/pageSettings";
import type { IBaseEditor } from "../extensions/types";
import type { ItemIndent, ListNumbering } from "../extensions/built-in/listNumbering";
import { compositeColor, parseCssColor, toHex6 } from "../model/cssColor";
import type { DocumentParagraphSpacing, LineSpacing } from "../model/paragraphSpacing";

// ── XML ─────────────────────────────────────────────────────────────────────

export type XmlAttrs = Record<string, string>;

/** Minimal XML node — input to the deterministic serializer in export-docx. */
export interface XmlNode {
  name: string;
  attributes?: XmlAttrs;
  children?: Array<XmlNode | string>;
}

export type XmlChild = XmlNode | string;

/**
 * Construct an `XmlNode`. Empty `attrs`/`children` are omitted so equality
 * checks in tests stay simple.
 */
export function xml(
  name: string,
  attrs?: XmlAttrs,
  children?: XmlChild[],
): XmlNode {
  const node: XmlNode = { name };
  if (attrs && Object.keys(attrs).length > 0) node.attributes = attrs;
  if (children && children.length > 0) node.children = children;
  return node;
}

// ── OOXML color helpers ────────────────────────────────────────────────────

const OOXML_HIGHLIGHT_NAMES = [
  "black",
  "blue",
  "cyan",
  "darkBlue",
  "darkCyan",
  "darkGray",
  "darkGreen",
  "darkMagenta",
  "darkRed",
  "darkYellow",
  "green",
  "lightGray",
  "magenta",
  "none",
  "red",
  "white",
  "yellow",
] as const;

const HIGHLIGHT_BY_LOWER = new Map(
  OOXML_HIGHLIGHT_NAMES.map((name) => [name.toLowerCase(), name]),
);

/** Return a canonical OOXML highlight name, or null for arbitrary CSS colors. */
export function docxHighlightName(value: string): string | null {
  return HIGHLIGHT_BY_LOWER.get(value.trim().toLowerCase()) ?? null;
}

/**
 * Convert a CSS color to DOCX's 6-char uppercase hex form, or null when the
 * value is not a color. DOCX has no alpha, so a translucent color is
 * composited onto the white page a document without a background presents.
 */
export function cssColorToDocxHex(value: string): string | null {
  // This helper sits on the format boundary and is used from both sides, so it
  // also reads DOCX's own spelling: six hex digits with no leading `#`, which
  // is what `w:color` and `w:shd` carry back in.
  const trimmed = value.trim();
  const literal = /^[0-9a-f]{6}$/i.test(trimmed) ? `#${trimmed}` : trimmed;
  const colour = parseCssColor(literal);
  if (colour === null || colour.alpha === 0) return null;
  return toHex6(compositeColor(colour, { r: 255, g: 255, b: 255 })).toUpperCase();
}

// ── Run / paragraph property bags ───────────────────────────────────────────

/**
 * The run-property bag mark handlers accumulate into and the walker emits
 * as a single `<w:r><w:rPr/>...<w:t/></w:r>`. Marks return a NEW object —
 * treat `props` as immutable.
 *
 * `trackedInsert` / `trackedDelete` are reserved here so the contract is
 * stable for a future track-changes feature PR; the base walker does NOT
 * emit `<w:ins>` / `<w:del>` wrappers yet.
 */
export interface DocxRunProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Foreground color as common CSS hex/rgb syntax; renderer emits DOCX hex. */
  color?: string;
  /**
   * Highlight color — must be one of OOXML's named values (`yellow`, `green`,
   * ...). For arbitrary CSS colors that don't map to a named value, use
   * `shadingFill` instead. The Highlight extension's mark handler decides
   * which to populate.
   */
  highlight?: string;
  /**
   * Arbitrary background color as a 6-char uppercase hex (no `#`). Emitted
   * as `<w:shd w:val="clear" w:color="auto" w:fill="HEX"/>`. Use when the
   * source color isn't a named OOXML highlight.
   */
  shadingFill?: string;
  /** Font size in pixels. Renderer converts to half-points (×1.5). */
  fontSize?: number;
  fontFamily?: string;
  /** Optional character style ID — resolved against `ctx.styles.character`. */
  styleId?: string;
  /** Reserved for the future TrackChanges DOCX feature. Not emitted yet. */
  trackedInsert?: { author: string; date: string; id: number };
  /** Reserved for the future TrackChanges DOCX feature. Not emitted yet. */
  trackedDelete?: { author: string; date: string; id: number };
}

export interface DocxStyleSpec {
  font?: string;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  /** Space before paragraph in twips (1/20 pt). */
  spacingBefore?: number;
  /** Space after paragraph in twips. */
  spacingAfter?: number;
  /** Line height in twips (`240` = single, `276` ≈ 1.15x). */
  lineHeight?: number;
}

export interface DocxNumberingLevel {
  level: number;
  /** Word's `w:numFmt`: `bullet`, `decimal`, `upperRoman`, … */
  format: string;
  text: string;
  /** The level's first number. Defaults to 1. */
  start?: number;
  /** Word's `w:lvlRestart`: when the level starts over. Absent: after any shallower level. */
  restart?: number;
  /** Every number in `text` written in decimal (Word's `w:isLgl`). */
  legal?: boolean;
  /** Left indent of the level's text, in twips. Defaults to half an inch per level. */
  left?: number;
  /** How far the number hangs before the text, in twips. Defaults to a quarter inch. */
  hanging?: number;
  /** The font `text` is drawn in (`w:rPr/w:rFonts`): a bullet's Symbol or Wingdings. */
  font?: string;
}

/** A binary media file (image, embedded object) registered in `word/media/`. */
export interface DocxMediaPart {
  /** ZIP-relative path inside `word/media/`, e.g. `"image1.png"`. */
  filename: string;
  contentType: string;
  data: Uint8Array;
}

// ── Diagnostics ─────────────────────────────────────────────────────────────

export type DocxDiagnosticLevel = "warning" | "error";

export interface DocxDiagnostic {
  level: DocxDiagnosticLevel;
  code: string;
  message: string;
  pos?: number;
  nodeType?: string;
  markType?: string;
}

// ── Report ──────────────────────────────────────────────────────────────────

/**
 * Where a handler says what became of the content it was handed. Diagnostics
 * stay the channel for warnings; a drop usually goes in both.
 *
 * `kind` uses the vocabulary of the side the content came from. An export
 * reports Scrivr's node and mark names (`"paragraph"`, `"bold"`). An import
 * reports Word's, as the parser names them: a `DocxBlock` or `DocxInline`
 * `type`, a `DocxMark` `kind` such as `"b"`, or, for a top-level element the
 * parser cannot read, its tag (`"w:customXml"`).
 *
 * The converter already records:
 * - each item it hands a handler (a node, an inline, a mark): kept if the
 *   handler returned content, dropped if not;
 * - content with no handler, as dropped with the reason `"no handler"`;
 * - the content inside a lost item, moved to dropped with it.
 *
 * A handler adds what the converter cannot see: a `changed` note, a drop
 * inside content it did return, and `kept` for something it returns nothing
 * for but did not lose (a value Word uses to mean "no formatting", or content
 * it wrote somewhere else). Reporting `kept` or `dropped` for the kind it was
 * handed replaces the converter's account of that item.
 */
export interface DocxReporter {
  /**
   * The handler wrote (export) or built (import) `count` of `kind`. `count`
   * defaults to 1. A count of 0 is no account of the item. A count that is not
   * a whole number is ignored with a warning.
   */
  kept(kind: string, count?: number): void;
  /**
   * One `kind` did not make it across, and why. The import names content as
   * the converter counts it: Word's kinds (`b`, `image`, `field`), not the
   * editor's. Content a paragraph's handler is handed and leaves out of the
   * node it returns — a code block keeping only text — the converter finds
   * and reports itself.
   */
  dropped(kind: string, reason: string): void;
  /**
   * One `kind` made it across, but not as the source had it ("spacing
   * ignored"). A note on content that was kept, not a third outcome: it does
   * not stand in for `kept`, and one item can carry several.
   */
  changed(kind: string, reason: string): void;
}

/** One kind's totals in `DocxReport.counts`. */
export interface DocxReportCount {
  kept: number;
  dropped: number;
  /** Change notes, not items — one kept paragraph can carry several. */
  changed: number;
}

/**
 * A drop or change, with who recorded it and why. Identical ones — same
 * outcome, kind, reason and owner — share one entry and add to its `count`.
 */
export interface DocxReportEntry {
  outcome: "dropped" | "changed";
  kind: string;
  reason: string;
  /**
   * The extension whose handler or hook recorded it, `"overrides"` for a
   * handler passed in the call's own `overrides`, or `null` when no extension
   * did — the converter recording content that nothing handled.
   */
  owner: string | null;
  /** How many times this drop or change happened. */
  count: number;
}

/** What a DOCX import or export kept, dropped and changed. */
export interface DocxReport {
  /** Per kind, with sorted keys so two reports compare line by line. */
  counts: Record<string, DocxReportCount>;
  /** Every distinct drop and change, in the order the conversion first met it. */
  entries: DocxReportEntry[];
  /**
   * Import only, with `trackUnread` on: the Word XML the import never read,
   * across the body, every header and footer the document references,
   * footnotes, endnotes, comments, styles, numbering and settings. A handler
   * can only report what it is handed, so this is where a property no code
   * looks at shows up. It is an inventory of the XML, so it also lists what
   * `entries` already names as dropped — an element nothing parses, a header
   * nothing reads — and `ignored` is what the import drops on purpose.
   */
  unread?: DocxUnreadElement[];
}

/**
 * Word XML an import did not read, by where it sits. Repeats of one path share
 * an entry and add to its `count`. Only the top of a skipped subtree is listed:
 * what is inside it was skipped with it.
 */
export interface DocxUnreadElement {
  /** The package part it came from: `"word/document.xml"`, `"word/styles.xml"`. */
  part: string;
  /** Element names from the part's root down to it: `"w:document/w:body/w:p/w:pPr/w:ind"`. */
  path: string;
  /**
   * `unread`: never looked at. `examined`: its name was seen, but nothing in
   * it was read — the import knew it was there and took nothing from it.
   * `ignored`: dropped on purpose, on the import's reviewed list.
   */
  outcome: "unread" | "examined" | "ignored";
  count: number;
}

// ── Options ─────────────────────────────────────────────────────────────────

export type DocxUnsupportedPolicy = "drop" | "placeholder" | "throw";
export type DocxFidelity = "strict" | "compatible" | "best-effort";

export interface DocxResolvedOptions {
  unsupported: DocxUnsupportedPolicy;
  fidelity: DocxFidelity;
}

// ── Package ─────────────────────────────────────────────────────────────────

export interface DocxPackagePart {
  /** ZIP-relative path, e.g. `"word/document.xml"`. */
  path: string;
  contentType?: string;
  data: string | Uint8Array;
}

export interface DocxPackage {
  parts: DocxPackagePart[];
}

// ── Context ─────────────────────────────────────────────────────────────────

export interface DocxContext {
  /** The editor whose state is being exported. */
  readonly editor: IBaseEditor;
  /** Resolved export options — never undefined inside a handler. */
  readonly options: DocxResolvedOptions;
  /**
   * The id this export writes into the file, given by the host or made for
   * it, so a returning copy can be matched to its record. Always set inside
   * `exportDocx`; `null` only from a `createDocxContext` call given none. An
   * `onFinalize` packager writes it with `@scrivr/docx`'s
   * `customPropertiesPart(documentId)`, or the export reports the file as
   * carrying none.
   */
  readonly documentId: string | null;
  /**
   * Width of the exported section's text column, in twips. A handler that
   * indents a table sizes it to fit what is left of the column.
   */
  readonly textWidthTwips: number;

  section: {
    /** The page the body section is set on: `<w:pgSz>`, `<w:pgMar>`, `<w:pgNumType>`. */
    setPage(page: PageSettings): void;
    /** The page set so far: Word's default, US Letter at 1", until one is. */
    readonly page: PageSettings;
  };

  styles: {
    paragraph: { getOrCreate(name: string, spec: DocxStyleSpec): string };
    character: { getOrCreate(name: string, spec: DocxStyleSpec): string };
    table: { getOrCreate(name: string, spec: DocxStyleSpec): string };
    /** Emit `<w:pPrDefault>`: how the document spaces a paragraph that sets nothing, in place of Scrivr's own. */
    setParagraphDefaults(spacing: DocumentParagraphSpacing): void;
  };

  numbering: {
    /**
     * A numbering for these levels. Without `instance`, equal configs share
     * one. With it, each instance (a list) gets its own `numId`, so separate
     * lists restart in Word, over one shared definition; its count starts at
     * `start` (default 1), written as the `startOverride` of `level` (default
     * 0), the level its items sit at.
     *
     * With `sequence`, every list of that sequence counts as one: they share
     * one definition (`w:abstractNum`), which no other sequence shares, since
     * Word counts every list on one definition together. `restartAt` restarts
     * the count, by level, where an `instance` starts.
     */
    getOrCreate(config: {
      type: "bullet" | "ordered" | "task";
      levels: DocxNumberingLevel[];
      instance?: object;
      start?: number;
      level?: number;
      sequence?: string;
      restartAt?: ReadonlyMap<number, number>;
    }): { numId: number };
  };

  rels: {
    addImage(mediaFilename: string): string;
    addHyperlink(url: string): string;
  };

  media: {
    add(input: { data: Uint8Array; contentType: string; ext: string }): string;
    list(): DocxMediaPart[];
  };

  diagnostics: {
    warn(d: Omit<DocxDiagnostic, "level">): void;
    error(d: Omit<DocxDiagnostic, "level">): void;
    list(): DocxDiagnostic[];
  };

  /** What this export kept, dropped and changed — see `DocxReporter`. */
  report: DocxReporter;

  /** Root document tree — written by the walker before `onBuildTreeComplete`. */
  document: XmlNode;

  /**
   * Render a document node's block content through the collected node/mark
   * handlers, exactly as the body is walked. Contributions that emit a separate
   * OOXML part from their own mini-document — headers/footers today, footnotes
   * and comments later — walk their content with this, then register it via
   * `parts.add`.
   */
  walkContent(doc: PmNode): XmlNode[];

  /**
   * Register an extra OPC part (a `<w:hdr>` / `<w:ftr>` element) plus its
   * content-type override and a document relationship. Returns the relationship
   * id to reference the part from the body `sectPr`.
   *
   * `build` runs the walk that produces the part's XML. OOXML relationships are
   * part-scoped, so any `rels.addImage`/`addHyperlink` calls made *inside*
   * `build` (e.g. images emitted by `walkContent`) are filed under this part's
   * own `word/_rels/{part}.rels`, not the document's — that's why the walk is a
   * callback rather than pre-serialized content.
   */
  parts: {
    add(part: {
      kind: "header" | "footer";
      build: () => XmlNode;
    }): { relId: string };
  };

  /** Document-level settings toggles (settings.xml). */
  settings: {
    /** Emit `<w:evenAndOddHeaders/>` so even and odd pages use distinct chrome. */
    enableEvenAndOddHeaders(): void;
    /** Emit `<w:defaultTabStop>`: how far apart the default tab stops are, in px. */
    setDefaultTabStop(px: number): void;
  };

  /** Collaborative cross-plugin storage. */
  shared: {
    getOrInit<T>(key: string, init: () => T): T;
    get<T>(key: string): T | undefined;
  };
}

// ── Handlers ────────────────────────────────────────────────────────────────

export interface DocxNodeMeta {
  inline: boolean;
}

export type DocxNodeHandler = (
  node: PmNode,
  children: XmlNode[],
  ctx: DocxContext,
  meta: DocxNodeMeta,
) => XmlNode | XmlNode[];

/**
 * A mark that *wraps* the runs it covers instead of styling them.
 *
 * `DocxMarkHandler` contributes run properties — bold, colour, size — which is
 * all most marks need. A hyperlink is not one of them: OOXML expresses it as a
 * `<w:hyperlink>` element around the runs, carrying a relationship id, so no
 * amount of `<w:rPr>` can produce one.
 *
 * A wrapper receives every consecutive run the mark covers — differently
 * formatted text is several runs — and returns what stands in their place;
 * returning `runs` unchanged declines. One element per stretch is what Word
 * writes, and for a content control it matters: a field split across several
 * controls comes back as several pieces sharing one id, read as copies. Where
 * wrapping marks overlap, the one covering the longest stretch is outermost.
 */
export type DocxRunWrapper = (
  runs: readonly XmlNode[],
  mark: PmMark,
  ctx: DocxContext,
) => XmlNode | readonly XmlNode[];

export type DocxMarkHandler = (
  props: DocxRunProps,
  mark: PmMark,
  ctx: DocxContext,
) => DocxRunProps;

/**
 * The handler bundle contributed by extensions for DOCX export.
 * Format packages augment `FormatHandlers.docx` to point at this.
 */
export interface DocxHandlers {
  nodes?: Record<string, DocxNodeHandler>;
  marks?: Record<string, DocxMarkHandler>;
  /**
   * Marks that wrap their runs rather than styling them — see `DocxRunWrapper`.
   * A mark may contribute both: a hyperlink wraps the run *and* gives it the
   * Hyperlink character style.
   */
  markWrappers?: Record<string, DocxRunWrapper>;
  onBeforeExport?(ctx: DocxContext): void | Promise<void>;
  onBuildTreeComplete?(ctx: DocxContext): void | Promise<void>;
  onFinalize?(ctx: DocxContext): DocxPackage | Promise<DocxPackage>;
}

// ── Part roots ───────────────────────────────────────────────────────────────

/**
 * The namespaces every story part's root declares — the body's `<w:document>`,
 * a `<w:hdr>`, a `<w:ftr>` — so content written into any of them reads the
 * same. Word 2010's additions (a content-control checkbox) are marked
 * ignorable, as Word marks them, so an older Word reads past them.
 */
export const WORD_PART_NAMESPACES: Readonly<XmlAttrs> = {
  "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "xmlns:r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "xmlns:mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
  "xmlns:w14": "http://schemas.microsoft.com/office/word/2010/wordml",
  "mc:Ignorable": "w14",
};

// ── Unit conversion (px ↔ OOXML units) ──────────────────────────────────────

/** 1 inch @ 96 DPI = 96 px = 1440 twips → 15 twips per px. */
export const TWIPS_PER_PX = 15;
/** 1 inch = 914400 EMU; 1 px @ 96 DPI = 9525 EMU. */
export const EMU_PER_PX = 9525;

export function pxToTwips(px: number): number {
  return Math.round(px * TWIPS_PER_PX);
}

export function pxToEmu(px: number): number {
  return Math.round(px * EMU_PER_PX);
}

export function twipsToPx(twips: number): number {
  return twips / TWIPS_PER_PX;
}

export function emuToPx(emu: number): number {
  return emu / EMU_PER_PX;
}

// ────────────────────────────────────────────────────────────────────────────
// Import side
// ────────────────────────────────────────────────────────────────────────────
//
// Mirror of the export contract for the reverse direction. The intermediate
// model (`DocxBlock` / `DocxInline` / `DocxMark`) is the normalized DOCX
// intent that sits between OOXML parsing (Stage 1, owned by `@scrivr/docx`)
// and ProseMirror JSON (Stage 2, dispatched via `addImports().docx`).
//
// Lives in core so every extension can author its parse handler against
// the same types its serializer uses. Same single-source-of-truth pattern.

// ── Intermediate model ─────────────────────────────────────────────────────

/**
 * A normalized OOXML mark. `kind` is the raw element local name with the
 * namespace prefix stripped (`<w:b/>` → `"b"`, `<w:color w:val="ff0000"/>` →
 * `"color"` with `attrs.val = "ff0000"`). Each mark extension claims its
 * `kind` and produces a `PmMarkJson` in Stage 2.
 */
export interface DocxMark {
  kind: string;
  attrs?: Record<string, unknown>;
  /**
   * The run said this formatting is off — `<w:b w:val="false"/>`, or
   * `<w:u w:val="none"/>`. That is a statement, not silence: a style can
   * supply the same formatting, and only a mark that outranks it can turn it
   * back off. Dropping it at the parser instead makes the style win.
   *
   * Resolved away before editor marks are created; no `PmMark` is made for one.
   */
  off?: true;
}

/**
 * Image inline parsed from `<w:drawing>` inside a run. `relId` references
 * `word/_rels/document.xml.rels` — Stage 2 resolves it to a materialized
 * `src` via `ctx.media.resolveImage`. Dimensions are in pixels (Stage 1
 * converts EMU → px). `wrapMode` mirrors the export side's five-mode
 * vocabulary so the round-trip is exact.
 */
export interface DocxImageInline {
  type: "image";
  /** OPC relationship ID — resolves to a media part via ctx.media. */
  relId?: string;
  /** Already-materialized src (data URL or object URL). */
  src?: string;
  /** Pixel dimensions converted from EMU. */
  width?: number;
  height?: number;
  /** `"inline" | "square" | "top-bottom" | "behind" | "front"`. */
  wrapMode?: "inline" | "square" | "top-bottom" | "behind" | "front";
  /** Anchor horizontal alignment for floating images. */
  xAlign?: "left" | "center" | "right" | "custom";
  /** Literal X position (px, content-area-relative) when xAlign === "custom". */
  x?: number;
  /** Vertical offset from anchor (px). */
  yOffset?: number;
  /** Wrap distance (px) from `distT/distR/distB/distL`: one number when every side is the same. */
  margin?: number | WrapDistance;
  /**
   * OOXML `relativeFrom` on `wp:positionH` — `"margin" | "page" | "column"
   * | "character" | "leftMargin" | …`. Preserved verbatim so Stage 2
   * handlers (or future fidelity work) can choose how to map; current
   * Image extension treats anything non-column as a soft hint and falls
   * back to the column-relative offset.
   */
  xRelativeFrom?: string;
  /** OOXML `relativeFrom` on `wp:positionV` — `"paragraph"` is typical. */
  yRelativeFrom?: string;
  /** Marks applied to the run wrapping this drawing (rare). */
  marks: DocxMark[];
}

/**
 * A Word field, from a `w:fldSimple` or the complex form, the runs from a
 * `w:fldChar` begin to its end. An inline handler on `field` builds it into a
 * node; the HeaderFooter extension builds PAGE, NUMPAGES and DATE. A field
 * nothing builds shows its `result`.
 */
/** A field instruction's words: a switch, a quoted argument without its quotes (one left open runs to the end), or a bare word. */
export function fieldArguments(instr: string): string[] {
  return [...instr.matchAll(/(\\[a-zA-Z*#@!])|"([^"]*)"?|([^\s"]+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
}

/** A field's keyword, upper-cased: PAGE, REF, HYPERLINK. */
export function fieldKeyword(instr: string): string {
  return fieldArguments(instr)[0]?.toUpperCase() ?? "";
}

export interface DocxFieldInline {
  type: "field";
  /** Its instruction, `w:instr` or its `w:instrText` runs joined, surrounding spaces kept. */
  instr: string;
  marks: DocxMark[];
  /** What Word last showed for it, which stands in for a field nothing builds. */
  result?: DocxInline[];
}

/** One `w:listItem`: what is stored (`w:value`) and what is shown (`w:displayText`). */
export interface DocxSdtListItem {
  value: string;
  displayText: string;
}

/**
 * An inline content control (`<w:sdt>` inside a paragraph). Several owners
 * store things in one, each recognising its own by `tag`. An `inlines.sdt`
 * handler may claim it whole; otherwise its content is imported with an `sdt`
 * mark (`attrs: { tag, placeholder }`) a `marks.sdt` handler can claim. A
 * prompt no handler claims is left out — it is Word's text, not the document's.
 */
export interface DocxSdtInline {
  type: "sdt";
  /** `w:tag/@w:val` — who the control belongs to. */
  tag: string | null;
  /** `w:showingPlcHdr` — the content is placeholder text, not a value. */
  placeholder: boolean;
  /** A dropdown or combo box's choices, in order. */
  listItems: DocxSdtListItem[];
  /** The id of a Word signature line inside the control, the GUID a Word signature names as its `SetupID`. */
  signatureLineId: string | null;
  content: DocxInline[];
  marks: DocxMark[];
}

export type DocxInline =
  | { type: "text"; text: string; marks: DocxMark[] }
  | { type: "hardBreak"; marks: DocxMark[] }
  | DocxImageInline
  | DocxFieldInline
  | DocxSdtInline;

/** `<w:spacing>`'s attributes for the space and line that are set: twips, and an auto line in 240ths of a single one. */
export function docxSpacingAttrs(spacing: { before?: number | null; after?: number | null; line?: LineSpacing | null }): Record<string, string> {
  const { before, after, line } = spacing;
  return {
    ...(before != null ? { "w:before": String(pxToTwips(before)) } : {}),
    ...(after != null ? { "w:after": String(pxToTwips(after)) } : {}),
    ...(line ? { "w:line": String(line.rule === "auto" ? Math.round(line.value * 240) : pxToTwips(line.value)), "w:lineRule": line.rule } : {}),
  };
}

/** The paragraph style every exported document defines as its default: a paragraph naming none is in it. */
export const DOCX_DEFAULT_PARAGRAPH_STYLE = "Normal";

/** ECMA-376 caps `w:tag/@w:val` (ST_String) at 255 characters. */
export const DOCX_TAG_MAX_LENGTH = 255;

export interface DocxParagraphAttrs {
  /** Paragraph style ID (`Heading1`, `Normal`, …) — resolved from `styles.xml`. */
  styleId?: string;
  /** Its own spacing as parsed, then Word's resolved spacing once the importer has layered it. */
  spacing?: DocxSpacing;
  /**
   * Its paragraph mark's run properties (`<w:pPr><w:rPr>`), with its style's
   * folded in by the importer: the font a blank line is as tall as.
   */
  mark?: readonly DocxMark[];
  /** From `<w:pPr><w:jc w:val="…"/>`. */
  align?: "left" | "center" | "right" | "justify";
  /**
   * From `<w:pPr><w:numPr>` — paragraph belongs to a list. Either half may be
   * absent, as in Word: the paragraph style supplies it. `numId` 0 is Word's
   * "no numbering": the paragraph turns off what its style would number it as.
   */
  numbering?: { numId?: number; ilvl?: number };
  /** Word's `<w:pageBreakBefore/>` hint. */
  pageBreakBefore?: boolean;
  /** Its paragraph mark is hidden (`<w:pPr><w:rPr><w:vanish/>`). */
  hiddenMark?: boolean;
  /**
   * Its indents, as Word resolves them from `docDefaults`, its style, its
   * numbering level and its own `<w:ind>`, each length on its own. A numbered
   * paragraph keeps only what sits above its level: the rest is the level's,
   * which its list carries.
   */
  indent?: DocxIndent;
}

/**
 * A paragraph's spacing in px, as `<w:spacing>` and `<w:contextualSpacing>`
 * set it. Each is absent where nothing sets it; the importer settles HTML
 * autospacing and fills in the rest from the document's defaults, the table's
 * style and the paragraph's style.
 */
export interface DocxSpacing {
  before?: number;
  after?: number;
  /** Word's HTML autospacing above or below, in place of `before` / `after`. */
  beforeAutospacing?: boolean;
  afterAutospacing?: boolean;
  line?: LineSpacing;
  contextual?: boolean;
  /** The style `contextual` compares; absent for the document's default style, which Scrivr's own paragraphs are in. */
  style?: string;
}

/** A paragraph's indents in px: `firstLine` is from `left`, and negative hangs. Each is absent where nothing sets it. */
export interface DocxIndent {
  left?: number;
  right?: number;
  firstLine?: number;
}

/**
 * A reconstructed list item. Produced by the importer's list reconstruction
 * pass — DOCX lists are flat paragraphs with `numPr` metadata; the
 * reconstruction groups them by `numId` and nests by `ilvl`. Each item's
 * content is a `DocxBlock[]` because list items can contain a paragraph
 * plus nested lists.
 */
export interface DocxListItem {
  content: DocxBlock[];
  /** Levels deeper than its list, where Word's levels skip one. */
  levelOffset?: number;
  /** Where its paragraph's own indent puts its text and hangs its marker, in px, in place of its level's. */
  ownIndent?: ItemIndent;
}

/** One reconstructed `<w:tc>`. Cell content is `DocxBlock[]` (cells hold block content). */
export interface DocxTableCell {
  /** `<w:tcPr><w:gridSpan w:val>` — columns this cell spans. */
  gridSpan: number;
  /** `<w:tcPr><w:vMerge>` — "restart" / "continue", else "none". */
  vMerge: "none" | "restart" | "continue";
  /** `<w:tcPr><w:shd w:fill>` as a `#rrggbb`, or null. */
  background: string | null;
  /** True when the source cell was a `tableHeader` (round-trips via the row's header flag). */
  isHeader: boolean;
  content: DocxBlock[];
}

/** One reconstructed `<w:tr>`. */
export interface DocxTableRow {
  /** `<w:trPr><w:tblHeader/>` — repeat this row as a header on page breaks. */
  repeatHeader: boolean;
  cells: DocxTableCell[];
}

export type DocxBlock =
  | { type: "paragraph"; attrs: DocxParagraphAttrs; content: DocxInline[] }
  | { type: "horizontalRule" }
  | { type: "pageBreak" }
  | {
      type: "list";
      listType: "bullet" | "ordered";
      items: DocxListItem[];
      /** The number an ordered list starts at, when not 1. */
      start?: number;
      /** Word's nesting level for the list (`w:ilvl`), 0 at the top. */
      level?: number;
      /** Word's numbering format at that level (`w:numFmt`): `decimal`, `upperRoman`, `bullet`, … */
      format?: string;
      /** The list's numbering, as its `w:abstractNum` defines it: how an ordered list's numbers look, and where any list puts each level. */
      numbering?: ListNumbering;
      /** The sequence its items count in: one per `w:abstractNum`. */
      sequence?: string;
      /** The sequence level of the list's own items. */
      numberingLevel?: number;
      /** Where the list's first item restarts its sequence, by level (`w:startOverride`). */
      restartAt?: (number | null)[];
    }
  | {
      type: "table";
      grid: number[];
      rows: DocxTableRow[];
      /** `<w:tblPr><w:tblStyle>`: its style, whose paragraph properties its cells' paragraphs start from. */
      styleId?: string;
    }
  | { type: "sdt"; tag: string | null; content: DocxBlock[] };

export interface DocxImportModel {
  blocks: DocxBlock[];
}

// ── Import options + context ───────────────────────────────────────────────

export type DocxMediaSink = "data-url" | "object-url" | "drop";

export interface DocxImportResolvedOptions extends DocxResolvedOptions {
  media: DocxMediaSink;
}

/**
 * Import context — readers (inverse of `DocxContext` registry writers).
 * Resolves cross-part references so handlers don't have to touch the OPC.
 * Handlers construct ProseMirror nodes against `ctx.schema`; MVP exposes
 * diagnostics + shared storage. Styles/numbering/relationships/media
 * readers fill in as the corresponding milestones land.
 */
export interface DocxImportContext {
  readonly options: DocxImportResolvedOptions;
  /** The editor's schema — handlers construct `Node` / `Mark` against this. */
  readonly schema: Schema;
  diagnostics: {
    warn(d: Omit<DocxDiagnostic, "level">): void;
    error(d: Omit<DocxDiagnostic, "level">): void;
    list(): DocxDiagnostic[];
  };
  /** What this import kept, dropped and changed — see `DocxReporter`. */
  report: DocxReporter;
  /**
   * Materialize binary parts (images) per `options.media`. Split from
   * `rels` because images run through MIME-sniff + base64 / object-URL
   * conversion, whereas non-binary rels are just lookups.
   */
  media: {
    /** Return the materialized `src` for an image relId, or `undefined`. */
    resolveImage(relId: string): string | undefined;
  };
  /**
   * What `word/styles.xml` says, resolved.
   *
   * Word records most formatting once in a style and says nothing on the runs
   * that use it, so a reader that only looks at `<w:rPr>` loses whatever the
   * author set through a style — usually including the document's own default
   * typeface. `runMarks` folds in `docDefaults` and the whole `basedOn`
   * ancestry; direct run properties layer over its result.
   *
   * `raw` is for properties no generic reader can interpret. A table style's
   * `<w:tblStylePr w:type="band1Horz">` means nothing without knowing which
   * rows band, so the extension that owns the node reads it here — the same
   * division as `walkBlocks`, where the container delegates its children to
   * whoever owns them.
   */
  styles: {
    runMarks(styleId: string | undefined): readonly DocxMark[];
    raw(styleId: string): unknown;
    /** How the document spaces a paragraph that sets nothing: its default style's spacing, resolved. Null on a context the importer has not prepared. */
    paragraphDefaults: DocumentParagraphSpacing | null;
  };
  /**
   * Non-binary OPC relationship lookups (hyperlinks, future external
   * refs). Mirrors the export-side `ctx.rels` shape with `resolve*` in
   * place of `add*`.
   */
  rels: {
    /** Hyperlink target URL (or in-document anchor name). */
    resolveHyperlink(relId: string): string | undefined;
  };
  /**
   * Header/footer references from the body `<w:sectPr>`. The inverse of the
   * export-side `parts.add` — a contribution reads these, then calls
   * `walkPart` on each `relId` to reconstruct the part's content.
   */
  section: {
    headers: readonly DocxSectionRef[];
    footers: readonly DocxSectionRef[];
    /**
     * `<w:titlePg/>` present in the body sectPr — the flag that actually
     * activates the first-page slot. A `first` reference without it is
     * inactive; read this, not the mere presence of the reference.
     */
    titlePg: boolean;
    /** `<w:evenAndOddHeaders/>` in settings.xml — activates even-page slots. */
    evenAndOdd: boolean;
    /** The body section's page, from `<w:pgSz>`, `<w:pgMar>` and `<w:pgNumType>`. Null on a context the importer has not prepared. */
    page: DocxSectionPage | null;
  };
  settings: {
    /** `<w:defaultTabStop>` in px, or null where the document leaves Word's own. */
    defaultTabStop: number | null;
  };
  /**
   * Resolve a header/footer relationship id to its OPC part, parse it, and
   * walk its block content back through the same handlers as the body —
   * the inverse of the export-side `ctx.walkContent`. Returns a `doc` node
   * whose content is the part's blocks, or `null` if the part is missing or
   * empty. OOXML stays inside the docx package; contributions see only the
   * resulting `Node`.
   */
  walkPart(relId: string): PmNode | null;
  /**
   * Transform nested blocks through the same handlers as the body. A
   * contribution that owns a container — a table owning its cells — reads its
   * children with this, so each child is still read by whichever extension
   * owns it rather than by the container's own idea of what a paragraph is.
   *
   * Available from `onBeforeImport` onwards, like `walkPart`.
   */
  walkBlocks(blocks: readonly DocxBlock[]): PmNode[];
  shared: {
    getOrInit<T>(key: string, init: () => T): T;
    get<T>(key: string): T | undefined;
  };
}

/** A section's page as Word sets it, in px, with its bands' distances; what the section leaves out is Word's default. */
export interface DocxSectionPage extends PageSettings {
  /** `w:header`: from the top edge to the header. */
  header: number;
  /** `w:footer`: from the bottom edge to the footer. */
  footer: number;
}

/** A header/footer reference from `<w:sectPr>`. */
export interface DocxSectionRef {
  /** `w:type` on the reference — which page slot it applies to. */
  type: "default" | "first" | "even";
  /** OPC relationship id resolving to the header/footer part. */
  relId: string;
}

// ── Import handlers ─────────────────────────────────────────────────────────
//
// Handlers return real `Node` / `Mark` instances constructed against
// `ctx.schema`. No invented JSON shape — alignment with ProseMirror is
// load-bearing here, since serializer + parser must agree on what a node
// looks like and any drift bites in both directions.

/**
 * Stage 2 transformer for an intermediate `DocxBlock`. Receives the block,
 * its already-transformed inline children, and the context. Returns the
 * final `Node` (or `null` to drop with a diagnostic).
 */
export type DocxBlockTransform = (
  block: DocxBlock,
  content: PmNode[],
  ctx: DocxImportContext,
) => PmNode | PmNode[] | null;

/**
 * Paragraph-style override — wins over the default `paragraph` block
 * transform when `block.attrs.styleId` matches the key. Heading extension
 * registers `paragraphStyles: { Heading1: ..., Heading2: ..., ... }`.
 */
export type DocxParagraphStyleTransform = (
  block: DocxBlock & { type: "paragraph" },
  content: PmNode[],
  ctx: DocxImportContext,
) => PmNode | null;

/**
 * Mark transformer — receives a normalized `DocxMark` (`kind` keyed on
 * the OOXML element local name) and returns a ProseMirror `Mark` or
 * `null` to drop.
 */
export type DocxMarkTransform = (
  mark: DocxMark,
  ctx: DocxImportContext,
) => PmMark | null;

/**
 * Inline transformer — claims a `DocxInline` kind (`image`, `hardBreak`,
 * future widgets). Receives the inline plus the marks merged in from the
 * surrounding run, returns the resulting ProseMirror `Node` (or `null`
 * to drop).
 */
export type DocxInlineTransform = (
  inline: DocxInline,
  marks: PmMark[],
  ctx: DocxImportContext,
) => PmNode | null;

/**
 * The handler bundle contributed by extensions for DOCX import. Format
 * packages augment `FormatImportHandlers.docx` to point at this.
 */
export interface DocxImports {
  /** Stage 2 block transform — dispatched by `DocxBlock.type`. */
  blocks?: Record<string, DocxBlockTransform>;
  /** Paragraph-style override — dispatched by `pStyle` value. */
  paragraphStyles?: Record<string, DocxParagraphStyleTransform>;
  /** Stage 2 mark transform — dispatched by `DocxMark.kind`. */
  marks?: Record<string, DocxMarkTransform>;
  /** Stage 2 inline transform — dispatched by `DocxInline.type`. */
  inlines?: Record<string, DocxInlineTransform>;

  /** Runs before Stage 1 parsing. Precompute lookup tables, etc. */
  onBeforeImport?(ctx: DocxImportContext): void | Promise<void>;
  /** Runs after Stage 2. Post-process the final doc (cross-refs, repair, …). */
  onImportComplete?(
    doc: PmNode,
    ctx: DocxImportContext,
  ): PmNode | Promise<PmNode>;
}
