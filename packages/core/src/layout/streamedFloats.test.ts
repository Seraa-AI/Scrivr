/**
 * A chunk starts over from an earlier page when a float crosses the cutoff, and
 * from a page that starts with a block of its own.
 */
import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import {
  cell, differencesFromWhole, doc, image, must, p, row, SHORT_PAGE as PAGE, SHORT_PAGE_TOP as PAGE_TOP, streamed, table, text, whole, words,
} from "../test/layoutOracle";

const square = (height: number, yOffset = 0, margin?: number): Node =>
  image({ wrapMode: "square", xAlign: "right", width: 300, height, yOffset, ...(margin !== undefined ? { margin } : {}) });
const fillers = (count: number): Node[] => Array.from({ length: count }, (_, i) => p(`F${i}`));
const rows = (count: number): Node => table(...Array.from({ length: count }, (_, i) => row(cell(p(`r${i}`)), cell(p("b")))));

const expectStreamedAsWhole = (node: Node): void => {
  for (const blocks of [1, 2, 3]) expect(differencesFromWhole(streamed(node, PAGE, blocks), node, PAGE)).toEqual([]);
};

describe("a float that crosses the streaming cutoff", () => {
  it.each<[string, Node]>([
    ["by the room it keeps clear below it alone", doc(p([square(16), text("one")]), p(words(40)))],
    ["by a margin of its own, over a whole paragraph", doc(p([square(16, 0, 60), text("one")]), p("two"), p(words(40)))],
    ["back over a paragraph that goes on from the page before", doc(...fillers(13), p(words(60)), p([text("anchor"), square(40, -30)]), p(words(30)))],
    ["from a paragraph that goes on from the page before", doc(...fillers(13), p([text(words(60)), square(40, 40)]), p(words(30)))],
    ["beside a table it is above", doc(p([text("anchor"), square(80)]), rows(3), p("end"))],
    ["beside a table it reaches back over", doc(rows(3), p([text("anchor"), square(60, -50)]), p("end"))],
    ["which the table moves below and back", doc(...fillers(9), p([text(`anchor ${words(6)}`), image({ wrapMode: "top-bottom", width: 150, height: 150, yOffset: -20 })]), rows(2), p("end"))],
  ])("is wrapped on both sides of it: %s", (_name, node) => {
    expectStreamedAsWhole(node);
  });
});

describe("a float whose own wrap pushes its anchor to the next page", () => {
  // Word places it from where the paragraph lands, not from where it would
  // have started on the page before; above the page top it stops at the margin.
  const topBottom = (yOffset: number): Node =>
    image({ wrapMode: "top-bottom", xAlign: "right", width: 135, height: 80, yOffset });
  const pushed = (yOffset: number): Node =>
    doc(p([image({ wrapMode: "inline", width: 100, height: 200 })]), p([text(`F4 ${words(6)}`), topBottom(yOffset)]), p(`P12 ${words(10)}`));

  it.each([-60, -100])("is placed from the top of that page, at offset %i", (yOffset) => {
    const layout = whole(pushed(yOffset), PAGE);
    const float = must(layout.anchoredObjects?.[0], "the float");
    const anchor = must(layout.pages[1]?.blocks[0], "the anchor on page 2");

    expect(float.page).toBe(2);
    expect(float.y).toBe(PAGE_TOP);
    expect(anchor.y).toBe(PAGE_TOP);
    expect(anchor.y + anchor.height).toBeGreaterThanOrEqual(float.y + float.height);
  });

  it.each([-60, -100])("is laid out the same streamed, at offset %i", (yOffset) => {
    expectStreamedAsWhole(pushed(yOffset));
  });
});
