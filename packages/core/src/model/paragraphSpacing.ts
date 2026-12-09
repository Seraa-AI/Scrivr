/** How a line's height is set, as Word's `w:lineRule`: a multiple of the font's single line, exactly a length, or at least one. */
export type LineSpacingRule = "auto" | "exact" | "atLeast";

/** A line's spacing: `value` is a multiple for `auto`, px for `exact` and `atLeast`. */
export interface LineSpacing {
  rule: LineSpacingRule;
  value: number;
}

/** A text block's own spacing. A null is left to its block style and the default line. */
export interface ParagraphSpacing {
  /** px above it. */
  before: number | null;
  /** px below it. */
  after: number | null;
  line: LineSpacing | null;
  /** It drops its own space against a neighbour of the same `style`. */
  contextual: boolean;
  /** The Word paragraph style it was imported with, which `contextual` compares. */
  style: string | null;
}

const RULES: ReadonlySet<string> = new Set<LineSpacingRule>(["auto", "exact", "atLeast"]);
const isLineSpacingRule = (value: unknown): value is LineSpacingRule => typeof value === "string" && RULES.has(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** A space in px, or null for anything that is not one. */
export const spaceOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

/** A line spacing, or null for anything that is not one. */
export function lineSpacingOf(value: unknown): LineSpacing | null {
  if (!isRecord(value)) return null;
  const { rule, value: amount } = value;
  if (!isLineSpacingRule(rule) || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return null;
  return { rule, value: amount };
}

/** Word's HTML autospacing above or below a paragraph, in px: 14pt, as Word lays it out. */
export const WORD_AUTOSPACING = (14 * 4) / 3;

/** The spacing attrs of a paragraph or heading, each read through `paragraphSpacing`. */
export const SPACING_ATTRS = {
  // Spacing in px and the line rule; null is the block style's and the default line.
  spaceBefore: { default: null },
  spaceAfter: { default: null },
  lineSpacing: { default: null },
  contextualSpacing: { default: false },
  // The Word paragraph style it came with, which contextualSpacing compares.
  paragraphStyle: { default: null },
} as const;

/** The spacing attrs as a block that sets none has them. */
export const NO_OWN_SPACING = Object.fromEntries(Object.entries(SPACING_ATTRS).map(([name, spec]) => [name, spec.default]));

/** How a document spaces a paragraph that sets nothing itself: Word's Normal paragraph. */
export interface DocumentParagraphSpacing {
  before: number;
  after: number;
  line: LineSpacing;
}

/** The document's default paragraph spacing, or null for one that has none: its paragraphs take Scrivr's block style. */
export function documentParagraphSpacing(doc: { readonly attrs: Readonly<Record<string, unknown>> }): DocumentParagraphSpacing | null {
  const value = doc.attrs["defaultParagraphSpacing"];
  if (!isRecord(value)) return null;
  const before = spaceOf(value["before"]);
  const after = spaceOf(value["after"]);
  const line = lineSpacingOf(value["line"]);
  return before === null || after === null || line === null ? null : { before, after, line };
}

/** The one reader of a text block's spacing attrs. */
export function paragraphSpacing(node: { readonly attrs: Readonly<Record<string, unknown>> }): ParagraphSpacing {
  const { spaceBefore, spaceAfter, lineSpacing, contextualSpacing, paragraphStyle } = node.attrs;
  return {
    before: spaceOf(spaceBefore),
    after: spaceOf(spaceAfter),
    line: lineSpacingOf(lineSpacing),
    contextual: contextualSpacing === true,
    style: typeof paragraphStyle === "string" ? paragraphStyle : null,
  };
}
