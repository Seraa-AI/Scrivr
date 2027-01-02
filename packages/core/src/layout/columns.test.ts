/**
 * Text in columns, each case as Word lays it out (measured in Word 16.111).
 * Every line is 20px tall and the page holds ten, so a test can say which
 * column and line a paragraph is on.
 */
import type { Node } from "prosemirror-model";
import { describe, expect, it } from "vitest";
import { cell, differencesFromWhole, doc, edit, fixedWidths, floatsAnchoredIn, image, inTurn, must, p, pageBreak, partsOf, row, schema, seeded, streamed, table, text, whole, words, type Setup } from "../test/layoutOracle";
import { defaultPageConfig, defaultPagelessConfig, type DocumentLayout } from "./PageLayout";

const LINE = 20;
const TOP = 72;
const GAP = 36;
/** Two columns of 216 with a 36px gap between them. */
const pageConfig = { ...defaultPageConfig, pageWidth: 72 * 2 + 468, pageHeight: TOP * 2 + 10 * LINE };
const PAGE: Setup = { pageConfig, measurer: fixedWidths };
const LEFT = 72;
const RIGHT = 72 + 216 + GAP;

const settings = (count: number, breakType = "continuous") => ({ breakType, columns: { count, gap: GAP, equalWidth: true } });
const ends = (count: number, breakType?: string): Node => schema.node("sectionBreak", { settings: settings(count, breakType) });
const lineOf = (name: string, attrs: Record<string, unknown> = {}): Node =>
  p(name, { spaceBefore: 0, spaceAfter: 0, lineSpacing: { rule: "exact", value: LINE }, ...attrs });
const lines = (name: string, count: number): Node[] => Array.from({ length: count }, (_, i) => lineOf(`${name}${i}`));
/** A document whose last section has `count` columns. */
const inColumns = (count: number, ...blocks: Node[]): Node =>
  schema.node("doc", { finalSection: settings(count) }, blocks);

/** Where the part of a paragraph starts: its page, its column's left edge and its line. */
const at = (layout: DocumentLayout, name: string, part = 0): [number, number, number] => {
  const { page, block } = must(partsOf(layout, name)[part], `part ${part} of ${name}`);
  return [page, block.x, (block.y - TOP) / LINE];
};

describe("a section in columns", () => {
  it("fills the first column to the foot, then the next, then the next page", () => {
    const layout = whole(inColumns(2, ...lines("a", 21)), PAGE);

    expect(at(layout, "a9")).toEqual([1, LEFT, 9]);
    expect(at(layout, "a10")).toEqual([1, RIGHT, 0]);
    expect(at(layout, "a19")).toEqual([1, RIGHT, 9]);
    expect(at(layout, "a20")).toEqual([2, LEFT, 0]);
  });

  it("breaks its text to the column's width, and splits a paragraph across columns and pages", () => {
    const layout = whole(inColumns(2, lineOf(`long ${words(200)}`)), PAGE);
    const parts = partsOf(layout, "long");

    expect(parts.map(({ page, block }) => [page, block.x]).slice(0, 3)).toEqual([[1, LEFT], [1, RIGHT], [2, LEFT]]);
    expect(parts.every(({ block }) => block.width === 216)).toBe(true);
    expect(parts.flatMap(({ block }) => block.lines.flatMap((line) => line.spans.map((span) => (span.kind === "text" ? span.text : "")))).join("")).toBe(`long ${words(200)}`);
  });

  it("keeps each level of a nested list apart in a narrow column", () => {
    const item = (...content: Node[]): Node => schema.node("listItem", null, content);
    const nested = (name: string, ...inside: Node[]): Node => schema.node("bulletList", null, [item(lineOf(name), ...inside)]);
    const layout = whole(inColumns(3, nested("one", nested("two", nested("three")))), PAGE);
    const [[, one], [, two], [, three]] = [at(layout, "one"), at(layout, "two"), at(layout, "three")];

    expect(two - one).toBeGreaterThan(10);
    expect(three - two).toBeGreaterThan(10);
  });

  it("starts below a full-width title, and both columns start as high", () => {
    const layout = whole(inColumns(2, lineOf("title"), ends(1), ...lines("a", 12)), PAGE);

    expect(at(layout, "title")).toEqual([1, LEFT, 0]);
    expect(at(layout, "a0")).toEqual([1, LEFT, 1]);
    expect(at(layout, "a9")).toEqual([1, RIGHT, 1]);
  });

  it("closes under its deepest column, where the next section starts at full width", () => {
    const layout = whole(inColumns(1, lineOf("title"), ends(1), ...lines("a", 12), ends(2), lineOf("after")), PAGE);
    const after = must(partsOf(layout, "after")[0], "after").block;

    expect(at(layout, "a11")).toEqual([1, RIGHT, 3]);
    // The first column is full, so nothing is left of the page under it.
    expect(at(layout, "after")).toEqual([2, LEFT, 0]);
    expect(after.width).toBe(468);
  });

  it("closes under a short column where the page has room", () => {
    const layout = whole(inColumns(1, ...lines("a", 3), ends(2), lineOf("after")), PAGE);

    expect(at(layout, "after")).toEqual([1, LEFT, 3]);
  });

  it("counts the space after its last block, which the next section's space before is reduced by", () => {
    const layout = whole(inColumns(1, lineOf("a", { spaceAfter: 20 }), ends(2), lineOf("after", { spaceBefore: 30 })), PAGE);

    expect(at(layout, "after")).toEqual([1, LEFT, 1 + 30 / LINE]);
  });

  it("goes on from one count of columns to another on the same page", () => {
    const layout = whole(inColumns(3, ...lines("a", 2), ends(2), ...lines("b", 20)), PAGE);

    expect(at(layout, "b0")).toEqual([1, LEFT, 2]);
    expect(at(layout, "b8")).toEqual([1, LEFT + 132 + GAP, 2]);
    expect(at(layout, "b16")).toEqual([1, LEFT + 2 * (132 + GAP), 2]);
  });

  it("starts the next section on a new page when its break says so", () => {
    const layout = whole(inColumns(1, ...lines("a", 3), ends(2, "nextPage"), lineOf("after")), PAGE);

    expect(at(layout, "after")).toEqual([2, LEFT, 0]);
  });

  it("goes on in its first column past a page break", () => {
    const layout = whole(inColumns(2, ...lines("a", 12), pageBreak(), lineOf("b")), PAGE);

    expect(at(layout, "b")).toEqual([2, LEFT, 0]);
  });

  it.each([
    ["keeps its space before at the top of a column below a title", [lineOf("title"), ends(1), ...lines("a", 9)], 12, [1, RIGHT, 1 + 12 / LINE]],
    ["drops its space before at the top of a column as tall as the page", lines("a", 10), 12, [1, RIGHT, 0]],
  ])("a paragraph %s", (_, before, spaceBefore, expected) => {
    const layout = whole(inColumns(2, ...before, lineOf("b", { spaceBefore })), PAGE);

    expect(at(layout, "b")).toEqual(expected);
  });

  it("takes from that space before the space after the block above", () => {
    const layout = whole(inColumns(2, lineOf("title"), ends(1), ...lines("a", 8), lineOf("last", { spaceAfter: 20 }), lineOf("b", { spaceBefore: 10 })), PAGE);

    expect(at(layout, "b")).toEqual([1, RIGHT, 1]);
  });

  it("sets a line taller than the page alone on the next page, not in the next column", () => {
    const tall = p([image({ width: 40, height: 300, wrapMode: "inline" })], { spaceBefore: 0, spaceAfter: 0 });
    const layout = whole(inColumns(2, lineOf("a"), tall), PAGE);
    const pages = layout.pages.filter((page) => page.blocks.some((block) => block.node === tall));

    expect(pages.map((page) => page.pageNumber)).toEqual([2]);
    expect(must(pages[0], "its page").blocks[0]?.x).toBe(LEFT);
  });

  it("a table stays where it is when moving it would only take the float after it along, into the next column", () => {
    const float = p([text("f"), image({ wrapMode: "square", xAlign: "left", width: 40, height: 52, yOffset: -12 })], { spaceBefore: 0, spaceAfter: 0 });
    const rows = ["r0", "r1"].map((name) => row(cell(lineOf(name)), cell(lineOf(name))));
    const layout = whole(inColumns(2, ...lines("a", 3), table(...rows), float), PAGE);
    const laid = must(layout.pages[0], "page 1").blocks.filter((block) => block.kind === "composite");

    expect(laid.map((block) => [block.x, block.regionIndex ?? 0])).toEqual([[LEFT, 0], [LEFT, 0]]);
    expect(must(laid[0], "row 1").y).toBe(TOP + 3 * LINE);
  });

  it("moves a table row that does not fit to the next column, with what it holds", () => {
    const layout = whole(inColumns(2, ...lines("a", 9), table(row(cell(p("one")), cell(p("two"))))), PAGE);
    const unit = must(partsOf(layout, "one")[0], "the row");

    expect(unit.block.x).toBe(RIGHT);
    const [first, second] = unit.block.regions ?? [];
    expect(first?.x).toBeGreaterThanOrEqual(RIGHT);
    expect(first?.blocks[0]?.x).toBeGreaterThan(RIGHT);
    expect(second?.x).toBeGreaterThan(first?.x ?? Infinity);
  });

  it("hangs a list's marker beside its text in every column", () => {
    const item = (name: string): Node => schema.node("listItem", null, [lineOf(name)]);
    const layout = whole(inColumns(2, ...lines("a", 9), schema.node("bulletList", null, [item("x"), item("y")])), PAGE);
    const hang = (name: string): number => {
      const { block } = must(partsOf(layout, name)[0], name);
      return block.x - must(block.marker, "its marker").x;
    };

    expect(at(layout, "y")[1]).toBeGreaterThan(RIGHT);
    expect(hang("y")).toBeCloseTo(hang("x"), 6);
  });

  it("is one column without pages, as in Word's Web Layout", () => {
    const layout = whole(inColumns(2, ...lines("a", 30)), { pageConfig: defaultPagelessConfig, measurer: fixedWidths });

    expect(new Set(layout.pages.flatMap((page) => page.blocks.map((block) => block.x))).size).toBe(1);
  });

  const spots = (layout: DocumentLayout): number => new Set(layout.pages[0]?.blocks.map((block) => block.x)).size;

  it("has as many columns as it says, however narrow", () => {
    const layout = whole(inColumns(12, ...lines("a", 200)), PAGE);
    const width = (468 - 11 * GAP) / 12;

    expect(spots(layout)).toBe(12);
    expect(must(partsOf(layout, "a0")[0], "a0").block.width).toBeCloseTo(width, 6);
  });

  it("has no more than Word's 45", () => {
    const gapless = { breakType: "continuous", columns: { count: 50, gap: 0, equalWidth: true } };
    const layout = whole(schema.node("doc", { finalSection: gapless }, lines("a", 500)), PAGE);

    expect(spots(layout)).toBe(45);
  });

  it("drops the columns its gaps leave no width for, so that all its text is on the page", () => {
    const wide = { breakType: "continuous", columns: { count: 3, gap: 360, equalWidth: true } };
    const layout = whole(schema.node("doc", { finalSection: wide }, lines("a", 24)), PAGE);

    expect(spots(layout)).toBe(2);
  });
});

describe("a float in columns", () => {
  const float = (attrs: Record<string, unknown>): Node => image({ margin: 0, wrapMode: "square", xAlign: "left", width: 100, height: 60, ...attrs });
  const anchored = (attrs: Record<string, unknown>): Node =>
    p([text("anchor"), float(attrs)], { spaceBefore: 0, spaceAfter: 0, lineSpacing: { rule: "exact", value: LINE } });
  const placed = (layout: DocumentLayout) => must(floatsAnchoredIn(layout, must(partsOf(layout, "anchor")[0], "anchor").block)[0], "the float");
  const firstInk = (layout: DocumentLayout, name: string): number => {
    const { block } = must(partsOf(layout, name)[0], name);
    return block.x + must(block.lines.find((line) => line.spans.length > 0)?.spans[0], `text of ${name}`).x;
  };

  it("is aligned in its paragraph's column", () => {
    expect(placed(whole(inColumns(2, ...lines("a", 10), anchored({})), PAGE)).x).toBe(RIGHT);
    expect(placed(whole(inColumns(2, ...lines("a", 10), anchored({ xAlign: "right" })), PAGE)).x).toBe(RIGHT + 216 - 100);
  });

  it("wraps the text of the column before it that it reaches over", () => {
    const layout = whole(inColumns(2, ...lines("a", 10), anchored({ xAlign: "custom", x: -200, width: 150 })), PAGE);

    expect(placed(layout).x).toBe(RIGHT - 200);
    // It leaves 52px of the first column, on the left of its three lines.
    expect(must(partsOf(layout, "a0")[0], "a0").block.lines[0]?.spans[0]?.x).toBe(0);
    const free = whole(inColumns(2, ...lines("a", 10), anchored({ wrapMode: "front", xAlign: "custom", x: -252 })), PAGE);
    const covered = whole(inColumns(2, ...lines("a", 10), anchored({ xAlign: "custom", x: -252 })), PAGE);
    expect(firstInk(free, "a0")).toBe(LEFT);
    expect(firstInk(covered, "a0")).toBe(LEFT + 100);
  });

  it("wraps the text of the column after it that it reaches over", () => {
    const layout = whole(inColumns(2, anchored({ width: 300 }), ...lines("a", 14)), PAGE);
    const inSecond = must(layout.pages[0]?.blocks.find((block) => block.x === RIGHT), "a block in the second column");

    expect(placed(layout).width).toBe(300);
    expect(inSecond.lines[0]?.spans[0]?.x).toBe(LEFT + 300 - RIGHT);
  });

  it("above and below only, clears its own column and leaves the other", () => {
    const layout = whole(inColumns(2, ...lines("a", 10), anchored({ wrapMode: "top-bottom" }), lineOf("b")), PAGE);

    expect(at(layout, "a0")).toEqual([1, LEFT, 0]);
    expect(at(layout, "a9")).toEqual([1, LEFT, 9]);
    expect(at(layout, "b")).toEqual([1, RIGHT, 4]);
  });

  it("that has no room below its paragraph takes it on to the next column", () => {
    const layout = whole(inColumns(2, ...lines("a", 8), anchored({}), lineOf("b")), PAGE);

    expect(at(layout, "anchor")).toEqual([1, RIGHT, 0]);
    expect(placed(layout)).toMatchObject({ page: 1, x: RIGHT, y: TOP });
  });
});

describe("a document in columns laid out in every way is one layout", () => {
  const nodes: Record<string, Node> = {
    "columns to the end": inColumns(2, ...lines("a", 47)),
    "a title, columns, and text after": inColumns(1, lineOf("title"), ends(1), ...lines("a", 33), ends(2), ...lines("b", 14)),
    "columns, then more columns": inColumns(3, ...lines("a", 5), ends(2), ...lines("b", 40), lineOf(`long ${words(120)}`)),
    "a new page between": inColumns(2, ...lines("a", 14), ends(2, "nextPage"), ...lines("b", 25)),
  };
  it.each(Object.entries(nodes))("%s, streamed", (_, node) => {
    for (const blocks of [1, 2, 5, 13]) expect(differencesFromWhole(streamed(node, PAGE, blocks), node, PAGE)).toEqual([]);
  });

  it.each(Object.entries(nodes))("%s, edited", (_, node) => {
    const pos = (index: number): number => { let at = 0; for (let i = 0; i < index; i++) at += node.child(i).nodeSize; return at; };
    for (let index = 0; index < node.childCount; index++) {
      if (!node.child(index).isTextblock) continue;
      const added = edit(node, (tr) => tr.insert(pos(index), lineOf("added")));
      const grown = edit(node, (tr) => tr.insertText(words(30), pos(index) + 1));
      const gone = edit(node, (tr) => tr.delete(pos(index), pos(index + 1)));
      for (const after of [added, grown, gone]) expect(differencesFromWhole(inTurn([node, after], PAGE), after, PAGE)).toEqual([]);
      expect(differencesFromWhole(inTurn([node, added, node], PAGE), node, PAGE)).toEqual([]);
    }
  });

  it("an edit that only deepens the first column moves the section below both", () => {
    const tall = p([image({ width: 40, height: 5 * LINE, wrapMode: "inline" })], { spaceBefore: 0, spaceAfter: 0 });
    const node = inColumns(1, ...lines("a", 6), tall, ends(2), ...lines("b", 30));
    const after = edit(node, (tr) => tr.insert(0, lineOf("added")));
    const laid = inTurn([node, after], PAGE);

    expect(at(whole(node, PAGE), "b0")).toEqual([1, LEFT, 6]);
    expect(at(laid, "b0")).toEqual([1, LEFT, 7]);
    expect(differencesFromWhole(laid, after, PAGE)).toEqual([]);
  });

  it("a block that stays put while its columns start lower does not hold the rest in place", () => {
    const node = inColumns(2, lineOf("title"), ends(1), ...lines("a", 24));
    const pos = must(partsOf(whole(node, PAGE), "a0")[0], "a0").block.nodePos;
    const after = edit(node, (tr) => tr.delete(pos, pos + node.child(2).nodeSize).insert(0, lineOf("above")));
    expect(differencesFromWhole(inTurn([node, after], PAGE), after, PAGE)).toEqual([]);
  });

  it.each([1, 2])("a deletion that leaves a split paragraph's middle where its end was paints no line twice (%i columns)", (count) => {
    const node = inColumns(count, lineOf("first"), lineOf(Array(20 / count * 2).fill("x".repeat(count === 1 ? 50 : 25)).join(" ")), lineOf("after"));
    const after = edit(node, (tr) => tr.delete(0, node.child(0).nodeSize));
    expect(differencesFromWhole(inTurn([node, after], PAGE), after, PAGE)).toEqual([]);
  });

  it.each([
    ["a leading continuous break", [], 1],
    ["a page break, then a continuous one", [p("p"), pageBreak()], 3],
    ["a new-page break, then a continuous one", [p("p"), ends(1, "nextPage")], 3],
    ["a new-page break after a space, then a continuous one", [p("p", { spaceAfter: 30 }), ends(1, "nextPage")], 3],
  ])("streamed past %s, keeps the space its first paragraph sets", (_, before, blocks) => {
    const square = (): Node => image({ wrapMode: "square", xAlign: "left", width: 100, height: 60 });
    const float = (name: string): Node => p([text(name), square()], { spaceBefore: 44, spaceAfter: 0 });
    for (const count of [1, 2]) {
      const node = inColumns(count, ...before, ends(1), float("A"), float("B"), ...lines("c", 4));
      expect(differencesFromWhole(streamed(node, PAGE, blocks), node, PAGE), `${count} columns`).toEqual([]);
    }
  });

  it("the same width in other columns is not the same place", () => {
    const wide = { ...settings(2), columns: { count: 2, gap: 204, equalWidth: true } };
    const node = inColumns(3, ...lines("a", 27));
    const after = edit(node, (tr) => tr.setDocAttribute("finalSection", wide));
    expect(differencesFromWhole(inTurn([node, after], PAGE), after, PAGE)).toEqual([]);
  });

  it("a change to its last section's columns lays it out again", () => {
    const node = nodes["columns to the end"];
    if (!node) throw new Error("no document");
    const after = edit(node, (tr) => tr.setDocAttribute("finalSection", settings(1)));
    expect(differencesFromWhole(inTurn([node, after], PAGE), after, PAGE)).toEqual([]);
    expect(differencesFromWhole(inTurn([doc(...lines("a", 4)), node, after, node], PAGE), node, PAGE)).toEqual([]);
  });

  /** Paragraphs, floats, tables and section breaks of one to three columns, by seed. */
  function randomDocument(seed: number): Node {
    const below = seeded(seed * 104729 + 7);
    const pick = <T,>(...of: T[]): T => must(of[below(of.length)], "a choice");
    const float = (): Node => image({ wrapMode: pick("square", "top-bottom", "behind"), xAlign: pick("left", "right", "custom"), x: below(400) - 100, width: 40 + below(250), height: 30 + below(120), yOffset: pick(0, 0, below(300) - 150) });
    const block = (i: number): Node => {
      const kind = below(10);
      if (kind === 0) return table(...Array.from({ length: 1 + below(4) }, (_, r) => row(cell(p(`r${r}`)), cell(p(words(1 + below(15)))))));
      if (kind === 1) return ends(1 + below(3), pick("continuous", "continuous", "nextPage"));
      const content = [text(`P${i} ${words(1 + below(60))}`), ...(below(3) === 0 ? [float()] : [])];
      return p(content, below(3) === 0 ? { spaceBefore: below(30), spaceAfter: below(30) } : null);
    };
    return inColumns(1 + below(3), ...Array.from({ length: 6 + below(14) }, (_, i) => block(i)), p("end"));
  }

  it("whatever is in them", () => {
    for (let seed = 0; seed < 60; seed++) {
      const node = randomDocument(seed);
      const after = edit(node, (tr) => tr.insert(0, p(`new ${words(20)}`)));
      expect(differencesFromWhole(streamed(node, PAGE, 1 + (seed % 5)), node, PAGE), `streamed, seed ${seed}`).toEqual([]);
      expect(differencesFromWhole(inTurn([node, after], PAGE), after, PAGE), `edited, seed ${seed}`).toEqual([]);
      expect(differencesFromWhole(inTurn([node, after, node], PAGE), node, PAGE), `undone, seed ${seed}`).toEqual([]);
      const cut = edit(node, (tr) => tr.delete(0, node.child(0).nodeSize));
      expect(differencesFromWhole(inTurn([node, cut], PAGE), cut, PAGE), `cut, seed ${seed}`).toEqual([]);
    }
  }, 30_000);
});
