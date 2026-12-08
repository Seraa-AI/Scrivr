import { Extension } from "../Extension";
import type { FontModifier, ToolbarItemSpec } from "../types";
import type { ParsedFont } from "../../layout/StyleResolver";
import type { DocxMark, DocxMarkHandler, DocxMarkTransform } from "../../exports/docx";
import { DEFAULT_FONT_PX, cssLengthToPx, htmlFontSizeToPx, isCssReset, parseCssLength } from "../../model/cssValues";

interface FontSizeOptions {
  /** Font size presets shown as toolbar buttons (px values). */
  sizes: number[];
}

/**
 * FontSize — inline font size via the `fontSize` mark.
 *
 * Size is stored in px (matching ctx.font convention).
 * The font metric change is handled by a FontModifier — no MarkDecorator needed.
 *
 * Commands:
 *   setFontSize(size: number)  — applies the fontSize mark to the selection
 *   unsetFontSize()            — removes the fontSize mark from the selection
 */
export const FontSize = Extension.create<FontSizeOptions>({
  name: "fontSize",

  defaultOptions: {
    sizes: [10, 12, 14, 16, 18, 24, 32],
  },

  addMarks() {
    return {
      fontSize: {
        attrs: { size: {}, dataTracked: { default: [] } },
        excludes: "fontSize",
        parseDOM: [
          {
            style: "font-size",
            getAttrs: (value) => sizeAttrs(cssFontSizeToPx(value)),
          },
          // A mark is inherited by the text inside it, so `initial` must remove it.
          {
            style: "font-size",
            getAttrs: (value) => isCssReset(value) && null,
            clearMark: (mark) => mark.type.name === "fontSize",
          },
          {
            tag: "font[size]",
            consuming: false,
            getAttrs: (node) => sizeAttrs(htmlFontSizeToPx(node.getAttribute("size") ?? "")),
          },
        ],
        toDOM: (mark) => [
          "span",
          { style: `font-size:${mark.attrs["size"] as number}px` },
          0,
        ],
      },
    };
  },

  addCommands() {
    return {
      setFontSize:
        (size: unknown) =>
        (state, dispatch) => {
          const markType = this.schema.marks["fontSize"];
          if (!markType) return false;
          if (dispatch) {
            const { from, to } = state.selection;
            dispatch(state.tr.addMark(from, to, markType.create({ size })));
          }
          return true;
        },
      unsetFontSize:
        () =>
        (state, dispatch) => {
          const markType = this.schema.marks["fontSize"];
          if (!markType) return false;
          if (dispatch) {
            const { from, to } = state.selection;
            dispatch(state.tr.removeMark(from, to, markType));
          }
          return true;
        },
    };
  },

  addFontModifiers() {
    return new Map<string, FontModifier>([
      [
        "fontSize",
        (parsed: ParsedFont, attrs: Record<string, unknown>) => {
          // A size a run can be drawn at; anything else leaves its block's.
          const size = attrs["size"];
          if (typeof size === "number" && Number.isFinite(size) && size >= 1) {
            parsed.size = `${size}px`;
          }
        },
      ],
    ]);
  },

  addExports() {
    const handler: DocxMarkHandler = (props, mark, ctx) => {
      const v = mark.attrs["size"];
      if (typeof v !== "number") {
        ctx.report.dropped(mark.type.name, "no size");
        return props;
      }
      // Word sizes text in half points, and 1px is 0.75pt. An imported size
      // is a half point divided by 1.5, which floating point brings back to
      // within a hair of it.
      const halfPoints = v * 1.5;
      if (Math.abs(halfPoints - Math.round(halfPoints)) > 1e-9) ctx.report.changed(mark.type.name, "rounded to a half point");
      return { ...props, fontSize: v };
    };
    return { docx: { marks: { fontSize: handler } } };
  },

  addImports() {
    // OOXML `<w:sz w:val="HALFPOINTS"/>`. Inverse of the exporter:
    // half-points ÷ 1.5 = px (exporter does px × 1.5).
    const handler: DocxMarkTransform = (mark, ctx) => {
      const size = docxSizePx(mark);
      if (size === null) {
        ctx.report.dropped(mark.kind, "not a valid size");
        return null;
      }
      const t = ctx.schema.marks["fontSize"];
      if (!t) return null;
      return t.create({ size });
    };
    return { docx: { marks: { sz: handler } } };
  },

  addToolbarItems() {
    const items: ToolbarItemSpec[] = this.options.sizes.map((size) => ({
      command: "setFontSize",
      args: [size],
      label: String(size),
      title: `Font size ${size}px`,
      group: "size",
      isActive: ({ activeMarkAttrs }) => activeMarkAttrs["fontSize"]?.["size"] === size,
    }));
    return items;
  },
});

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    fontSize: {
      /** Set the font size (in px) for the selection. */
      setFontSize: (size: number) => ReturnType;
      /** Remove the font size mark from the selection. */
      unsetFontSize: () => ReturnType;
    };
  }

  interface MarkAttributes {
    fontSize: {
      /** Font size in px */
      size: number;
    };
  }
}

/**
 * A `<w:sz>`'s size in px, exactly as Word sets it in half points — 11pt is
 * 14.67px, and rounding it moves every line — or null for no valid size.
 */
export function docxSizePx(mark: DocxMark): number | null {
  const raw = mark.attrs?.["val"];
  const halfPoints = typeof raw === "string" && raw.length > 0 ? Number(raw) : NaN;
  return Number.isFinite(halfPoints) && halfPoints > 0 ? halfPoints / 1.5 : null;
}

/** A size in px as `<w:sz>`'s half points, which are whole: a finer size goes to the nearest. */
export const docxHalfPoints = (px: number): string => String(Math.round(px * 1.5));

function sizeAttrs(px: number | null) {
  return px === null || px <= 0 ? false : { size: px };
}

/**
 * A size written in px is kept exactly, fractions and all, so the editor's own
 * copy round-trips. Any other unit is rounded to a whole px — 11pt is 14.67px,
 * which is noise, not intent.
 */
function cssFontSizeToPx(value: string): number | null {
  const px = cssLengthToPx(value, DEFAULT_FONT_PX);
  if (px === null) return null;
  const unit = parseCssLength(value)?.unit;
  return unit === "px" || unit === "" ? px : Math.round(px);
}
