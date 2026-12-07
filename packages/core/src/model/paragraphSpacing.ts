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

const spaceOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

function lineSpacingOf(value: unknown): LineSpacing | null {
  if (!isRecord(value)) return null;
  const { rule, value: amount } = value;
  if (!isLineSpacingRule(rule) || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return null;
  return { rule, value: amount };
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
