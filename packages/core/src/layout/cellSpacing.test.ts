/**
 * Blocks in a table cell keep the space between them that blocks on a page do,
 * and the first and last their own, as Word keeps them.
 */
import { describe, expect, it } from "vitest";
import { cell, doc, h, image, must, p, row, schema, SHORT_PAGE as PAGE, table, text, whole, words } from "../test/layoutOracle";
import { expectSamePosition } from "../test-utils";
// Through the package root, so a release that drops it from the barrel fails here.
import { wrapDistanceOf } from "../index";
import type { LayoutBlock } from "./BlockLayout";
import type { DocumentLayout } from "./PageLayout";

describe("a table cell", () => {
  const blocksIn = (layout: DocumentLayout): LayoutBlock[] => must(layout.pages[0]?.blocks[0]?.regions?.[0], "cell").blocks;

  it("keeps one gap between two blocks, as the page does", () => {
    const inCell = blocksIn(whole(doc(table(row(cell(p("one"), h(2, "two"))))), PAGE));
    const [one, two] = [must(inCell[0], "one"), must(inCell[1], "two")];
    expectSamePosition(two.y, one.y + one.height + Math.max(one.spaceAfter, two.spaceBefore));
  });

  it("keeps its first block's space before, as Word does", () => {
    const layout = whole(doc(table(row(cell(h(2, "one"), p("two"))))), PAGE);
    const region = must(layout.pages[0]?.blocks[0]?.regions?.[0], "cell");
    const heading = must(region.blocks[0], "heading");
    expectSamePosition(heading.y, region.inset.top + heading.spaceBefore);
  });

  it("keeps its last block's space after, as Word does", () => {
    const layout = whole(doc(table(row(cell(p("one"))))), PAGE);
    const region = must(layout.pages[0]?.blocks[0]?.regions?.[0], "cell");
    const one = must(region.blocks[0], "one");
    expectSamePosition(region.height, one.y + one.height + one.spaceAfter + region.inset.bottom);
  });

  it("spaces a nested table's blocks the same way", () => {
    const layout = whole(doc(table(row(cell(p("before"), table(row(cell(p("one"), h(2, "two")))))))), PAGE);
    const inner = must(layout.pages[0]?.blocks[0]?.regions?.[0]?.blocks[1]?.regions?.[0], "inner cell").blocks;
    const [one, two] = [must(inner[0], "one"), must(inner[1], "two")];
    expectSamePosition(two.y, one.y + one.height + Math.max(one.spaceAfter, two.spaceBefore));
  });

  it("spaces a block that only anchors a float like any other", () => {
    // A heading, so it keeps space above for the gap to show.
    const anchor = schema.node("heading", { level: 2 }, [image({ wrapMode: "behind", width: 20, height: 20 })]);
    const inCell = blocksIn(whole(doc(table(row(cell(p("one"), anchor, h(2, "two"))))), PAGE));
    const [one, holder, two] = [must(inCell[0], "one"), must(inCell[1], "anchor"), must(inCell[2], "two")];
    expect(holder.height).toBeGreaterThan(0);
    expectSamePosition(holder.y, one.y + one.height + Math.max(one.spaceAfter, holder.spaceBefore));
    expectSamePosition(two.y, holder.y + holder.height + Math.max(holder.spaceAfter, two.spaceBefore));
  });

  it("wraps a float from where the block's text starts, under the space it keeps above", () => {
    const floating = p([image({ wrapMode: "square", xAlign: "left", width: 60, height: 20 }), text("one")]);
    const layout = whole(doc(table(row(cell(floating, h(2, words(3)))))), PAGE);
    const region = must(layout.pages[0]?.blocks[0]?.regions?.[0], "cell");
    const [float, heading] = [must(region.floats?.[0], "float"), must(region.blocks[1], "heading")];
    const floatEnds = float.y + float.height + wrapDistanceOf(float).bottom;
    expect(heading.y - heading.spaceBefore).toBeLessThan(floatEnds);
    expect(heading.y).toBeGreaterThan(floatEnds);
    expect(heading.lines[0]?.spans[0]?.x).toBe(0);
  });
});
