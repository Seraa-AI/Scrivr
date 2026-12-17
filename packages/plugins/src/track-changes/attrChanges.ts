import { textblockIndent } from "@scrivr/core";

/** Reviewer-facing names for the attributes a block, image or field change can touch. */
const ATTR_LABELS: Record<string, string> = {
  level: "Heading level",
  align: "Alignment",
  fontFamily: "Font",
  fontSize: "Font size",
  ownIndent: "Item indent",
  indentLeft: "Left indent",
  indentRight: "Right indent",
  textIndent: "First-line indent",
  order: "Start number",
  levelOffset: "List indent",
  wrapMode: "Text wrapping",
  xAlign: "Horizontal alignment",
  x: "Horizontal position",
  yOffset: "Vertical offset",
  floatOffset: "Offset",
  width: "Width",
  height: "Height",
  kind: "Field type",
  fill: "Filled by",
  role: "Signer",
  required: "Required",
  options: "Choices",
  checked: "Checked",
  prompt: "Prompt",
  hiddenMark: "Hidden paragraph mark",
};

const ALIGN_LABELS: Record<string, string> = { left: "Left", center: "Center", right: "Right", justify: "Justify" };

/** Bookkeeping, not something a reviewer changes. */
const UNREVIEWED = new Set(["nodeId", "dataTracked"]);

function valueLabel(key: string, value: unknown): string {
  if (key === "level") return value == null ? "Paragraph" : `Heading ${String(value)}`;
  if (key === "role") return value == null || value === "" ? "Unassigned" : String(value);
  if (key === "options" && Array.isArray(value) && value.length === 0) return "none";
  if (value == null) return "default";
  if (key === "align") return ALIGN_LABELS[String(value)] ?? String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map((item) => valueLabel("", item)).join(", ");
  // A choice reads as its label, what the signer is shown.
  if (typeof value === "object" && "label" in value && typeof value.label === "string") return value.label;
  if (typeof value === "object") {
    return Object.entries(value).map(([name, inner]) => `${name} ${valueLabel(name, inner)}`).join(", ");
  }
  return String(value);
}

/**
 * The attributes a reviewer would see changed: compared by content, so an
 * equal object written anew is unchanged, and a missing value is the same as
 * `null`. Ids and tracking records are bookkeeping and never listed.
 */
export function changedAttrKeys(oldAttrs: Record<string, unknown>, newAttrs: Record<string, unknown>): string[] {
  return attrChanges(oldAttrs, newAttrs).keys;
}

/** What `attrChanges` reads an edit to a node's attributes as. */
export interface AttrChanges {
  /** The attributes a reviewer would see changed. */
  keys: string[];
  /** Every attribute before the edit, a step `indent` folded into `indentLeft`. */
  before: Record<string, unknown>;
  /** Every attribute after the edit, folded the same way. */
  after: Record<string, unknown>;
}

/**
 * The attributes a reviewer would see changed, each with its value before and
 * after, as `changedAttrKeys` and `describeAttrChanges` read them: a saved
 * document's step `indent` is the left indent it draws at.
 */
export function attrChanges(oldAttrs: Record<string, unknown>, newAttrs: Record<string, unknown>): AttrChanges {
  const [before, after] = [withStepIndentFolded(oldAttrs), withStepIndentFolded(newAttrs)];
  return { keys: reviewedKeys(before, after), before, after };
}

/**
 * A text block's attributes with a saved document's step `indent` folded into
 * `indentLeft`, the length it draws at, so an edit that turns one into the
 * other reads as the one change the reviewer sees.
 */
function withStepIndentFolded(attrs: Record<string, unknown>): Record<string, unknown> {
  const { indent, ...rest } = attrs;
  if (typeof indent !== "number") return attrs;
  return { ...rest, indentLeft: textblockIndent({ attrs }).left };
}

function reviewedKeys(oldAttrs: Record<string, unknown>, newAttrs: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(oldAttrs), ...Object.keys(newAttrs)]);
  return [...keys].filter((key) =>
    !UNREVIEWED.has(key) &&
    !onlyOneTypeHasItEmpty(key, oldAttrs, newAttrs) &&
    JSON.stringify(oldAttrs[key] ?? null) !== JSON.stringify(newAttrs[key] ?? null));
}

/**
 * An attribute only one of the two node types has, left empty: a paragraph's
 * `hiddenMark: false` when it becomes a heading. The type change already says
 * what happened; dropping an empty value changes nothing a reviewer sees.
 */
function onlyOneTypeHasItEmpty(key: string, oldAttrs: Record<string, unknown>, newAttrs: Record<string, unknown>): boolean {
  if (key in oldAttrs && key in newAttrs) return false;
  const value = key in oldAttrs ? oldAttrs[key] : newAttrs[key];
  return value == null || value === false || value === 0 || value === "";
}

/**
 * What an attribute change does, as a reviewer reads it: each attribute whose
 * value differs, named, with its old and new value — "Heading level: Heading 1
 * → Heading 2 · Alignment: Left → Center", over `changedAttrKeys`. Empty when
 * nothing a reviewer changes differs.
 */
export function describeAttrChanges(oldAttrs: Record<string, unknown>, newAttrs: Record<string, unknown>): string {
  const { keys, before, after } = attrChanges(oldAttrs, newAttrs);
  return keys
    .map((key) => `${ATTR_LABELS[key] ?? key}: ${valueLabel(key, before[key])} → ${valueLabel(key, after[key])}`)
    .join(" · ");
}
