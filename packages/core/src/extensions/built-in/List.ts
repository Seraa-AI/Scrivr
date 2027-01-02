import { wrapInList, splitListItem, liftListItem, sinkListItem } from "prosemirror-schema-list";
import type { PdfNodeHandler } from "../../exports/pdf";
import { chainCommands, liftEmptyBlock } from "prosemirror-commands";
import { splitBlockInheritAttrs } from "./Paragraph";
import { wrappingInputRule } from "prosemirror-inputrules";
import { Fragment, type Node as PmNode, type NodeType, type Schema } from "prosemirror-model";
import { Selection, type Command, type EditorState, type Transaction } from "prosemirror-state";
import { Extension } from "../Extension";
import { nodeLayout } from "../../layout/BlockRegistry";
import { opensEmptyHidden, opensHidden } from "../../model/hiddenParagraph";
import { isHtmlElement } from "../../model/isHtmlElement";
import { textblockIndent } from "../../model/textblockIndent";
import { isListType, listKind, type ListKind } from "../../model/lists";
import {
  LIST_LEVEL_COUNT,
  LIST_MARKER_HANGING,
  listLevel,
  itemLevel,
  itemLevelOffset,
  listStart,
  nestedListLevel,
} from "./listLevels";
import { itemPlace, LIST_MARKER_PAINTER, listItemWrap, listMarkerPainter, listWrap, type LevelPlace } from "./listLayout";
import {
  continueNumbering,
  keepSequencesApart,
  liftAtSequenceBoundary,
  restartNumbering,
  setListNumbering,
} from "./listSequences";
import { joinNextPastHiddenCounter, joinPastHiddenCounter } from "./hiddenCounters";
import {
  itemIndent,
  listCountAt,
  orderedListPosition,
  listNumberingOf,
  listSequenceOf,
  numberingAttrsFromDom,
  numberingFrom,
  numberingDomAttrs,
  resolveListNumbering,
  restartAtOf,
  type ItemIndent,
  type ListCount,
  type ListNumbering,
} from "./listNumbering";
import type { BlockAncestor, CopyHtmlTransform, SlashCommandContribution, ToolbarItemSpec } from "../types";
import { KeymapPriority } from "../types";
import {
  pxToTwips,
  xml,
  type DocxContext,
  type DocxNodeHandler,
  type DocxNumberingLevel,
  type XmlNode,
} from "../../exports/docx";
import type { SemanticNodeHandler } from "../../exports/semantic";
import { markdownDocumentOf } from "../../exports/markdown";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { DocxBlockTransform } from "../../exports/docx";

// ── DOCX export internals ───────────────────────────────────────────────────

interface ListItemDocxInfo {
  numId: number;
  ilvl: number;
  /** Where the item sits, as layout draws it: see `itemPlace`. */
  place: LevelPlace;
}

const LIST_ITEMS_KEY = "docx:listItems";
/** The blocks an item's handler has indented, which an item around it leaves where they are. */
const PLACED_KEY = "docx:listPlaced";

/** The order the schema requires inside `w:pPr` (CT_PPrBase, then CT_PPr). */
const PPR_ORDER: readonly string[] = [
  "w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr", "w:widowControl",
  "w:numPr", "w:suppressLineNumbers", "w:pBdr", "w:shd", "w:tabs", "w:suppressAutoHyphens",
  "w:kinsoku", "w:wordWrap", "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN",
  "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing",
  "w:mirrorIndents", "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment",
  "w:textboxTightWrap", "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
];

/** The order the schema requires inside `w:tblPr` (CT_TblPrBase, then CT_TblPr). */
const TBLPR_ORDER: readonly string[] = [
  "w:tblStyle", "w:tblpPr", "w:tblOverlap", "w:bidiVisual", "w:tblStyleRowBandSize",
  "w:tblStyleColBandSize", "w:tblW", "w:jc", "w:tblCellSpacing", "w:tblInd", "w:tblBorders",
  "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook", "w:tblCaption", "w:tblDescription",
  "w:tblPrChange",
];

const childNamed = (node: XmlNode, name: string) =>
  (node.children ?? []).find((c): c is XmlNode => typeof c !== "string" && c.name === name);

/**
 * Adds `property` to the properties element `container` (`w:pPr`, `w:tblPr`)
 * of `element`, where `order` puts it: before the first property the schema
 * orders after it. The properties element is created as `element`'s first
 * child when it has none.
 */
function withProperty(element: XmlNode, container: string, property: XmlNode, order: readonly string[]): XmlNode {
  const rank = (name: string) => order.indexOf(name);
  const children = element.children ?? [];
  const at = children.findIndex((c) => typeof c !== "string" && c.name === container);
  const props = at >= 0 ? children[at] : undefined;
  if (props === undefined || typeof props === "string") {
    return xml(element.name, element.attributes, [xml(container, undefined, [property]), ...children]);
  }
  const existing = props.children ?? [];
  const before = existing.findIndex((c) => typeof c !== "string" && rank(c.name) > rank(property.name));
  const placed = before < 0
    ? [...existing, property]
    : [...existing.slice(0, before), property, ...existing.slice(before)];
  const next = [...children];
  next[at] = xml(container, props.attributes, placed);
  return xml(element.name, element.attributes, next);
}

const numPrOf = (numId: number, ilvl: number) =>
  xml("w:numPr", undefined, [
    xml("w:ilvl", { "w:val": String(ilvl) }),
    xml("w:numId", { "w:val": String(numId) }),
  ]);

/** `block` with its `<w:ind>` replaced by one of `attributes`, or removed when they set nothing. */
function withIndent(block: XmlNode, attributes: Record<string, string>): XmlNode {
  const pPr = childNamed(block, "w:pPr");
  const stripped = pPr
    ? xml(block.name, block.attributes, (block.children ?? []).map((child) =>
        child === pPr ? xml(pPr.name, pPr.attributes, (pPr.children ?? []).filter((c) => typeof c === "string" || c.name !== "w:ind")) : child))
    : block;
  return Object.keys(attributes).length > 0 ? withProperty(stripped, "w:pPr", xml("w:ind", attributes), PPR_ORDER) : stripped;
}

/**
 * Numbers an item's first paragraph, with the direct indent Word needs to put
 * it where layout does. Only what the item or its paragraph sets is written;
 * the rest is the level's, in the numbering. Anything else passes through.
 */
function numbered(p: XmlNode, info: ListItemDocxInfo, lead: PmNode, own: ItemIndent): XmlNode {
  if (p.name !== "w:p") return p;
  const { left, right, firstLine } = textblockIndent(lead);
  const { at, hanging } = info.place;
  // The paragraph's own left is measured from where the item puts its text.
  const movesText = own.left !== undefined || left !== 0;
  const movesNumber = own.hanging !== undefined || firstLine !== 0;
  return withIndent(withProperty(p, "w:pPr", numPrOf(info.numId, info.ilvl), PPR_ORDER), {
    ...(movesText ? { "w:left": String(pxToTwips(at + left)) } : {}),
    ...(right !== 0 ? { "w:right": String(pxToTwips(right)) } : {}),
    ...(movesNumber ? (hanging > 0 ? { "w:hanging": String(pxToTwips(hanging)) } : { "w:firstLine": String(pxToTwips(-hanging)) }) : {}),
  });
}

/** A table's preferred width as a fraction of the text column, scaled to fit beside `indent`. */
function narrowedTableWidth(tblPr: XmlNode, indent: number, textWidth: number): XmlNode {
  const children = (tblPr.children ?? []).map((child) => {
    if (typeof child === "string" || child.name !== "w:tblW" || child.attributes?.["w:type"] !== "pct") return child;
    const pct = Number(child.attributes["w:w"]);
    if (!Number.isFinite(pct)) return child;
    const fitted = Math.max(0, Math.round((pct * (textWidth - indent)) / textWidth));
    return xml("w:tblW", { ...child.attributes, "w:w": String(fitted) });
  });
  return xml(tblPr.name, tblPr.attributes, children);
}

/**
 * An item's blocks after its first sit where its text does: a
 * paragraph as Word's unnumbered continuation paragraph, a table indented by
 * `w:tblInd` and narrowed to fit beside it — Word measures a percentage
 * `w:tblW` against the whole text column, so an indented table at 100% would
 * run into the right margin — and a content control's blocks the same way.
 * A paragraph's own left indent is measured from there. One a deeper item's
 * handler already placed is left alone.
 */
function indentToItemText(block: XmlNode, textIndent: number, textWidth: number, placed: WeakSet<XmlNode>): XmlNode {
  if (placed.has(block)) return block;
  const indent = pxToTwips(textIndent);
  if (block.name === "w:p") {
    const pPr = childNamed(block, "w:pPr");
    const ind = pPr && childNamed(pPr, "w:ind");
    const ownLeft = Number(ind?.attributes?.["w:left"] ?? 0);
    return withIndent(block, { ...ind?.attributes, "w:left": String(indent + (Number.isFinite(ownLeft) ? ownLeft : 0)) });
  }
  if (block.name === "w:tbl") {
    const tblPr = childNamed(block, "w:tblPr");
    if (tblPr && childNamed(tblPr, "w:tblInd")) return block;
    const indented = withProperty(block, "w:tblPr", xml("w:tblInd", { "w:w": String(indent), "w:type": "dxa" }), TBLPR_ORDER);
    return xml(indented.name, indented.attributes, (indented.children ?? []).map((child) =>
      typeof child !== "string" && child.name === "w:tblPr" ? narrowedTableWidth(child, indent, textWidth) : child,
    ));
  }
  if (block.name === "w:sdt") {
    return xml(block.name, block.attributes, (block.children ?? []).map((child) =>
      typeof child !== "string" && child.name === "w:sdtContent"
        ? xml(child.name, child.attributes, (child.children ?? []).map((inner) =>
            typeof inner === "string" ? inner : indentToItemText(inner, textIndent, textWidth, placed)))
        : child,
    ));
  }
  return block;
}

/** What a level's number looks like in Word, by list kind. */
const LEVEL_FORMATS: Record<ListKind, (ilvl: number) => Pick<DocxNumberingLevel, "format" | "text">> = {
  bullet: (ilvl) => ({ format: "bullet", text: listLevel(ilvl).bullet.glyph }),
  ordered: (ilvl) => ({ format: listLevel(ilvl).ordered.format, text: `%${ilvl + 1}.` }),
};

/**
 * A list's levels as Word defines them: the built-in levels for a list with
 * no numbering; otherwise each level as its numbering has it, in the Word
 * format, text and font it was read from where Scrivr draws it approximately.
 * A level its numbering does not define stays undefined, as it came.
 */
function docxLevels(kind: ListKind, numbering: ListNumbering | null): DocxNumberingLevel[] {
  return Array.from({ length: LIST_LEVEL_COUNT }, (_, ilvl) => ilvl).flatMap((ilvl): DocxNumberingLevel[] => {
    const builtIn = { left: pxToTwips(listLevel(ilvl).textIndent), hanging: pxToTwips(LIST_MARKER_HANGING) };
    if (!numbering) return [{ level: ilvl, ...LEVEL_FORMATS[kind](ilvl), ...builtIn }];
    const level = numbering.levels[ilvl];
    if (!level) return [];
    return [{
      level: ilvl,
      format: level.source?.format ?? level.format,
      text: level.source?.text ?? level.text,
      ...(level.source?.font ? { font: level.source.font } : {}),
      start: level.start,
      ...(level.restart !== undefined ? { restart: level.restart } : {}),
      ...(level.legal ? { legal: true } : {}),
      ...(level.indent ? { left: pxToTwips(level.indent.left), hanging: pxToTwips(level.indent.hanging) } : builtIn),
    }];
  });
}

/**
 * A list in a sequence, written with the numbers Word draws: markdown's own
 * `1.` cannot count across lists or write `2.1`. A hidden counter writes
 * nothing but the lists nested in it. False where the list counts on its own
 * or the document it is from is not known, for the serializer's own numbers.
 */
function writeSequencedList(state: MarkdownSerializerState, list: PmNode): boolean {
  const doc = markdownDocumentOf(state);
  const listPos = doc ? orderedListPosition(doc, list) : null;
  if (!doc || listPos === null || !listCountAt(doc, listPos)) return false;
  const resolved = resolveListNumbering(doc);
  const { shown, offsets, unmarked } = itemsShown(list);
  const markers = offsets.map((offset) => resolved.get(listPos + 1 + offset)?.marker ?? "");
  const width = Math.max(0, ...markers.map((marker) => marker.length));
  renderShownList(state, shown, unmarked, " ".repeat(width + 1), (i) => (markers[i] ?? "").padEnd(width) + " ");
  return true;
}

/**
 * Writes the items a list shows. An unmarked first item, one whose paragraph
 * is hidden, opens no list item: it is written before the list, since
 * indented as an item's continuation it would read as code.
 */
function renderShownList(
  state: MarkdownSerializerState,
  shown: PmNode,
  unmarked: readonly boolean[],
  delim: string,
  marker: (index: number) => string,
): void {
  const first = shown.firstChild;
  if (first === null) return;
  if (unmarked[0] !== true) {
    state.renderList(shown, delim, marker);
    return;
  }
  state.renderContent(first);
  const rest = shown.content.cut(first.nodeSize);
  if (rest.size > 0) state.renderList(shown.copy(rest), delim, (i) => marker(i + 1));
}

/**
 * A list as a reader of an export sees it, as on the page: an item's hidden
 * paragraph goes unless it anchors floats, and the item with it where it held
 * nothing else. For each shown item, `places` is its index in the list, which
 * still counts the hidden ones, `offsets` where it starts in the list's
 * content, and `unmarked` whether its paragraph was hidden, so no bullet or
 * number is written for it.
 */
function itemsShown(list: PmNode): { shown: PmNode; places: number[]; offsets: number[]; unmarked: boolean[] } {
  const items: PmNode[] = [];
  const places: number[] = [];
  const offsets: number[] = [];
  const unmarked: boolean[] = [];
  list.forEach((item, offset, index) => {
    const hidden = opensHidden(item);
    const kept = opensEmptyHidden(item) ? item.content.cut(item.child(0).nodeSize) : item.content;
    if (kept.size === 0) return;
    items.push(item.copy(kept));
    places.push(index);
    offsets.push(offset);
    unmarked.push(hidden);
  });
  return { shown: list.copy(Fragment.from(items)), places, offsets, unmarked };
}

/**
 * Each copied `<ol>` starts, and each copied item is numbered, so another
 * editor counts as the page does: a list in a sequence counts across lists,
 * which its own `order` does not say. The copied lists are the ones the markup
 * holds, in document order, each holding its copied items.
 *
 * A counter's item is in the markup and counts there too, so it carries no
 * number and draws none, even where the copy began after its hidden
 * paragraph. An item a level deeper than its list keeps its level only for
 * Scrivr, which reads it back: it carries no number, and the list starts at
 * its first own-level item.
 */
const numberCopiedLists: CopyHtmlTransform = (root, { doc, ranges, within }) => {
  const resolved = resolveListNumbering(doc);
  const copied: { start: number | null; items: CopiedItem[] }[] = [];
  for (const { from, to } of ranges) {
    doc.nodesBetween(from, to, (node, pos) => {
      // A list around what was copied is not in the markup.
      if (pos < within.from || listKind(node) !== "ordered") return true;
      let start: number | null = null;
      const items: CopiedItem[] = [];
      node.forEach((item, offset) => {
        const itemPos = pos + 1 + offset;
        if (itemPos + item.nodeSize <= from || itemPos >= to) return;
        const resolvedItem = resolved.get(itemPos);
        const hidden = resolvedItem?.hidden ?? false;
        const ownLevel = resolvedItem !== undefined && itemLevelOffset(item) === 0;
        const number = ownLevel ? (resolvedItem.path[resolvedItem.level] ?? null) : null;
        if (start === null && number !== null) start = number;
        items.push({ value: hidden ? null : number, hidden });
      });
      copied.push({ start, items });
      return true;
    });
  }
  root.querySelectorAll("ol").forEach((ol, index) => {
    const list = copied[index];
    if (!list) return;
    if (list.start !== null) ol.setAttribute("start", String(list.start));
    const lis = Array.from(ol.children).filter(isHtmlElement).filter((child) => child.tagName === "LI");
    lis.forEach((li, itemIndex) => {
      const copiedItem = list.items[itemIndex];
      if (!copiedItem) return;
      if (copiedItem.value !== null) li.setAttribute("value", String(copiedItem.value));
      if (copiedItem.hidden && li.style.display !== "none") li.style.listStyleType = "none";
    });
  });
};

/** How many levels deeper an item is written as sitting than its list, kept within the levels a list has. */
function levelOffsetFrom(raw: string | null): number {
  const offset = raw === null ? NaN : Number(raw);
  return Number.isInteger(offset) && offset > 0 ? Math.min(offset, LIST_LEVEL_COUNT - 1) : 0;
}

/** The indent a copied item sets for itself, the lengths written on it; null for none. */
function itemIndentFrom(li: HTMLElement): ItemIndent | null {
  const lengthOf = (name: string): number | undefined => {
    const raw = li.getAttribute(name)?.trim();
    const value = raw ? Number(raw) : NaN;
    return Number.isFinite(value) ? value : undefined;
  };
  const left = lengthOf("data-indent-left");
  const hanging = lengthOf("data-indent-hanging");
  if (left === undefined && hanging === undefined) return null;
  return { ...(left !== undefined ? { left } : {}), ...(hanging !== undefined ? { hanging } : {}) };
}

/** A copied list item: the number it carries, and whether it is a counter. */
interface CopiedItem {
  value: number | null;
  hidden: boolean;
}

/**
 * Toggle a list type — mirrors Google Docs behaviour:
 *  - Not in a list        → wrap in the given list type
 *  - Already in same type → lift all items back to paragraphs
 *  - In a different type  → convert to the given list type (setNodeMarkup)
 */
function makeToggleList(listType: NodeType, itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;

    for (let d = $from.depth; d > 0; d--) {
      const ancestor = $from.node(d);

      if (ancestor.type === listType) {
        // Same list type — toggle off
        return liftListItem(itemType)(state, dispatch);
      }

      if (isListType(ancestor.type)) {
        // Different list type — convert
        if (dispatch) {
          dispatch(state.tr.setNodeMarkup($from.before(d), listType));
        }
        return true;
      }
    }

    // Not in any list — wrap
    return wrapInList(listType)(state, dispatch);
  };
}

/** The innermost list item the selection is in, its position, the level it is drawn at, and its list's level. */
function itemAtSelection(state: EditorState): { item: PmNode; pos: number; level: number; listLevel: number } | null {
  const { $from } = state.selection;
  let listLevel: number | null = null;
  let found: { item: PmNode; pos: number; level: number; listLevel: number } | null = null;
  for (let d = 1; d <= $from.depth; d++) {
    const node = $from.node(d);
    if (!isListType(node.type) || d + 1 > $from.depth) continue;
    listLevel = nestedListLevel(listLevel);
    const item = $from.node(d + 1);
    found = { item, pos: $from.before(d + 1), level: itemLevel(item, listLevel), listLevel };
  }
  return found;
}

/**
 * Takes one item `by` levels deeper or back from the level it is drawn at,
 * leaving the items around it where they are. An offset stored past the last
 * level counts from where the item is drawn, so every press shows.
 */
function shiftItem(
  state: EditorState,
  at: { item: PmNode; pos: number; level: number; listLevel: number },
  by: number,
  dispatch?: (tr: Transaction) => void,
): boolean {
  if (!dispatch) return true;
  const tr = state.tr.setNodeMarkup(at.pos, undefined, { ...at.item.attrs, levelOffset: at.level - at.listLevel + by });
  dispatch(withOwnPlaceCleared(tr, at.item, at.pos));
  return true;
}

/**
 * A new level brings its own place, as Word's list level change does: the
 * item's own left and hang, and its lead paragraph's, give way to it. The
 * right indent, which a level does not set, stays.
 */
function withOwnPlaceCleared(tr: Transaction, item: PmNode, pos: number): Transaction {
  tr.setNodeAttribute(pos, "ownIndent", null);
  const lead = item.firstChild;
  if (lead && "indentLeft" in lead.attrs) {
    tr.setNodeMarkup(pos + 1, undefined, { ...lead.attrs, indent: 0, indentLeft: 0, textIndent: 0 });
  }
  return tr;
}

/**
 * Tab in a list, as Word: the item goes a level deeper and only it moves.
 * Nothing goes past the ninth level, and the key is still consumed there.
 */
const deeperListItem: Command = (state, dispatch) => {
  const at = itemAtSelection(state);
  if (!at) return false;
  if (at.level >= LIST_LEVEL_COUNT - 1) return true;
  return shiftItem(state, at, 1, dispatch);
};

/** Shift-Tab in a list: the item comes back a level, and once at its list's own level, lifts out. */
function shallowerListItem(itemType: NodeType): Command {
  return (state, dispatch) => {
    const at = itemAtSelection(state);
    if (at && itemLevelOffset(at.item) > 0) return shiftItem(state, at, -1, dispatch);
    // Out of a nested list it stays an item, a level up: it takes that level's place.
    if (!at || at.listLevel === 0 || !dispatch) return liftListItem(itemType)(state, dispatch);
    const tr = withOwnPlaceCleared(state.tr, at.item, at.pos);
    return liftListItem(itemType)(state.apply(tr), (lift) => {
      lift.steps.forEach((step) => tr.step(step));
      dispatch(tr.setSelection(Selection.fromJSON(tr.doc, lift.selection.toJSON())));
    });
  };
}

/**
 * Backspace at the start of an item deeper than the top level takes it back a
 * level, as Word does, so repeated presses walk it out to the top level
 * rather than joining it into the item above.
 */
function outdentAtItemStart(itemType: NodeType): Command {
  return (state, dispatch) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset !== 0) return false;
    const itemDepth = $from.depth - 1;
    if (itemDepth < 1 || $from.node(itemDepth).type !== itemType || $from.index(itemDepth) !== 0) return false;
    const at = itemAtSelection(state);
    if (!at || at.level === 0) return false;
    return shallowerListItem(itemType)(state, dispatch);
  };
}

/**
 * Backspace at the start of a line just below a list joins it onto the end of
 * that list's last text, as Word does. Left to the default join, the line
 * would be wrapped into the list as a new item instead.
 */
const joinOntoListAbove: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.depth < 1) return false;
  const index = $from.index($from.depth - 1);
  const above = index > 0 ? $from.node($from.depth - 1).child(index - 1) : null;
  if (!above || !isListType(above.type)) return false;
  const aboveEnd = $from.before($from.depth);
  let lastTextEnd = -1;
  above.descendants((node, pos) => {
    if (node.isTextblock) lastTextEnd = aboveEnd - above.nodeSize + 1 + pos + 1 + node.content.size;
  });
  if (lastTextEnd < 0) return false;
  if (dispatch) dispatch(state.tr.delete(lastTextEnd, $from.pos).scrollIntoView());
  return true;
};

/**
 * The list the caret's paragraph is an item of, as Word's ribbon shows it:
 * the list of the item that holds it. A paragraph in a table inside an item
 * is no item, so it is in no list.
 */
function paragraphList(ancestors: readonly BlockAncestor[]): string | null {
  const [holder, list] = ancestors;
  return holder?.type === "listItem" && list ? list.type : null;
}

const listPdf: PdfNodeHandler = (block, ctx) => ctx.draw.lines(block, ctx);

/** Break the line at the caret: a new item in a list, a new paragraph elsewhere. */
export function splitItemOrBlock(schema: Schema): Command {
  const listItem = schema.nodes["listItem"];
  return listItem ? chainCommands(splitListItem(listItem), splitBlockInheritAttrs) : splitBlockInheritAttrs;
}

/**
 * List — bullet and ordered list support.
 *
 * Nodes added:
 *   bulletList  — unordered list container
 *   orderedList — ordered list container (attrs: order)
 *   listItem    — single list item (content: (paragraph | listItemLead) block*)
 *
 * Keyboard behaviour (matches Google Docs / Word):
 *   Enter           → split list item (exit list when item is empty)
 *   Tab             → sink list item (indent deeper)
 *   Shift-Tab       → lift list item (dedent / exit list)
 *
 * Toolbar:
 *   • Bullet list
 *   1. Ordered list
 */
export const List = Extension.create({
  name: "list",

  // Enter must reach `splitListItem` before Paragraph's `splitBlockInheritAttrs`
  // — which is also the last link in List's own Enter chain, so Paragraph
  // running first would always succeed and no list item would ever split.
  keymapPriority: KeymapPriority.list,

  addNodes() {
    return {
      bulletList: {
        group: "block",
        content: "listItem+",
        attrs: {
          // Where each level puts its items, as its Word numbering defines it: see listNumbering.
          numbering:   { default: null },
          nodeId:      { default: null },
          dataTracked: { default: [] },
        },
        parseDOM: [{ tag: "ul", getAttrs: (dom) => ({ numbering: numberingAttrsFromDom(dom)["numbering"] ?? null }) }],
        toDOM: (node) => ["ul", numberingDomAttrs(node), 0],
        layout: { kind: "transparent", wrap: listWrap },
      },
      orderedList: {
        group: "block",
        content: "listItem+",
        attrs: {
          order:          { default: 1 },
          // How its numbers look and which items count with them: see listNumbering.
          numbering:      { default: null },
          sequence:       { default: null },
          numberingLevel: { default: null },
          restartAt:      { default: null },
          nodeId:         { default: null },
          dataTracked:    { default: [] },
        },
        parseDOM: [
          {
            tag: "ol",
            getAttrs: (dom) => ({
              order: (dom as HTMLOListElement).start ?? 1,
              ...numberingAttrsFromDom(dom),
            }),
          },
        ],
        toDOM: (node) => ["ol", { start: listStart(node), ...numberingDomAttrs(node) }, 0],
        layout: { kind: "transparent", wrap: listWrap },
      },
      listItem: {
        // Its first block is one a list item can lead with — a paragraph, or a
        // heading, which Word numbers as readily — and whatever follows.
        // Paragraph is named first so a new item starts with one, whatever
        // order the extensions were registered in.
        content: "(paragraph | listItemLead) block*",
        defining: true,
        attrs: {
          levelOffset: { default: 0 },
          // Lengths that replace the level's: { left?, hanging? } in px, read through itemIndent.
          ownIndent:   { default: null },
          nodeId:      { default: null },
          dataTracked: { default: [] },
        },
        parseDOM: [{
          tag: "li",
          getAttrs(dom) {
            if (!isHtmlElement(dom)) return { nodeId: null };
            return {
              nodeId: dom.getAttribute("data-node-id") ?? null,
              levelOffset: levelOffsetFrom(dom.getAttribute("data-level-offset")),
              ownIndent: itemIndentFrom(dom),
            };
          },
        }],
        toDOM: (node) => {
          const attrs: Record<string, string> = {};
          if (node.attrs.nodeId) attrs["data-node-id"] = node.attrs.nodeId as string;
          const levelOffset = itemLevelOffset(node);
          if (levelOffset > 0) attrs["data-level-offset"] = String(levelOffset);
          const { left, hanging } = itemIndent(node);
          if (left !== undefined) attrs["data-indent-left"] = String(left);
          if (hanging !== undefined) attrs["data-indent-hanging"] = String(hanging);
          // An item that opens with a hidden paragraph draws no bullet or number
          // elsewhere either; one that holds nothing at all shows nothing.
          if (opensHidden(node)) attrs["style"] = node.childCount === 1 && opensEmptyHidden(node) ? "display:none" : "list-style-type:none";
          return ["li", attrs, 0];
        },
        layout: { kind: "transparent", wrap: listItemWrap },
      },
    };
  },

  addProseMirrorPlugins() {
    const { orderedList } = this.schema.nodes;
    return orderedList ? [keepSequencesApart(orderedList)] : [];
  },

  addKeymap() {
    const { bulletList, orderedList, listItem } = this.schema.nodes;
    return {
      // Chain: liftEmptyBlock exits a list when the item is empty;
      // splitItemOrBlock handles Enter everywhere else.
      Enter: chainCommands(liftEmptyBlock, splitItemOrBlock(this.schema)),
      Tab: deeperListItem,
      "Shift-Tab": shallowerListItem(listItem!),
      Backspace: chainCommands(
        outdentAtItemStart(listItem!),
        joinPastHiddenCounter(listItem!),
        liftAtSequenceBoundary(listItem!),
        joinOntoListAbove,
      ),
      Delete: joinNextPastHiddenCounter(listItem!),
      // Mod-Shift-8: toggle bullet list (⌘⇧8 = • on most keyboards)
      "Mod-Shift-8": makeToggleList(bulletList!, listItem!),
      // Mod-Shift-9: toggle ordered list (⌘⇧9 = ( )
      "Mod-Shift-9": makeToggleList(orderedList!, listItem!),
    };
  },

  addCommands() {
    const { bulletList, orderedList, listItem } = this.schema.nodes;
    return {
      toggleBulletList: () => makeToggleList(bulletList!, listItem!),
      toggleOrderedList: () => makeToggleList(orderedList!, listItem!),
      liftListItem: () => liftListItem(listItem!),
      sinkListItem: () => sinkListItem(listItem!),
      restartNumbering: () => restartNumbering,
      continueNumbering: () => continueNumbering,
      // Callers may pass anything: it is read as far as it is a numbering, and
      // a level that is not one is a level the numbering does not define.
      setListNumbering: (numbering: unknown) => {
        const definition = numberingFrom(numbering);
        return definition ? setListNumbering(definition) : () => false;
      },
    };
  },

  addCopyHtmlTransforms() {
    return [numberCopiedLists];
  },

  addMarkerPainters() {
    return { [LIST_MARKER_PAINTER]: listMarkerPainter };
  },

  addBlockStyles() {
    return {
      list_item: {
        font: "14px",
        spaceBefore: 0,
        spaceAfter: 4,
        align: "left" as const,
      },
    };
  },

  addToolbarItems(): ToolbarItemSpec[] {
    return [
      {
        command: "toggleBulletList",
        label: "•",
        title: "Bullet list (⌘⇧8)",
        group: "list",
        isActive: ({ ancestors }) => paragraphList(ancestors) === "bulletList",
      },
      {
        command: "toggleOrderedList",
        label: "1.",
        title: "Ordered list (⌘⇧9)",
        group: "list",
        isActive: ({ ancestors }) => paragraphList(ancestors) === "orderedList",
      },
    ];
  },

  addSlashCommands(): SlashCommandContribution[] {
    return [{
      items: [
        {
          id: "list.bullet",
          label: "Bullet list",
          description: "Unordered list",
          group: "lists",
          order: 10,
          command: "toggleBulletList",
        },
        {
          id: "list.ordered",
          label: "Ordered list",
          description: "Numbered list",
          group: "lists",
          order: 20,
          command: "toggleOrderedList",
        },
      ],
    }];
  },

  // The inverse of `addExports`' numbering: a `<w:numPr>` on a run of
  // paragraphs is a list, and turning that back into nested nodes is this
  // extension's business because it is this extension that declares them. The
  // walker reads each item's children through `ctx.walkBlocks`, so whatever
  // owns a paragraph or a table inside a list item still renders it.
  addImports() {
    const handler: DocxBlockTransform = (block, _content, ctx) => {
      if (block.type !== "list") return null;
      const listTypeName = block.listType === "bullet" ? "bulletList" : "orderedList";
      const listType = ctx.schema.nodes[listTypeName];
      const listItemType = ctx.schema.nodes["listItem"];
      if (!listType || !listItemType) {
        ctx.diagnostics.warn({
          code: "schema-missing-list",
          message: `Schema has no \`${listTypeName}\` / \`listItem\` — list dropped`,
        });
        return null;
      }

      const items: PmNode[] = [];
      for (const item of block.items) {
        const children = ctx.walkBlocks(item.content);
        if (children.length === 0) continue;
        items.push(listItemType.create({ levelOffset: item.levelOffset ?? 0, ownIndent: item.ownIndent ?? null }, children));
      }
      const ordered = block.listType === "ordered";
      const attrs = {
        ...(block.start !== undefined && ordered ? { order: block.start } : {}),
        ...(block.numbering ? { numbering: block.numbering } : {}),
        ...(block.sequence !== undefined && ordered ? { sequence: block.sequence } : {}),
        ...(block.numberingLevel !== undefined && ordered ? { numberingLevel: block.numberingLevel } : {}),
        ...(block.restartAt && ordered ? { restartAt: block.restartAt } : {}),
      };
      // An ordered list draws its level as its numbering defines it: a Word
      // format Scrivr has no drawing for is drawn in decimal and kept as the
      // level's `source`, and `none` draws nothing, as in Word. Any other
      // list draws bullets.
      if (items.length > 0) {
        const own = ordered ? block.numbering?.levels[block.level ?? 0] : undefined;
        const word = own?.source?.format;
        if (own && word !== undefined && word !== "none" && word !== own.format) {
          ctx.report.changed(block.type, `"${word}" numbering drawn as ${own.format}`);
        }
        if (!ordered && block.format !== undefined && block.format !== "bullet") {
          ctx.report.changed(block.type, `"${block.format}" numbering drawn as bullet`);
        }
      }
      return items.length === 0 ? null : listType.create(attrs, items);
    };

    return { docx: { blocks: { list: handler } } };
  },

  addExports() {
    // Lists need numbering.xml entries + per-paragraph <w:numPr>. The
    // walker visits children before the parent handler runs, so the
    // bulletList/orderedList type isn't visible when each listItem is
    // walked. Pre-compute the per-listItem (numId, ilvl) in
    // onBeforeExport by walking the doc, then the listItem handler reads
    // from that map. A list in a sequence takes its levels from the
    // sequence's numbering, any other from listLevel, as layout does, so each
    // level's format, glyph and indent match the screen.
    const onBeforeExport = (ctx: DocxContext) => {
      const itemMap = ctx.shared.getOrInit<Map<PmNode, ListItemDocxInfo>>(
        LIST_ITEMS_KEY,
        () => new Map(),
      );

      // A list outside any sequence counts on its own, as on screen. A list nested in
      // one of the same kind numbers at its level in that list's numbering,
      // which Word restarts under each parent item; any other has its own,
      // since Word restarts a level only under its own numbering's items; it
      // starts at the list's own first number, at the level it sits at. An
      // ordered one is a sequence of its own, with its own definition: Word
      // counts every list on one definition together.
      const numIdFor = (list: PmNode, listPos: number, kind: ListKind, parent: { kind: ListKind; numId: number } | null, level: number): number =>
        parent && parent.kind === kind
          ? parent.numId
          : ctx.numbering.getOrCreate({
              type: kind,
              levels: docxLevels(kind, listNumberingOf(list)),
              instance: list,
              ...(kind === "ordered" ? { start: listStart(list), level, sequence: `list:${listPos}` } : {}),
            }).numId;

      // A list in a sequence takes the sequence's numbering, at the level the
      // sequence counts each item at; one that restarts it, a numbering of its
      // own over the same definition. Its definition is the first list's.
      const doc = ctx.editor.getState().doc;
      const resolved = resolveListNumbering(doc);
      const sequencedNumId = (list: PmNode, count: ListCount): number => {
        const restartAt = restartAtOf(list);
        return ctx.numbering.getOrCreate({
          type: "ordered",
          levels: docxLevels("ordered", count.numbering),
          sequence: count.sequence,
          ...(restartAt.size > 0 ? { instance: list, restartAt } : {}),
        }).numId;
      };

      // Where the walk is; every field is null outside any list.
      type Scope = {
        /** The unsequenced list a nested list of the same kind continues the numId of. */
        parent: { kind: ListKind; numId: number } | null;
        /** The list's kind and numbering, which place its items. */
        list: { kind: ListKind; numbering: ListNumbering | null } | null;
        listLevel: number | null;
        /** The list's numId, while its items come next. */
        listNumId: number | null;
      };
      const outside: Scope = { parent: null, list: null, listLevel: null, listNumId: null };
      const walk = (node: PmNode, pos: number, scope: Scope) => {
        const kind = listKind(node);
        let inside: Scope = scope;
        const ownLevel = nestedListLevel(scope.listLevel);
        const count = kind === "ordered" ? listCountAt(doc, pos) : null;
        const list = kind ? { kind, numbering: listNumberingOf(node) } : null;
        if (count) {
          inside = { parent: null, list, listLevel: ownLevel, listNumId: sequencedNumId(node, count) };
        } else if (kind) {
          const numId = numIdFor(node, pos, kind, scope.parent, Math.min(ownLevel, LIST_LEVEL_COUNT - 1));
          inside = { parent: { kind, numId }, list, listLevel: ownLevel, listNumId: numId };
        } else if (scope.listNumId !== null && scope.listLevel !== null && scope.list && node.type.name === "listItem") {
          const numbered = resolved.get(pos);
          const depth = itemLevel(node, scope.listLevel);
          itemMap.set(node, {
            numId: scope.listNumId,
            ilvl: numbered?.level ?? depth,
            place: itemPlace(node, scope.list.kind, depth, scope.list.numbering, numbered),
          });
          inside = { ...scope, listNumId: null };
        }
        // A region of a composite (a table's cell) starts its lists over, as
        // layout and the numbering do.
        if (nodeLayout(node.type).kind === "composite") inside = outside;
        node.forEach((child, offset) => walk(child, pos + 1 + offset, inside));
      };
      doc.forEach((child, offset) => walk(child, offset, outside));
    };

    // bulletList / orderedList don't emit their own element — Word lists are
    // a flat sequence of <w:p> elements that reference the same numId. The
    // wrapper handlers pass children through; listItem numbers its first
    // <w:p> and indents the rest as continuation paragraphs.
    const listPassthrough: DocxNodeHandler = (_node, children) => children;

    const listItemHandler: DocxNodeHandler = (node, children, ctx) => {
      const info = ctx.shared.get<Map<PmNode, ListItemDocxInfo>>(LIST_ITEMS_KEY)?.get(node);
      if (!info || children.length === 0 || !node.firstChild) return children;
      const lead = node.firstChild;
      const placed = ctx.shared.getOrInit(PLACED_KEY, () => new WeakSet<XmlNode>());
      const own = itemIndent(node);
      return children.map((child, i) => {
        const block = i === 0
          ? numbered(child, info, lead, own)
          : indentToItemText(child, info.place.at, ctx.textWidthTwips, placed);
        placed.add(block);
        return block;
      });
    };

    // A whole list is one semantic unit — the walker never descends into
    // listItems, so only the wrappers register. text/markdown come from the
    // shared serializer, which writes a list in a sequence with Word's numbers.
    const listSemanticHandler: SemanticNodeHandler = () => ({ type: "list" });

    return {
      docx: {
        onBeforeExport,
        nodes: {
          bulletList: listPassthrough,
          orderedList: listPassthrough,
          listItem: listItemHandler,
        },
      },
      pdf: {
        nodes: {
          bulletList: listPdf,
          orderedList: listPdf,
          listItem: listPdf,
        },
      },
      semantic: {
        nodes: {
          bulletList: listSemanticHandler,
          orderedList: listSemanticHandler,
        },
      },
    };
  },

  addInputRules() {
    const { bulletList, orderedList, listItem } = this.schema.nodes;
    const rules = [];
    if (bulletList && listItem) {
      // "- " or "* " at start of paragraph → bullet list
      rules.push(wrappingInputRule(/^\s*([-*])\s$/, bulletList));
    }
    if (orderedList && listItem) {
      // "1. " at start → ordered list (number is preserved as the start attr)
      rules.push(
        wrappingInputRule(
          /^(\d+)\.\s$/,
          orderedList,
          (match) => ({ order: +match[1]! }),
          // Joins the list before it when the typed number is the one it would show next.
          (match, node) => listStart(node) + node.childCount === Number(match[1]),
        ),
      );
    }
    return rules;
  },

  addMarkdownParserTokens() {
    return {
      bullet_list: { block: "bulletList" },
      ordered_list: {
        block: "orderedList",
        getAttrs: (tok) => ({ order: +(tok.attrGet("start") ?? 1) }),
      },
      list_item: { block: "listItem" },
    };
  },

  addMarkdownSerializerRules() {
    return {
      nodes: {
        bulletList(state, node) {
          const { shown, unmarked } = itemsShown(node);
          renderShownList(state, shown, unmarked, "  ", (i) => (unmarked[i] ? "  " : "- "));
        },
        orderedList(state, node) {
          if (writeSequencedList(state, node)) return;
          const start = listStart(node);
          const { shown, places, unmarked } = itemsShown(node);
          const maxW = String(start + node.childCount - 1).length;
          const pad = " ".repeat(maxW + 2);
          renderShownList(state, shown, unmarked, pad, (i) => {
            if (unmarked[i]) return pad;
            const n = String(start + (places[i] ?? i));
            return " ".repeat(maxW - n.length) + n + ". ";
          });
        },
        listItem(state, node) {
          state.renderContent(node);
        },
      },
    };
  },
});

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    list: {
      /** Toggle a bullet list at the current block. */
      toggleBulletList: () => ReturnType;
      /** Toggle an ordered list at the current block. */
      toggleOrderedList: () => ReturnType;
      /** Lift a list item out of its list. */
      liftListItem: () => ReturnType;
      /** Sink a list item into a nested list. */
      sinkListItem: () => ReturnType;
      /** Word's "Restart at 1": the count starts over at the caret's item. */
      restartNumbering: () => ReturnType;
      /** Word's "Continue numbering": the caret's list counts on from the one before it that looks the same. */
      continueNumbering: () => ReturnType;
      /** Sets how the caret's sequence is numbered, on every list in it. */
      setListNumbering: (numbering: ListNumbering) => ReturnType;
    };
  }

  interface NodeAttributes {
    bulletList: {
      /** Where each level puts its items, as its Word numbering defines it. */
      numbering?: ListNumbering | null;
    };
    orderedList: {
      /** Starting number for the ordered list. */
      order?: number;
      /** How its numbers look; read with `resolveListNumbering`. */
      numbering?: ListNumbering | null;
      /** The sequence its items count in; lists of one sequence count together. */
      sequence?: string | null;
      /** The sequence level of the list's own items. */
      numberingLevel?: number | null;
      /** Where its first item restarts the sequence, by level. */
      restartAt?: (number | null)[] | null;
    };
    listItem: {
      /** Levels deeper than its list it sits. */
      levelOffset?: number;
      /** Its own indent in place of its level's; read with `itemIndent`. */
      ownIndent?: ItemIndent | null;
    };
  }
}
