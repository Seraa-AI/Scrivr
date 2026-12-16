import type { Node } from "prosemirror-model";
import { substituteFamily, substituteSize } from "./StyleResolver";
import { documentParagraphSpacing, paragraphSpacing, type LineSpacing } from "../model/paragraphSpacing";

/**
 * FontConfig — maps block node types to their base font and spacing.
 *
 * Flat map keyed by node type name. For nodes with a `level` attribute,
 * styles are keyed as `{nodeType}_{level}`.
 * getBlockStyle() handles the compound key lookup automatically.
 *
 * Extensions contribute their own block styles via addBlockStyles().
 * PageLayout reads spaceBefore/spaceAfter for margin collapsing.
 * StyleResolver reads font as the base for mark resolution.
 */

export interface BlockStyle {
  /** Base CSS font string — StyleResolver applies marks on top of this */
  font: string;
  /** Space above the block in px — PageLayout collapses adjacent margins */
  spaceBefore: number;
  /** Space below the block in px */
  spaceAfter: number;
  /** Text alignment */
  align: "left" | "center" | "right" | "justify";
  /** The line rule of a block that sets none; without one, Scrivr's own line. */
  lineSpacing?: LineSpacing;
}

/** Whether two styles lay a block out the same: every field, or a measurement outlives its style. */
export function sameBlockStyle(a: BlockStyle, b: BlockStyle): boolean {
  return a.font === b.font
    && a.spaceBefore === b.spaceBefore
    && a.spaceAfter === b.spaceAfter
    && a.align === b.align
    && a.lineSpacing?.rule === b.lineSpacing?.rule
    && a.lineSpacing?.value === b.lineSpacing?.value;
}

/** Flat map from node type key to BlockStyle. */
export type FontConfig = Record<string, BlockStyle>;

/**
 * Document-level font family fallback.
 * Applied by runPipeline when PageConfig.fontFamily is not set.
 * Extensions and defaultFontConfig intentionally omit the family — it is
 * always injected at pipeline time so there is a single place to change it.
 */
export const DEFAULT_FONT_FAMILY = "Arial, sans-serif";

/**
 * Default font config.
 * Font strings contain only size/weight/style — NO family.
 * The family is injected at layout time via applyPageFont(config, pageConfig.fontFamily ?? DEFAULT_FONT_FAMILY).
 * Every other block's style comes from its extension (`addBlockStyles`).
 */
export const defaultFontConfig: FontConfig = {
  paragraph: { font: "14px", spaceBefore: 0, spaceAfter: 10, align: "left" },
};

/**
 * Resolves the BlockStyle for a ProseMirror node type.
 *
 * Lookup order:
 *   1. Compound key — "{nodeTypeName}_{level}" (for headed block types)
 *   2. Base name    — "{nodeTypeName}"
 *   3. Paragraph fallback
 */
export function getBlockStyle(
  config: FontConfig,
  nodeTypeName: string,
  level?: number,
): BlockStyle {
  if (level != null) {
    const keyed = config[`${nodeTypeName}_${level}`];
    if (keyed) return keyed;
  }
  return (
    config[nodeTypeName] ??
    config["paragraph"] ?? {
      font: "14px",
      spaceBefore: 0,
      spaceAfter: 10,
      align: "left" as const,
    }
  );
}

/**
 * A block's style: keyed by its `level` attr when it has one. A level stored
 * as text ("2", from JSON) reads as the number it spells.
 */
export function blockStyleOf(node: Node, config: FontConfig): BlockStyle {
  const raw = node.attrs["level"];
  const level = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  return withOwnSpacing(getBlockStyle(config, node.type.name, typeof level === "number" && Number.isFinite(level) ? level : undefined), node);
}

/** A style with the space the block sets itself above and below in place of the style's. */
export function withOwnSpacing(style: BlockStyle, node: Node): BlockStyle {
  const { before, after } = paragraphSpacing(node);
  if (before === null && after === null) return style;
  return { ...style, spaceBefore: before ?? style.spaceBefore, spaceAfter: after ?? style.spaceAfter };
}

/**
 * The font a block's unmarked text is drawn in: its style's, with the block's
 * own `fontFamily` and `fontSize` in place of the style's where it sets them.
 */
export function blockFontOf(node: Node, config: FontConfig): string {
  const style = blockStyleOf(node, config);
  const family = node.attrs["fontFamily"];
  const size = node.attrs["fontSize"];
  const sized = typeof size === "number" && size > 0 ? substituteSize(style.font, size) : style.font;
  return typeof family === "string" && family.length > 0 ? substituteFamily(sized, family) : sized;
}

/**
 * The config with the paragraph style spaced as the document's own default
 * paragraph — an imported document's Normal — so a paragraph it gains later
 * sits among the rest as Word would set it.
 */
export function applyDocumentSpacing(config: FontConfig, doc: Node): FontConfig {
  const spacing = documentParagraphSpacing(doc);
  const paragraph = config["paragraph"];
  if (!spacing || !paragraph) return config;
  return { ...config, paragraph: { ...paragraph, spaceBefore: spacing.before, spaceAfter: spacing.after, lineSpacing: spacing.line } };
}

/**
 * Returns a new FontConfig with the font family in every block style replaced
 * by `fontFamily`. Sizes, weights, and spacing are unchanged.
 *
 * Used by layoutDocument to apply the document-level font from PageConfig.
 */
export function applyPageFont(
  config: FontConfig,
  fontFamily: string,
): FontConfig {
  const result: FontConfig = {};
  for (const [key, style] of Object.entries(config)) {
    result[key] = { ...style, font: substituteFamily(style.font, fontFamily) };
  }
  return result;
}
