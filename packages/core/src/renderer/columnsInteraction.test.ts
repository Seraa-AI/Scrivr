/** Caret, selection, image and overlay behaviour on a page in two columns. */
import { NodeSelection, TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "../Editor";
import { SourcedBlockExtension } from "../extensions/built-in/SourcedBlock";
import { StarterKit } from "../extensions/StarterKit";
import { nodeFragmentRects } from "../layout/nodeRects";
import { contentRegionsOf } from "../layout/pageRegions";
import { createTestEditor, expectSamePosition, makePointerControllerSetup } from "../test-utils";

const GAP = 36;
const settings = (count: number, gap = GAP) => ({ breakType: "continuous", columns: { count, gap, equalWidth: true } });
const paragraph = (text: string, ...more: unknown[]) => ({ type: "paragraph", content: [{ type: "text", text }, ...more] });
const paragraphs = (name: string, count: number) => Array.from({ length: count }, (_, i) => paragraph(`${name}${i}`));
const inColumns = (count: number, ...content: unknown[]) => ({ type: "doc", attrs: { finalSection: settings(count) }, content });
const title = [paragraph("Title words here"), { type: "sectionBreak", attrs: { settings: settings(1) } }];

const pointer = (target: EventTarget, type: string, clientX: number, clientY: number): void => {
  target.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: 0, pointerId: 1, bubbles: true }));
};

let cleanup = (): void => {};
afterEach(() => cleanup());

function open(content: Record<string, unknown>): Editor {
  const editor = createTestEditor({ content });
  cleanup = () => editor.destroy();
  editor.ensureFullLayout();
  for (const page of editor.layout.pages) editor.ensurePagePopulated(page.pageNumber);
  return editor;
}

interface Laid { name: string; page: number; x: number; y: number; pos: number }
/** Every one-line paragraph, in reading order. */
const laid = (editor: Editor): Laid[] =>
  editor.layout.pages.flatMap((page) =>
    page.blocks.map((block) => ({ name: block.node.textContent, page: page.pageNumber, x: block.x, y: block.y, pos: block.nodePos + 1 })));

const caretIn = (editor: Editor): string => editor.getState().selection.$head.parent.textContent;
const putCaret = (editor: Editor, pos: number): void => {
  editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, pos)));
};

function columnsOf(editor: Editor, page = 1): [Laid[], Laid[]] {
  const [first, second] = contentRegionsOf(editor.layout, page).filter((region) => region.width < 400);
  if (!first || !second) throw new Error("the page is not in two columns");
  const on = laid(editor).filter((block) => block.page === page);
  return [on.filter((block) => block.x === first.x && block.y >= first.y), on.filter((block) => block.x === second.x && block.y >= second.y)];
}
const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("nothing there");
  return value;
};

describe("the arrow keys in columns", () => {
  it("Down at the foot of a column goes on at the top of the next, and Up comes back", () => {
    const editor = open(inColumns(2, ...title, ...paragraphs("a", 150)));
    const [first, second] = columnsOf(editor);
    const foot = must(first.at(-1));
    const top = must(second[0]);

    putCaret(editor, foot.pos + 1);
    editor.selection.moveDown();
    expect(caretIn(editor)).toBe(top.name);
    expect(editor.getState().selection.$head.parentOffset).toBe(1);
    editor.selection.moveUp();
    expect(caretIn(editor)).toBe(foot.name);
  });

  it("Down from the last column goes on in the first of the next page", () => {
    const editor = open(inColumns(2, ...title, ...paragraphs("a", 150)));
    const [, second] = columnsOf(editor);

    putCaret(editor, must(second.at(-1)).pos);
    editor.selection.moveDown();
    expect(caretIn(editor)).toBe(must(laid(editor).find((block) => block.page === 2)).name);
  });

  it("Down reaches every line in reading order, and Up every line back", () => {
    const editor = open(inColumns(2, ...title, ...paragraphs("a", 150)));
    const names = laid(editor).map((block) => block.name);
    putCaret(editor, 1);

    const down = names.map(() => { const name = caretIn(editor); editor.selection.moveDown(); return name; });
    expect(down).toEqual(names);
    const up = names.map(() => { const name = caretIn(editor); editor.selection.moveUp(); return name; });
    expect(up).toEqual([...names].reverse());
  });

  it.each([2, 3])("Down follows %i columns with no gap between them", (count) => {
    const editor = open({ type: "doc", attrs: { finalSection: settings(count, 0) }, content: paragraphs("a", 150) });
    const names = laid(editor).map((block) => block.name);
    putCaret(editor, 1);

    expect(names.map(() => { const name = caretIn(editor); editor.selection.moveDown(); return name; })).toEqual(names);
  });

  it("Down follows a paragraph that hangs out of its column into the gap", () => {
    const hanging = (name: string) => ({ ...paragraph(name), attrs: { indentLeft: -30 } });
    const editor = open(inColumns(2, ...Array.from({ length: 90 }, (_, i) => hanging(`a${i}`))));
    const names = laid(editor).map((block) => block.name);
    putCaret(editor, 1);

    expect(names.map(() => { const name = caretIn(editor); editor.selection.moveDown(); return name; })).toEqual(names);
  });

  it("Up from the second column stays out of the first one's lines", () => {
    const editor = open(inColumns(2, ...title, ...paragraphs("a", 80)));
    const [, second] = columnsOf(editor);

    putCaret(editor, must(second[3]).pos);
    editor.selection.moveUp();
    expect(caretIn(editor)).toBe(must(second[2]).name);
  });
});

describe("the pointer in columns", () => {
  it("a click lands in the column under it, past a line's end too", () => {
    const editor = open(inColumns(2, ...paragraphs("a", 100)));
    const [first, second] = columnsOf(editor);

    for (const [left, right] of [[must(first[2]), must(second[2])]] as const) {
      expect(editor.charMap.posAtCoords(right.x - GAP - 2, left.y + 4, 1)).toBe(left.pos + left.name.length);
      expect(editor.charMap.posAtCoords(right.x + 1, right.y + 4, 1)).toBe(right.pos);
    }
  });

  it("a click on the edge two columns share lands in the later one", () => {
    const editor = open({ type: "doc", attrs: { finalSection: settings(2, 0) }, content: paragraphs("a", 60) });
    const [, second] = columnsOf(editor);
    const third = must(second[2]);

    expect(editor.charMap.posAtCoords(must(editor.layout.pages[0]?.regions?.[1]).x, third.y + 4, 1)).toBe(third.pos);
  });

  it("a click in an empty column lands on the line beside it, not in the title over both", () => {
    const after = [{ type: "sectionBreak", attrs: { settings: settings(2) } }, paragraph("Below at full width")];
    const editor = open(inColumns(1, ...title, ...paragraphs("a", 5), ...after));
    const beside = must(laid(editor).find((block) => block.name === "a3"));

    expect(editor.charMap.posAtCoords(500, beside.y + 4, 1)).toBe(beside.pos + beside.name.length);
  });

  it("a range's viewport rects are in reading order, its floating image among them", () => {
    const image = { type: "image", attrs: { src: "x", wrapMode: "front", xAlign: "left", width: 80, height: 40 } };
    const setup = makePointerControllerSetup({ content: inColumns(2, paragraph("anchor", image), ...paragraphs("a", 80)) });
    cleanup = setup.cleanup;
    const { editor } = setup;
    editor.setPageTopLookup(() => ({ screenLeft: 0, screenTop: 0 }));
    editor.ensurePagePopulated(1);
    const [, second] = columnsOf(editor);
    const lefts = editor.getRangeViewportRects(1, must(second[1]).pos + 1).map((rect) => rect.x);

    expect(lefts.length).toBeGreaterThan(10);
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
  });

  it("a range across a column has its rects in reading order", () => {
    const editor = open(inColumns(2, ...title, ...paragraphs("a", 80)));
    const [first, second] = columnsOf(editor);
    const rects = editor.charMap.rangeRects(must(first.at(-1)).pos, must(second[0]).pos + 3);

    expect(rects.map((rect) => rect.x)).toEqual([must(first[0]).x, must(second[0]).x]);
    expect(must(rects[0]).y).toBeGreaterThan(must(rects[1]).y);
  });

  it("a paragraph split across columns has one rect in each", () => {
    const editor = open(inColumns(2, ...paragraphs("a", 40), paragraph("word ".repeat(700).trim())));
    const long = must(laid(editor).find((block) => block.name.startsWith("word")));
    const rects = nodeFragmentRects(editor.layout.pages, editor.getState().doc, long.pos - 1);

    expect(new Set(rects.map((rect) => rect.x)).size).toBe(2);
    expect(rects.every((rect) => rect.width < 400)).toBe(true);
  });

  it("a list across columns has one rect in each, not one over both", () => {
    const items = paragraphs("a", 90).map((content) => ({ type: "listItem", content: [content] }));
    const editor = open(inColumns(2, { type: "bulletList", content: items }));

    const rects = nodeFragmentRects(editor.layout.pages, editor.getState().doc, 0).filter((rect) => rect.page === 1);

    expect(rects).toHaveLength(2);
    expect(rects.every((rect) => rect.width < 400)).toBe(true);
  });
});

describe("dragging an image in columns", () => {
  const image = (attrs: Record<string, unknown> = {}) => ({ type: "image", attrs: { src: "x", wrapMode: "front", xAlign: "left", width: 80, height: 40, ...attrs } });

  /** Drags the only image and returns where it was and where it landed. */
  function drag(content: Record<string, unknown>, dx: number, dy: number) {
    const setup = makePointerControllerSetup({ content });
    cleanup = setup.cleanup;
    const { editor } = setup;
    const before = must(editor.layout.anchoredObjects?.[0]);
    const grab = { x: before.x + 20, y: before.y + 10 };
    pointer(setup.container, "pointerdown", grab.x, grab.y);
    pointer(document, "pointermove", grab.x + dx, grab.y + dy);
    pointer(document, "pointerup", grab.x + dx, grab.y + dy);
    const after = must(editor.layout.anchoredObjects?.[0]);
    const anchor = must(laid(editor).filter((block) => block.pos <= after.docPos).at(-1));
    return { editor, before, after, anchor };
  }

  it.each([[0, 150], [300, 0], [320, 150], [-10, 200]])("in the first column by (%i, %i), lands where it was dropped", (dx, dy) => {
    const { before, after } = drag(inColumns(2, paragraph("anchor", image()), ...paragraphs("a", 80)), dx, dy);

    expectSamePosition(after.x, before.x + dx);
    expectSamePosition(after.globalY, before.globalY + dy);
  });

  it.each([[0, -150], [-300, -100], [10, 120]])("in the second column by (%i, %i), lands where it was dropped", (dx, dy) => {
    const probe = open(inColumns(2, ...paragraphs("a", 100)));
    const inFirst = columnsOf(probe)[0].length;
    probe.destroy();
    const { before, after } = drag(inColumns(2, ...paragraphs("a", inFirst + 10), paragraph("anchor", image()), ...paragraphs("b", 20)), dx, dy);

    expectSamePosition(after.x, before.x + dx);
    expectSamePosition(after.globalY, before.globalY + dy);
  });

  it("into the other column, is anchored to a paragraph there", () => {
    const { editor, anchor } = drag(inColumns(2, paragraph("anchor", image()), ...paragraphs("a", 80)), 320, 150);

    expect(anchor.x).toBe(must(contentRegionsOf(editor.layout, 1)[1]).x);
  });
});

it("an image at the foot of a section is resized within its own section's width", () => {
  const picture = { type: "paragraph", attrs: { spaceBefore: 0, spaceAfter: 0 }, content: [{ type: "image", attrs: { src: "x", wrapMode: "inline", width: 400, height: 100 } }] };
  const setup = makePointerControllerSetup({ content: inColumns(2, picture, { type: "sectionBreak", attrs: { settings: settings(1) } }, ...paragraphs("a", 5)) });
  cleanup = setup.cleanup;
  const { editor } = setup;
  editor.ensurePagePopulated(1);
  editor.applyTransaction(editor.getState().tr.setSelection(NodeSelection.create(editor.getState().doc, 1)));
  const rect = must(editor.charMap.getObjectRect(1));
  const corner = { x: rect.x + rect.width, y: rect.y + rect.height };
  pointer(setup.container, "pointerdown", corner.x, corner.y);
  pointer(document, "pointermove", corner.x + 30, corner.y);

  expect(setup.controller.pendingResize?.width).toBeCloseTo(430, 6);
});

it("a changed sourced block across columns has its bar beside each, in their gutters", () => {
  const block = { type: "sourcedBlock", attrs: { instanceId: "s", kind: "clause", resourceId: "c", versionId: "v", baseHash: "stale" }, content: paragraphs("a", 90) };
  const editor = createTestEditor({ content: inColumns(2, block), extensions: [StarterKit, SourcedBlockExtension] });
  cleanup = () => editor.destroy();
  editor.ensurePagePopulated(1);
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  const bars: { x: number; height: number }[] = [];
  const color = editor.getResolvedTheme().divergedGutter;
  vi.spyOn(ctx, "fillRect").mockImplementation((x, _y, _w, height) => {
    if (ctx.fillStyle === color) bars.push({ x, height });
  });
  editor.runOverlayHandlers(ctx, 1, editor.layout.pageConfig);

  const [first, second] = contentRegionsOf(editor.layout, 1);
  expect(bars).toHaveLength(2);
  expectSamePosition(must(bars[1]).x - must(bars[0]).x, must(second).x - must(first).x);
});
