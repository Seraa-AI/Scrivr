import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import { runPipeline, defaultPageConfig } from "./PageLayout";
import type { LayoutBlock } from "./BlockLayout";
import { getBlockStyle } from "./FontConfig";
import { ServerEditor } from "../ServerEditor";
import { StarterKit } from "../extensions/StarterKit";
import { buildStarterKitContext, createMeasurer, expectSamePosition } from "../test-utils";

/**
 * The space between paragraphs and at page tops, as Word lays it out
 * (measured in docx spacingProbes): the larger of after and before wins; a
 * paragraph that sets contextualSpacing drops its own space against one of
 * the same style; a page top keeps the space before at the document's start
 * and after a page break, drops it after an overflow, and after a section
 * break keeps only what the block before did not already take.
 */

const { schema, fontConfig } = buildStarterKitContext();
const measurer = createMeasurer();

type Attrs = Record<string, unknown>;
const para = (text: string, attrs: Attrs = {}): Node => schema.node("paragraph", attrs, text ? [schema.text(text)] : []);
const heading = (text: string, attrs: Attrs = {}): Node => schema.node("heading", { level: 2, ...attrs }, [schema.text(text)]);

function layout(...blocks: Node[]) {
  return layoutDoc(null, ...blocks);
}

/** Laid out in a document whose default paragraph spacing is `defaults`. */
function layoutDoc(defaults: Attrs | null, ...blocks: Node[]) {
  return runPipeline(schema.node("doc", { defaultParagraphSpacing: defaults }, blocks), { pageConfig: defaultPageConfig, measurer, fontConfig });
}

/** Every placed block, with the page it is on. */
function placed(...blocks: Node[]): Array<LayoutBlock & { page: number }> {
  return layout(...blocks).pages.flatMap((page) => page.blocks.map((block) => ({ ...block, page: page.pageNumber })));
}

/** The space between the bottom of block `i - 1` and the top of block `i`. */
function gapBefore(blocks: LayoutBlock[], i: number): number {
  const above = blocks[i - 1];
  const block = blocks[i];
  if (!above || !block) throw new Error(`no block ${i}`);
  return block.y - (above.y + above.height);
}

const contentTop = defaultPageConfig.margins.top;

describe("the space between two paragraphs", () => {
  it("is the larger of the first's after and the second's before, each its own where it sets one", () => {
    expectSamePosition(gapBefore(placed(para("a", { spaceAfter: 10 }), para("b", { spaceBefore: 30 })), 1), 30);
    expectSamePosition(gapBefore(placed(para("a", { spaceAfter: 40 }), para("b", { spaceBefore: 30 })), 1), 40);
  });

  it("is the block style's where a paragraph sets none", () => {
    expectSamePosition(gapBefore(placed(para("a", { spaceAfter: 0 }), para("b")), 1), getBlockStyle(fontConfig, "paragraph").spaceBefore);
  });

  it("drops the space of a paragraph that sets contextualSpacing against one of the same style", () => {
    const list = { paragraphStyle: "ListParagraph" };
    // Both drop theirs: nothing between them.
    expectSamePosition(gapBefore(placed(
      para("a", { ...list, spaceAfter: 12, contextualSpacing: true }),
      para("b", { ...list, spaceBefore: 12, contextualSpacing: true }),
    ), 1), 0);
    // Only the second drops its own: the first's after stays.
    expectSamePosition(gapBefore(placed(
      para("a", { ...list, spaceAfter: 12 }),
      para("b", { ...list, spaceBefore: 24, contextualSpacing: true }),
    ), 1), 12);
    // Only the first drops its own: the second's before stays.
    expectSamePosition(gapBefore(placed(
      para("a", { ...list, spaceAfter: 24, contextualSpacing: true }),
      para("b", { ...list, spaceBefore: 6 }),
    ), 1), 6);
  });

  it("keeps it against a paragraph of another style, or a heading", () => {
    expectSamePosition(gapBefore(placed(
      para("a", { paragraphStyle: "ListParagraph", spaceAfter: 12, contextualSpacing: true }),
      para("b", { paragraphStyle: "BodyText", spaceBefore: 0 }),
    ), 1), 12);
    expectSamePosition(gapBefore(placed(
      para("a", { spaceAfter: 12, contextualSpacing: true }),
      heading("b", { spaceBefore: 0 }),
    ), 1), 12);
  });
});

describe("the space before a block at a page top", () => {
  it("is kept by the document's first block", () => {
    const [first] = placed(para("a", { spaceBefore: 24 }));
    expectSamePosition(first?.y ?? NaN, contentTop + 24);
  });

  it("is dropped where only the block's style sets it, so saved documents keep their page tops", () => {
    expect(getBlockStyle(fontConfig, "heading", 2).spaceBefore).toBeGreaterThan(0);
    const [first] = placed(heading("a"));
    expectSamePosition(first?.y ?? NaN, contentTop);
  });

  it("is kept after a page break", () => {
    const blocks = placed(para("a"), schema.node("pageBreak"), para("b", { spaceBefore: 24 }));
    const b = blocks.find((block) => block.node.textContent === "b");
    expect(b?.page).toBe(2);
    expectSamePosition(b?.y ?? NaN, contentTop + 24);
  });

  it("is what the block before a section break did not already take", () => {
    const across = (after: number, before: number) => {
      const blocks = placed(para("a", { spaceAfter: after }), schema.node("sectionBreak", { settings: null }), para("b", { spaceBefore: before }));
      const b = blocks.find((block) => block.node.textContent === "b");
      expect(b?.page).toBe(2);
      return (b?.y ?? NaN) - contentTop;
    };
    expectSamePosition(across(10, 24), 14);
    expectSamePosition(across(30, 24), 0);
  });

  it("is dropped by a block an overflow moved to the next page", () => {
    const filler = Array.from({ length: 120 }, (_, i) => para(`line ${i}`, { spaceBefore: 0, spaceAfter: 0 }));
    const blocks = placed(...filler, para("moved", { spaceBefore: 24 }));
    const pageTwo = blocks.filter((block) => block.page === 2);
    expect(pageTwo.length).toBeGreaterThan(0);
    expectSamePosition(pageTwo[0]?.y ?? NaN, contentTop);
  });
});

describe("a document's default paragraph spacing", () => {
  const defaults = { before: 4, after: 20, line: { rule: "exact", value: 30 } };
  const blocksOf = (...blocks: Node[]) => layoutDoc(defaults, ...blocks).pages[0]?.blocks ?? [];

  it("spaces a paragraph that sets none, as Word's Normal paragraphs are spaced", () => {
    const blocks = blocksOf(para("a"), para("b"));
    expectSamePosition(gapBefore(blocks, 1), 20);
    expectSamePosition(blocks[0]?.lines[0]?.lineHeight ?? NaN, 30);
  });

  it("gives way to a paragraph's own", () => {
    const blocks = blocksOf(para("a", { spaceAfter: 6, lineSpacing: { rule: "exact", value: 12 } }), para("b", { spaceBefore: 0 }));
    expectSamePosition(gapBefore(blocks, 1), 6);
    expectSamePosition(blocks[0]?.lines[0]?.lineHeight ?? NaN, 12);
  });

  it("leaves a heading to its own style", () => {
    const blocks = blocksOf(heading("h"), para("b", { spaceBefore: 0 }));
    expectSamePosition(blocks[0]?.lines[0]?.lineHeight ?? NaN, layout(heading("h")).pages[0]?.blocks[0]?.lines[0]?.lineHeight ?? NaN);
    expectSamePosition(gapBefore(blocks, 1), getBlockStyle(fontConfig, "heading", 2).spaceAfter);
  });
});

describe("the space between paragraphs in a table cell", () => {
  const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
  const list = { paragraphStyle: "ListParagraph", spaceAfter: 12, contextualSpacing: true };
  const cellParagraphs = [
    { type: "paragraph", attrs: list, content: [{ type: "text", text: "one" }] },
    { type: "paragraph", attrs: list, content: [{ type: "text", text: "two" }] },
    { type: "paragraph", attrs: { spaceBefore: 6 }, content: [{ type: "text", text: "after" }] },
  ];
  editor.setContent({
    type: "doc",
    content: [{
      type: "table",
      attrs: { layout: "fixed", grid: [300] },
      content: [{ type: "tableRow", content: [{ type: "tableCell", attrs: { gridSpan: 1, vMerge: "none" }, content: cellParagraphs }] }],
    }],
  });
  const laid = runPipeline(editor.getState().doc, { pageConfig: defaultPageConfig, measurer, fontConfig: editor.getBlockStyles() });
  const cellBlocks = laid.pages[0]?.blocks[0]?.regions?.[0]?.blocks ?? [];

  it("is spaced as the page body spaces it, contextual spacing included", () => {
    expect(cellBlocks.map((block) => block.node.textContent)).toEqual(["one", "two", "after"]);
    expectSamePosition(gapBefore(cellBlocks, 1), 0);
    expectSamePosition(gapBefore(cellBlocks, 2), 12);
  });
});

describe("the space before a block past a section break, laid out in chunks", () => {
  const blocks = () => [
    para("a", { spaceAfter: 10 }),
    schema.node("sectionBreak", { settings: { breakType: "oddPage" } }),
    para("b", { spaceBefore: 24 }),
  ];
  const yOfB = (layout: ReturnType<typeof runPipeline>) => {
    for (const page of layout.pages) for (const block of page.blocks) if (block.node.textContent === "b") return { page: page.pageNumber, y: block.y };
    return undefined;
  };

  it("is what the block before the break did not take, whole or in chunks, past a blank page too", () => {
    const doc = schema.node("doc", null, blocks());
    const whole = yOfB(runPipeline(doc, { pageConfig: defaultPageConfig, measurer, fontConfig }));
    expect(whole?.page).toBe(3);
    expectSamePosition(whole?.y ?? NaN, contentTop + 14);
    const opts = { pageConfig: defaultPageConfig, measurer, fontConfig, maxBlocks: 1 };
    let chunked = runPipeline(doc, opts);
    for (let guard = 0; chunked.isPartial && chunked.resumption && guard < 10; guard++) chunked = runPipeline(doc, { ...opts, resumption: chunked.resumption });
    expect(yOfB(chunked)).toEqual(whole);
  });
});
