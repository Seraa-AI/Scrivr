import { Extension } from "../Extension";
import { imagePlacementAttrs, imagePlacementOf } from "./imagePlacement";
import type { PdfEmbedSource, PdfNodeHandler } from "../../exports/pdf";
import { NodeSelection, type Command } from "prosemirror-state";
import type { InlineStrategy } from "../../layout/BlockRegistry";
import type { IEditor } from "../types";
import { getHandles } from "../../renderer/ResizeController";
import type { SelectionBehavior } from "../../selection/types";
import type { Node as PmNode } from "prosemirror-model";
import type { ResolvedTheme } from "../../model/theme";
import { safeImageUrl } from "../../model/safeUrl";
import { getNodeAttrs } from "../../model/getNodeAttrs";
import { DEFAULT_WRAP_DISTANCE, isWrapDistance, wrapDistanceOf, type WrapDistance } from "../../layout/AnchoredObjects";
import {
  xml,
  pxToEmu,
  type DocxContext,
  type DocxImageInline,
  type DocxInlineTransform,
  type DocxNodeHandler,
  type XmlNode,
} from "../../exports/docx";
import type { SemanticNodeHandler } from "../../exports/semantic";

// ── HTML placement round-trip ─────────────────────────────────────────────────

/**
 * How an image's placement attrs cross an HTML boundary — copy to the clipboard
 * and paste back, or any other `toDOM`/`parseDOM` trip.
 *
 * `<img>` has no native spelling for wrapping or anchoring, so these ride as
 * `data-*` attributes. One declaration drives both directions: a placement attr
 * added here round-trips, and there is no second list to forget to update.
 *
 * `src`/`alt`/`width`/`height` are handled separately — they map to real `<img>`
 * attributes and carry the URL-safety gate. `nodeId` is deliberately absent: a
 * pasted image is a new node and gets a fresh identity.
 */
const PLACEMENT_TEXT_ATTRS = {
  wrapMode: "data-wrap-mode",
  positionMode: "data-position-mode",
  xAlign: "data-x-align",
  verticalAlign: "data-vertical-align",
} as const;

/**
 * The values each placement attr may hold. Pasted HTML is foreign input, and
 * layout dispatches on these by identity — `PageLayout` treats any `wrapMode`
 * that is not `"inline"` as an anchored object — so an unrecognised string
 * would enter the document as an out-of-enum value that no wrap branch handles.
 * A value outside its set is dropped, falling back to the schema default.
 */
const PLACEMENT_TEXT_VALUES: Record<
  keyof typeof PLACEMENT_TEXT_ATTRS,
  readonly string[]
> = {
  wrapMode: ["inline", "square", "top-bottom", "behind", "front"],
  positionMode: ["move-with-text"],
  xAlign: ["left", "center", "right", "custom"],
  verticalAlign: ["baseline", "top", "middle", "bottom"],
};

const PLACEMENT_NUMBER_ATTRS = {
  x: "data-x",
  yOffset: "data-y-offset",
  zIndex: "data-z-index",
} as const;

/** An image's wrap distance as `data-margin`: one number, or four, top right bottom left, as in CSS. */
function writeMargin(margin: unknown): string | null {
  if (typeof margin === "number") return String(margin);
  return isWrapDistance(margin) ? [margin.top, margin.right, margin.bottom, margin.left].join(" ") : null;
}

/** A `data-margin` read back: one distance or one per side, none negative; null for anything else. */
function readMargin(value: string): number | WrapDistance | null {
  const numbers = value.trim().split(/\s+/).map(Number);
  const [top, right, bottom, left] = numbers;
  if (numbers.length === 1) return top !== undefined && Number.isFinite(top) && top >= 0 ? top : null;
  const perSide = { top, right, bottom, left };
  return numbers.length === 4 && isWrapDistance(perSide) ? perSide : null;
}

/** Placement attrs as DOM attributes. Null-valued attrs (e.g. an unset custom x) are omitted. */
function writePlacementAttrs(node: PmNode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [attr, domAttr] of Object.entries(PLACEMENT_TEXT_ATTRS)) {
    const value = node.attrs[attr];
    if (typeof value === "string") out[domAttr] = value;
  }
  for (const [attr, domAttr] of Object.entries(PLACEMENT_NUMBER_ATTRS)) {
    const value = node.attrs[attr];
    if (typeof value === "number") out[domAttr] = String(value);
  }
  const margin = writeMargin(node.attrs["margin"]);
  if (margin !== null) out["data-margin"] = margin;
  return out;
}

/** Placement attrs read back off an element. Absent, unparseable, or out-of-range ones fall through to the schema defaults. */
function readPlacementAttrs(dom: Element): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [attr, domAttr] of Object.entries(PLACEMENT_TEXT_ATTRS)) {
    const value = dom.getAttribute(domAttr);
    if (value === null) continue;
    const allowed = PLACEMENT_TEXT_VALUES[attr as keyof typeof PLACEMENT_TEXT_ATTRS];
    if (allowed.includes(value)) out[attr] = value;
  }
  for (const [attr, domAttr] of Object.entries(PLACEMENT_NUMBER_ATTRS)) {
    const value = dom.getAttribute(domAttr);
    if (value === null) continue;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) continue;
    out[attr] = parsed;
  }
  const rawMargin = dom.getAttribute("data-margin");
  const margin = rawMargin === null ? null : readMargin(rawMargin);
  if (margin !== null) out["margin"] = margin;
  return out;
}

// ── Image cache ───────────────────────────────────────────────────────────────

type CacheEntry = HTMLImageElement | "loading" | "error";
const imageCache = new Map<string, CacheEntry>();
const redrawCallbacks = new Set<() => void>();

/** The loaded image at `src`, or null while it loads — `onImageLoad` hears when it lands. */
export function getCachedImage(src: string): HTMLImageElement | null {
  const entry = imageCache.get(src);
  if (entry instanceof HTMLImageElement) return entry;
  if (entry === "loading" || entry === "error") return null;

  imageCache.set(src, "loading");
  const img = new globalThis.Image();
  img.onload = () => {
    imageCache.set(src, img);
    redrawCallbacks.forEach((cb) => cb());
  };
  img.onerror = () => {
    imageCache.set(src, "error");
  };
  img.crossOrigin = "anonymous";
  img.src = src;
  return null;
}

/** Hear each image `getCachedImage` started loading land. Returns the unsubscribe. */
export function onImageLoad(cb: () => void): () => void {
  redrawCallbacks.add(cb);
  return () => {
    redrawCallbacks.delete(cb);
  };
}

// ── Inline image strategy ─────────────────────────────────────────────────────

function createInlineImageStrategy(): InlineStrategy {
  return {
    verticalAlign: "baseline" as const,
    render(
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      width: number,
      height: number,
      node: PmNode,
      theme: ResolvedTheme,
    ): void {
      // Zero-size anchor spans for floating images — nothing to draw.
      if (width <= 0 || height <= 0) return;

      const src = node.attrs["src"] as string | undefined;
      const alt = (node.attrs["alt"] as string | undefined) ?? "";

      ctx.save();

      if (src) {
        const img = getCachedImage(src);
        if (img) {
          // Draw the image stretched to fill the exact box dimensions.
          // For inline images the box matches attrs.width × attrs.height.
          // For floats the box comes from FloatLayout (e.g. full content
          // width for break mode), so the image fills the full area.
          ctx.drawImage(img, x, y, width, height);
        } else {
          drawPlaceholder(ctx, x, y, width, height, alt || "Loading…", theme);
        }
      } else {
        drawPlaceholder(ctx, x, y, width, height, "Image", theme);
      }

      ctx.strokeStyle = theme.imagePlaceholderBorder;
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, width, height);

      ctx.restore();
    },
  };
}

function drawPlaceholder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  theme: ResolvedTheme,
): void {
  ctx.fillStyle = theme.imagePlaceholderBg;
  ctx.fillRect(x, y, w, h);

  const cx = x + w / 2;
  const cy = y + h / 2 - 10;
  const r = Math.min(20, h / 6);
  ctx.fillStyle = theme.imagePlaceholderText;
  ctx.beginPath();
  ctx.arc(cx - r * 0.4, cy - r * 0.3, r * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - r * 1.2, cy + r * 0.8);
  ctx.lineTo(cx, cy - r * 0.8);
  ctx.lineTo(cx + r * 1.2, cy + r * 0.8);
  ctx.closePath();
  ctx.fill();

  ctx.font = "12px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + w / 2, y + h / 2 + 18, w - 16);
}

// ── Insert command ────────────────────────────────────────────────────────────

function insertImage(): Command {
  return (state, dispatch) => {
    const imageType = state.schema.nodes["image"];
    if (!imageType) return false;
    if (!dispatch) return true;

    const raw = window.prompt("Image URL:", "https://");
    // Ingestion-time URL validation — see model/safeUrl.ts. Rejects
    // javascript:, vbscript:, file:, and any non-allowlisted scheme before
    // the node lands in the document; inline raster data URLs are allowed.
    const src = safeImageUrl(raw);
    if (src === null) return false;

    // Insert inline at the current cursor position (inside the paragraph)
    const node = imageType.create({ src, alt: "" });
    const tr = state.tr.replaceSelectionWith(node).scrollIntoView();
    dispatch(tr);
    return true;
  };
}

// ── DOCX export ───────────────────────────────────────────────────────────────
//
// Pipeline:
//   onBeforeExport — async — walks the doc, fetches unique image srcs,
//     registers media + rels via ctx, stores Map<src, ImageRecord> under
//     `ctx.shared["docx:images"]`.
//   nodes.image — sync — reads the record and emits <w:drawing> with
//     <wp:inline> (inline mode) or <wp:anchor> (the four float modes).
//
// Wrap-mode mapping (Scrivr → OOXML):
//   inline      → <wp:inline> (atom inside <w:r>)
//   square      → <wp:anchor> + <wp:wrapSquare wrapText="bothSides"/>
//   top-bottom  → <wp:anchor> + <wp:wrapTopAndBottom/>
//   behind      → <wp:anchor behindDoc="1"> + <wp:wrapNone/>
//   front       → <wp:anchor behindDoc="0"> + <wp:wrapNone/>

interface SniffedFormat {
  contentType: string;
  ext: string;
}

function sniffImageContentType(bytes: Uint8Array): SniffedFormat {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { contentType: "image/png", ext: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: "image/jpeg", ext: "jpg" };
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { contentType: "image/gif", ext: "gif" };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { contentType: "image/webp", ext: "webp" };
  }
  return { contentType: "image/png", ext: "png" };
}

async function fetchImageBytes(src: string): Promise<Uint8Array | null> {
  try {
    if (src.startsWith("data:")) {
      const idx = src.indexOf(",");
      if (idx < 0) return null;
      const meta = src.slice(0, idx);
      const payload = src.slice(idx + 1);
      if (meta.endsWith(";base64")) {
        const binary = atob(payload);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
      }
      return new TextEncoder().encode(decodeURIComponent(payload));
    }
    const res = await fetch(src);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

interface DocxImageRecord {
  src: string;
  filename: string;
  width: number;
  height: number;
}

type DocxImageMap = Map<string, DocxImageRecord>;
const DOCX_IMAGES_KEY = "docx:images";

function readPositiveInt(raw: unknown, fallback: number): number {
  return typeof raw === "number" && raw > 0 ? Math.round(raw) : fallback;
}

function readString(raw: unknown): string | undefined {
  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

function collectImageSrcs(doc: PmNode): string[] {
  const seen = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "image") {
      const src = readString(node.attrs["src"]);
      if (src) seen.add(src);
    }
  });
  return Array.from(seen);
}

/**
 * Fetch every image in `doc`, register the bytes as `word/media/*`, and record
 * `{src → filename}` in the shared map so the sync `image` handler can emit a
 * `<w:drawing>` for it. Media is a document-global pool (deduped by src), but
 * the *relationship* is allocated later, at emit time, into whichever OPC part
 * references the image — so this pre-pass deliberately does NOT touch rels.
 *
 * Exported so contributions that render their own sub-documents (headers,
 * footers, footnotes) can prepare their images through the same fetch/sniff
 * path from their own async `onBeforeExport`, without the Image extension
 * knowing those surfaces exist.
 */
export async function prepareDocxImages(ctx: DocxContext, doc: PmNode): Promise<void> {
  const srcs = collectImageSrcs(doc);
  if (srcs.length === 0) return;

  const map = ctx.shared.getOrInit<DocxImageMap>(DOCX_IMAGES_KEY, () => new Map());
  const DEFAULT_WIDTH = 200;
  const DEFAULT_HEIGHT = 200;

  await Promise.all(
    srcs.map(async (src) => {
      if (map.has(src)) return;
      const bytes = await fetchImageBytes(src);
      if (!bytes) {
        ctx.diagnostics.warn({
          code: "image-fetch-failed",
          message: `Could not fetch image: ${src}`,
          nodeType: "image",
        });
        return;
      }
      const { contentType, ext } = sniffImageContentType(bytes);
      const filename = ctx.media.add({ data: bytes, contentType, ext });
      map.set(src, { src, filename, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
    }),
  );
}

async function imageOnBeforeDocxExport(ctx: DocxContext): Promise<void> {
  await prepareDocxImages(ctx, ctx.editor.getState().doc);
}

const NS_WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";

const DOCX_NEXT_PIC_ID_KEY = "docx:nextPicId";

interface DocxPicIdBox {
  n: number;
}

/**
 * Per-export monotonic counter for `<wp:docPr id="...">`. Lives on
 * `ctx.shared` so each export starts at 1 — a module-level counter would
 * leak state across exports in the same process and break determinism.
 */
function nextDocxPicId(ctx: DocxContext): string {
  const box = ctx.shared.getOrInit<DocxPicIdBox>(
    DOCX_NEXT_PIC_ID_KEY,
    () => ({ n: 1 }),
  );
  const id = box.n;
  box.n++;
  return String(id);
}

function buildPicGraphic(
  filename: string, relId: string, widthPx: number, heightPx: number,
): XmlNode {
  const cx = String(pxToEmu(widthPx));
  const cy = String(pxToEmu(heightPx));
  return xml("a:graphic", { "xmlns:a": NS_A }, [
    xml("a:graphicData", { uri: NS_PIC }, [
      xml("pic:pic", { "xmlns:pic": NS_PIC }, [
        xml("pic:nvPicPr", undefined, [
          xml("pic:cNvPr", { id: "0", name: filename }),
          xml("pic:cNvPicPr"),
        ]),
        xml("pic:blipFill", undefined, [
          xml("a:blip", { "r:embed": relId }),
          xml("a:stretch", undefined, [xml("a:fillRect")]),
        ]),
        xml("pic:spPr", undefined, [
          xml("a:xfrm", undefined, [
            xml("a:off", { x: "0", y: "0" }),
            xml("a:ext", { cx, cy }),
          ]),
          xml("a:prstGeom", { prst: "rect" }, [xml("a:avLst")]),
        ]),
      ]),
    ]),
  ]);
}

function buildInlineDrawing(
  ctx: DocxContext, filename: string, relId: string, widthPx: number, heightPx: number,
): XmlNode {
  const cx = String(pxToEmu(widthPx));
  const cy = String(pxToEmu(heightPx));
  const id = nextDocxPicId(ctx);
  return xml("w:drawing", undefined, [
    xml("wp:inline", { "xmlns:wp": NS_WP, distT: "0", distB: "0", distL: "0", distR: "0" }, [
      xml("wp:extent", { cx, cy }),
      xml("wp:effectExtent", { l: "0", t: "0", r: "0", b: "0" }),
      xml("wp:docPr", { id, name: `Picture ${id}` }),
      xml("wp:cNvGraphicFramePr", undefined, [
        xml("a:graphicFrameLocks", { "xmlns:a": NS_A, noChangeAspect: "1" }),
      ]),
      buildPicGraphic(filename, relId, widthPx, heightPx),
    ]),
  ]);
}

interface AnchorAttrs {
  wrapMode: string;
  xAlign: string;
  xCustom?: number;
  yOffset: number;
  distance: WrapDistance;
}

function buildAnchoredDrawing(
  ctx: DocxContext, filename: string, relId: string, widthPx: number, heightPx: number, anchor: AnchorAttrs,
): XmlNode {
  const cx = String(pxToEmu(widthPx));
  const cy = String(pxToEmu(heightPx));
  const id = nextDocxPicId(ctx);
  const toEmu = (px: number) => String(pxToEmu(px));
  const behindDoc = anchor.wrapMode === "behind" ? "1" : "0";
  // Layout moves a square image below earlier square images it would overlap;
  // Word does the same only when overlap is disallowed.
  const allowOverlap = anchor.wrapMode === "square" ? "0" : "1";

  const positionH = ((): XmlNode => {
    if (typeof anchor.xCustom === "number") {
      return xml("wp:positionH", { relativeFrom: "column" }, [
        xml("wp:posOffset", undefined, [String(pxToEmu(anchor.xCustom))]),
      ]);
    }
    const align =
      anchor.xAlign === "center" ? "center" :
      anchor.xAlign === "right"  ? "right"  :
      "left";
    return xml("wp:positionH", { relativeFrom: "column" }, [
      xml("wp:align", undefined, [align]),
    ]);
  })();

  const positionV = xml("wp:positionV", { relativeFrom: "paragraph" }, [
    xml("wp:posOffset", undefined, [String(pxToEmu(anchor.yOffset))]),
  ]);

  const wrapEl = ((): XmlNode => {
    if (anchor.wrapMode === "square") return xml("wp:wrapSquare", { wrapText: "bothSides" });
    if (anchor.wrapMode === "top-bottom") return xml("wp:wrapTopAndBottom");
    return xml("wp:wrapNone");
  })();

  return xml("w:drawing", undefined, [
    xml(
      "wp:anchor",
      {
        "xmlns:wp": NS_WP,
        distT: toEmu(anchor.distance.top), distB: toEmu(anchor.distance.bottom),
        distL: toEmu(anchor.distance.left), distR: toEmu(anchor.distance.right),
        simplePos: "0", relativeHeight: "0", behindDoc,
        locked: "0", layoutInCell: "1", allowOverlap,
      },
      [
        xml("wp:simplePos", { x: "0", y: "0" }),
        positionH,
        positionV,
        xml("wp:extent", { cx, cy }),
        xml("wp:effectExtent", { l: "0", t: "0", r: "0", b: "0" }),
        wrapEl,
        xml("wp:docPr", { id, name: `Picture ${id}` }),
        xml("wp:cNvGraphicFramePr", undefined, [
          xml("a:graphicFrameLocks", { "xmlns:a": NS_A, noChangeAspect: "1" }),
        ]),
        buildPicGraphic(filename, relId, widthPx, heightPx),
      ],
    ),
  ]);
}

/** Report the image attrs the drawing this handler writes has no place for yet. */
function reportUnwrittenImageAttrs(node: PmNode, wrapMode: string, ctx: DocxContext): void {
  if (readString(node.attrs["alt"])) ctx.report.changed("image", "alt text not written");
  if (typeof node.attrs["zIndex"] === "number" && node.attrs["zIndex"] !== 0) {
    ctx.report.changed("image", "stacking order not written");
  }
  const verticalAlign = readString(node.attrs["verticalAlign"]);
  if (wrapMode === "inline" && verticalAlign && verticalAlign !== "baseline") {
    ctx.report.changed("image", "vertical alignment not written");
  }
}

const imageDocxHandler: DocxNodeHandler = (node, _children, ctx) => {
  const src = readString(node.attrs["src"]);
  if (!src) {
    ctx.diagnostics.warn({
      code: "image-no-src",
      message: "Image node has no src — dropping",
      nodeType: "image",
    });
    ctx.report.dropped("image", "no src");
    return [];
  }

  const map = ctx.shared.get<DocxImageMap>(DOCX_IMAGES_KEY);
  const record = map?.get(src);
  if (!record) {
    // The fetch already recorded its own diagnostic.
    ctx.report.dropped("image", "image bytes unavailable");
    return [];
  }

  const width = readPositiveInt(node.attrs["width"], record.width);
  const height = readPositiveInt(node.attrs["height"], record.height);
  const wrapMode = readString(node.attrs["wrapMode"]) ?? "inline";
  reportUnwrittenImageAttrs(node, wrapMode, ctx);
  // Allocate the relationship into the OPC part currently being walked (body,
  // header, footer…) — rels are part-scoped, media is not.
  const relId = ctx.rels.addImage(record.filename);

  if (wrapMode === "inline") {
    return xml("w:r", undefined, [
      buildInlineDrawing(ctx, record.filename, relId, width, height),
    ]);
  }

  const anchor: AnchorAttrs = {
    wrapMode,
    xAlign: readString(node.attrs["xAlign"]) ?? "left",
    yOffset: typeof node.attrs["yOffset"] === "number" ? node.attrs["yOffset"] : 0,
    distance: wrapDistanceOf(imagePlacementOf(node)),
  };
  if (anchor.xAlign === "custom" && typeof node.attrs["x"] === "number") anchor.xCustom = node.attrs["x"];

  return xml("w:r", undefined, [
    buildAnchoredDrawing(ctx, record.filename, relId, width, height, anchor),
  ]);
};

// ── Extension ─────────────────────────────────────────────────────────────────

/**
 * Image selection: a resizable, draggable object. The outline + 8 resize grips
 * come from geometry primitives; the pointer controller grants grab/ghost/commit
 * to any selection whose descriptor reports `resize`. This is the template an
 * extension follows to make its own node resizable.
 */
const imageSelectionBehavior: SelectionBehavior<NodeSelection> = {
  kind: "image",
  matches: (s): s is NodeSelection =>
    s instanceof NodeSelection && s.node.type.name === "image",
  describe: (s, ctx) => ({
    kind: "image",
    surfaceId: ctx.surfaceId,
    empty: false,
    capabilities: {
      copy: true,
      cut: !ctx.readOnly,
      delete: !ctx.readOnly,
      formatText: false,
      drag: !ctx.readOnly,
      resize: !ctx.readOnly,
    },
    anchor: s.anchor,
    head: s.head,
    from: s.from,
    to: s.to,
  }),
  geometry: (s, ctx) => {
    const r = ctx.nodeRectAt(s.from);
    if (!r || r.page !== ctx.page) return [];
    const rect = { x: r.x, y: r.y, width: r.width, height: r.height };
    return [
      { type: "outline", rect, width: 1.5, role: "affordance" },
      {
        type: "handles",
        handles: getHandles(r.x, r.y, r.width, r.height).map((h) => ({
          x: h.hx,
          y: h.hy,
          cursor: h.cursor,
        })),
        role: "affordance",
      },
    ];
  },
};

const imagePdf: PdfNodeHandler = (block, ctx) => {
  const src = block.node.attrs["src"];
  const box = { x: block.x, y: block.y, width: block.width, height: block.height };
  // Says the missing case by name rather than leaning on an empty `src`
  // failing to resolve somewhere downstream.
  if (typeof src !== "string" || src.length === 0) return ctx.draw.imagePlaceholder(box);
  ctx.draw.image({ ...box, image: { src } });
};

/**
 * Attrs that only place an anchored image on its page. Dragging an image within
 * its page writes these and nothing else, so a change to them alone is a move.
 * `floatOffset` is the older offset that `yOffset` replaced; it still places.
 */
export const IMAGE_PLACEMENT_ATTRS: readonly string[] = ["xAlign", "x", "yOffset", "floatOffset"];

/** A 1×1 transparent GIF: what a pasted image shows while its bytes are read or uploaded. */
const PENDING_IMAGE_SRC = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

/** Where an image's bytes live, for the PDF to fetch and embed. */
const imageEmbed: PdfEmbedSource = (node) => {
  const src = node.attrs["src"];
  return typeof src === "string" && src !== "" ? src : null;
};



export const Image = Extension.create({
  name: "image",

  addSelectionBehavior() {
    return [imageSelectionBehavior];
  },

  addNodes() {
    return {
      image: {
        anchored: { read: imagePlacementOf, write: imagePlacementAttrs },
        inline: true,
        group: "inline",
        attrs: {
          src: { default: "" },
          alt: { default: "" },
          width: { default: 200 },
          height: { default: 200 },
          nodeId: { default: null },
          dataTracked: { default: [] },
          /** Internal identity while an asynchronously pasted image is resolving. */
          pendingPasteId: { default: null },
          /** Vertical alignment within the line box — matches InlineObjectVerticalAlign */
          verticalAlign: { default: "baseline" },
          // ── Anchored-object attrs (current model) ─────────────────────────
          // See docs/anchored-objects/00-model.md.
          /** `inline | square | top-bottom | behind | front` */
          wrapMode: { default: "inline" },
          /** v1 supports `move-with-text` only */
          positionMode: { default: "move-with-text" },
          /** `left | center | right | custom` */
          xAlign: { default: "left" },
          /** Custom horizontal X (px from its column's left edge); used when xAlign === "custom" */
          x: { default: null },
          /** Vertical placement delta from anchor's globalY (px). Painted top = anchor.globalY + yOffset. */
          yOffset: { default: 0 },
          /** Paint/hit-test stacking order among anchored objects. */
          zIndex: { default: 0 },
          /** Room text keeps from the image, in px: one number, or { top, right, bottom, left }. */
          margin: { default: DEFAULT_WRAP_DISTANCE },
          // ── Legacy attrs (read-side compat — see imagePlacementOf) ────
          /** @deprecated — replaced by `wrapMode` + `xAlign`. Mapped on read. */
          wrappingMode: { default: "inline" },
          /** @deprecated — `floatOffset.y` is read-side mapped to `yOffset` by imagePlacementOf. */
          floatOffset: { default: { x: 0, y: 0 } },
        },
        parseDOM: [
          {
            tag: "img[src]",
            getAttrs(dom) {
              // Ingestion-time URL validation — see model/safeUrl.ts.
              // Reject the entire image node on unsafe src (returning false
              // from getAttrs drops the matched element) rather than store
              // a node that paints nothing or, worse, navigates somewhere
              // dangerous when a future DOM mirror renders it.
              const src = safeImageUrl(dom.getAttribute("src"));
              if (src === null) return false;
              return {
                src,
                alt: dom.getAttribute("alt") ?? "",
                width: dom.getAttribute("width")
                  ? parseInt(dom.getAttribute("width")!)
                  : 200,
                height: dom.getAttribute("height")
                  ? parseInt(dom.getAttribute("height")!)
                  : 200,
                ...readPlacementAttrs(dom),
              };
            },
          },
        ],
        toDOM(node) {
          const { src, alt, width, height } = getNodeAttrs(node, "image");
          return [
            "img",
            {
              src,
              alt,
              width: String(width),
              height: String(height),
              ...writePlacementAttrs(node),
            },
          ];
        },
      },
    };
  },

  addCommands() {
    return { insertImage: () => insertImage() };
  },

  addInlineHandlers() {
    return { image: createInlineImageStrategy() };
  },

  addPasteFiles() {
    return {
      image: {
        accepts: (file) => file.type.startsWith("image/"),
        pending: (id) => ({ src: PENDING_IMAGE_SRC, alt: "Uploading image…", pendingPasteId: id }),
        pendingIdOf: (node) => {
          const id = node.attrs["pendingPasteId"];
          return typeof id === "string" ? id : null;
        },
        resolved: ({ src, width, height }) => ({ src, width, height, alt: "", pendingPasteId: null }),
      },
    };
  },

  onViewReady(editor: IEditor) {
    // View-only: when an `<img>` load fires, request a repaint so the
    // image swaps in. Headless editors don't run this hook at all.
    return onImageLoad(() => editor.redraw());
  },

  addToolbarItems() {
    // When the wrap-mode picker (Square / Top-Bottom / Behind / Front / Inline)
    // lands here, the Square entry's tooltip must read:
    //   "Text wraps around the image's exclusion rectangle. Current line layout uses one side at a time."
    // Spec: docs/anchored-objects/04-edit-ux.md § Wrap-segment hint (Square only).
    return [
      {
        command: "insertImage",
        label: "🖼",
        title: "Insert image",
        group: "insert",
        isActive: () => false,
      },
    ];
  },

  addNodeActions() {
    return [
      {
        kind: "image",
        actions: [
          {
            id: "image.placeholder",
            label: "Placeholder Action",
            run: () => {
              // Placeholder for React migration
            },
          },
        ],
      },
    ];
  },

  addExports() {
    // Image is inline (lives in a paragraph), so the walker classifies an
    // image-only paragraph as type:"image" (see Paragraph). This handler is
    // here for forward-compat if an image ever surfaces as a top-level block.
    const semanticHandler: SemanticNodeHandler = () => ({ type: "image" });
    return {
      docx: {
        onBeforeExport: imageOnBeforeDocxExport,
        nodes: { image: imageDocxHandler },
      },
      semantic: { nodes: { image: semanticHandler } },
      pdf: { nodes: { image: imagePdf }, embeds: { image: imageEmbed } },
    };
  },

  addImports() {
    // Inverse of the export: parser produces `DocxInline.image` with the
    // five wrap modes + EMU-converted dims; we resolve the rels-referenced
    // src and construct an image node with the same attrs the exporter
    // started from. Single source of truth for what "anchored square" means.
    const importer: DocxInlineTransform = (inline, _marks, ctx) => {
      if (inline.type !== "image") return null;
      const t = ctx.schema.nodes["image"];
      if (!t) return null;

      // Prefer the typed image inline so we can read OOXML-specific attrs.
      const i: DocxImageInline = inline;

      let src = i.src;
      if (!src && i.relId) src = ctx.media.resolveImage(i.relId);
      if (!src) {
        ctx.diagnostics.warn({
          code: "image-unresolved",
          message: i.relId
            ? `Image relationship "${i.relId}" did not resolve to a src`
            : "Image inline had neither src nor relId",
          nodeType: "image",
        });
        ctx.report.dropped(
          "image",
          !i.relId ? "no image reference" : ctx.options.media === "drop" ? "media option is drop" : "image part not found",
        );
        return null;
      }

      const attrs: Record<string, unknown> = {
        src,
        alt: "",
      };
      if (i.width !== undefined) attrs["width"] = i.width;
      if (i.height !== undefined) attrs["height"] = i.height;
      const wrapMode = i.wrapMode ?? "inline";
      attrs["wrapMode"] = wrapMode;
      if (wrapMode !== "inline") {
        if (i.xAlign) attrs["xAlign"] = i.xAlign;
        if (i.x !== undefined) attrs["x"] = i.x;
        if (i.yOffset !== undefined) attrs["yOffset"] = i.yOffset;
        if (i.margin !== undefined) attrs["margin"] = i.margin;
      }
      return t.create(attrs);
    };
    return { docx: { inlines: { image: importer } } };
  },

  addMarkdownSerializerRules() {
    return {
      nodes: {
        image(state, node) {
          const { src, alt } = getNodeAttrs(node, "image");
          state.write(`![${alt ?? ""}](${src})`);
          state.closeBlock(node);
        },
      },
    };
  },
});

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    image: {
      /** Open the system file picker and insert an image at the cursor. */
      insertImage: () => ReturnType;
    };
  }
  interface NodeAttributes {
    image: {
      src: string;
      alt: string;
      width: number;
      height: number;
      nodeId: string | null;
      verticalAlign: string;
      wrapMode: string;
      positionMode: string;
      xAlign: string;
      x: number | null;
      yOffset: number;
      zIndex: number;
      margin: number | WrapDistance;
      /** @deprecated read-side compat — mapped by imagePlacementOf */
      wrappingMode: string;
      /** @deprecated read-side compat — mapped by imagePlacementOf */
      floatOffset: { x: number; y: number };
    };
  }
}
