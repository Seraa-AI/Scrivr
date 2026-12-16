/**
 * What layout got wrong, each as the behaviour it should have. A test marked
 * `.fails` is still wrong today, and fails the suite when it starts to pass:
 * take its `.fails` off in the change that fixes it, and the test stays.
 */
import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import {
  differencesFromWhole, doc, h, image, must, p, partsOf, SHORT_PAGE as PAGE, SHORT_PAGE_TOP, sized, streamed, text, textLines, whole, words,
} from "../test/layoutOracle";
import { expectSamePosition } from "../test-utils";
import { isSpacerLine } from "./LineBreaker";
import { defaultPagelessConfig, type DocumentLayout } from "./PageLayout";

const float = (wrapMode: string, xAlign: string, width: number, height: number, yOffset = 0): Node =>
  image({ wrapMode, xAlign, width, height, yOffset });

describe("a paragraph that wraps a float across two pages", () => {
  /** A tall word starts its third line on page 1, where it does not fit. */
  const crossing = (after: Node[]): Node =>
    doc(...Array.from({ length: 12 }, (_, i) => p(`F${i}`)), p([text(`Subject ${words(30)} `), sized("large words here", 40), text(` ${words(40)}`)]), ...after);

  it("breaks its lines on page 1 as it would without the float on page 2", () => {
    const plain = partsOf(whole(crossing([]), PAGE), "Subject");
    const wrapped = partsOf(whole(crossing([p([text("anchor"), float("square", "right", 300, 100, -60)])]), PAGE), "Subject");
    expect(plain.map((part) => part.page)).toEqual([1, 2]);
    expect(textLines(must(wrapped[0], "first part").block)).toEqual(textLines(must(plain[0], "first part").block));
  });
});

describe("a wrapped paragraph that goes on to the next page", () => {
  it("starts that page at its top", () => {
    const layout = whole(
      doc(...Array.from({ length: 24 }, (_, i) => p(`F${i}`)), h(1, "Heading"), p(`Subject ${words(90)}`), p([text("anchor"), float("square", "right", 300, 40, -60)])),
      PAGE,
    );
    const continuation = must(partsOf(layout, "Subject")[1], "second part").block;
    expectSamePosition(continuation.y, SHORT_PAGE_TOP);
    expect(isSpacerLine(must(continuation.lines[0], "line"))).toBe(false);
  });

  it("keeps no space at the foot of the page it leaves", () => {
    const layout = whole(
      doc(p([text(words(41)), float("square", "left", 340, 120, -130)]), p([text(words(51)), float("top-bottom", "right", 240, 190, -30)]), p(words(57)), p(`Subject ${words(18)}`)),
      PAGE,
    );
    const left = must(partsOf(layout, "Subject")[0], "first part").block;
    expect(left.continuesOnNextPage).toBe(true);
    expect(isSpacerLine(must(left.lines.at(-1), "line"))).toBe(false);
  });
});

describe("a paragraph whose own float leaves it no line on the page", () => {
  const layout = (): DocumentLayout =>
    whole(doc(...Array.from({ length: 9 }, (_, i) => p(`F${i}`)), p([text("Subject"), float("top-bottom", "left", 100, 140)]), p("next")), PAGE);

  it("leaves no part of it that holds only space", () => {
    const parts = partsOf(layout(), "Subject").map((part) => textLines(part.block).join(""));
    expect(parts).toEqual(["Subject"]);
  });

  it("takes the float with it, as Word does", () => {
    const subject = must(partsOf(layout(), "Subject").find((part) => textLines(part.block).join("") !== ""), "text");
    expect(layout().anchoredObjects?.[0]?.page).toBe(subject.page);
  });
});

describe("a paragraph whose own float fills the page", () => {
  const layout = (): DocumentLayout => whole(doc(p("F0"), p([text("Subject"), float("top-bottom", "left", 100, 395)])), PAGE);

  it("keeps its line on that page, below the float", () => {
    const placed = must(layout().anchoredObjects?.[0], "float");
    const parts = partsOf(layout(), "Subject");
    expect(parts.map((part) => textLines(part.block).join(""))).toEqual(["Subject"]);
    const subject = must(parts[0], "part");
    expect(subject.page).toBe(placed.page);
    const firstText = subject.block.lines.findIndex((line) => !isSpacerLine(line));
    expect(firstText).toBeGreaterThanOrEqual(0);
    const textTop = subject.block.y + subject.block.lines.slice(0, firstText).reduce((sum, line) => sum + line.lineHeight, 0);
    expect(textTop).toBeGreaterThanOrEqual(placed.y + placed.height - 1e-6);
  });
});

describe("a wrapped paragraph whose tall line goes on to the next page", () => {
  it("leaves no space at the foot of the page", () => {
    const layout = whole(
      doc(
        ...Array.from({ length: 12 }, (_, i) => p(`F${i}`)),
        p([text(`Subject ${words(30)} `), sized("large words here", 40), text(` ${words(40)}`)]),
        p([text("anchor"), float("square", "right", 300, 100, -60)]),
      ),
      PAGE,
    );
    const left = must(partsOf(layout, "Subject")[0], "first part").block;
    expect(left.continuesOnNextPage).toBe(true);
    expect(isSpacerLine(must(left.lines.at(-1), "line"))).toBe(false);
  });
});

describe("a streamed document whose floats reach back over one another", () => {
  it.fails("places them as the whole document does", () => {
    const node = doc(
      p([text(`P0 ${words(25)}`), float("square", "left", 240, 120, -150)]),
      p([text(`P1 ${words(45)}`), float("square", "right", 140, 40, -170)]),
      p([text(`P2 ${words(13)}`), float("top-bottom", "left", 160, 100, 60)]),
      p([text(`P3 ${words(44)}`), float("top-bottom", "left", 100, 110, -90)]),
    );
    expect(differencesFromWhole(streamed(node, PAGE, 2), node, PAGE)).toEqual([]);
  });
});

describe("a paragraph whose floats each move it to the page the other leaves", () => {
  /**
   * Stacked below the first float, the second has no room and sends the
   * paragraph on; the first float follows it, which makes the room, and the
   * paragraph comes back. Each settle stops wherever that loop is.
   */
  it.fails("keeps every float on the page of its text", () => {
    const layout = whole(
      doc(
        ...Array.from({ length: 16 }, (_, i) => p(`F${i}`)),
        p([text(`Subject ${words(45)}`), float("square", "left", 280, 186, -74), float("square", "left", 376, 246, 170), float("square", "right", 240, 240, 106)]),
        p(words(30)),
      ),
      PAGE,
    );
    const subject = must(partsOf(layout, "Subject")[0], "the paragraph");
    const end = subject.block.nodePos + subject.block.node.nodeSize;
    const own = (layout.anchoredObjects ?? []).filter((placed) => placed.docPos > subject.block.nodePos && placed.docPos < end);
    expect(own.map((placed) => placed.page)).toEqual(own.map(() => subject.page));
  });
});

describe("a document without pages", () => {
  const pageless = { ...PAGE, pageConfig: defaultPagelessConfig };

  it.fails("wraps text beside a float", () => {
    const layout = whole(doc(p([float("square", "right", 300, 100), text(words(60))])), pageless);
    const placed = must(layout.anchoredObjects?.[0], "float");
    const block = must(layout.pages[0]?.blocks[0], "paragraph");
    const right = block.x + Math.max(...(block.lines[0]?.spans ?? []).map((span) => span.x + (span.kind === "text" ? span.text.trimEnd().length * 7 : span.width)));
    expect(right).toBeLessThanOrEqual(placed.x);
  });

  it.fails("stacks a streamed float clear of one in an earlier chunk", () => {
    const node = doc(p([text("a"), float("square", "right", 200, 150)]), p([text("b"), float("square", "right", 200, 150)]));
    expect(differencesFromWhole(streamed(node, pageless, 1), node, pageless)).toEqual([]);
  });
});
