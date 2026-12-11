import { Extension } from "../Extension";
import { NodeSelection } from "prosemirror-state";
import type { Command, EditorState } from "prosemirror-state";
import { splitBlockAs } from "prosemirror-commands";
import { TextBlockStrategy } from "../../layout/TextBlockStrategy";
import {
  DOCX_DEFAULT_PARAGRAPH_STYLE,
  docxSpacingAttrs,
  pxToTwips,
  xml,
  type DocxContext,
  type DocxImportContext,
  type DocxNodeHandler,
  type DocxBlockTransform,
  type DocxIndent,
  type DocxMark,
  type DocxSpacing,
  type XmlNode,
} from "../../exports/docx";
import { semanticImage, type SemanticNodeHandler } from "../../exports/semantic";
import type { PdfNodeHandler } from "../../exports/pdf";
import { HTML_BLOCK_TAGS, htmlShows } from "../../model/htmlElements";
import type { Node as PmNode } from "prosemirror-model";
import { floats, isWrapModeValue } from "../../layout/AnchoredObjects";
import { blockStyleAttrs, indentStyles, spacingDomAttrs } from "./blockStyleAttrs";
import { skipHiddenCounters } from "./hiddenCounters";
import { docxFontFamily } from "./FontFamily";
import { docxHalfPoints, docxSizePx } from "./FontSize";
import { isBlankContent, isHiddenParagraph } from "../../model/hiddenParagraph";
import { textblockIndent } from "../../model/textblockIndent";
import { documentParagraphSpacing, paragraphSpacing, SPACING_ATTRS, type LineSpacing } from "../../model/paragraphSpacing";

/**
 * The single image a paragraph holds with nothing else but whitespace, or null.
 * What the view leaves out (proposed for deletion) does not count.
 */
function soleImage(node: PmNode, isRemoved: (node: PmNode) => boolean): PmNode | null {
  const images: PmNode[] = [];
  let other = 0;
  node.forEach((child) => {
    if (isRemoved(child)) return;
    if (semanticImage(child)) images.push(child);
    else if (!child.isText || (child.text ?? "").trim() !== "") other += 1;
  });
  return images.length === 1 && other === 0 ? images[0] ?? null : null;
}

/**
 * OOXML `<w:jc>` value for a block `align` attr, or null for the default (left)
 * — so the DOCX exporter carries centered/right/justified text. Shared by the
 * Paragraph and Heading export handlers.
 */
export function alignToJc(align: unknown): string | null {
  if (align === "center") return "center";
  if (align === "right") return "right";
  if (align === "justify") return "both";
  return null;
}

/**
 * A text block's paragraph mark as Word's `<w:rPr>`: its own font, which a
 * blank line is as tall as, and Word's hidden mark. Null where it has neither.
 */
export function paragraphMarkProperty(node: PmNode): XmlNode | null {
  const family = node.attrs["fontFamily"];
  const size = node.attrs["fontSize"];
  // In the order CT_ParaRPr requires.
  const children = [
    typeof family === "string" && family.length > 0 ? xml("w:rFonts", { "w:ascii": family, "w:hAnsi": family }) : null,
    isHiddenParagraph(node) ? xml("w:vanish") : null,
    typeof size === "number" && size > 0 ? xml("w:sz", { "w:val": docxHalfPoints(size) }) : null,
  ].filter((child) => child !== null);
  return children.length > 0 ? xml("w:rPr", undefined, children) : null;
}

/**
 * An imported paragraph mark's font, as a blank text block's own font attrs:
 * the line is as tall as it, and typing starts in it. A block with text is set
 * by its runs, which carry their own.
 */
export function importedMarkFontAttrs(mark: readonly DocxMark[] | undefined): Record<string, unknown> {
  // The last of a kind wins, as the importer layered them.
  const rFonts = mark?.findLast((m) => m.kind === "rFonts" && !m.off);
  const sz = mark?.findLast((m) => m.kind === "sz" && !m.off);
  const family = rFonts && docxFontFamily(rFonts);
  const size = sz && docxSizePx(sz);
  return { ...(family ? { fontFamily: family } : {}), ...(size ? { fontSize: size } : {}) };
}

/**
 * Whether an HTML paragraph is blank, as `isBlankContent` reads the model: no
 * text, and no content but floating images, however marks wrap them. A wrap
 * mode the image would not read counts as inline.
 */
function domIsBlank(el: HTMLElement): boolean {
  const floatingImage = (leaf: Element) => {
    const wrapMode = leaf.getAttribute("data-wrap-mode");
    return leaf.tagName === "IMG" && isWrapModeValue(wrapMode) && wrapMode !== "inline";
  };
  const leaves = Array.from(el.querySelectorAll("*")).filter((node) => node.children.length === 0);
  return (el.textContent ?? "").trim() === "" && leaves.every(floatingImage);
}

/** A text block's own indents as Word's `<w:ind>`, in twips, or null for none. */
export function indentProperty(node: PmNode): XmlNode | null {
  const { left, right, firstLine } = textblockIndent(node);
  if (!left && !right && !firstLine) return null;
  return xml("w:ind", {
    ...(left ? { "w:left": String(pxToTwips(left)) } : {}),
    ...(right ? { "w:right": String(pxToTwips(right)) } : {}),
    ...(firstLine > 0 ? { "w:firstLine": String(pxToTwips(firstLine)) } : {}),
    ...(firstLine < 0 ? { "w:hanging": String(pxToTwips(-firstLine)) } : {}),
  });
}

/** A text block's own `<w:spacing>`, or null where it sets none. */
export function spacingProperty(node: PmNode): XmlNode | null {
  const attrs = docxSpacingAttrs(paragraphSpacing(node));
  return Object.keys(attrs).length > 0 ? xml("w:spacing", attrs) : null;
}

/** `<w:contextualSpacing/>` for a text block that drops its space against its own style, or null. */
export function contextualSpacingProperty(node: PmNode): XmlNode | null {
  return paragraphSpacing(node).contextual ? xml("w:contextualSpacing") : null;
}

/**
 * The Word style a paragraph came in with, which contextual spacing compares,
 * or null: the document's default style is the one a paragraph naming none
 * is in, so naming it would define it twice.
 */
function paragraphStyleProperty(node: PmNode, ctx: DocxContext): XmlNode | null {
  const { style } = paragraphSpacing(node);
  if (style === null || style === DOCX_DEFAULT_PARAGRAPH_STYLE) return null;
  return xml("w:pStyle", { "w:val": ctx.styles.paragraph.getOrCreate(style, {}) });
}

/** The spacing attrs of an imported paragraph or heading. */
export function importedSpacingAttrs(spacing: DocxSpacing | undefined): Record<string, unknown> {
  const { before, after, line, contextual, style } = spacing ?? {};
  return {
    ...(before !== undefined ? { spaceBefore: before } : {}),
    ...(after !== undefined ? { spaceAfter: after } : {}),
    ...(line ? { lineSpacing: line } : {}),
    ...(contextual ? { contextualSpacing: true } : {}),
    ...(style ? { paragraphStyle: style } : {}),
  };
}

/** The indent attrs of an imported paragraph or heading. */
export function importedIndentAttrs(indent: DocxIndent | undefined): Record<string, number> {
  const { left = 0, right = 0, firstLine = 0 } = indent ?? {};
  return {
    ...(left !== 0 ? { indentLeft: left } : {}),
    ...(right !== 0 ? { indentRight: right } : {}),
    ...(firstLine !== 0 ? { textIndent: firstLine } : {}),
  };
}

/**
 * Splits the current block and carries `fontFamily` and `align` from the
 * source block onto the new block. Also preserves stored inline marks,
 * matching the behaviour of ProseMirror's built-in splitBlockKeepMarks.
 *
 * "Defining" blocks (headings) split into a paragraph rather than another
 * heading — same as the ProseMirror default — but the heading's fontFamily
 * is still carried forward.
 */
const splitParagraph = splitBlockAs((parent, _atEnd, $from) => {
  const paraType = $from.node(0).type.schema.nodes["paragraph"]!;
  // Defining blocks (headings) split into a paragraph; others keep their type.
  const newType = parent.type.spec.defining ? paraType : parent.type;
  const attrs: Record<string, unknown> = {};

  if ("fontFamily" in (newType.spec.attrs ?? {})) {
    // Priority: explicit block-level fontFamily attr (set via setBlockFontFamily)
    // → inline fontFamily mark at cursor position (set via setFontFamily or paste)
    // → null (fall back to blockStyle default)
    const blockFamily = (parent.attrs["fontFamily"] as string | null) ?? null;
    const markFamily =
      blockFamily == null
        ? (($from.marks().find((m) => m.type.name === "fontFamily")?.attrs[
            "family"
          ] as string | undefined) ?? null)
        : null;
    attrs["fontFamily"] = blockFamily ?? markFamily;
  }
  if ("fontSize" in (newType.spec.attrs ?? {}) && newType === parent.type) attrs["fontSize"] = parent.attrs["fontSize"];
  if ("align" in (newType.spec.attrs ?? {}))
    attrs["align"] = parent.attrs["align"] ?? "left";
  for (const name of ["indent", "indentLeft", "indentRight", "textIndent"]) {
    if (name in (newType.spec.attrs ?? {})) attrs[name] = parent.attrs[name] ?? 0;
  }
  // A paragraph goes on in its own spacing and Word style; a heading's next
  // paragraph is body text, which Word's heading styles name as their next.
  if (newType === parent.type) {
    for (const name of Object.keys(SPACING_ATTRS)) {
      if (name in (newType.spec.attrs ?? {})) attrs[name] = parent.attrs[name];
    }
  }

  return { type: newType, attrs };
});

/**
 * Is the selection a whole anchored object — an image that floats out of the
 * text flow rather than sitting in it?
 *
 * An inline image is content: selecting it and pressing Enter replaces it with
 * a break, the same as selected text. An anchored one is not in the flow at
 * all; its position in the document is an anchor, not a place in the sentence.
 * Splitting there inserts a paragraph break the reader never asked for, in a
 * spot they cannot see.
 */
function isAnchoredObjectSelected(state: EditorState): boolean {
  const { selection } = state;
  if (!(selection instanceof NodeSelection)) return false;
  return floats(selection.node);
}

export const splitBlockInheritAttrs: Command = (state, dispatch) => {
  // Enter with a float selected does nothing. The alternative is splitting at
  // the anchor: the visible text stays whole, so the keypress reads as ignored
  // while an empty paragraph accumulates each time — press Enter a few times
  // and a hole opens in the page with no undo affordance pointing at it.
  if (isAnchoredObjectSelected(state)) return true;

  return splitParagraph(
    state,
    dispatch &&
      ((tr) => {
        // Preserve stored inline marks, same as splitBlockKeepMarks.
        const marks =
          state.storedMarks ??
          (state.selection.$from.parentOffset
            ? state.selection.$from.marks()
            : null);
        if (marks) tr.ensureMarks(marks);
        dispatch(tr);
      }),
  );
};

const paragraphPdf: PdfNodeHandler = (block, ctx) => ctx.draw.lines(block, ctx);

/**
 * Paragraph — the default block node.
 *
 * Attributes:
 *   align — "left" | "center" | "right" | "justify"
 */
export const Paragraph = Extension.create({
  name: "paragraph",

  addNodes() {
    return {
      paragraph: {
        group: "block listItemLead",
        content: "inline*",
        attrs: {
          align: { default: "left" },
          // Steps of 24px, from before indents were lengths; read only through textblockIndent.
          indent: { default: 0 },
          indentLeft: { default: 0 },
          indentRight: { default: 0 },
          // From indentLeft; negative hangs the first line.
          textIndent: { default: 0 },
          ...SPACING_ATTRS,
          fontFamily: { default: null },
          // The size its paragraph mark sets, in px; a blank line is as tall as it. Null is the block style's.
          fontSize: { default: null },
          // Word's hidden paragraph mark: a blank paragraph (empty, or only floats) with one takes no space; in a list it still counts.
          hiddenMark: { default: false },
          nodeId: { default: null },
          dataTracked: { default: [] },
        },
        parseDOM: [
          // A hidden mark hides only a blank paragraph; on one with text it
          // would hide the paragraph once its text was deleted.
          { tag: "p", getAttrs: (el) => ({ ...blockStyleAttrs(el), hiddenMark: el.hasAttribute("data-hidden-mark") && domIsBlank(el) }) },
          // A div of inline content is a paragraph; a div holding blocks is a
          // container, and an empty one a spacer — both read through. Lowest
          // priority, so every more specific `div` rule is tried first.
          { tag: "div", priority: 0, getAttrs: (el) => isParagraphDiv(el) && blockStyleAttrs(el) },
        ],
        toDOM: (node) => {
          const spacing = spacingDomAttrs(node);
          let style = [`text-align:${node.attrs.align as string}`, ...indentStyles(node), ...spacing.styles].join(";");
          if (node.attrs.fontFamily)
            style += `;font-family:${node.attrs.fontFamily as string}`;
          if (typeof node.attrs.fontSize === "number" && node.attrs.fontSize > 0)
            style += `;font-size:${node.attrs.fontSize}px`;
          const attrs: Record<string, string> = { style, ...spacing.attrs };
          if (node.attrs.nodeId)
            attrs["data-node-id"] = node.attrs.nodeId as string;
          if (isHiddenParagraph(node)) attrs["data-hidden-mark"] = "";
          return ["p", attrs, 0];
        },
      },
    };
  },

  addKeymap() {
    return {
      Enter: splitBlockInheritAttrs,
    };
  },

  addProseMirrorPlugins() {
    return [skipHiddenCounters()];
  },

  addLayoutHandlers() {
    return { paragraph: TextBlockStrategy };
  },

  addBlockStyles() {
    return {
      paragraph: {
        font: "14px",
        spaceBefore: 0,
        spaceAfter: 10,
        align: "left" as const,
      },
    };
  },

  addExports() {
    const handler: DocxNodeHandler = (node, children, ctx) => {
      const jc = alignToJc(node.attrs["align"]);
      // In the order CT_PPr requires.
      const properties = [
        paragraphStyleProperty(node, ctx),
        spacingProperty(node),
        indentProperty(node),
        contextualSpacingProperty(node),
        jc ? xml("w:jc", { "w:val": jc }) : null,
        paragraphMarkProperty(node),
      ].filter((property) => property !== null);
      const lead = properties.length > 0 ? [xml("w:pPr", undefined, properties)] : [];
      return xml("w:p", undefined, [...lead, ...children]);
    };
    const semanticHandler: SemanticNodeHandler = (node, ctx) => {
      const sole = soleImage(node, (child) => ctx.isRemoved(child));
      const image = sole && semanticImage(sole);
      return image ? { type: "image", image } : { type: "paragraph" };
    };
    return {
      docx: {
        nodes: { paragraph: handler },
        onBeforeExport: (ctx: DocxContext) => {
          const defaults = documentParagraphSpacing(ctx.editor.getState().doc);
          if (defaults) ctx.styles.setParagraphDefaults(defaults);
        },
      },
      semantic: { nodes: { paragraph: semanticHandler } },
      pdf: { nodes: { paragraph: paragraphPdf } },
    };
  },

  addDocAttrs() {
    // How the document spaces a paragraph that sets nothing; null leaves it to the block style. Read through documentParagraphSpacing.
    return { defaultParagraphSpacing: { default: null } };
  },

  addImports() {
    // Paragraph claims `DocxBlock.type === "paragraph"`. Heading / CodeBlock
    // / other paragraphStyle overrides fire first, so this only handles
    // plain paragraphs.
    const importer: DocxBlockTransform = (block, content, ctx) => {
      if (block.type !== "paragraph") return null;
      const t = ctx.schema.nodes["paragraph"];
      if (!t) return null;
      const blank = isBlankContent(content);
      const attrs: Record<string, unknown> = {
        ...importedIndentAttrs(block.attrs.indent),
        ...importedSpacingAttrs(block.attrs.spacing),
        ...(blank ? importedMarkFontAttrs(block.attrs.mark) : {}),
      };
      if (block.attrs.align && block.attrs.align !== "left") {
        attrs.align = block.attrs.align;
      }
      // Word hides a blank paragraph whose mark is hidden; one with text it
      // joins to the next paragraph, which the editor does not, so it shows.
      if (block.attrs.hiddenMark && blank) attrs.hiddenMark = true;
      else if (block.attrs.hiddenMark) ctx.report.changed(block.type, "hidden paragraph mark shown: Word joins the paragraph to the next");
      return t.create(Object.keys(attrs).length > 0 ? attrs : null, content);
    };
    return {
      docx: {
        blocks: { paragraph: importer },
        onImportComplete: (doc: PmNode, ctx: DocxImportContext) => {
          const defaults = ctx.styles.paragraphDefaults;
          return defaults ? doc.type.create({ ...doc.attrs, defaultParagraphSpacing: defaults }, doc.content, doc.marks) : doc;
        },
      },
    };
  },

  addMarkdownParserTokens() {
    return {
      paragraph: { block: "paragraph" },
    };
  },

  addMarkdownSerializerRules() {
    return {
      nodes: {
        paragraph(state, node) {
          state.renderInline(node);
          state.closeBlock(node);
        },
      },
    };
  },
});

declare module "@scrivr/core" {
  interface NodeAttributes {
    paragraph: {
      /** Text alignment override. */
      align?: "left" | "center" | "right" | "justify";
      /** Font family override. */
      fontFamily?: string | null;
      /** The size its paragraph mark sets, in px; a blank line is as tall as it. */
      fontSize?: number | null;
      /** Left indent in px; read with `textblockIndent`, which folds in a saved step `indent`. */
      indentLeft?: number;
      /** Right indent in px. */
      indentRight?: number;
      /** First-line indent in px, from `indentLeft`; negative hangs. */
      textIndent?: number;
      /** Legacy step indent, 24px a step, from before indents were lengths. */
      indent?: number;
      /** Space above in px; null is the block style's. Read with `paragraphSpacing`. */
      spaceBefore?: number | null;
      /** Space below in px; null is the block style's. */
      spaceAfter?: number | null;
      /** Its line rule; null is the document's line. */
      lineSpacing?: LineSpacing | null;
      /** Drops its own space against a neighbour of the same `paragraphStyle`. */
      contextualSpacing?: boolean;
      /** The Word paragraph style it came with, which `contextualSpacing` compares. */
      paragraphStyle?: string | null;
    };
  }
}

const BLOCK_SELECTOR = [...HTML_BLOCK_TAGS].join(",");

/** Inline content with something to show and no block anywhere inside. */
function isParagraphDiv(el: HTMLElement): boolean {
  return !el.querySelector(BLOCK_SELECTOR) && htmlShows(el);
}
