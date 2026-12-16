/**
 * Floats, and the text that wraps them, are placed on the pages the text is
 * painted on, however many breaks there are before them.
 */
import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import { differencesFromWhole, doc, h, image, p, pageBreak, partsOf, sectionBreak, SHORT_PAGE as PAGE, streamed, text, whole } from "../test/layoutOracle";
import { expectSamePosition } from "../test-utils";

const anchored = (): Node => p([text("anchor"), image({ wrapMode: "square", xAlign: "right", width: 200, height: 60 })]);
const anchorOnly = (): Node => p([image({ wrapMode: "behind", width: 100, height: 100 })]);
const fillingAPage = (): Node[] => Array.from({ length: 14 }, (_, i) => p(`F${i}`));

describe("a float after page breaks", () => {
  it.each<[string, Node[], number]>([
    ["one break", [p("one"), pageBreak()], 2],
    ["two in a row", [p("one"), pageBreak(), pageBreak()], 3],
    ["three in a row", [p("one"), pageBreak(), pageBreak(), pageBreak()], 4],
    ["two before any text", [pageBreak(), pageBreak()], 3],
    ["a break after a section that starts a page", [p("one"), sectionBreak("nextPage"), pageBreak()], 3],
    ["a section that starts an odd page after a break", [p("one"), pageBreak(), sectionBreak("oddPage")], 3],
    ["a break after a page that holds only an anchor", [p("one"), pageBreak(), anchorOnly(), pageBreak()], 3],
    ["a break after a full page", [...fillingAPage(), pageBreak()], 2],
  ])("is on its paragraph's page: %s", (_name, before, page) => {
    const node = doc(...before, anchored(), p("next"));
    const layout = whole(node, PAGE);
    expect(partsOf(layout, "anchor")[0]?.page).toBe(page);
    expect(layout.anchoredObjects?.at(-1)?.page).toBe(page);
    for (const blocks of [1, 2]) expect(differencesFromWhole(streamed(node, PAGE, blocks), node, PAGE)).toEqual([]);
  });

  it.each<[string, Node]>([["a page break", pageBreak()], ["a section that starts a page", sectionBreak("nextPage")]])(
    "follows a heading at the top of the page after %s by one gap",
    (_name, breaks) => {
      const node = doc(p("one"), breaks, h(2, "Heading"), p("after"));
      const [heading, after] = [partsOf(whole(node, PAGE), "Heading")[0]?.block, partsOf(whole(node, PAGE), "after")[0]?.block];
      if (!heading || !after) throw new Error("missing a block");
      expectSamePosition(heading.y, 72);
      expectSamePosition(after.y, heading.y + heading.height + Math.max(heading.spaceAfter, after.spaceBefore));
      for (const blocks of [1, 2]) expect(differencesFromWhole(streamed(node, PAGE, blocks), node, PAGE)).toEqual([]);
    },
  );

  it("follows a paragraph that holds only a float at the page top by one gap", () => {
    const layout = whole(doc(anchorOnly(), h(2, "Heading"), anchored()), PAGE);
    const heading = partsOf(layout, "Heading")[0]?.block;
    const float = layout.anchoredObjects?.at(-1);
    const anchor = partsOf(layout, "anchor")[0]?.block;
    const holder = layout.pages[0]?.blocks[0];
    if (!heading || !float || !anchor || !holder) throw new Error("missing a block or the float");
    expectSamePosition(heading.y, holder.y + holder.height + Math.max(holder.spaceAfter, heading.spaceBefore));
    expectSamePosition(float.y, anchor.y);
  });
});
