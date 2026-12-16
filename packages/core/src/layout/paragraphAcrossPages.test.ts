/**
 * A paragraph laid out page by page: what it keeps, whatever decides where
 * its lines break. Short pages and fixed-width glyphs, so every case is
 * the same on every machine.
 */
import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import {
  differencesFromWhole, doc, edit, fixedWidths, FLOATING, image, inTurn, must, p, partsOf, SHORT_PAGE as PAGE, SHORT_PAGE_BOTTOM, sized, streamed, text, textLines, whole, words,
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
    const subject = must(partsOf(layout, "Subject").find((part) => textLines(part.block).join("") !== ""), "the paragraph's text");
    expect(subject.page).toBe(placed.page);
    expectSamePosition(placed.y, subject.block.y);
  });
});

describe("a paragraph whose own float's wrap reaches past the page's foot", () => {
  it("starts its line at the foot, as Word sets it", () => {
    const layout = whole(must(FLOATING["a paragraph whose own float fills the page"], "document"), PAGE);
    const subject = must(partsOf(layout, "Subject").find((part) => textLines(part.block).join("") !== ""), "the paragraph's text").block;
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

describe("a paragraph a floating image in front of the text carries back up", () => {
  it("keeps every float on the page of the paragraph it is anchored in", () => {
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
    const placed = must(layout.anchoredObjects?.find((each) => each.height === 281), "the last paragraph's float");
    expect(placed.page).toBe(must(partsOf(layout, "Last")[0], "the last paragraph").page);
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
    const text3 = must(partsOf(layout, "P3").find((part) => textLines(part.block).join("") !== ""), "the paragraph's text");
    for (const width of [132, 312]) expect(must(layout.anchoredObjects?.find((each) => each.width === width), `float ${width}`).page).toBe(text3.page);
  });
});

describe("a streamed document whose float goes on to a later page with its paragraph", () => {
  it("keeps every float, placed once", () => {
    const MODES = ["square", "top-bottom", "front", "behind"];
    let state = 118;
    const next = (below: number): number => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % below;
    };
    const paragraphs: Node[] = [];
    for (let i = 0; i < 4 + next(6); i++) {
      const content: Node[] = [text(`P${i} ${words(1 + next(50))}`)];
      for (let k = next(3); k > 0; k--) {
        content.push(image({ wrapMode: MODES[next(4)], xAlign: ["left", "right", "center"][next(3)], width: 80 + next(260), height: 20 + next(320), yOffset: next(700) - 350 }));
      }
      paragraphs.push(p(content));
    }
    const node = doc(...paragraphs);
    expect(differencesFromWhole(streamed(node, PAGE, 2), node, PAGE)).toEqual([]);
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

  it("keeps every float on the page of its text", () => {
    const subject = must(partsOf(layout, "Subject").find((part) => textLines(part.block).join("") !== ""), "the paragraph's text");
    const end = subject.block.nodePos + subject.block.node.nodeSize;
    const own = (layout.anchoredObjects ?? []).filter((placed) => placed.docPos > subject.block.nodePos && placed.docPos < end);
    expect(own.map((placed) => placed.page)).toEqual(own.map(() => subject.page));
  });

  it("lays the paragraph after it out once", () => {
    expect(partsOf(layout, "word0").flatMap((part) => textLines(part.block)).join("").replace(/\s+/g, " ").trim()).toBe(words(30));
  });
});
