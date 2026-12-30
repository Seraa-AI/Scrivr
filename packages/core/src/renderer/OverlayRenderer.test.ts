import { describe, it, expect, beforeEach } from "vitest";
import { snapRect, setActiveDpr, clearOverlay, renderAiCaret, renderAnchoredDragCaret, renderAnchoredDragGhost, renderAnchoredDragSource, renderCursor, renderLabelledCaret, renderTrackedDelete, renderTrackedFormatting, renderTrackedInsert, renderTrackedMove, renderTrackedObject, renderTrackedRow } from "./OverlayRenderer";
import type { GlyphEntry, LineEntry } from "../layout/CharacterMap";

describe("snapRect — pixel-grid snapping", () => {
  beforeEach(() => {
    setActiveDpr(2); // simulate a 2x retina display
  });

  it("snaps fractional coordinates to whole device pixels", () => {
    // 10.3 * 2 = 20.6 → rounded to 21 → 21/2 = 10.5
    const r = snapRect(10.3, 20.7, 50.1, 25.3);
    // Each value should be a multiple of 0.5 (1/dpr)
    expect(r.x * 2).toBe(Math.round(r.x * 2));
    expect(r.y * 2).toBe(Math.round(r.y * 2));
    expect((r.x + r.w) * 2).toBe(Math.round((r.x + r.w) * 2));
    expect((r.y + r.h) * 2).toBe(Math.round((r.y + r.h) * 2));
  });

  it("adjacent rects share the same pixel boundary (no seam)", () => {
    // Two rects side by side: first ends at x=50.3, second starts at x=50.3
    const r1 = snapRect(10, 20, 40.3, 25);
    const r2 = snapRect(50.3, 20, 30, 25);
    // The right edge of r1 should exactly equal the left edge of r2
    expect(r1.x + r1.w).toBe(r2.x);
  });

  it("vertically adjacent rects share the same boundary (no seam)", () => {
    const r1 = snapRect(10, 20, 50, 18.7);
    const r2 = snapRect(10, 38.7, 50, 18.7);
    // Bottom of r1 should equal top of r2
    expect(r1.y + r1.h).toBe(r2.y);
  });

  it("works with dpr=1 (no sub-pixel snapping needed)", () => {
    setActiveDpr(1);
    const r = snapRect(10.3, 20.7, 50.1, 25.3);
    expect(r.x).toBe(10);
    expect(r.y).toBe(21);
    expect(r.x + r.w).toBe(60);
    expect(r.y + r.h).toBe(46);
  });

  it("works with dpr=3 (3x displays)", () => {
    setActiveDpr(3);
    const r = snapRect(10.1, 20.2, 50.3, 25.4);
    // All edges should be multiples of 1/3
    const eps = 1e-10;
    expect(Math.abs(r.x * 3 - Math.round(r.x * 3))).toBeLessThan(eps);
    expect(Math.abs(r.y * 3 - Math.round(r.y * 3))).toBeLessThan(eps);
    expect(Math.abs((r.x + r.w) * 3 - Math.round((r.x + r.w) * 3))).toBeLessThan(eps);
    expect(Math.abs((r.y + r.h) * 3 - Math.round((r.y + r.h) * 3))).toBeLessThan(eps);
  });
});

function context(): CanvasRenderingContext2D {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  return ctx;
}

describe("a formatting change", () => {
  it("is washed, never underlined, so it is not mistaken for underlining", () => {
    const calls: string[] = [];
    const ctx = context();
    ctx.fillRect = () => calls.push("fillRect");
    ctx.stroke = () => calls.push("stroke");
    const glyph = (docPos: number): GlyphEntry => ({ docPos, x: docPos * 8, y: 0, lineY: 0, width: 8, height: 16, page: 1, lineIndex: 0 });

    renderTrackedFormatting(ctx, [glyph(1), glyph(2)], "#d97706");

    expect(calls).toEqual(["fillRect", "fillRect"]);
  });
});

describe("an inserted empty line", () => {
  it("is marked, though the caret's zero-width glyph sits on it", () => {
    const fills: number[][] = [];
    const ctx = context();
    ctx.fillRect = (x, y, w, h) => fills.push([x, y, w, h]);
    const caret: GlyphEntry = { docPos: 5, x: 40, y: 0, lineY: 0, width: 0, height: 16, page: 1, lineIndex: 3 };
    const line: LineEntry = { page: 1, lineIndex: 3, y: 0, height: 16, x: 40, contentWidth: 400, startDocPos: 5, endDocPos: 5 };

    renderTrackedInsert(ctx, [caret], [line], "#16a34a");

    expect(fills.some(([, , w]) => (w ?? 0) > 0)).toBe(true);
  });

  it("is marked where its caret stands, as in a centred paragraph", () => {
    const xs: number[] = [];
    const ctx = context();
    ctx.fillRect = (x, _y, w) => { if (w > 0) xs.push(x); };
    const caret: GlyphEntry = { docPos: 5, x: 200, y: 0, lineY: 0, width: 0, height: 16, page: 1, lineIndex: 3 };
    const line: LineEntry = { page: 1, lineIndex: 3, y: 0, height: 16, x: 0, contentWidth: 400, startDocPos: 5, endDocPos: 5 };

    renderTrackedInsert(ctx, [caret], [line], "#16a34a");

    expect(xs).toEqual([200]);
  });
});

describe("a tracked line of text", () => {
  /** The start and end of each stroke, its colour, and each fill's left edge. */
  const drawn = (draw: (ctx: CanvasRenderingContext2D) => void) => {
    const lines: Array<{ from: number; to: number; color: unknown }> = [];
    const fills: number[] = [];
    const ctx = context();
    let from = 0;
    ctx.fillRect = (x) => { fills.push(x); };
    ctx.moveTo = (x) => { from = x; };
    ctx.lineTo = (x) => { lines.push({ from, to: x, color: ctx.strokeStyle }); };
    ctx.stroke = () => undefined;
    draw(ctx);
    return { lines, fills };
  };
  const glyph = (docPos: number, x: number, over: Partial<GlyphEntry> = {}): GlyphEntry =>
    ({ docPos, x, y: 0, lineY: 0, width: 8, height: 16, page: 1, lineIndex: 0, ...over });
  const line: LineEntry = { page: 1, lineIndex: 0, y: 0, height: 16, x: 0, contentWidth: 400, startDocPos: 1, endDocPos: 8 };
  const renderers = [["underlined", renderTrackedInsert], ["struck", renderTrackedDelete]] as const;

  it.each(renderers)("is %s in one stroke along neighbouring letters, so a dash doesn't start over at each", (_, render) => {
    const { lines } = drawn((ctx) => render(ctx, [glyph(2, 8), glyph(1, 0), glyph(3, 16)], [line], "#16a34a"));

    expect(lines).toEqual([{ from: 0, to: 24, color: "#16a34a" }]);
  });

  it.each(renderers)("is not %s across text between two changes, or across a float", (_, render) => {
    const { lines } = drawn((ctx) => render(ctx, [glyph(1, 0), glyph(3, 16), glyph(4, 200)], [line], "#16a34a"));

    expect(lines.map(({ from, to }) => [from, to])).toEqual([[0, 8], [16, 24], [200, 208]]);
  });

  it.each(renderers)("has its line break %s where the break is, not at the start of the line", (_, render) => {
    const { lines, fills } = drawn((ctx) => render(ctx, [glyph(7, 48, { width: 0, isLineBreak: true })], [line], "#16a34a"));

    expect(fills).toEqual([48]);
    expect(lines.map(({ from, to }) => [from, to])).toEqual([[48, 56]]);
  });

  it.each(renderers)("is %s where it is empty too, so what was added there is told from what was removed", (_, render) => {
    const { lines, fills } = drawn((ctx) => render(ctx, [glyph(7, 48, { width: 0 })], [line], "#16a34a"));

    expect(fills).toEqual([48]);
    expect(lines.map(({ from, to }) => [from, to])).toEqual([[48, 64]]);
  });
});

describe("a changed object", () => {
  const painted = (removed: boolean) => {
    const calls: string[] = [];
    const ctx = context();
    ctx.fillRect = () => calls.push("fill");
    ctx.strokeRect = () => calls.push("frame");
    ctx.stroke = () => calls.push("strike");
    renderTrackedObject(ctx, { x: 10, y: 10, width: 120, height: 80 }, "#16a34a", removed);
    return calls;
  };

  it("is framed where it is drawn", () => {
    expect(painted(false)).toEqual(["fill", "frame"]);
  });

  it("is also struck through when removed, as Word marks a deleted object", () => {
    expect(painted(true)).toEqual(["fill", "frame", "strike"]);
  });
});

describe("moved content", () => {
  const strokes = (removed: boolean) => {
    const ys: number[] = [];
    const ctx = context();
    ctx.fillRect = () => undefined;
    ctx.moveTo = (_x: number, y: number) => { ys.push(y); };
    ctx.stroke = () => undefined;
    const glyph: GlyphEntry = { docPos: 1, x: 0, y: 0, lineY: 0, width: 8, height: 16, page: 1, lineIndex: 0 };
    renderTrackedMove(ctx, [glyph], [], "#15803d", removed);
    return ys;
  };

  it("is double-underlined where it moved to, as Word marks it", () => {
    const ys = strokes(false);
    expect(ys).toHaveLength(2);
    expect(Math.min(...ys)).toBeGreaterThan(8);
  });

  it("is double-struck where it moved from", () => {
    const ys = strokes(true);
    expect(ys).toHaveLength(2);
    expect(Math.max(...ys)).toBeLessThan(12);
  });
});

describe("a table row added or removed", () => {
  const painted = (removed: boolean) => {
    const calls: string[] = [];
    const ctx = context();
    ctx.fillRect = () => { calls.push("wash"); };
    ctx.strokeRect = () => { calls.push("frame"); };
    ctx.stroke = () => { calls.push("strike"); };
    renderTrackedRow(ctx, { x: 10, y: 10, width: 400, height: 38 }, "#16a34a", removed);
    return calls;
  };

  it("is washed and framed across the whole row", () => {
    expect(painted(false)).toEqual(["wash", "frame"]);
  });

  it("is also struck through when removed, as removed text and objects are", () => {
    expect(painted(true)).toEqual(["wash", "frame", "strike"]);
  });
});

describe("a tracked change's line style", () => {
  const glyph: GlyphEntry = { docPos: 1, x: 0, y: 0, lineY: 0, width: 8, height: 16, page: 1, lineIndex: 0 };
  const rect = { x: 10, y: 10, width: 120, height: 80 };
  /** The dash each line is drawn with, as the context holds it at the stroke. */
  const dashes = (draw: (ctx: CanvasRenderingContext2D) => void) => {
    const drawn: number[][] = [];
    const ctx = context();
    ctx.stroke = () => { drawn.push(ctx.getLineDash()); };
    ctx.strokeRect = () => { drawn.push(ctx.getLineDash()); };
    draw(ctx);
    return drawn;
  };

  it.each([
    ["an insertion's underline", (ctx: CanvasRenderingContext2D, dash?: readonly number[]) => renderTrackedInsert(ctx, [glyph], [], "#16a34a", dash)],
    ["a deletion's strike", (ctx: CanvasRenderingContext2D, dash?: readonly number[]) => renderTrackedDelete(ctx, [glyph], [], "#16a34a", dash)],
    ["an added row's frame", (ctx: CanvasRenderingContext2D, dash?: readonly number[]) => renderTrackedRow(ctx, rect, "#16a34a", false, dash)],
    ["a removed row's frame and strike", (ctx: CanvasRenderingContext2D, dash?: readonly number[]) => renderTrackedRow(ctx, rect, "#16a34a", true, dash)],
    ["an added object's frame", (ctx: CanvasRenderingContext2D, dash?: readonly number[]) => renderTrackedObject(ctx, rect, "#16a34a", false, dash)],
    ["a removed object's frame and strike", (ctx: CanvasRenderingContext2D, dash?: readonly number[]) => renderTrackedObject(ctx, rect, "#16a34a", true, dash)],
  ])("draws %s in the line style it is given, and solid by default", (_, draw) => {
    const dashed = dashes((ctx) => draw(ctx, [4, 2]));
    const solid = dashes((ctx) => draw(ctx));

    expect(dashed.length).toBeGreaterThan(0);
    expect(dashed.every((dash) => dash.join() === "4,2")).toBe(true);
    expect(solid.every((dash) => dash.length === 0)).toBe(true);
  });
});

describe("the pointer's furniture", () => {
  /** What each stroke and label measures on screen: its page-unit size times the zoom. */
  const onScreen = (zoom: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
    const ctx = context();
    clearOverlay(ctx, 100, 100, zoom, zoom);
    const sizes: number[] = [];
    const stroke = () => {
      sizes.push(ctx.lineWidth * zoom, ...ctx.getLineDash().map((d) => d * zoom));
    };
    ctx.stroke = stroke;
    ctx.strokeRect = stroke;
    ctx.fillText = () => {
      sizes.push(parseFloat(/(\d+(\.\d+)?)px/.exec(ctx.font)?.[1] ?? "0") * zoom);
    };
    draw(ctx);
    return sizes;
  };
  const coords = { x: 20, y: 20, height: 16 };

  it.each([
    ["the caret", (ctx: CanvasRenderingContext2D) => renderCursor(ctx, coords, "#000")],
    ["a collaborator's caret and name", (ctx: CanvasRenderingContext2D) => renderLabelledCaret(ctx, coords, { color: "#f00", label: "Ada" })],
    ["the AI caret and label", (ctx: CanvasRenderingContext2D) => renderAiCaret(ctx, { ...coords, page: 1 })],
    ["where a dragged object came from", (ctx: CanvasRenderingContext2D) => renderAnchoredDragSource(ctx, 10, 10, 40, 30)],
    ["the dragged object's ghost", (ctx: CanvasRenderingContext2D) => renderAnchoredDragGhost(ctx, 10, 10, 40, 30, { disabled: true })],
    ["where the dragged object will land", (ctx: CanvasRenderingContext2D) => renderAnchoredDragCaret(ctx, coords)],
  ])("draws %s the same size on screen at every zoom", (_, draw) => {
    const at100 = onScreen(1, draw);
    expect(at100.length).toBeGreaterThan(0);
    for (const zoom of [0.25, 2, 5]) {
      onScreen(zoom, draw).forEach((size, i) => expect(size).toBeCloseTo(at100[i] ?? NaN, 6));
    }
  });
});
