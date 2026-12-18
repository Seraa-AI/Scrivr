/**
 * A paragraph laid out page by page: what it keeps, whatever decides where
 * its lines break. Short pages and fixed-width glyphs, so every case is
 * the same on every machine.
 */
import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import {
  differencesFromWhole, doc, edit, fixedWidths, floatsAnchoredIn, FLOATING, image, inTurn, must, p, partsOf, seeded, SHORT_PAGE as PAGE, SHORT_PAGE_BOTTOM, sized, streamed, text, textLines, textPartOf, whole, words,
} from "../test/layoutOracle";
import { expectSamePosition } from "../test-utils";
import { isSpacerLine } from "./LineBreaker";
import type { DocumentLayout } from "./PageLayout";

const float = (wrapMode: string, xAlign: string, width: number, height: number, yOffset = 0): Node =>
  image({ wrapMode, xAlign, width, height, yOffset });

const fillers = (count: number): Node[] => Array.from({ length: count }, (_, i) => p(`F${i}`));

/** Every block on every page, with the page it is on. */
const blocksOf = (layout: DocumentLayout) => layout.pages.flatMap((page) => page.blocks.map((block) => ({ page: page.pageNumber, block })));

describe("a paragraph after someone else's float that leaves it no line", () => {
  it("moves whole to the next page", () => {
    const layout = whole(doc(...fillers(9), p([text("x"), float("top-bottom", "left", 100, 140)]), p(`Subject ${words(5)}`)), PAGE);
    expect(partsOf(layout, "Subject")).toHaveLength(1);
  });
});

describe("a float that moves while its paragraph starts where it did", () => {
  it("lays the paragraph out again around it", () => {
    const before = doc(p([float("square", "right", 300, 100, 0), text(words(120))]), p(words(40)));
    const after = edit(before, (tr) => tr.setNodeMarkup(1, undefined, { ...must(before.firstChild?.firstChild ?? undefined, "float").attrs, yOffset: 60 }));
    expect(differencesFromWhole(inTurn([before, after], PAGE), after, PAGE)).toEqual([]);
  });
});

describe("an empty or anchor-only paragraph at the foot of a page", () => {
  it("keeps a line of its own", () => {
    const layout = whole(doc(...fillers(22), p(), p([float("square", "left", 80, 60)]), p(), p("after")), PAGE);
    const withText = blocksOf(layout).filter(({ block }) => block.lines.some((line) => !isSpacerLine(line)));
    expect(new Set(withText.map(({ block }) => block.nodePos)).size).toBe(26);
  });
});

describe("a line taller than the page, with no float", () => {
  it("is placed on a page of its own and the document goes on", () => {
    const layout = whole(doc(p("before"), p([text("Subject "), sized("H", 450)]), p("after")), PAGE);
    expect(partsOf(layout, "Subject")).toHaveLength(1);
    expect(partsOf(layout, "after")).toHaveLength(1);
  });
});

describe("a line that grows taller than its first word", () => {
  it("keeps clear of a float its first word's height did not reach", () => {
    const layout = whole(doc(p([float("square", "right", 300, 100, 20), text(`${words(3)} `), sized("BIG", 40), text(` ${words(40)}`)])), PAGE);
    const placed = must(layout.anchoredObjects?.[0], "float");
    for (const { page, block } of blocksOf(layout)) {
      if (page !== placed.page) continue;
      let y = block.y;
      for (const line of block.lines) {
        const overlaps = y < placed.y + placed.height && y + line.lineHeight > placed.y;
        for (const span of line.spans) {
          if (!overlaps || span.kind !== "text" || span.text.trim() === "") continue;
          expect(block.x + span.x + fixedWidths.measureWidth(span.text.trimEnd(), span.font)).toBeLessThanOrEqual(placed.x + 1e-6);
        }
        y += line.lineHeight;
      }
    }
  });
});

describe("a paragraph split across pages", () => {
  it("holds its text once, in order", () => {
    const source = `Subject ${words(30)} large words here ${words(40)}`;
    const layout = whole(
      doc(...fillers(12), p([text(`Subject ${words(30)} `), sized("large words here", 40), text(` ${words(40)}`)]), p([text("anchor"), float("square", "right", 300, 100, -60)])),
      PAGE,
    );
    expect(partsOf(layout, "Subject").flatMap((part) => textLines(part.block)).join("").replace(/\s+/g, " ").trim()).toBe(source);
  });
});

describe.each([
  "a paragraph whose own float leaves it no line",
  "a paragraph whose own square float leaves it no gap",
  "a paragraph whose own float fills the page",
])("%s", (name) => {
  const layout = whole(must(FLOATING[name], name), PAGE);

  it("settles with the float placed from where its paragraph lands", () => {
    const placed = must(layout.anchoredObjects?.[0], "float");
    const subject = textPartOf(layout, "Subject");
    expect(subject.page).toBe(placed.page);
    expectSamePosition(placed.y, subject.block.y);
  });
});

describe("a paragraph whose own float's wrap reaches past the page's foot", () => {
  it("starts its line at the foot, as Word sets it", () => {
    const layout = whole(must(FLOATING["a paragraph whose own float fills the page"], "document"), PAGE);
    const subject = textPartOf(layout, "Subject").block;
    const firstText = subject.lines.findIndex((line) => !isSpacerLine(line));
    expect(firstText).toBeGreaterThanOrEqual(0);
    expectSamePosition(subject.y + subject.lines.slice(0, firstText).reduce((sum, line) => sum + line.lineHeight, 0), SHORT_PAGE_BOTTOM);
  });
});

describe("a hidden paragraph beside a float", () => {
  it("keeps its line, where the caret rests", () => {
    const layout = whole(doc(p([text(words(3)), float("square", "right", 300, 200)]), p([], { hiddenMark: true }), p(words(30))), PAGE);
    const hidden = must(blocksOf(layout).find(({ block }) => block.node.childCount === 0), "the hidden paragraph").block;
    expect(hidden.lines).toHaveLength(1);
  });
});

describe("a paragraph after one that an image in front of the text carries back up", () => {
  it("keeps its float on the page of its text", () => {
    const layout = whole(
      doc(
        p([float("top-bottom", "right", 301, 135, 479), text(words(12))]),
        p([text(words(37)), float("top-bottom", "center", 274, 159, -227)]),
        p([float("square", "center", 274, 47, -132), text(words(1)), float("front", "left", 179, 133, 25)]),
        p(words(47)),
        p([float("square", "center", 281, 281, -122), text("Last")]),
      ),
      PAGE,
    );
    const last = textPartOf(layout, "Last");
    expect(floatsAnchoredIn(layout, last.block).map((placed) => placed.page)).toEqual([last.page]);
  });
});

describe.each([
  { wrapMode: "front", where: "in front of" },
  { wrapMode: "behind", where: "behind" },
])("a paragraph someone else's float sends on, with an image $where its text", ({ wrapMode }) => {
  it("takes the image with it", () => {
    const layout = whole(doc(...fillers(6), p([text("A"), float("top-bottom", "left", 200, 200, 100)]), p([text(`Subject ${words(8)}`), float(wrapMode, "right", 100, 50)]), p(words(30))), PAGE);
    const subject = textPartOf(layout, "Subject");
    expect(floatsAnchoredIn(layout, subject.block).map((placed) => placed.page)).toEqual([subject.page]);
  });
});

describe("images in front of and behind the text", () => {
  const img = (wrapMode: string, xAlign: string, width: number, height: number, yOffset: number): Node => image({ wrapMode, xAlign, width, height, yOffset });
  const tall = (height: number, yOffset: number): Node => img("top-bottom", "left", 200, height, yOffset);
  const besideTopBottom = doc(
    p(`P0 ${words(15)}`),
    p([text(`P1 ${words(23)}`), tall(366, -86)]),
    p([text(`P2 ${words(23)}`), tall(310, 186)]),
    p([text(`P3 ${words(11)}`), img("front", "right", 100, 44, -26)]),
    p([text(`P4 ${words(27)}`), tall(140, 274)]),
    p([text(`P5 ${words(17)}`), tall(246, -118)]),
  );
  const amongEveryWrap = doc(
    p([text(`P0 ${words(8)}`), img("front", "left", 228, 23, -84), img("top-bottom", "right", 242, 189, 347)]),
    p([text(`P1 ${words(20)}`), img("square", "center", 290, 54, 246)]),
    p([text(`P2 ${words(24)}`), img("behind", "left", 104, 124, 334), img("top-bottom", "right", 237, 312, -149)]),
    p(`P3 ${words(1)}`),
    p([text(`P4 ${words(41)}`), img("square", "center", 288, 224, 225), img("behind", "center", 272, 210, -314)]),
    p([text(`P5 ${words(10)}`), img("top-bottom", "center", 118, 162, -256), img("front", "left", 177, 296, 99)]),
    p(`P6 ${words(8)}`),
    p(`P7 ${words(23)}`),
    p([text(`P8 ${words(32)}`), img("top-bottom", "right", 90, 189, 249), img("front", "center", 174, 97, 166)]),
    p([text(`P9 ${words(23)}`), img("front", "right", 291, 181, -22)]),
    p([text(`P10 ${words(37)}`), img("top-bottom", "center", 230, 105, -345), img("square", "right", 135, 61, -5)]),
  );
  /** Each text block's page, top and line count. */
  const textOf = (node: Node): string[] => blocksOf(whole(node, PAGE)).map(({ page, block }) => `${page} ${block.node.textContent.split(" ")[0]} ${block.y} ${block.lines.length}`);
  const withoutThem = (node: Node): Node => {
    const kept: Node[] = [];
    node.forEach((paragraph) => {
      const content: Node[] = [];
      paragraph.forEach((child) => {
        if (child.isText || (child.attrs.wrapMode !== "front" && child.attrs.wrapMode !== "behind")) content.push(child);
      });
      kept.push(p(content));
    });
    return doc(...kept);
  };

  it.each([
    ["beside top-bottom floats", besideTopBottom],
    ["among floats of every wrap", amongEveryWrap],
  ])("move no text, %s", (_, node) => {
    expect(textOf(node)).toEqual(textOf(withoutThem(node)));
  });

  it("stream as they lay out whole", () => {
    expect(differencesFromWhole(streamed(besideTopBottom, PAGE, 2), besideTopBottom, PAGE)).toEqual([]);
  });
});

describe("a paragraph whose second float pushes it on to the next page", () => {
  it("takes its first float with it", () => {
    const layout = whole(
      doc(
        p([text(`P0 ${words(33)}`), float("square", "right", 196, 84, -106), float("square", "center", 112, 148, 226)]),
        p([text(`P1 ${words(27)}`), float("square", "left", 120, 276, 278), float("square", "left", 260, 212, -330)]),
        p([text(`P2 ${words(29)}`), float("square", "left", 264, 276, -22)]),
        p([text(`P3 ${words(39)}`), float("square", "left", 132, 276, -30), float("square", "right", 312, 276, -78)]),
        p(`P4 ${words(1)}`),
        p(`P5 ${words(29)}`),
        p(`P6 ${words(17)}`),
      ),
      PAGE,
    );
    const text3 = textPartOf(layout, "P3");
    expect(floatsAnchoredIn(layout, text3.block).map((placed) => placed.page)).toEqual([text3.page, text3.page]);
  });
});

describe("a paragraph whose two floats can't stack on its page", () => {
  it("keeps both on the page of its text, as Word does", () => {
    const layout = whole(
      doc(
        p([text("Subject"), float("square", "center", 204, 148, -270), float("square", "right", 232, 276, -194)]),
        p([text("P1"), float("square", "center", 216, 84, 298)]),
        p([text("P2"), float("square", "center", 224, 84, 166)]),
      ),
      PAGE,
    );
    const subject = textPartOf(layout, "Subject");
    expect(floatsAnchoredIn(layout, subject.block).map((placed) => placed.page)).toEqual([subject.page, subject.page]);
  });
});

describe("a streamed document of floats in every wrap", () => {
  /** Seed 118 restarts a chunk below a float its paragraph took on to a later page. */
  it("lays out as the whole document does", () => {
    const MODES = ["square", "top-bottom", "front", "behind"];
    const next = seeded(118);
    const paragraphs: Node[] = [];
    for (let i = 0; i < 4 + next(6); i++) {
      const content: Node[] = [text(`P${i} ${words(1 + next(50))}`)];
      for (let k = next(3); k > 0; k--) {
        content.push(image({ wrapMode: MODES[next(4)], xAlign: ["left", "right", "center"][next(3)], width: 80 + next(260), height: 20 + next(320), yOffset: next(700) - 350 }));
      }
      paragraphs.push(p(content));
    }
    const node = doc(...paragraphs);
    for (const blocks of [1, 2, 3]) expect(differencesFromWhole(streamed(node, PAGE, blocks), node, PAGE)).toEqual([]);
  });
});

describe.each([
  {
    name: "a paragraph whose first float pushes it on to the next page",
    node: () => doc(...fillers(12), p([text(`Subject ${words(37)}`), float("square", "left", 470, 316, 28), float("square", "left", 248, 138, -184)]), p(words(30))),
  },
  {
    name: "a paragraph whose two floats together leave it no line",
    node: () => doc(...fillers(4), p([text(`Subject ${words(5)}`), float("square", "left", 250, 150, 134), float("square", "right", 368, 328, 78)]), p(words(30))),
  },
])("$name", ({ node }) => {
  const layout = whole(node(), PAGE);

  it("keeps both floats on the page of its text", () => {
    const subject = textPartOf(layout, "Subject");
    expect(floatsAnchoredIn(layout, subject.block).map((placed) => placed.page)).toEqual([subject.page, subject.page]);
  });
});
