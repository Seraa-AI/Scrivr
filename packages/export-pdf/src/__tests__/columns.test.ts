// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { Editor, StarterKit, TextMeasurer, type LayoutBlock, type TextMeasureContext } from "@scrivr/core";
import { exportToPdf } from "../index";
import { recordDrawOps } from "./opLog";

const measureContext = (ctx: { font: string; measureText: (text: string) => TextMetrics }): TextMeasureContext => ctx;
const PT_PER_PX = 0.75;

describe("a page in columns", () => {
  it("prints each paragraph, marker and cell where the canvas draws it", async () => {
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const many = (name: string, count: number) => Array.from({ length: count }, (_, i) => paragraph(`${name}${i}`));
    const cell = (text: string) => ({ type: "tableCell", content: [paragraph(text)] });
    const editor = new Editor({
      extensions: [StarterKit.configure({ table: true })],
      textMeasurer: new TextMeasurer({ lineHeightMultiplier: 1.2, context: measureContext(createCanvas(800, 600).getContext("2d")) }),
      content: {
        type: "doc",
        attrs: { finalSection: { breakType: "continuous", columns: { count: 2, gap: 48, equalWidth: true } } },
        content: [
          ...many("a", 50),
          { type: "bulletList", content: many("item", 3).map((content) => ({ type: "listItem", content: [content] })) },
          { type: "table", content: [{ type: "tableRow", content: [cell("one"), cell("two")] }] },
          paragraph("after"),
        ],
      },
    });
    editor.ensureFullLayout();

    const expected = new Map<string, number>();
    const collect = (blocks: readonly LayoutBlock[]): void => {
      for (const block of blocks) {
        const span = block.lines[0]?.spans[0];
        if (span?.kind === "text") expected.set(span.text, (block.x + span.x) * PT_PER_PX);
        for (const region of block.regions ?? []) collect(region.blocks);
      }
    };
    collect(editor.layout.pages.flatMap((page) => page.blocks));
    const ops = await recordDrawOps(() => exportToPdf(editor));
    const drawn = new Map(ops.filter((op) => op.op === "text").map((op) => [String(op["value"]), Number(op["x"])]));

    expect(new Set([...expected.values()].map(Math.round)).size).toBeGreaterThan(3);
    for (const [text, x] of expected) expect(drawn.get(text), text).toBeCloseTo(x, 1);

    const inSecond = editor.layout.pages[0]?.blocks.find((block) => block.node.textContent === "item0");
    const { pageWidth } = editor.layout.pageConfig;
    const markerX = inSecond?.marker?.x ?? 0;
    expect(markerX).toBeGreaterThan(pageWidth / 2);
    // A bullet is an ellipse, given by its centre.
    const bullet = ops.find((op) => op.op === "ellipse");
    expect(Number(bullet?.["x"]) - Number(bullet?.["xScale"])).toBeCloseTo(markerX * PT_PER_PX, 1);
    editor.destroy();
  });
});
