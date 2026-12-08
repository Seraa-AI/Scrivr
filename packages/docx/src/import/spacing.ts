import { twipsToPx, WORD_AUTOSPACING, type DocumentParagraphSpacing, type DocxBlock, type DocxImportModel, type DocxSpacing, type LineSpacing } from "@scrivr/core";
import { attr, findChild, type OoxmlElement } from "./xml";
import { isOoxmlOn } from "./parser";
import type { DocxStyleSheet } from "./styles";


/** A line, in `w:beforeLines` / `w:afterLines`: 12pt whatever the font, in px. */
const SPACING_LINE = 16;

/** Hundredths of a line in an attribute, as px, or undefined. */
function linesAttr(el: OoxmlElement, name: string): number | undefined {
  const raw = attr(el, name);
  const value = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(value) && value >= 0 ? (value / 100) * SPACING_LINE : undefined;
}

/** A whole number of twips of 0 or more in an attribute, as px, or undefined. */
function spaceAttr(el: OoxmlElement, name: string): number | undefined {
  const raw = attr(el, name);
  const value = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(value) && value >= 0 ? twipsToPx(value) : undefined;
}

function onOffAttr(el: OoxmlElement, name: string): boolean | undefined {
  const raw = attr(el, name);
  return raw === undefined ? undefined : isOoxmlOn(raw);
}

/** `w:line` by its `w:lineRule`: 240ths of a single line for `auto`, the default, twips otherwise. */
function lineOf(el: OoxmlElement): LineSpacing | undefined {
  const value = Number(attr(el, "w:line"));
  if (!Number.isInteger(value) || value <= 0) return undefined;
  const rule = attr(el, "w:lineRule");
  if (rule === "exact" || rule === "atLeast") return { rule, value: twipsToPx(value) };
  return { rule: "auto", value: value / 240 };
}

/** The spacing a `<w:pPr>` sets, each attribute absent where it sets none. */
export function readSpacing(pPr: OoxmlElement | undefined): DocxSpacing {
  const spacing = pPr && findChild(pPr, "w:spacing");
  const contextual = pPr && findChild(pPr, "w:contextualSpacing");
  const out: DocxSpacing = {};
  if (spacing) {
    // A space in lines wins over the same element's twips.
    const before = linesAttr(spacing, "w:beforeLines") ?? spaceAttr(spacing, "w:before");
    const after = linesAttr(spacing, "w:afterLines") ?? spaceAttr(spacing, "w:after");
    const beforeAutospacing = onOffAttr(spacing, "w:beforeAutospacing");
    const afterAutospacing = onOffAttr(spacing, "w:afterAutospacing");
    const line = lineOf(spacing);
    if (before !== undefined) out.before = before;
    if (after !== undefined) out.after = after;
    if (beforeAutospacing !== undefined) out.beforeAutospacing = beforeAutospacing;
    if (afterAutospacing !== undefined) out.afterAutospacing = afterAutospacing;
    if (line) out.line = line;
  }
  if (contextual) out.contextual = isOoxmlOn(attr(contextual, "w:val"));
  return out;
}

/** Spacing layered lowest first: each attribute is the highest layer's that sets it. */
export function layerSpacing(...layers: DocxSpacing[]): DocxSpacing {
  return layers.reduce<DocxSpacing>((under, over) => ({ ...under, ...over }), {});
}

export interface SpacingSources {
  styles: DocxStyleSheet;
}

/**
 * Where a block sits: in a table, whose style its paragraphs start from, and
 * at a cell's top or bottom, where Word drops autospacing.
 */
export interface SpacingPlace {
  tableStyle?: string;
  top: boolean;
  bottom: boolean;
}

export const IN_THE_BODY: SpacingPlace = { top: false, bottom: false };

/** Where a table's cells are: in its style, or the document's default table style for one naming none, or one it lacks. */
export function cellsOf(styleId: string | undefined, styles: DocxStyleSheet): SpacingPlace {
  const tableStyle = styleId !== undefined && styles.raw(styleId) ? styleId : styles.defaultTableStyle;
  return { ...(tableStyle !== undefined ? { tableStyle } : {}), top: true, bottom: true };
}

/**
 * Every paragraph spaced as Word spaces it: its spacing resolved through the
 * document's defaults, its table's style, its style's `basedOn` chain and its own, with every
 * attribute set, so a paragraph lays out as Word's rather than by Scrivr's
 * block styles.
 */
export function resolveSpacing(model: DocxImportModel, sources: SpacingSources): DocxImportModel {
  return { ...model, blocks: spacedIn(model.blocks, sources, IN_THE_BODY) };
}

function spacedIn(blocks: DocxBlock[], sources: SpacingSources, within: SpacingPlace): DocxBlock[] {
  return blocks.map((block, i) => {
    const place = { ...within, top: within.top && i === 0, bottom: within.bottom && i === blocks.length - 1 };
    if (block.type === "paragraph") return { ...block, attrs: { ...block.attrs, spacing: resolveParagraphSpacing(block.attrs, sources, place) } };
    if (block.type === "table") {
      const cell = cellsOf(block.styleId, sources.styles);
      const rows = block.rows.map((row) => ({
        ...row,
        cells: row.cells.map((c) => ({ ...c, content: spacedIn(c.content, sources, cell) })),
      }));
      return { ...block, rows };
    }
    if (block.type === "sdt") return { ...block, content: spacedIn(block.content, sources, place) };
    return block;
  });
}

/** A paragraph's spacing as Word spaces it: every attribute set, and the style it compares when not the default. */
type ResolvedSpacing = Required<Pick<DocxSpacing, "before" | "after" | "line" | "contextual">> & Pick<DocxSpacing, "style">;

/**
 * One paragraph's spacing as Word spaces it, every attribute set, from the
 * document's defaults, its table's style, its own style and its own `<w:spacing>`.
 */
export function resolveParagraphSpacing(
  attrs: { styleId?: string; spacing?: DocxSpacing },
  { styles }: SpacingSources,
  place: SpacingPlace,
): ResolvedSpacing {
  // A paragraph naming no style, or one the document lacks, has the default.
  const named = attrs.styleId;
  const style = named !== undefined && styles.raw(named) ? named : styles.defaultParagraphStyle;
  const spacing = layerSpacing(styles.paragraphSpacing(style, place.tableStyle), attrs.spacing ?? {});
  const autospaced = (on: boolean | undefined, atCellEdge: boolean, space: number | undefined) =>
    on ? (atCellEdge ? 0 : WORD_AUTOSPACING) : space ?? 0;
  return {
    before: autospaced(spacing.beforeAutospacing, place.top, spacing.before),
    after: autospaced(spacing.afterAutospacing, place.bottom, spacing.after),
    // Word's own default, where nothing sets one, is a single line.
    line: spacing.line ?? { rule: "auto", value: 1 },
    contextual: spacing.contextual === true,
    // The document's default style is the one Scrivr's own paragraphs are in.
    ...(style !== undefined && style !== styles.defaultParagraphStyle ? { style } : {}),
  };
}

/** How the document spaces a paragraph that sets nothing: one in its default style, in the body. */
export function paragraphDefaultsOf(styles: DocxStyleSheet): DocumentParagraphSpacing {
  const { before, after, line } = resolveParagraphSpacing({}, { styles }, IN_THE_BODY);
  return { before, after, line };
}
