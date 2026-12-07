/**
 * How `List` lays out and paints: the wrappers that indent and number its
 * items, and the painters that draw its markers on canvas and in PDF.
 */
import type { Node as PmNode } from "prosemirror-model";
import type { WrapperLayout } from "../../layout/BlockRegistry";
import type { BlockMarker, MarkerPainter, PlacedMarker } from "../../layout/markers";
import type { PdfDrawSurface } from "../../exports/pdf";
import { compositeColor, parseCssColor, type Rgb } from "../../model/cssColor";
import { listKind, type ListKind } from "../../model/lists";
import {
  bulletBox,
  bulletShape,
  itemLevel,
  LIST_MARKER_HANGING,
  bulletMarker,
  listLevel,
  nestedListLevel,
  type BulletShape,
} from "./listLevels";
import { itemIndent, listNumberingOf, resolveListNumbering, type ListNumbering, type ResolvedListItem } from "./listNumbering";
import { opensHidden } from "../../model/hiddenParagraph";
import { defaultTabStop } from "../../model/defaultTabStop";
import { textblockIndent } from "../../model/textblockIndent";

/** The key List's markers are painted under. */
export const LIST_MARKER_PAINTER = "list";

/**
 * What the list wrappers read from the document: every numbered item, by
 * position. A class, so a wrapper can tell it from anything else in its scope.
 */
/** The document's numbered items, and the default tab stops a number's text goes on to. */
class DocumentNumbering {
  constructor(
    readonly items: ReadonlyMap<number, ResolvedListItem>,
    readonly tabStop: number,
  ) {}
}

/** What a list hands down to its items. */
class ListFrame {
  constructor(
    readonly level: number,
    readonly kind: ListKind,
    /** How far in the item holding this list sits its text; 0 for a top-level list. */
    readonly at: number,
    /** Where its numbering puts each level; a bullet list's own, as an ordered list's sequence counts it. */
    readonly numbering: ListNumbering | null,
  ) {}
}

/** What an item hands down to its blocks and the lists nested in it. */
class ItemFrame {
  constructor(
    /** The level of the list the item is in, which a list nested in it counts from. */
    readonly listLevel: number,
    /** How far in its text sits. */
    readonly at: number,
    /** How much further in that is than its list. */
    readonly indent: number,
    readonly marker: BlockMarker | null,
  ) {}
}

/** A bullet or number hung `hanging` before its item's text, its text going on to the next of `tabStop`s past it. */
function listBlockMarker(text: string, hanging: number, tabStop: number | undefined): BlockMarker {
  const shape = bulletShape(text);
  return {
    painter: LIST_MARKER_PAINTER,
    data: text,
    hanging,
    ...(tabStop !== undefined ? { tabStop } : {}),
    width: (face, measurer) => (shape ? bulletBox(face.size).size : measurer.measureWidth(text, face.font)),
  };
}

/** Where a level puts an item's text, how far before it the marker hangs, and the marker's text. */
interface LevelPlace {
  at: number;
  hanging: number;
  marker: string;
}

/**
 * Where a bullet item's text sits and the bullet it hangs, by its depth:
 * where its list's numbering puts the level, or the built-in place. A level
 * the numbering leaves undefined draws no bullet, as in Word.
 */
function bulletItem(depth: number, numbering: ListNumbering | null): LevelPlace {
  const level = numbering ? numbering.levels[depth] ?? null : undefined;
  return {
    at: level?.indent?.left ?? listLevel(depth).textIndent,
    hanging: level?.indent?.hanging ?? LIST_MARKER_HANGING,
    marker: level === null ? "" : bulletMarker(depth),
  };
}

/** Where a numbered item's text sits and the number it hangs, as its sequence counts it. */
function numberedItem(resolved: ResolvedListItem | undefined, depth: number): LevelPlace {
  if (!resolved) return { at: listLevel(depth).textIndent, hanging: LIST_MARKER_HANGING, marker: "" };
  return { at: resolved.indent.left, hanging: resolved.indent.hanging, marker: resolved.marker };
}

/**
 * Where an item sits, as layout draws it and DOCX export writes it: its text,
 * from the content edge, is its own left where it sets one, else its level's;
 * its marker hangs by its own hang, else its level's, moved by its lead
 * paragraph's first-line indent, as Word's first line moves a numbered
 * paragraph's number. `marker` is the level's text, empty for none.
 */
export function itemPlace(
  item: PmNode,
  kind: ListKind,
  depth: number,
  numbering: ListNumbering | null,
  resolved: ResolvedListItem | undefined,
): LevelPlace {
  const level = kind === "bullet" ? bulletItem(depth, numbering) : numberedItem(resolved, depth);
  const own = itemIndent(item);
  const leadFirstLine = item.firstChild ? textblockIndent(item.firstChild).firstLine : 0;
  return { at: own.left ?? level.at, hanging: (own.hanging ?? level.hanging) - leadFirstLine, marker: level.marker };
}

/** A list nests one level below the item holding it. */
export const listWrap: WrapperLayout = {
  fromDocument: (doc) => ({ listNumbering: new DocumentNumbering(resolveListNumbering(doc), defaultTabStop(doc)) }),
  enter(node, outer) {
    const kind = listKind(node) ?? "bullet";
    const holder = outer["listItem"];
    const level = nestedListLevel(holder instanceof ItemFrame ? holder.listLevel : null);
    return { ...outer, list: new ListFrame(level, kind, holder instanceof ItemFrame ? holder.at : 0, listNumberingOf(node)) };
  },
  place: () => ({ indent: 0 }),
};

/**
 * Every block of an item sits at its level's text indent, and the item's
 * first block carries its marker. A paragraph takes the list's spacing; a
 * heading or code block keeps its own.
 */
export const listItemWrap: WrapperLayout = {
  enter(node, outer, pos) {
    const list = outer["list"];
    if (!(list instanceof ListFrame)) return outer;
    const numbering = outer["listNumbering"];
    const document = numbering instanceof DocumentNumbering ? numbering : null;
    const { at, hanging, marker: text } = itemPlace(node, list.kind, itemLevel(node, list.level), list.numbering, document?.items.get(pos));
    // Word hides an item's marker with the paragraph it hides.
    const marker = text && !opensHidden(node) ? listBlockMarker(text, hanging, document?.tabStop) : null;
    return { ...outer, listItem: new ItemFrame(list.level, at, at - list.at, marker) };
  },
  place(block, index, scope) {
    const item = scope["listItem"];
    if (!(item instanceof ItemFrame)) return { indent: 0 };
    return {
      indent: item.indent,
      ...(index === 0 && item.marker ? { marker: item.marker } : {}),
      ...(block.type.name === "paragraph" ? { styleKey: "list_item" } : {}),
    };
  },
};

type CanvasBullet = (ctx: CanvasRenderingContext2D, left: number, centerY: number, fontSize: number) => void;

const CANVAS_BULLETS: Record<BulletShape, CanvasBullet> = {
  disc: (ctx, left, centerY, fontSize) => {
    const radius = bulletBox(fontSize).size / 2;
    ctx.beginPath();
    ctx.arc(left + radius, centerY, radius, 0, Math.PI * 2);
    ctx.fill();
  },
  circle: (ctx, left, centerY, fontSize) => {
    const { size, stroke } = bulletBox(fontSize);
    const radius = size / 2;
    ctx.beginPath();
    ctx.lineWidth = stroke;
    ctx.arc(left + radius, centerY, radius - stroke / 2, 0, Math.PI * 2);
    ctx.stroke();
  },
  square: (ctx, left, centerY, fontSize) => {
    const { size } = bulletBox(fontSize);
    ctx.fillRect(left, centerY - size / 2, size, size);
  },
};

type PdfBullet = (draw: PdfDrawSurface, left: number, centerY: number, fontSize: number, color: Rgb) => void;

/** The canvas's shapes, in PDF: a standard PDF font cannot encode `◦` or `▪`. */
const PDF_BULLETS: Record<BulletShape, PdfBullet> = {
  disc: (draw, left, centerY, fontSize, color) => {
    const radius = bulletBox(fontSize).size / 2;
    draw.ellipse({ center: { x: left + radius, y: centerY }, radiusX: radius, radiusY: radius, color });
  },
  circle: (draw, left, centerY, fontSize, color) => {
    const { size, stroke } = bulletBox(fontSize);
    const ring = size / 2 - stroke / 2;
    draw.ellipse({ center: { x: left + size / 2, y: centerY }, radiusX: ring, radiusY: ring, border: { color, widthPx: stroke } });
  },
  square: (draw, left, centerY, fontSize, color) => {
    const { size } = bulletBox(fontSize);
    draw.rect({ x: left, y: centerY - size / 2, width: size, height: size, color });
  },
};

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** A CSS colour as the PDF paints it: composited over the white page, black when unreadable. */
function pdfColor(css: string): Rgb {
  const parsed = parseCssColor(css);
  return parsed ? compositeColor(parsed, WHITE) : BLACK;
}

const centerOf = (marker: PlacedMarker): number => marker.baseline - bulletBox(marker.size).centerAboveBaseline;

/**
 * Draws a bullet as its shape and a number as text, with its left edge at the
 * marker's `x` on its baseline, in each surface's own theme `marker` colour.
 */
export const listMarkerPainter: MarkerPainter = {
  canvas(ctx, marker, theme) {
    if (typeof marker.data !== "string") return;
    ctx.fillStyle = theme.marker;
    ctx.strokeStyle = theme.marker;
    const shape = bulletShape(marker.data);
    if (shape) {
      CANVAS_BULLETS[shape](ctx, marker.x, centerOf(marker), marker.size);
      return;
    }
    ctx.font = marker.font;
    ctx.textAlign = "left";
    ctx.fillText(marker.data, marker.x, marker.baseline);
  },
  pdf(marker, ctx) {
    if (typeof marker.data !== "string") return;
    const fill = pdfColor(ctx.theme.marker);
    const shape = bulletShape(marker.data);
    if (shape) {
      PDF_BULLETS[shape](ctx.draw, marker.x, centerOf(marker), marker.size, fill);
      return;
    }
    ctx.draw.text({
      text: marker.data,
      x: marker.x,
      baselineY: marker.baseline,
      sizePx: marker.size,
      font: { cssFont: marker.font, ...(marker.resolution !== undefined ? { resolution: marker.resolution } : {}) },
      color: fill,
    });
  },
};
