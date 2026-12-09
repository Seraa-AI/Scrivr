/**
 * Read `word/numbering.xml`: each `numId`'s list type, its numbering (every
 * level's format, text, start, restart, legal and indent) and the
 * `abstractNum` it counts with, which is its sequence.
 *
 * Word's numbering model:
 *   <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
 *   <w:abstractNum w:abstractNumId="1">
 *     <w:lvl w:ilvl="0"><w:numFmt w:val="bullet|decimal"/></w:lvl>
 *     ...
 *   </w:abstractNum>
 *
 * A level whose format (`w:numFmt`) counts — every number format, and
 * `none`, which counts and draws nothing — makes an ordered list; anything
 * else a bullet list. A format the editor has no drawing for is drawn in
 * decimal and kept as the level's `source`, so the list's extension can say
 * so and export writes it back.
 */

import { isNumberFormat, twipsToPx, type ListLevelNumbering, type ListNumbering } from "@scrivr/core";
import { isOoxmlOn } from "./parser";
import { parsePart, findChild, findChildren, attr, type OoxmlElement, type ReadTracker } from "./xml";

export type ListType = "bullet" | "ordered";

/** How a `w:num` numbers its paragraphs. */
export interface NumDefinition {
  /** Its `w:abstractNum`: every num on one abstractNum counts as one sequence. */
  abstractNumId: string;
  numbering: ListNumbering;
  /** Where its `lvlOverride`s restart the count at its first paragraph, by level, as a list holds it; null for none. */
  restartAt: (number | null)[] | null;
}

export interface NumberingResolver {
  /** Word's numbering format at a level (`w:numFmt`), or undefined where the numbering does not define the level. */
  format(numId: number, ilvl: number): string | undefined;
  /** The list type at a level, or `"bullet"` as a safe default. */
  resolve(numId: number, ilvl: number): ListType;
  /** Whether `numbering.xml` defines `numId`; Word numbers nothing by one it does not. */
  defines(numId: number): boolean;
  /** The level whose `w:pStyle` names `styleId` — how Word ties a heading style to a level. */
  levelOfStyle(numId: number, styleId: string): number | undefined;
  /** How `numId` numbers its paragraphs, or undefined when the document does not define it. */
  definition(numId: number): NumDefinition | undefined;
}

const NONE: NumberingResolver = {
  defines: () => false,
  format: () => undefined,
  levelOfStyle: () => undefined,
  resolve: () => "bullet",
  definition: () => undefined,
};

/** Word numbers nine levels, 0–8. */
const LEVEL_COUNT = 9;


/**
 * One `w:lvl` as Scrivr numbers it. A missing `w:start` is 0, as Word reads
 * it. A format Scrivr has no drawing for is drawn in decimal and kept as
 * `source`; `none` draws nothing, as in Word.
 */
function readLevel(lvl: OoxmlElement): ListLevelNumbering {
  const numFmt = findChild(lvl, "w:numFmt");
  // A level that names no format is decimal (ECMA-376 §17.9.17).
  const wordFormat = (numFmt && attr(numFmt, "w:val")) || "decimal";
  const lvlText = findChild(lvl, "w:lvlText");
  const wordText = (lvlText && attr(lvlText, "w:val")) ?? "";
  const restart = intAttr(findChild(lvl, "w:lvlRestart"), "w:val");
  const pPr = findChild(lvl, "w:pPr");
  const ind = pPr && findChild(pPr, "w:ind");
  const isLgl = findChild(lvl, "w:isLgl");
  const left = intAttr(ind, "w:left") ?? intAttr(ind, "w:start");
  const hanging = intAttr(ind, "w:hanging");
  const format = isNumberFormat(wordFormat) ? wordFormat : "decimal";
  const text = wordFormat === "none" ? "" : wordText;
  const rPr = findChild(lvl, "w:rPr");
  const rFonts = rPr && findChild(rPr, "w:rFonts");
  const font = rFonts && (attr(rFonts, "w:ascii") ?? attr(rFonts, "w:hAnsi"));
  return {
    format,
    text,
    legal: isLgl !== undefined && isOoxmlOn(attr(isLgl, "w:val")),
    start: Math.max(intAttr(findChild(lvl, "w:start"), "w:val") ?? 0, 0),
    ...(restart !== undefined && restart >= 0 ? { restart } : {}),
    ...(left !== undefined ? { indent: { left: twipsToPx(left), hanging: twipsToPx(hanging ?? 0) } } : {}),
    ...(format !== wordFormat || text !== wordText
      ? { source: { format: wordFormat, text: wordText, ...(font ? { font } : {}) } }
      : {}),
  };
}

/** A whole number in an attribute, or undefined. */
function intAttr(el: OoxmlElement | undefined, name: string): number | undefined {
  const raw = el && attr(el, name);
  const value = raw === undefined || raw === null ? NaN : Number(raw);
  return Number.isInteger(value) ? value : undefined;
}

export function readNumberingMap(xml: string | undefined, tracker?: ReadTracker): NumberingResolver {
  if (!xml) return NONE;
  const root = parsePart(xml, "word/numbering.xml", tracker);
  if (!root || root.name !== "w:numbering") return NONE;

  // abstractNumId → its levels, as Scrivr numbers them
  const abstractLevels = new Map<string, (ListLevelNumbering | null)[]>();
  for (const aNum of findChildren(root, "w:abstractNum")) {
    const id = attr(aNum, "w:abstractNumId");
    if (!id) continue;
    const levels: (ListLevelNumbering | null)[] = Array.from({ length: LEVEL_COUNT }, () => null);
    for (const lvl of findChildren(aNum, "w:lvl")) {
      const ilvl = intAttr(lvl, "w:ilvl");
      if (ilvl !== undefined && ilvl >= 0 && ilvl < LEVEL_COUNT) levels[ilvl] = readLevel(lvl);
    }
    abstractLevels.set(id, levels);
  }

  // numId → the start each level's startOverride restarts it at, by level
  const overrideStart = new Map<string, (number | null)[]>();
  for (const num of findChildren(root, "w:num")) {
    const id = attr(num, "w:numId");
    if (!id) continue;
    const starts: (number | null)[] = [];
    for (const override of findChildren(num, "w:lvlOverride")) {
      const ilvl = intAttr(override, "w:ilvl");
      const start = intAttr(findChild(override, "w:startOverride"), "w:val");
      if (ilvl !== undefined && ilvl >= 0 && ilvl < LEVEL_COUNT && start !== undefined) starts[ilvl] = start;
    }
    if (starts.length > 0) overrideStart.set(id, Array.from(starts, (start) => start ?? null));
  }

  // abstractNumId → linked paragraph style → ilvl
  const abstractStyleLevel = new Map<string, Map<string, number>>();
  // abstractNumId → ilvl → numFmt
  const abstractFmt = new Map<string, Map<number, string>>();
  for (const aNum of findChildren(root, "w:abstractNum")) {
    const id = attr(aNum, "w:abstractNumId");
    if (!id) continue;
    const formats = new Map<number, string>();
    for (const lvl of findChildren(aNum, "w:lvl")) {
      const ilvl = intAttr(lvl, "w:ilvl");
      // A level that names no format is decimal (ECMA-376 §17.9.17).
      const numFmt = findChild(lvl, "w:numFmt");
      const fmt = numFmt ? attr(numFmt, "w:val") : "decimal";
      if (ilvl !== undefined && fmt) formats.set(ilvl, fmt);
      const pStyle = findChild(lvl, "w:pStyle");
      const linked = pStyle && attr(pStyle, "w:val");
      if (ilvl !== undefined && linked) {
        const levels = abstractStyleLevel.get(id) ?? new Map<string, number>();
        levels.set(linked, ilvl);
        abstractStyleLevel.set(id, levels);
      }
    }
    abstractFmt.set(id, formats);
  }

  // Build numId → abstractNumId
  const numIdToAbstract = new Map<string, string>();
  for (const num of findChildren(root, "w:num")) {
    const id = attr(num, "w:numId");
    if (!id) continue;
    const ref = findChild(num, "w:abstractNumId");
    const refVal = ref && attr(ref, "w:val");
    if (refVal) numIdToAbstract.set(id, refVal);
  }

  const format = (numId: number, ilvl: number): string | undefined => {
    const abstractId = numIdToAbstract.get(String(numId));
    return abstractId ? abstractFmt.get(abstractId)?.get(ilvl) : undefined;
  };
  return {
    defines: (numId) => numIdToAbstract.has(String(numId)),
    definition(numId) {
      const abstractNumId = numIdToAbstract.get(String(numId));
      const levels = abstractNumId === undefined ? undefined : abstractLevels.get(abstractNumId);
      if (abstractNumId === undefined || !levels) return undefined;
      return { abstractNumId, numbering: { levels }, restartAt: overrideStart.get(String(numId)) ?? null };
    },
    format,
    levelOfStyle(numId, styleId) {
      const abstractId = numIdToAbstract.get(String(numId));
      return abstractId ? abstractStyleLevel.get(abstractId)?.get(styleId) : undefined;
    },
    resolve(numId, ilvl) {
      // A level the numbering does not define is in the list its first level
      // makes; Word draws no number there.
      const fmt = format(numId, ilvl) ?? format(numId, 0);
      return fmt && isOrderedFmt(fmt) ? "ordered" : "bullet";
    },
  };
}

/** Formats Word counts in: every number format, and `none`, which counts and draws no number. */
const ORDERED_FORMATS = new Set([
  "none",
  "decimal",
  "decimalEnclosedCircle",
  "decimalEnclosedFullstop",
  "decimalEnclosedParen",
  "decimalZero",
  "lowerLetter",
  "lowerRoman",
  "upperLetter",
  "upperRoman",
  "ordinal",
  "ordinalText",
  "cardinalText",
]);

function isOrderedFmt(fmt: string): boolean {
  return ORDERED_FORMATS.has(fmt);
}
