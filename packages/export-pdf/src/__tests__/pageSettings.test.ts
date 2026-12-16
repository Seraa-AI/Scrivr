// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { createCanvas } from "@napi-rs/canvas";
import { Editor, StarterKit, TextMeasurer, type TextMeasureContext } from "@scrivr/core";
import { exportToPdf } from "../index";

const measureContext = (ctx: { font: string; measureText: (text: string) => TextMetrics }): TextMeasureContext => ctx;
const measurer = () => new TextMeasurer({ lineHeightMultiplier: 1.2, context: measureContext(createCanvas(800, 600).getContext("2d")) });

describe("the page a PDF is printed on", () => {
  it("is the document's own, whatever its editor is configured with", async () => {
    const a5 = { pageWidth: 559, pageHeight: 794, margins: { top: 60, right: 50, bottom: 70, left: 40 } };
    const editor = new Editor({
      extensions: [StarterKit],
      textMeasurer: measurer(),
      content: { type: "doc", attrs: { pageSettings: a5 }, content: [{ type: "paragraph", content: [{ type: "text", text: "A5" }] }] },
    });
    const pdf = await PDFDocument.load(await exportToPdf(editor));
    // 96 px to the inch, 72 pt.
    expect(pdf.getPages()[0]!.getSize()).toEqual({ width: 559 * 0.75, height: 794 * 0.75 });
    editor.destroy();
  });
});
