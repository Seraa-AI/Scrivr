import { twipsToPx, type DocxIndent } from "@scrivr/core";
import { attr, type OoxmlElement } from "./xml";

/** A signed whole number of twips in an attribute, as px, or undefined. */
function twipsAttr(el: OoxmlElement, name: string): number | undefined {
  const raw = attr(el, name);
  const value = raw === undefined ? NaN : Number(raw);
  return Number.isInteger(value) ? twipsToPx(value) : undefined;
}

/**
 * One `<w:ind>` as the lengths it sets. `w:start` and `w:end` are the strict
 * names for `w:left` and `w:right`; a hanging indent wins over a first-line
 * one, as in Word.
 */
export function readIndent(ind: OoxmlElement): DocxIndent {
  const left = twipsAttr(ind, "w:left") ?? twipsAttr(ind, "w:start");
  const right = twipsAttr(ind, "w:right") ?? twipsAttr(ind, "w:end");
  const hanging = twipsAttr(ind, "w:hanging");
  // 0 - x, not -x: a hang of 0 is a first line of 0, never -0.
  const firstLine = hanging !== undefined ? 0 - hanging : twipsAttr(ind, "w:firstLine");
  return {
    ...(left !== undefined ? { left } : {}),
    ...(right !== undefined ? { right } : {}),
    ...(firstLine !== undefined ? { firstLine } : {}),
  };
}

/** Indents layered lowest first: each length is the highest layer's that sets it. */
export function layerIndent(...layers: DocxIndent[]): DocxIndent {
  return layers.reduce<DocxIndent>((under, over) => ({ ...under, ...over }), {});
}
