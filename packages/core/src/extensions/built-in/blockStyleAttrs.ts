import type { Node } from "prosemirror-model";
import { DEFAULT_FONT_PX, cssLengthToPx, cssPrimaryFamily } from "../../model/cssValues";
import { lineSpacingOf, paragraphSpacing, type LineSpacing } from "../../model/paragraphSpacing";
import { elementTextAlign } from "../../model/htmlElements";
import { textblockIndent } from "../../model/textblockIndent";

/** The text-block attributes an element's own style, or its `align`, states: paragraph, heading, div. */
export function blockStyleAttrs(el: HTMLElement) {
  return {
    align: elementTextAlign(el) ?? "left",
    indent: 0,
    indentLeft: cssLengthToPx(el.style.marginLeft, DEFAULT_FONT_PX) ?? 0,
    indentRight: cssLengthToPx(el.style.marginRight, DEFAULT_FONT_PX) ?? 0,
    textIndent: cssLengthToPx(el.style.textIndent, DEFAULT_FONT_PX) ?? 0,
    fontFamily: cssPrimaryFamily(el.style.fontFamily),
    fontSize: positive(cssLengthToPx(el.style.fontSize, DEFAULT_FONT_PX)),
    nodeId: el.getAttribute("data-node-id") ?? null,
    spaceBefore: cssLengthToPx(el.style.marginTop, DEFAULT_FONT_PX),
    spaceAfter: cssLengthToPx(el.style.marginBottom, DEFAULT_FONT_PX),
    lineSpacing: elementLineSpacing(el),
    contextualSpacing: el.hasAttribute("data-contextual-spacing"),
    paragraphStyle: el.getAttribute("data-paragraph-style"),
  };
}

/** A size that draws something, or none: `font-size:0` is a whitespace trick, not a size. */
const positive = (px: number | null): number | null => (px !== null && px > 0 ? px : null);

/** CSS's normal line is about 1.2 of the font; Word's single line is the font's own, so a CSS multiple is that much of Word's. */
const CSS_NORMAL_LINE = 1.2;

/**
 * An element's line spacing: Scrivr's own, written as `data-line-spacing`,
 * else its CSS `line-height` as CSS means it — a length is the line's height,
 * a number, percentage or em a multiple of the font's size.
 */
function elementLineSpacing(el: HTMLElement): LineSpacing | null {
  const own = el.getAttribute("data-line-spacing");
  if (own !== null) {
    const [rule, value] = own.split(" ");
    return lineSpacingOf({ rule, value: Number(value) });
  }
  const multiple = /^\s*(\d*\.?\d+)(%|em)?\s*$/.exec(el.style.lineHeight);
  if (multiple) {
    const amount = Number(multiple[1]) / (multiple[2] === "%" ? 100 : 1);
    return lineSpacingOf({ rule: "auto", value: amount / CSS_NORMAL_LINE });
  }
  const px = cssLengthToPx(el.style.lineHeight);
  return px === null ? null : lineSpacingOf({ rule: "exact", value: px });
}

/** A text block's own spacing as CSS another page reads, and as `data-` attributes paste reads back exactly. */
export function spacingDomAttrs(node: Node): { styles: string[]; attrs: Record<string, string> } {
  const { before, after, line, contextual, style } = paragraphSpacing(node);
  return {
    styles: [
      ...(before !== null ? [`margin-top:${before}px`] : []),
      ...(after !== null ? [`margin-bottom:${after}px`] : []),
      ...(line ? [`line-height:${line.rule === "auto" ? line.value * CSS_NORMAL_LINE : `${line.value}px`}`] : []),
    ],
    attrs: {
      ...(line ? { "data-line-spacing": `${line.rule} ${line.value}` } : {}),
      ...(contextual ? { "data-contextual-spacing": "" } : {}),
      ...(style !== null ? { "data-paragraph-style": style } : {}),
    },
  };
}

/** A text block's indents as CSS declarations, the ones it sets. */
export function indentStyles(node: Node): string[] {
  const { left, right, firstLine } = textblockIndent(node);
  return [
    ...(left ? [`margin-left:${left}px`] : []),
    ...(right ? [`margin-right:${right}px`] : []),
    ...(firstLine ? [`text-indent:${firstLine}px`] : []),
  ];
}
