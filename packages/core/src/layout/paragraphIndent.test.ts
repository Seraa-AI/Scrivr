import { describe, expect, it } from "vitest";
import { runPipeline, defaultPageConfig } from "./PageLayout";
import type { LayoutBlock } from "./BlockLayout";
import { buildStarterKitContext, createMeasurer, expectSamePosition } from "../test-utils";

/** How a paragraph's own indents place its lines, as Word places them. */

const { schema, fontConfig } = buildStarterKitContext();
const LONG = "lorem ipsum dolor sit amet ".repeat(12);

function laidOut(attrs: Record<string, unknown>): LayoutBlock {
  const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", attrs, content: [{ type: "text", text: LONG }] }] });
  const block = runPipeline(doc, { pageConfig: defaultPageConfig, measurer: createMeasurer(), fontConfig }).pages[0]?.blocks[0];
  if (!block) throw new Error("no block");
  return block;
}

const plain = laidOut({});
/** Absolute x where a line's first glyph is drawn. */
const lineX = (block: LayoutBlock, index: number) => block.x + (block.lines[index]?.spans[0]?.x ?? 0);

describe("a paragraph's own indent", () => {
  it("moves every line in by its left indent, to the fraction of a pixel", () => {
    const block = laidOut({ indentLeft: 142.5 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0) + 142.5);
    expectSamePosition(lineX(block, 1), lineX(plain, 1) + 142.5);
    expectSamePosition(block.availableWidth, plain.availableWidth - 142.5);
  });

  it("narrows the lines by its right indent, leaving the left edge alone", () => {
    const block = laidOut({ indentRight: 96 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0));
    expectSamePosition(block.availableWidth, plain.availableWidth - 96);
  });

  it("hangs the first line before the rest by a negative first-line indent", () => {
    const block = laidOut({ indentLeft: 47.6, textIndent: -23.8 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0) + 47.6 - 23.8);
    expectSamePosition(lineX(block, 1), lineX(plain, 1) + 47.6);
  });

  it("indents only the first line by a positive first-line indent", () => {
    const block = laidOut({ indentLeft: 240, textIndent: 48 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0) + 288);
    expectSamePosition(lineX(block, 1), lineX(plain, 1) + 240);
  });

  it("draws a negative left indent into the margin, as Word does", () => {
    const block = laidOut({ indentLeft: -48 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0) - 48);
    expectSamePosition(block.availableWidth, plain.availableWidth + 48);
  });

  it("hangs a first line past the margin when it hangs further than the left indent", () => {
    const block = laidOut({ indentLeft: 42.9, textIndent: -44.5 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0) - 1.6);
    expectSamePosition(lineX(block, 1), lineX(plain, 1) + 42.9);
  });

  it("widens the lines past the right margin by a negative right indent", () => {
    expectSamePosition(laidOut({ indentRight: -48 }).availableWidth, plain.availableWidth + 48);
  });

  it("draws a saved document's step indent where it always was", () => {
    const block = laidOut({ indent: 2 });
    expectSamePosition(lineX(block, 0), lineX(plain, 0) + 48);
  });
});
