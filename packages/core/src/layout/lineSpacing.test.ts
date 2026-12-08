import { describe, expect, it } from "vitest";
import { LineBreaker, type LayoutLine } from "./LineBreaker";
import { TextMeasurer } from "./TextMeasurer";
import type { LineSpacing } from "../model/paragraphSpacing";
import { createMeasurer, expectSamePosition } from "../test-utils";
import { createNapiCanvasContext } from "../test/createNapiCanvasContext";
import { runPipeline, defaultPageConfig } from "./PageLayout";
import { buildStarterKitContext } from "../test-utils";

/**
 * A line's height and where its text sits, by Word's line rules, measured in
 * Word (docx spacingProbes): `auto` is a multiple of the font's single line
 * (ascent + descent + line gap) with the text where a single line puts it;
 * `exact` is the length, with the baseline 80% of the way down; `atLeast` is
 * at least the single line, with the text at the bottom.
 */

const TEXT = "lorem ipsum dolor sit amet ".repeat(8);
const FONT = "16px serif";

function lines(spacing: LineSpacing | undefined, measurer: TextMeasurer = createMeasurer(), font = FONT): LayoutLine[] {
  return new LineBreaker(measurer).breakIntoLines([{ kind: "text", text: TEXT, font, docPos: 1 }], 300, {
    defaultFontFamily: "serif",
    defaultFontSize: 16,
    ...(spacing ? { lineSpacing: spacing } : {}),
  });
}

/** A font holding only `head` and `hhea`, so its line gap is known. */
function fontBytes(lineGap: number): ArrayBuffer {
  const out = new DataView(new ArrayBuffer(12 + 32 + 54 + 36));
  out.setUint32(0, 0x00010000);
  out.setUint16(4, 2);
  ([[0x68656164, 44, 54], [0x68686561, 98, 36]] as const).forEach(([tag, offset, length], i) => {
    out.setUint32(12 + 16 * i, tag);
    out.setUint32(12 + 16 * i + 8, offset);
    out.setUint32(12 + 16 * i + 12, length);
  });
  out.setUint16(44 + 18, 1000);
  out.setInt16(98 + 4, 800);
  out.setInt16(98 + 6, -200);
  out.setInt16(98 + 8, lineGap);
  return out.buffer;
}

describe("a line by Word's line rules", () => {
  const metrics = createMeasurer().getFontMetrics(FONT);
  const single = metrics.ascent + metrics.descent;

  it("is today's line when the paragraph sets none", () => {
    const [line] = lines(undefined);
    expectSamePosition(line?.lineHeight ?? NaN, metrics.lineHeight);
    expectSamePosition(line?.ascent ?? NaN, metrics.ascent);
  });

  it("is a multiple of the single line, the text where a single line puts it", () => {
    for (const value of [1, 1.15, 2]) {
      const [line] = lines({ rule: "auto", value });
      expectSamePosition(line?.lineHeight ?? NaN, value * single);
      expectSamePosition(line?.ascent ?? NaN, metrics.ascent);
    }
  });

  it("below a single line, is the multiple, with the text scaled up into it as Word draws it", () => {
    for (const value of [0.5, 0.8]) {
      const [line] = lines({ rule: "auto", value });
      expectSamePosition(line?.lineHeight ?? NaN, value * single);
      expectSamePosition(line?.ascent ?? NaN, value * metrics.ascent);
    }
  });

  it("is exactly its length, the baseline 80% of the way down, however tall the text", () => {
    for (const value of [8, 32]) {
      const [line] = lines({ rule: "exact", value });
      expectSamePosition(line?.lineHeight ?? NaN, value);
      expectSamePosition(line?.ascent ?? NaN, value * 0.8);
    }
  });

  it("is at least its length, the text at the bottom, and never less than a single line", () => {
    const [tall] = lines({ rule: "atLeast", value: 40 });
    expectSamePosition(tall?.lineHeight ?? NaN, 40);
    expectSamePosition(tall?.ascent ?? NaN, 40 - metrics.descent);
    const [short] = lines({ rule: "atLeast", value: 4 });
    expectSamePosition(short?.lineHeight ?? NaN, single);
    expectSamePosition(short?.ascent ?? NaN, single - metrics.descent);
  });

  it("takes its single line from the face's own tables, unrounded, where the measurer has them", async () => {
    const measurer = new TextMeasurer({ context: createNapiCanvasContext(), install: async () => "GapFace" });
    await measurer.installFont({ id: "gap", family: "GapFace", weight: 400, style: "normal", bytes: async () => fontBytes(100) });
    // At 20px the tables say ascent 16, descent 4 and a line gap of 2: Word's single line is 22.
    const [line] = lines({ rule: "auto", value: 1.5 }, measurer, "20px GapFace");
    expectSamePosition(line?.lineHeight ?? NaN, 1.5 * 22);
    expectSamePosition(line?.ascent ?? NaN, 2 + 16);
    const [least] = lines({ rule: "atLeast", value: 30 }, measurer, "20px GapFace");
    expectSamePosition(least?.ascent ?? NaN, 30 - 4);
  });
});

describe("a paragraph's line spacing, laid out", () => {
  const { schema, fontConfig } = buildStarterKitContext();
  const laid = (lineSpacing: LineSpacing | null) => {
    const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", attrs: { lineSpacing }, content: [{ type: "text", text: TEXT.repeat(3) }] }] });
    return runPipeline(doc, { pageConfig: defaultPageConfig, measurer: createMeasurer(), fontConfig }).pages[0]?.blocks[0];
  };

  it("sets every line of the paragraph, and its height", () => {
    const block = laid({ rule: "exact", value: 30 });
    const text = block?.lines.filter((line) => line.spans.length > 0) ?? [];
    expect(text.length).toBeGreaterThan(1);
    for (const line of text) expectSamePosition(line.lineHeight, 30);
    expectSamePosition(block?.height ?? NaN, 30 * (block?.lines.length ?? NaN));
  });
});
