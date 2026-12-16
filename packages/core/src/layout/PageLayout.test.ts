import { assignGlobalY, OVERFLOW_TOP } from "./FlowPlacement";
import { describe, it, expect } from "vitest";
import type { Node, Schema } from "prosemirror-model";
import {
  runPipeline,
  buildBlockFlow,
  paginateFlow,
  defaultPageConfig,
  defaultPagelessConfig,
  collapseMargins,
  clampPlacementsToPages,
} from "./PageLayout";
import type { FlowBlock, MeasureCacheEntry, LayoutFragment } from "./PageLayout";
import { collectLayoutItems } from "./layoutItems";
import type { AnchoredObjectPlacement, WrapDistance } from "./AnchoredObjects";
import { ANCHORED_OBJECT_MARGIN } from "./AnchoredObjects";
import { computePageMetrics, createPageGeometry, EMPTY_RESOLVED_CHROME, type PageGeometry, type PageMetrics } from "./PageMetrics";
import type { LayoutBlock } from "./BlockLayout";
import { defaultFontConfig, applyPageFont } from "./FontConfig";
import { buildStarterKitContext, createMeasurer, expectSamePosition, paragraph as p, heading, doc, pageBreak, sectionBreak } from "../test-utils";

/**
 * Default-paragraph line height as the real Skia-backed measurer reports it.
 * Pagination tests build `pageHeight` from this so the "3 lines per page"
 * contract holds regardless of the actual font metrics.
 *
 * `applyPageFont` injects the family into every BlockStyle's font at runtime;
 * we mirror that here so the measurement matches what the pipeline sees.
 */
const DEFAULT_PARAGRAPH_LINE_HEIGHT = createMeasurer().getFontMetrics(
  applyPageFont(defaultFontConfig, "Arial, sans-serif").paragraph!.font,
).lineHeight;


/** StarterKit's block styles and font modifiers: what styles a heading. */
const starter = buildStarterKitContext();

function h1(text: string) {
  return heading(1, text);
}

// ── Basic structure ───────────────────────────────────────────────────────────

describe("runPipeline — basic", () => {
  it("returns at least one page for an empty doc", () => {
    const layout = runPipeline(doc(p()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages.length).toBeGreaterThanOrEqual(1);
  });

  it("places a short document on one page", () => {
    const layout = runPipeline(doc(p("Hello world")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]?.blocks).toHaveLength(1);
  });

  it("increments the version from the previous version", () => {
    const layout = runPipeline(doc(p()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      previousVersion: 5,
    });
    expect(layout.version).toBe(6);
  });

  it("block y coordinates are page-local (start from margins.top)", () => {
    const layout = runPipeline(doc(p("Hello")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    const block = layout.pages[0]!.blocks[0]!;
    // First block on page: no spaceBefore (paragraph), so y = margins.top
    expect(block.y).toBe(defaultPageConfig.margins.top);
  });

  it("exposes pageConfig on the layout result", () => {
    const layout = runPipeline(doc(p()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pageConfig).toBe(defaultPageConfig);
  });
});

// ── Multiple blocks ───────────────────────────────────────────────────────────

describe("runPipeline — multiple blocks", () => {
  it("stacks two paragraphs vertically", () => {
    const layout = runPipeline(doc(p("First"), p("Second")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    const blocks = layout.pages[0]!.blocks;
    expect(blocks).toHaveLength(2);
    // Second block must start below the first
    expect(blocks[1]!.y).toBeGreaterThan(blocks[0]!.y);
  });

  it("applies margin collapsing between heading and paragraph", () => {
    // h1: spaceAfter=12. paragraph: spaceBefore=0. collapsed gap = max(12,0) = 12
    const layout = runPipeline(doc(h1("Title"), p("Body")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: starter.fontConfig,
    });
    const [heading, para] = layout.pages[0]!.blocks;
    const gap = para!.y - (heading!.y + heading!.height);
    expect(gap).toBe(12);
  });
});

// ── Hard page break ───────────────────────────────────────────────────────────

describe("runPipeline — pageBreak node", () => {
  it("forces content onto a new page", () => {
    const layout = runPipeline(doc(p("Page 1"), pageBreak(), p("Page 2")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages).toHaveLength(2);
    expect(layout.pages[0]!.blocks).toHaveLength(1);
    expect(layout.pages[1]!.blocks).toHaveLength(1);
  });

  it("resets y to margins.top on the new page", () => {
    const layout = runPipeline(doc(p("A"), pageBreak(), p("B")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    const blockOnPage2 = layout.pages[1]!.blocks[0]!;
    expect(blockOnPage2.y).toBe(defaultPageConfig.margins.top);
  });
});

// ── Section break ─────────────────────────────────────────────────────────────

describe("runPipeline — sectionBreak node", () => {
  it("starts the next section on a new page for a nextPage break", () => {
    const layout = runPipeline(
      doc(p("Section 1"), sectionBreak({ breakType: "nextPage" }), p("Section 2")),
      { pageConfig: defaultPageConfig, measurer: createMeasurer() },
    );
    expect(layout.pages).toHaveLength(2);
  });

  it("keeps a continuous break on the same page and paints nothing for it", () => {
    const layout = runPipeline(
      doc(p("Section 1"), sectionBreak({ breakType: "continuous" }), p("Section 2")),
      { pageConfig: defaultPageConfig, measurer: createMeasurer() },
    );
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.blocks).toHaveLength(2);
  });

  it("treats a break with no stored settings as the nextPage default", () => {
    const layout = runPipeline(doc(p("A"), sectionBreak(), p("B")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages).toHaveLength(2);
  });

  it("starts an even-page section on the next even page", () => {
    const layout = runPipeline(
      doc(p("Section 1"), sectionBreak({ breakType: "evenPage" }), p("Section 2")),
      { pageConfig: defaultPageConfig, measurer: createMeasurer() },
    );

    expect(layout.pages).toHaveLength(2);
    expect(layout.pages[1]!.blocks[0]!.node.textContent).toBe("Section 2");
  });

  it("inserts a blank page when an even-page section would start on an odd page", () => {
    const layout = runPipeline(
      doc(
        p("Page 1"),
        pageBreak(),
        p("Section 1"),
        sectionBreak({ breakType: "evenPage" }),
        p("Section 2"),
      ),
      { pageConfig: defaultPageConfig, measurer: createMeasurer() },
    );

    expect(layout.pages).toHaveLength(4);
    expect(layout.pages[2]!.blocks).toHaveLength(0);
    expect(layout.pages[3]!.blocks[0]!.node.textContent).toBe("Section 2");
  });

  it("inserts a blank page when an odd-page section would start on an even page", () => {
    const layout = runPipeline(
      doc(p("Section 1"), sectionBreak({ breakType: "oddPage" }), p("Section 2")),
      { pageConfig: defaultPageConfig, measurer: createMeasurer() },
    );

    expect(layout.pages).toHaveLength(3);
    expect(layout.pages[1]!.blocks).toHaveLength(0);
    expect(layout.pages[2]!.blocks[0]!.node.textContent).toBe("Section 2");
  });
});

// ── Soft page break (overflow) ────────────────────────────────────────────────

describe("runPipeline — overflow", () => {
  it("overflows blocks to a new page when they exceed page height", () => {
    // Use a tiny page: 200px tall, margins 10px = 180px content height
    const tinyPage = {
      pageWidth: 400,
      pageHeight: 200,
      margins: { top: 10, right: 10, bottom: 10, left: 10 },
    };

    // Create enough one-line paragraphs to overflow the tiny page.
    const blocks = Array.from({ length: 12 }, (_, i) => p(`Paragraph ${i + 1}`));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: tinyPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages.length).toBeGreaterThanOrEqual(2);
  });

  it("resets y to margins.top for overflowed blocks", () => {
    const tinyPage = {
      pageWidth: 400,
      pageHeight: 200,
      margins: { top: 10, right: 10, bottom: 10, left: 10 },
    };
    const blocks = Array.from({ length: 15 }, () => p("Text"));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: tinyPage,
      measurer: createMeasurer(),
    });

    // First block on page 2 should start at margins.top
    const firstBlockPage2 = layout.pages[1]?.blocks[0];
    expect(firstBlockPage2?.y).toBe(10); // margins.top
  });
});

// ── Horizontal rule ───────────────────────────────────────────────────────────

describe("runPipeline — horizontal rule", () => {
  const { schema: fullSchema, fontConfig: fullFontConfig } = buildStarterKitContext();

  function hr() {
    return fullSchema.nodes["horizontalRule"]!.create();
  }

  function fullDoc(...blocks: ReturnType<typeof fullSchema.node>[]) {
    return fullSchema.node("doc", null, blocks);
  }

  function fullP(text = "") {
    return text
      ? fullSchema.node("paragraph", null, [fullSchema.text(text)])
      : fullSchema.node("paragraph", null, []);
  }

  // HR block style: font "8px Georgia, serif" → height = Math.round(8 × 1.5) = 12
  // spaceBefore = 24, spaceAfter = 24
  const HR_HEIGHT = 12;
  const HR_SPACE  = 24;

  it("HR block has correct height (derived from 8px font)", () => {
    const layout = runPipeline(fullDoc(hr()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const block = layout.pages[0]!.blocks[0]!;
    expect(block.height).toBe(HR_HEIGHT);
  });

  it("HR is positioned at margins.top when it is the first block", () => {
    const layout = runPipeline(fullDoc(hr()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const block = layout.pages[0]!.blocks[0]!;
    expect(block.y).toBe(defaultPageConfig.margins.top);
  });

  it("paragraph before HR: HR y accounts for para height and collapsed margin", () => {
    // para: spaceAfter=10.  HR: spaceBefore=24.  collapsed gap = max(10, 24) = 24
    const layout = runPipeline(fullDoc(fullP("Hello"), hr()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const [para, hrBlock] = layout.pages[0]!.blocks;
    const expectedGap = Math.max(10, HR_SPACE); // 16
    expectSamePosition(hrBlock!.y, para!.y + para!.height + expectedGap);
  });

  it("HR before paragraph: para y accounts for HR height and collapsed margin", () => {
    // HR: spaceAfter=24.  para: spaceBefore=0.  collapsed gap = max(24, 0) = 24
    const layout = runPipeline(fullDoc(hr(), fullP("Hello")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const [hrBlock, para] = layout.pages[0]!.blocks;
    const expectedGap = Math.max(HR_SPACE, 0); // 16
    expectSamePosition(para!.y, hrBlock!.y + HR_HEIGHT + expectedGap);
  });

  it("HR block lines is empty (leaf node — no inline content)", () => {
    const layout = runPipeline(fullDoc(hr()), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const block = layout.pages[0]!.blocks[0]!;
    expect(block.lines).toHaveLength(0);
  });
});

// ── List item spacing ─────────────────────────────────────────────────────────

describe("runPipeline — list item spacing", () => {
  const { schema: fullSchema, fontConfig: fullFontConfig } = buildStarterKitContext();

  function bulletList(...items: string[]) {
    const listItems = items.map((text) =>
      fullSchema.nodes["listItem"]!.create(null, [
        fullSchema.node("paragraph", null, text ? [fullSchema.text(text)] : []),
      ])
    );
    return fullSchema.nodes["bulletList"]!.create(null, listItems);
  }

  function fullDoc(...blocks: ReturnType<typeof fullSchema.node>[]) {
    return fullSchema.node("doc", null, blocks);
  }

  function fullP(text = "") {
    return text
      ? fullSchema.node("paragraph", null, [fullSchema.text(text)])
      : fullSchema.node("paragraph", null, []);
  }

  // list_item block style: spaceAfter=4 (vs paragraph spaceAfter=10)
  // spaceBefore=0 for both, so collapsed gap between two list items = max(4,0) = 4
  it("gap between two list items uses list_item spaceAfter (4), not paragraph spaceAfter (10)", () => {
    const layout = runPipeline(fullDoc(bulletList("First item", "Second item")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const [first, second] = layout.pages[0]!.blocks;
    const gap = second!.y - (first!.y + first!.height);
    // list_item: spaceAfter=4, spaceBefore=0 → collapsed = 4
    expect(gap).toBe(4);
  });

  it("gap after last list item before a paragraph uses list_item spaceAfter (4)", () => {
    // list_item spaceAfter=4, paragraph spaceBefore=0 → collapsed = 4
    const layout = runPipeline(fullDoc(bulletList("Only item"), fullP("After")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      fontConfig: fullFontConfig,
    });
    const [listBlock, paraBlock] = layout.pages[0]!.blocks;
    const gap = paraBlock!.y - (listBlock!.y + listBlock!.height);
    expect(gap).toBe(4);
  });
});

// ── measureCache ─────────────────────────────────────────────────────────────

describe("runPipeline — measureCache", () => {
  it("produces identical layout output when a cache is provided", () => {
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const baseDoc = doc(p("Hello"), p("World"));
    const opts = { pageConfig: defaultPageConfig, measurer: createMeasurer() };

    const withoutCache = runPipeline(baseDoc, opts);
    const withCache    = runPipeline(baseDoc, { ...opts, measureCache: cache });

    expect(withCache.pages).toHaveLength(withoutCache.pages.length);
    for (let pi = 0; pi < withoutCache.pages.length; pi++) {
      const blocksA = withoutCache.pages[pi]!.blocks;
      const blocksB = withCache.pages[pi]!.blocks;
      expect(blocksB).toHaveLength(blocksA.length);
      for (let bi = 0; bi < blocksA.length; bi++) {
        expect(blocksB[bi]!.height).toBe(blocksA[bi]!.height);
        expect(blocksB[bi]!.y).toBe(blocksA[bi]!.y);
        expect(blocksB[bi]!.x).toBe(blocksA[bi]!.x);
      }
    }
  });

  it("populates the cache after the first layout run", () => {
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const para = p("Cached paragraph");
    const testDoc = doc(para);
    runPipeline(testDoc, { pageConfig: defaultPageConfig, measurer: createMeasurer(), measureCache: cache });
    // The inner paragraph node is the cache key
    const innerNode = testDoc.firstChild!;
    expect(cache.has(innerNode)).toBe(true);
    const entry = cache.get(innerNode)!;
    expect(entry.height).toBeGreaterThan(0);
    expect(entry.availableWidth).toBe(defaultPageConfig.pageWidth - defaultPageConfig.margins.left - defaultPageConfig.margins.right);
  });

  it("uses cached height — manually stale entry is reflected in layout y positions", () => {
    // This test verifies the cache is actually consulted (not just populated).
    // We manually inject a fake cache entry with a doubled height and confirm
    // the second block's y-position shifts accordingly.
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const firstPara = p("First paragraph");
    const secondPara = p("Second paragraph");
    const testDoc = doc(firstPara, secondPara);
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    // First run — establishes true layout
    const trueLayout = runPipeline(testDoc, opts);
    const trueFirstHeight = trueLayout.pages[0]!.blocks[0]!.height;
    const trueSecondY     = trueLayout.pages[0]!.blocks[1]!.y;

    // Corrupt the first paragraph's cache entry — twice its lines, so twice its height
    const firstNode = testDoc.firstChild!;
    const realEntry = cache.get(firstNode)!;
    cache.set(firstNode, { ...realEntry, lines: [...realEntry.lines, ...realEntry.lines], height: realEntry.height * 2 });

    // Second run with same doc — the first block should use the inflated height
    const cachedLayout = runPipeline(testDoc, opts);
    const cachedFirstHeight = cachedLayout.pages[0]!.blocks[0]!.height;
    const cachedSecondY     = cachedLayout.pages[0]!.blocks[1]!.y;

    // Cache hit: first block height is now doubled
    expect(cachedFirstHeight).toBe(trueFirstHeight * 2);
    // Second block was pushed down by the extra height
    expect(cachedSecondY).toBeGreaterThan(trueSecondY);
  });

  it("adjusts span docPos when a block shifts due to content inserted before it", () => {
    // Simulates ProseMirror structural sharing: the second paragraph Node keeps
    // the same JS object reference even after text is inserted into the first
    // paragraph (shifting the second paragraph's absolute nodePos). Without the
    // fix, cached span.docPos values would be stale (off by the insertion delta).
    const para2 = p("Second");
    const doc1 = doc(p("A"),       para2); // para2.nodePos = 3  (p("A").nodeSize = 3)
    const doc2 = doc(p("AAAAAAA"), para2); // para2.nodePos = 9  (p("AAAAAAA").nodeSize = 9)

    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    // First layout — populates the cache for para2 with nodePos=3
    const layout1 = runPipeline(doc1, opts);
    const block2_1 = layout1.pages[0]!.blocks[1]!;
    expect(block2_1.lines[0]!.spans[0]!.docPos).toBe(block2_1.nodePos + 1);

    // Second layout — para2 is the same Node object (structural sharing) but its
    // nodePos has shifted by 6 (from 3 to 9). The cache must return adjusted docPos.
    const layout2 = runPipeline(doc2, opts);
    const block2_2 = layout2.pages[0]!.blocks[1]!;
    expect(block2_2.nodePos).toBeGreaterThan(block2_1.nodePos);
    expect(block2_2.lines[0]!.spans[0]!.docPos).toBe(block2_2.nodePos + 1);
  });

  it("re-measures when availableWidth changes (margin change)", () => {
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const testDoc = doc(p("Text"));
    const measurer = createMeasurer();
    const narrow = { pageWidth: 400, pageHeight: 800, margins: { top: 20, right: 20, bottom: 20, left: 20 } };
    const wide   = { pageWidth: 700, pageHeight: 800, margins: { top: 20, right: 20, bottom: 20, left: 20 } };

    const layoutNarrow = runPipeline(testDoc, { pageConfig: narrow, measurer, measureCache: cache });
    const layoutWide   = runPipeline(testDoc, { pageConfig: wide,   measurer, measureCache: cache });

    // Both runs should succeed and the cached entry should reflect the wide config
    expect(layoutNarrow.pages[0]!.blocks[0]!.availableWidth).toBe(360); // 400 - 20 - 20
    expect(layoutWide.pages[0]!.blocks[0]!.availableWidth).toBe(660);   // 700 - 20 - 20
  });
});

// ── Tail reuse: early termination ─────────────────────────────────────────────

describe("runPipeline — reusing the last layout's tail", () => {
  it("does not reuse a tail before a later cache miss", () => {
    const stableMiddle = p("stable middle");
    const stableTail = p("stable tail");
    const doc1 = doc(p("prefix A"), stableMiddle, p("old later block"), stableTail);
    const doc2 = doc(p("prefix B"), stableMiddle, p("new later block"), stableTail);
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    const layout1 = runPipeline(doc1, opts);
    const layout2 = runPipeline(doc2, { ...opts, previousLayout: layout1 });

    expect(layout2.pages.flatMap((page) => page.blocks).map((block) => block.node.textContent))
      .toEqual(["prefix B", "stable middle", "new later block", "stable tail"]);
  });

  it("does not reuse a tail before a later cache miss across a page break", () => {
    // A page break sits between the two edits, and is a cache miss by
    // construction.
    const stableMiddle = p("stable middle");
    const stableTail = p("stable tail");
    const doc1 = doc(p("prefix A"), stableMiddle, pageBreak(), p("old later block"), stableTail);
    const doc2 = doc(p("prefix B"), stableMiddle, pageBreak(), p("new later block"), stableTail);
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    const layout1 = runPipeline(doc1, opts);
    const layout2 = runPipeline(doc2, { ...opts, previousLayout: layout1 });

    expect(
      layout2.pages
        .flatMap((page) => page.blocks)
        .map((block) => block.node.textContent)
        .filter((text) => text !== ""),
    ).toEqual(["prefix B", "stable middle", "new later block", "stable tail"]);
  });

  it("returns the correct layout when early termination fires on second layout run", () => {
    // Three paragraphs. Edit the first one — the second and third are structurally
    // shared and should be copied from previousLayout without re-looping.
    const para2 = p("Second");
    const para3 = p("Third");
    const doc1 = doc(p("A"),       para2, para3);
    const doc2 = doc(p("AAAAAAA"), para2, para3);

    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    // First layout — warm up the cache; its pages are the tail to reuse.
    const layout1 = runPipeline(doc1, opts);

    // Second layout — para2 and para3 are same Node objects; second layout
    // should copy from layout1 via early termination.
    const layout2 = runPipeline(doc2, { ...opts, previousLayout: layout1 });

    // Both layouts should have the same number of pages and blocks.
    expect(layout2.pages.length).toBe(layout1.pages.length);
    const blocks2 = layout2.pages[0]!.blocks;
    const blocks1 = layout1.pages[0]!.blocks;
    expect(blocks2).toHaveLength(blocks1.length);

    // Block positions should be identical (editing first para doesn't shift others vertically).
    expect(blocks2[1]!.y).toBe(blocks1[1]!.y);
    expect(blocks2[2]!.y).toBe(blocks1[2]!.y);
  });

  it("corrects span docPos for blocks copied via early termination when delta !== 0", () => {
    // Insert text before para2 so its nodePos shifts, then verify span.docPos
    // in the copied blocks reflects the new absolute positions.
    const para2 = p("Second");
    const para3 = p("Third");
    const doc1 = doc(p("A"),       para2, para3);
    const doc2 = doc(p("AAAAAAA"), para2, para3);

    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    const layout1 = runPipeline(doc1, opts);
    const layout2 = runPipeline(doc2, { ...opts, previousLayout: layout1 });

    const block2_1 = layout1.pages[0]!.blocks[1]!;
    const block2_2 = layout2.pages[0]!.blocks[1]!;
    const block3_2 = layout2.pages[0]!.blocks[2]!;

    // nodePos shifted for both para2 and para3
    expect(block2_2.nodePos).toBeGreaterThan(block2_1.nodePos);

    // span.docPos must be anchored to the new absolute positions
    expect(block2_2.lines[0]!.spans[0]!.docPos).toBe(block2_2.nodePos + 1);
    expect(block3_2.lines[0]!.spans[0]!.docPos).toBe(block3_2.nodePos + 1);
  });
});

// ── Streaming layout (maxBlocks) ──────────────────────────────────────────────

describe("runPipeline — maxBlocks / streaming", () => {
  it("returns isPartial:true when maxBlocks is smaller than the block count", () => {
    const testDoc = doc(p("A"), p("B"), p("C"), p("D"), p("E"));
    const layout = runPipeline(testDoc, {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      maxBlocks: 2,
    });
    expect(layout.isPartial).toBe(true);
    // Only the first 2 blocks were laid out
    const blockCount = layout.pages.reduce((n, pg) => n + pg.blocks.length, 0);
    expect(blockCount).toBe(2);
  });

  it("returns isPartial:false (undefined) when maxBlocks >= block count", () => {
    const testDoc = doc(p("A"), p("B"));
    const layout = runPipeline(testDoc, {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      maxBlocks: 100,
    });
    expect(layout.isPartial).toBeUndefined();
  });

  it("partial + full layout produce identical block positions", () => {
    const blocks = Array.from({ length: 10 }, (_, i) => p(`Paragraph ${i + 1}`));
    const testDoc = doc(...blocks);
    const measurer = createMeasurer();
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const opts = { pageConfig: defaultPageConfig, measurer, measureCache: cache };

    // Partial layout: first 5 blocks
    const partial = runPipeline(testDoc, { ...opts, maxBlocks: 5 });
    expect(partial.isPartial).toBe(true);

    // Full layout with warm cache (simulates idle callback completion)
    const full = runPipeline(testDoc, opts);
    expect(full.isPartial).toBeUndefined();

    // All blocks in the full layout should have the same y/height as a fresh
    // layout without any cache (positions don't depend on measurement order)
    const freshFull = runPipeline(testDoc, { pageConfig: defaultPageConfig, measurer: createMeasurer() });
    expect(full.pages[0]!.blocks).toHaveLength(freshFull.pages[0]!.blocks.length);
    for (let i = 0; i < freshFull.pages[0]!.blocks.length; i++) {
      expect(full.pages[0]!.blocks[i]!.y).toBe(freshFull.pages[0]!.blocks[i]!.y);
      expect(full.pages[0]!.blocks[i]!.height).toBe(freshFull.pages[0]!.blocks[i]!.height);
    }
  });
});

// ── collapseMargins helper ────────────────────────────────────────────────────

describe("collapseMargins", () => {
  it("returns the larger of the two margins", () => {
    expect(collapseMargins(20, 10)).toBe(20);
    expect(collapseMargins(10, 20)).toBe(20);
  });

  it("returns the value when both are equal", () => {
    expect(collapseMargins(16, 16)).toBe(16);
  });

  it("returns 0 when both are 0", () => {
    expect(collapseMargins(0, 0)).toBe(0);
  });
});

// ── applyPageFont ─────────────────────────────────────────────────────────────

describe("applyPageFont", () => {
  it("replaces the family in every block style", () => {
    const { fontConfig } = buildStarterKitContext();
    const result = applyPageFont(fontConfig, "Inter");
    expect(result["paragraph"]?.font).toContain("Inter");
    expect(result["heading_1"]?.font).toContain("Inter");
    expect(result["heading_2"]?.font).toContain("Inter");
  });

  it("preserves paragraph size after family substitution", () => {
    const { fontConfig } = buildStarterKitContext();
    const result = applyPageFont(fontConfig, "Arial");
    expect(result["paragraph"]?.font).toContain("14px");
    expect(result["paragraph"]?.font).not.toContain("Georgia");
  });

  it("preserves heading size and weight after family substitution", () => {
    const { fontConfig } = buildStarterKitContext();
    const result = applyPageFont(fontConfig, "Verdana");
    expect(result["heading_1"]?.font).toContain("28px");
    expect(result["heading_1"]?.font).toContain("bold");
    expect(result["heading_1"]?.font).toContain("Verdana");
  });

  it("preserves spaceBefore, spaceAfter, and align", () => {
    const { fontConfig } = buildStarterKitContext();
    const original = fontConfig["heading_1"]!;
    const result = applyPageFont(fontConfig, "Arial");
    expect(result["heading_1"]?.spaceBefore).toBe(original.spaceBefore);
    expect(result["heading_1"]?.spaceAfter).toBe(original.spaceAfter);
    expect(result["heading_1"]?.align).toBe(original.align);
  });
});

// ── pageConfig.fontFamily end-to-end ─────────────────────────────────────────

// ── Line-level page splitting ─────────────────────────────────────────────────
//
// Page geometry used throughout this section:
//   pageWidth  = 120   → contentWidth  = 100px (120 − 2×10 margins)
//   pageHeight is derived from the real test line height so content fits
//   exactly 3 paragraph lines.
//
// Text wrapping: at contentWidth=100px, each 9-char word fits alone but
// never alongside another. So
// "aaaaaaaaa bbbbbbbbb ..." reliably produces one line per word.
//
// Block layout with a 1-line "intro" paragraph before the tall block:
//   intro y=10, height=LH, spaceAfter=10
//   tall block: gap=10, targetY=10+LH+10, and 1 line fits
//   → part 1 (1 line) on page 1; remaining lines carried to subsequent pages
//
describe("runPipeline — line splitting", () => {
  const LH = DEFAULT_PARAGRAPH_LINE_HEIGHT;

  const splitPage = {
    pageWidth:  120,
    pageHeight: Math.ceil(10 + 3 * LH + 10), // 74px: 3 lines + 10px margins each side
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
  };

  const fourLineText = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd"; // 4 × 9-char words → 4 lines
  const sixLineText  = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd eeeeeeeee fffffffff"; // 6 lines

  it("splits a tall paragraph across two pages at the correct line boundary", () => {
    const layout = runPipeline(doc(p("intro"), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(2);

    // Page 1: intro + first split part (1 line)
    expect(layout.pages[0]!.blocks).toHaveLength(2);
    const part1 = layout.pages[0]!.blocks[1]!;
    expect(part1.lines).toHaveLength(1);
    expect(part1.continuesOnNextPage).toBe(true);
    expect(part1.isContinuation).toBeUndefined();

    // Page 2: continuation (remaining 3 lines)
    expect(layout.pages[1]!.blocks).toHaveLength(1);
    const part2 = layout.pages[1]!.blocks[0]!;
    expect(part2.lines).toHaveLength(3);
    expect(part2.isContinuation).toBe(true);
    expect(part2.continuesOnNextPage).toBeUndefined();
  });

  it("lines are conserved — total across all parts equals the full line count", () => {
    const layout = runPipeline(doc(p("intro"), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const part1 = layout.pages[0]!.blocks[1]!;
    const part2 = layout.pages[1]!.blocks[0]!;
    expect(part1.lines.length + part2.lines.length).toBe(4);
  });

  it("both parts reference the same ProseMirror node and nodePos", () => {
    const layout = runPipeline(doc(p("intro"), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const part1 = layout.pages[0]!.blocks[1]!;
    const part2 = layout.pages[1]!.blocks[0]!;
    expect(part1.node).toBe(part2.node);   // same JS object reference
    expect(part1.nodePos).toBe(part2.nodePos);
  });

  it("continuation part starts at margins.top with spaceBefore = 0", () => {
    const layout = runPipeline(doc(p("intro"), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const cont = layout.pages[1]!.blocks[0]!;
    expect(cont.y).toBe(splitPage.margins.top);
    expect(cont.spaceBefore).toBe(0);
  });

  it("non-last split parts have spaceAfter = 0; last part has the block's natural spaceAfter", () => {
    const layout = runPipeline(doc(p("intro"), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const part1 = layout.pages[0]!.blocks[1]!;
    const part2 = layout.pages[1]!.blocks[0]!;
    expect(part1.spaceAfter).toBe(0);
    expect(part2.spaceAfter).toBeGreaterThan(0); // paragraph's natural spaceAfter
  });

  it("splits a block across three pages when it has enough lines", () => {
    // sixLineText → 6 lines; splitPage fits 3 lines per page content area.
    // Page 1: intro + 1 line (26px available after gap)
    // Page 2: 3 lines (54px available, 3 × 18 = 54 ≤ 54)
    // Page 3: 2 remaining lines
    const layout = runPipeline(doc(p("intro"), p(sixLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(3);

    const p1part = layout.pages[0]!.blocks[1]!;
    const p2part = layout.pages[1]!.blocks[0]!;
    const p3part = layout.pages[2]!.blocks[0]!;

    // Line counts
    expect(p1part.lines).toHaveLength(1);
    expect(p2part.lines).toHaveLength(3);
    expect(p3part.lines).toHaveLength(2);

    // Flag consistency
    expect(p1part.continuesOnNextPage).toBe(true);
    expect(p2part.isContinuation).toBe(true);
    expect(p2part.continuesOnNextPage).toBe(true);  // middle part
    expect(p3part.isContinuation).toBe(true);
    expect(p3part.continuesOnNextPage).toBeUndefined(); // last part

    // Total lines conserved
    expect(p1part.lines.length + p2part.lines.length + p3part.lines.length).toBe(6);
  });

  it("block after the split is placed after the last continuation part", () => {
    // The continuation on page 2 fills the entire content area (3 lines × 18 = 54px).
    // The "after" paragraph can't fit on page 2 and overflows to page 3.
    // Key property: it starts at margins.top — not at an incorrect overlapping y.
    const layout = runPipeline(doc(p("intro"), p(fourLineText), p("after")), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    // "after" ends up on page 3 (page 2 is exactly full from the continuation)
    expect(layout.pages.length).toBeGreaterThanOrEqual(3);
    const afterBlock = layout.pages[2]!.blocks[0]!;
    expect(afterBlock.y).toBe(splitPage.margins.top);
  });
});

// ── Line splitting when the text block is first on its page ──────────────────
//
// Regression tests for the bug where the !isFirstOnPage guard prevented text
// blocks from splitting when they were the first block on a page. The fix:
//   overflows = blockBottom > pageBottom && (!isFirstOnPage || entry.lines.length > 0)
//
// Same splitPage geometry as the suite above (3 lines per page).
describe("runPipeline — line splitting (first on page)", () => {
  const LH = DEFAULT_PARAGRAPH_LINE_HEIGHT;

  const splitPage = {
    pageWidth:  120,
    pageHeight: Math.ceil(10 + 3 * LH + 10), // 74px: 3 lines + 10px margins each side
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
  };

  const sixLineText  = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd eeeeeeeee fffffffff";
  const nineLineText = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd eeeeeeeee fffffffff ggggggggg hhhhhhhhh iiiiiiiii";

  it("splits a paragraph that is the first and only block on page 1 across two pages", () => {
    // No preceding block — isFirstOnPage is true. The paragraph has 6
    // measured lines and must split: 3 lines on page 1, 3 on page 2.
    const layout = runPipeline(doc(p(sixLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(2);

    const part1 = layout.pages[0]!.blocks[0]!;
    expect(part1.lines).toHaveLength(3);
    expect(part1.continuesOnNextPage).toBe(true);
    expect(part1.isContinuation).toBeUndefined();

    const part2 = layout.pages[1]!.blocks[0]!;
    expect(part2.lines).toHaveLength(3);
    expect(part2.isContinuation).toBe(true);
    expect(part2.continuesOnNextPage).toBeUndefined();
  });

  it("all lines are conserved when a first-on-page paragraph spans two pages", () => {
    const layout = runPipeline(doc(p(sixLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const totalLines = layout.pages
      .flatMap(pg => pg.blocks)
      .reduce((n, b) => n + b.lines.length, 0);
    expect(totalLines).toBe(6);
  });

  it("splits a first-on-page paragraph across three pages when it has 9 lines", () => {
    const layout = runPipeline(doc(p(nineLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(3);

    const p1 = layout.pages[0]!.blocks[0]!;
    expect(p1.lines).toHaveLength(3);
    expect(p1.continuesOnNextPage).toBe(true);
    expect(p1.isContinuation).toBeUndefined();

    const p2 = layout.pages[1]!.blocks[0]!;
    expect(p2.lines).toHaveLength(3);
    expect(p2.isContinuation).toBe(true);
    expect(p2.continuesOnNextPage).toBe(true);

    const p3 = layout.pages[2]!.blocks[0]!;
    expect(p3.lines).toHaveLength(3);
    expect(p3.isContinuation).toBe(true);
    expect(p3.continuesOnNextPage).toBeUndefined();

    // Total lines conserved
    expect(p1.lines.length + p2.lines.length + p3.lines.length).toBe(9);
  });

  it("splits a paragraph that is first on a page following a hard page break", () => {
    // After the page break, currentPage.blocks is empty so isFirstOnPage is true.
    // The six-line paragraph must still split across pages 2 and 3.
    const layout = runPipeline(doc(p("intro"), pageBreak(), p(sixLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(3);

    const part1 = layout.pages[1]!.blocks[0]!;
    expect(part1.lines).toHaveLength(3);
    expect(part1.continuesOnNextPage).toBe(true);

    const part2 = layout.pages[2]!.blocks[0]!;
    expect(part2.lines).toHaveLength(3);
    expect(part2.isContinuation).toBe(true);
    expect(part2.continuesOnNextPage).toBeUndefined();
  });

  it("continuation parts have spaceBefore = 0 when the block style has non-zero spaceBefore", () => {
    // heading_1 has spaceBefore = 24 in defaultFontConfig.
    // Continuation parts must suppress spaceBefore regardless.
    const layout = runPipeline(doc(heading(1, nineLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages.length).toBeGreaterThanOrEqual(2);

    for (let i = 1; i < layout.pages.length; i++) {
      const part = layout.pages[i]!.blocks[0]!;
      expect(part.isContinuation).toBe(true);
      expect(part.spaceBefore).toBe(0);
    }
  });
});

// ── The gap at the page foot is kept, as in Word ────────────────────────────
//
// When the inter-block gap leaves no room for the next block's first line, the
// block starts the next page and the gap is dropped there. The gap is never
// given up to squeeze the line in flush against the block above: Word moves
// the paragraph (measured with Word for Mac, compatibility mode 15).
//
// Same splitPage geometry (3 lines per page, lineHeight=18, pageBottom=64).
// A 2-line intro ends at y = 46 = pageBottom - LH: one more line fits only
// without the gap.
describe("runPipeline — the gap at the page foot", () => {
  const LH = DEFAULT_PARAGRAPH_LINE_HEIGHT;

  const splitPage = {
    pageWidth:  120,
    pageHeight: Math.ceil(10 + 3 * LH + 10), // 74px
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
  };

  const twoLineIntro = "aaaaaaaaa bbbbbbbbb";
  const fourLineText = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd";

  it("moves a paragraph whose first line fits only without its gap to the next page", () => {
    // twoLineIntro → y=46. gap=10 → targetY=56. pageAvailable=8 < LH.
    const layout = runPipeline(doc(p(twoLineIntro), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(3);
    expect(layout.pages[0]!.blocks).toHaveLength(1);

    const moved = layout.pages[1]!.blocks[0]!;
    expect(moved.y).toBe(splitPage.margins.top);
    expect(moved.isContinuation).toBeUndefined();
    expect(moved.lines).toHaveLength(3);
    expect(layout.pages[2]!.blocks[0]!.isContinuation).toBe(true);
  });

  it("all lines are conserved when the paragraph moves", () => {
    const layout = runPipeline(doc(p(twoLineIntro), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const totalLines = layout.pages
      .flatMap(pg => pg.blocks)
      .reduce((n, b) => n + b.lines.length, 0);
    expect(totalLines).toBe(2 + 4); // intro + four-line para
  });

  it("keeps a heading's spaceBefore: the heading moves rather than sit flush against the paragraph", () => {
    // heading_1's font matches the paragraph's, so spaceBefore is the only
    // varying signal: it alone leaves no room for the heading's first line.
    const fontConfig: typeof defaultFontConfig = {
      ...starter.fontConfig,
      heading_1: {
        ...starter.fontConfig.heading_1!,
        font: starter.fontConfig.paragraph!.font,
      },
    };
    const layout = runPipeline(doc(p("aaaaaaaaa"), heading(1, fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
      fontConfig,
    });

    expect(layout.pages[0]!.blocks).toHaveLength(1);
    const headingStart = layout.pages[1]!.blocks[0]!;
    expect(headingStart.node.type.name).toBe("heading");
    expect(headingStart.y).toBe(splitPage.margins.top);
    expect(headingStart.isContinuation).toBeUndefined();
  });

  it("a block after a page filled exactly starts the next page", () => {
    // Three-line intro fills page 1 exactly: y = 10 + 54 = 64 = pageBottom.
    // fourLineText (4 lines) then splits normally across pages 2 and 3 (3 + 1).
    const threeLineIntro = "aaaaaaaaa bbbbbbbbb ccccccccc";
    const layout = runPipeline(doc(p(threeLineIntro), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });

    // Page 1: intro only. Page 2+3: four-line para split 3/1 (page fits 3 lines).
    expect(layout.pages).toHaveLength(3);
    expect(layout.pages[0]!.blocks).toHaveLength(1);

    // The first part on page 2 has isContinuation=undefined (it jumped, not split)
    expect(layout.pages[1]!.blocks[0]!.isContinuation).toBeUndefined();
    expect(layout.pages[1]!.blocks[0]!.lines).toHaveLength(3);
    expect(layout.pages[2]!.blocks[0]!.isContinuation).toBe(true);
    expect(layout.pages[2]!.blocks[0]!.lines).toHaveLength(1);
  });

  it("drops a large collapsed margin when a natural page break starts a fresh page", () => {
    const fontConfig = {
      ...starter.fontConfig,
      heading_1: {
        ...starter.fontConfig.heading_1!,
        spaceBefore: 50,
      },
    };

    const layout = runPipeline(doc(p(twoLineIntro), heading(1, "Title")), {
      pageConfig: splitPage,
      fontConfig,
      measurer: createMeasurer(),
    });

    expect(layout.pages).toHaveLength(2);
    const headingBlock = layout.pages[1]!.blocks[0]!;
    expect(headingBlock.node.type.name).toBe("heading");
    expect(headingBlock.y).toBe(splitPage.margins.top);
  });
});

describe("runPipeline — pageConfig.fontFamily", () => {
  it("span fonts in a paragraph use the page fontFamily", () => {
    const { fontConfig } = buildStarterKitContext();
    const layout = runPipeline(doc(p("Hello")), {
      pageConfig: { ...defaultPageConfig, fontFamily: "Arial" },
      fontConfig,
      measurer: createMeasurer(),
    });
    const rawSpan = layout.pages[0]?.blocks[0]?.lines[0]?.spans[0];
    const span = rawSpan?.kind === "text" ? rawSpan : undefined;
    expect(span?.font).toContain("Arial");
    expect(span?.font).not.toContain("Georgia");
  });

  it("span fonts in a heading use the page fontFamily", () => {
    const { fontConfig } = buildStarterKitContext();
    const layout = runPipeline(doc(heading(1, "Title")), {
      pageConfig: { ...defaultPageConfig, fontFamily: "Verdana" },
      fontConfig,
      measurer: createMeasurer(),
    });
    const rawSpan = layout.pages[0]?.blocks[0]?.lines[0]?.spans[0];
    const span = rawSpan?.kind === "text" ? rawSpan : undefined;
    expect(span?.font).toContain("Verdana");
    expect(span?.font).toContain("bold");
    expect(span?.font).toContain("28px");
  });

  it("absent fontFamily falls back to DEFAULT_FONT_FAMILY (Arial)", () => {
    const { fontConfig } = buildStarterKitContext();
    const layout = runPipeline(doc(p("Hello")), {
      pageConfig: defaultPageConfig, // no fontFamily — pipeline injects DEFAULT_FONT_FAMILY
      fontConfig,
      measurer: createMeasurer(),
    });
    const rawSpan = layout.pages[0]?.blocks[0]?.lines[0]?.spans[0];
    const span = rawSpan?.kind === "text" ? rawSpan : undefined;
    expect(span?.font).toContain("Arial");
  });
});

// ── Float layout (wrapping mode) ───────────────────────────────────────────────

/** An image node from the StarterKit schema. */
function imageNode(schema: Schema, attrs: Record<string, unknown>): Node {
  const type = schema.nodes["image"];
  if (!type) throw new Error("no image node");
  return type.create(attrs);
}

describe("runPipeline — float image wrapping", () => {
  // Long text to force several wrapped lines in the constrained content width.
  const longText = "word ".repeat(60).trim(); // 60 words × 5 chars = ~300 chars, ~6+ lines

  /**
   * `behind` and `front` reserve no flow space, so a tall one anchored near the
   * bottom of a page must not move its own paragraph. Pushing the anchor sent
   * the text to the next page and left a hole where it had been — the reader
   * sees a blank band and text that jumped, with nothing on the page to explain
   * either. `square` is the contrast: it does reserve space, so it still moves.
   */
  describe.each(["behind", "front"] as const)("%s float: the text is unaware", (wrapMode) => {
    /** Fills most of page 1 so the anchor paragraph sits near the bottom. */
    function layoutWithTallFloatNearPageBottom(mode: string) {
      const { schema, fontConfig } = buildStarterKitContext();
      const img = schema.nodes["image"]!.create({
        src: "", width: 300, height: 400, wrapMode: mode, xAlign: "left",
      });
      const doc = schema.node("doc", null, [
        ...Array.from({ length: 7 }, () =>
          schema.node("paragraph", null, [schema.text(longText)]),
        ),
        schema.node("paragraph", null, [schema.text("ANCHOR"), img]),
        schema.node("paragraph", null, [schema.text("AFTER")]),
      ]);
      return runPipeline(doc, {
        pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
      });
    }

    function pageOf(layout: ReturnType<typeof runPipeline>, needle: string): number | null {
      for (const page of layout.pages) {
        for (const block of page.blocks) {
          if (block.node.textContent.includes(needle)) return page.pageNumber;
        }
      }
      return null;
    }

    it("leaves the anchor paragraph and the text after it where they were", () => {
      const layout = layoutWithTallFloatNearPageBottom(wrapMode);
      expect(pageOf(layout, "ANCHOR")).toBe(1);
      expect(pageOf(layout, "AFTER")).toBe(1);
    });

    it("keeps the image on its anchor's page by clamping, not by moving text", () => {
      const layout = layoutWithTallFloatNearPageBottom(wrapMode);
      const float = layout.anchoredObjects![0]!;
      expect(float.page).toBe(1);
      const metrics = computePageMetrics(defaultPageConfig, EMPTY_RESOLVED_CHROME, 1);
      expect(float.y + float.height).toBeLessThanOrEqual(
        metrics.contentTop + metrics.contentHeight + 0.5,
      );
    });

    it("a square float in the same position does move its anchor", () => {
      const layout = layoutWithTallFloatNearPageBottom("square");
      expect(pageOf(layout, "ANCHOR")).toBe(2);
    });
  });

  it("square-left: produces floats array with the float image", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "square-left" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    expect(layout.anchoredObjects).toBeDefined();
    expect(layout.anchoredObjects!.length).toBe(1);
    // Legacy `wrappingMode: "square-left"` normalizes to wrapMode: "square"
    // with xAlign: "left"; the placement carries the new wrapMode.
    expect(layout.anchoredObjects![0]!.wrapMode).toBe("square");
  });

  it("square-left: constrained lines are positioned in the right available segment", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "square-left" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const inlineImg = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "inline" });
    const inlinePara = schema.node("paragraph", null, [inlineImg, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const unconstrained = runPipeline(schema.node("doc", null, [inlinePara]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const block = layout.pages[0]!.blocks[0]!;
    const unconstrainedBlock = unconstrained.pages[0]!.blocks[0]!;
    const firstLine = block.lines[0]!;
    expect(firstLine.positioned).toBe(true);
    // Image is 200px wide at content-left; first text segment starts at
    // 200 + ANCHORED_OBJECT_MARGIN (12) = 212.
    expect(Math.min(...firstLine.spans.map((span) => span.x))).toBe(212);
    expect(block.lines.length).toBeGreaterThan(unconstrainedBlock.lines.length);
  });

  it("a square float whose zone top falls mid-line keeps text off the image's top edge", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    // yOffset drops the float's top a few px below the first text line's top, so
    // the line's box straddles the zone top. The old 1px exclusion probe sampled
    // only lineY..lineY+1, missed the zone, and left the line full-width — text
    // then painted under the float's top edge. The probe now uses the real line
    // height, so every line that overlaps the float wraps out of its column.
    // Float lives in its own anchor paragraph; the yOffset drops the exclusion
    // zone's TOP (paintedGlobalY - margin) mid-way through a line of the SEPARATE
    // following paragraph (off the line grid), so that line's box straddles the
    // zone top while its own top sits just above it — the exact case the 1px
    // probe missed. Measured on the same blocks without the float: the anchor
    // paragraph keeps its own line, and the zone top lands half-way through
    // the following paragraph's second line.
    const body = () => schema.node("paragraph", null, [schema.text(longText)]);
    const bare = runPipeline(schema.node("doc", null, [schema.node("paragraph"), body()]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    }).pages[0]!.blocks;
    const textLine = bare[1]!.lines[0]!.lineHeight;
    const midSecondLine = bare[1]!.y - bare[0]!.y + 1.5 * textLine + ANCHORED_OBJECT_MARGIN;
    const img = schema.nodes["image"]!.create({
      src: "", width: 200, height: 120, wrapMode: "square", xAlign: "left", yOffset: midSecondLine, margin: ANCHORED_OBJECT_MARGIN,
    });
    const doc = schema.node("doc", null, [schema.node("paragraph", null, [img]), body()]);
    const layout = runPipeline(doc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });

    // The exclusion band is the image rect grown by the anchored-object margin.
    const float = layout.anchoredObjects![0]!;
    const m = ANCHORED_OBJECT_MARGIN;
    const zTop = float.y - m;
    const zBottom = float.y + float.height + m;
    const zLeft = float.x - m;
    const zRight = float.x + float.width + m;

    // No text span may sit inside the exclusion band on any line whose box
    // vertically overlaps it — including the straddling line. `span.x` is
    // block-relative, so shift it into the page-absolute frame by `block.x`.
    const textBlock = layout.pages[0]!.blocks[1]!;
    let lineTop = textBlock.y;
    let checkedStraddle = false;
    for (const line of textBlock.lines) {
      const lineBottom = lineTop + line.lineHeight;
      if (lineTop < zBottom && lineBottom > zTop) {
        // This line straddles the zone top when its own top is above it.
        if (lineTop < zTop) checkedStraddle = true;
        for (const span of line.spans) {
          const spanLeft = textBlock.x + span.x;
          const hInside = spanLeft < zRight && spanLeft + span.width > zLeft;
          expect(hInside).toBe(false);
        }
      }
      lineTop = lineBottom;
    }
    // Guard the guard: the scenario must actually exercise a straddling line.
    expect(checkedStraddle).toBe(true);
  });

  it("a top-bottom float reserves its full vertical band — no text line overlaps it", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    // Same straddle setup as the square case, but top-bottom reserves the FULL
    // width: no text line may sit anywhere in the float's vertical band.
    const img = schema.nodes["image"]!.create({
      src: "", width: 420, height: 100, wrapMode: "top-bottom", xAlign: "center", yOffset: 40, margin: ANCHORED_OBJECT_MARGIN,
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [img]),
      schema.node("paragraph", null, [schema.text(longText)]),
    ]);
    const layout = runPipeline(doc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });

    const float = layout.anchoredObjects![0]!;
    const m = ANCHORED_OBJECT_MARGIN;
    const zTop = float.y - m;
    const zBottom = float.y + float.height + m;

    const textBlock = layout.pages[0]!.blocks[1]!;
    let lineTop = textBlock.y;
    let overlapFound = false;
    let contentBelowBand = false;
    for (const line of textBlock.lines) {
      const lineBottom = lineTop + line.lineHeight;
      const hasContent = line.spans.some((s) => s.width > 0);
      if (hasContent && lineTop < zBottom && lineBottom > zTop) overlapFound = true;
      if (hasContent && lineTop >= zBottom) contentBelowBand = true;
      lineTop = lineBottom;
    }
    // No content line sits in the reserved band, and text resumes below it
    // (proving the band actually reserved space rather than there being no text).
    expect(overlapFound).toBe(false);
    expect(contentBelowBand).toBe(true);
  });

  it("an anchored float after an explicit page break travels to its anchor's page", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "", width: 200, height: 120, wrapMode: "square", xAlign: "left",
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text(longText)]),
      schema.node("pageBreak"),
      schema.node("paragraph", null, [img, schema.text(longText)]),
    ]);
    const layout = runPipeline(doc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });

    // The page break forces the anchor paragraph onto page 2; the float must
    // travel with its anchor, not stay behind on page 1. Stage 2 now advances
    // globalY past the break so Stage 3 derives the anchor's real page.
    expect(layout.pages.length).toBe(2);
    const float = layout.anchoredObjects![0]!;
    expect(float.page).toBe(2);
  });

  it("a top-bottom float after a paragraph that splits at a natural boundary stays below the tail", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const LH = createMeasurer().getFontMetrics("14px Arial").lineHeight;
    // Content height = 4 lines + an 8px partial gap, so a 5-line paragraph splits
    // 4 + 1 and leaves an unused gap at the page-1 bottom. The page-2 tail (1
    // line) plus the image fit on page 2. Continuous globalY ignores the gap and
    // places the float above the tail (overlap); the gap-aware advance places it
    // below.
    const pageConfig = {
      pageWidth: 120,
      pageHeight: Math.ceil(10 + 4 * LH + 8 + 10),
      margins: { top: 10, right: 10, bottom: 10, left: 10 },
    };
    const fiveLineText = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd eeeeeeeee";
    const img = schema.nodes["image"]!.create({
      src: "", width: 80, height: 30, wrapMode: "top-bottom", xAlign: "center", margin: ANCHORED_OBJECT_MARGIN,
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text(fiveLineText)]),
      schema.node("paragraph", null, [img, schema.text(fiveLineText)]),
    ]);
    const layout = runPipeline(doc, { pageConfig, fontConfig, measurer: createMeasurer() });

    const float = layout.anchoredObjects![0]!;
    const fTop = float.y;
    const fBottom = float.y + float.height;

    // Invariant: the float must not render on a page before the preceding
    // paragraph's tail. Without the gap-aware advance the split tail is pushed
    // a page past the float, which then renders ahead of content that precedes
    // it in document order.
    const aNodePos = layout.pages[0]!.blocks[0]!.nodePos;
    let aLastPage = 1;
    layout.pages.forEach((pg, pi) => {
      for (const b of pg.blocks) if (b.nodePos === aNodePos) aLastPage = Math.max(aLastPage, pi + 1);
    });
    expect(float.page).toBeGreaterThanOrEqual(aLastPage);

    // And on the float's own page, no text line may sit in its reserved band.
    const page = layout.pages[float.page - 1]!;
    let overlap = false;
    for (const block of page.blocks) {
      let lineTop = block.y;
      for (const line of block.lines) {
        const lineBottom = lineTop + line.lineHeight;
        const hasContent = line.spans.some((s) => s.width > 0);
        if (hasContent && lineTop < fBottom && lineBottom > fTop) overlap = true;
        lineTop = lineBottom;
      }
    }
    expect(overlap).toBe(false);
  });

  it("square-right: constrained lines are positioned in the left available segment", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "square-right" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const block = layout.pages[0]!.blocks[0]!;
    const firstLine = block.lines[0]!;
    expect(firstLine.positioned).toBe(true);
    expect(Math.min(...firstLine.spans.map((span) => span.x))).toBe(0);
    expect(Math.max(...firstLine.spans.map((span) => span.x + span.width))).toBeLessThanOrEqual(442);
  });

  it("square-left: float x position is at left margin", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "square-left" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const float = layout.anchoredObjects![0]!;
    expect(float.x).toBe(defaultPageConfig.margins.left); // 72
    expect(float.y).toBe(defaultPageConfig.margins.top);  // 72
  });

  it("square-right: float x position is at right margin", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "square-right" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const float = layout.anchoredObjects![0]!;
    // floatX = contentRight - nodeWidth = (794 - 72) - 200 = 522
    expect(float.x).toBe(defaultPageConfig.pageWidth - defaultPageConfig.margins.right - 200);
    expect(float.y).toBe(defaultPageConfig.margins.top);
  });

  it("lines below the float zone revert to full width", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    // Float height = 200. lineHeight ≈ 18. Lines within float zone: floor(200/18) = 11 lines.
    // Use enough text to get lines well past the float zone.
    const extraLongText = "word ".repeat(200).trim();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "square-left" });
    const para = schema.node("paragraph", null, [img, schema.text(extraLongText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const block = layout.pages[0]!.blocks[0]!;
    // Find a line beyond the float zone (past 200px from block.y)
    let foundUnconstrained = false;
    let cumulativeH = 0;
    for (const line of block.lines) {
      cumulativeH += line.lineHeight;
      if (cumulativeH > 200 && !line.positioned) {
        foundUnconstrained = true;
        break;
      }
    }
    expect(foundUnconstrained).toBe(true);
  });

  it("overflow cascade: blocks pushed past page N+1 bottom are moved to page N+2", () => {
    // Regression for the Pass 3b cascade bug:
    // Pass 3 moves overflow blocks from page 1 to page 2 and pushes page 2's
    // existing blocks DOWN. If those pushed blocks now exceed page 2's bottom,
    // they must be cascaded to page 3 — they were NOT, because Pass 3 skips
    // pages without exclusion zones.
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 360,
      pageHeight: 200,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    // Float paragraph fills most of page 1 and causes a large yDelta,
    // pushing "after" paragraphs off page 1 into page 2. The "filler"
    // paragraphs on page 2 are then pushed past page 2's bottom by the
    // prepended overflow blocks — they must land on page 3.
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 100, wrappingMode: "square-left" });
    const manyWords = "word ".repeat(60).trim();
    const floatPara = schema.node("paragraph", null, [img, schema.text(manyWords)]);
    const filler1 = schema.node("paragraph", null, [schema.text("filler one")]);
    const filler2 = schema.node("paragraph", null, [schema.text("filler two")]);
    const filler3 = schema.node("paragraph", null, [schema.text("filler three")]);
    const layout = runPipeline(
      schema.node("doc", null, [floatPara, filler1, filler2, filler3]),
      { pageConfig: smallPage, fontConfig, measurer: createMeasurer() },
    );

    const pageBottom = smallPage.pageHeight - smallPage.margins.bottom; // 180
    for (const page of layout.pages) {
      for (const block of page.blocks) {
        if (block.lines.length > 0) {
          expect(block.y + block.height).toBeLessThanOrEqual(pageBottom + 0.001);
        }
      }
    }
  });

  it("re-layout after a float move does not shift a reused block twice", () => {
    // A reused block is already where the float put it, so moving the float
    // must not push it again.
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 360,
      pageHeight: 400,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    const measurer = createMeasurer();
    const img = schema.nodes["image"]!.create({ src: "", width: 150, height: 120, wrappingMode: "square-left" });
    const manyWords = "word ".repeat(40).trim();
    const floatPara = schema.node("paragraph", null, [img, schema.text(manyWords)]);
    const after1 = schema.node("paragraph", null, [schema.text("trailing one")]);
    const after2 = schema.node("paragraph", null, [schema.text("trailing two")]);
    const doc = schema.node("doc", null, [floatPara, after1, after2]);
    const opts = { pageConfig: smallPage, fontConfig, measurer };

    // First layout (float at default offsetY=0).
    const layout1 = runPipeline(doc, opts);

    // Simulate drag: move float down by 60px. Only the image node changes.
    const img2 = schema.nodes["image"]!.create({ src: "", width: 150, height: 120, wrappingMode: "square-left", floatOffset: { x: 0, y: 60 } });
    const floatPara2 = schema.node("paragraph", null, [img2, schema.text(manyWords)]);
    const doc2 = schema.node("doc", null, [floatPara2, after1, after2]);

    // Second layout reuses measureCache and previousLayout — exactly what the
    // editor does on each drag mousemove event.
    const measureCache = new WeakMap<Node, MeasureCacheEntry>();
    const layout2 = runPipeline(doc2, { ...opts, previousLayout: layout1, measureCache });

    // All text blocks must be within the page bottom on every page.
    const pageBottom = smallPage.pageHeight - smallPage.margins.bottom; // 380
    for (const page of layout2.pages) {
      for (const block of page.blocks) {
        if (block.lines.length > 0) {
          expect(block.y + block.height).toBeLessThanOrEqual(pageBottom + 0.001);
        }
      }
    }
    // The trailing paragraphs must appear somewhere in the layout (not lost).
    const allBlocks = layout2.pages.flatMap((p) => p.blocks);
    const trailingCount = allBlocks.filter(
      (b) => b.node === after1 || b.node === after2,
    ).length;
    expect(trailingCount).toBe(2);
  });

  it("does not reuse a tail that a changed square zone now overlaps", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const measurer = createMeasurer();
    const cache = new WeakMap<Node, MeasureCacheEntry>();
    const opts = { pageConfig: defaultPageConfig, fontConfig, measurer, measureCache: cache };
    const floatText = "anchor";
    const wrappedText = "word ".repeat(60).trim();
    const tail = schema.node("paragraph", null, [schema.text("tail")]);

    const smallImg = schema.nodes["image"]!.create({
      src: "",
      width: 120,
      height: 20,
      wrappingMode: "square-left",
    });
    const largeImg = schema.nodes["image"]!.create({
      src: "",
      width: 200,
      height: 220,
      wrappingMode: "square-left",
    });
    const doc1 = schema.node("doc", null, [
      schema.node("paragraph", null, [smallImg, schema.text(floatText)]),
      schema.node("paragraph", null, [schema.text(wrappedText)]),
      tail,
    ]);
    const doc2 = schema.node("doc", null, [
      schema.node("paragraph", null, [largeImg, schema.text(floatText)]),
      doc1.child(1),
      tail,
    ]);

    const layout1 = runPipeline(doc1, opts);
    const cachedLayout = runPipeline(doc2, { ...opts, previousLayout: layout1 });
    const freshLayout = runPipeline(doc2, {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });

    const cachedTail = cachedLayout.pages.flatMap((page) => page.blocks).find((block) => block.node === tail)!;
    const freshTail = freshLayout.pages.flatMap((page) => page.blocks).find((block) => block.node === tail)!;
    const originalTail = layout1.pages.flatMap((page) => page.blocks).find((block) => block.node === tail)!;
    expect(freshTail.y).toBeGreaterThan(originalTail.y);
    expect(cachedTail.y).toBe(freshTail.y);
  });

  it("float stacking: with no room beside it, a second same-side float goes below the first", () => {
    // Fix 1: downward scan. A second square-left float anchored near the first
    // must be pushed below it, not placed at the same Y.
    const { schema, fontConfig } = buildStarterKitContext();
    const measurer = createMeasurer();
    const img1 = imageNode(schema, { src: "", width: 400, height: 100, wrappingMode: "square-left" });
    const img2 = imageNode(schema, { src: "", width: 400, height: 100, wrappingMode: "square-left" });
    // Both anchors are in adjacent paragraphs — without the fix they'd both
    // land at approximately the same Y and visually overlap.
    const para1 = schema.node("paragraph", null, [img1, schema.text("first float text here")]);
    const para2 = schema.node("paragraph", null, [img2, schema.text("second float text here")]);
    const layout = runPipeline(
      schema.node("doc", null, [para1, para2]),
      { pageConfig: defaultPageConfig, fontConfig, measurer },
    );
    const floats = layout.anchoredObjects!;
    expect(floats.length).toBe(2);
    const [f1, f2] = floats as [typeof floats[0], typeof floats[0]];
    // The second float must start at or below the bottom of the first.
    expect(f2!.y).toBeGreaterThanOrEqual(f1!.y + f1!.height - 0.001);
  });

  it("float stacking: with room beside it, a second same-side float sits beside the first, as Word does", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img1 = imageNode(schema, { src: "", width: 150, height: 100, wrapMode: "square", xAlign: "left" });
    const img2 = imageNode(schema, { src: "", width: 150, height: 100, wrapMode: "square", xAlign: "left" });
    const para = schema.node("paragraph", null, [img1, img2, schema.text("text beside both images")]);
    const layout = runPipeline(schema.node("doc", null, [para]), { pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer() });
    const [f1, f2] = layout.anchoredObjects ?? [];
    if (!f1 || !f2) throw new Error("expected two floats");
    expect(f2.globalY).toBe(f1.globalY);
    expect(f2.x).toBe(f1.x + f1.width);
  });

  it("float stacking: a right-aligned float moves left of the one it would cover", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img1 = imageNode(schema, { src: "", width: 150, height: 100, wrapMode: "square", xAlign: "right" });
    const img2 = imageNode(schema, { src: "", width: 150, height: 100, wrapMode: "square", xAlign: "right" });
    const para = schema.node("paragraph", null, [img1, img2, schema.text("text beside both images")]);
    const layout = runPipeline(schema.node("doc", null, [para]), { pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer() });
    const [f1, f2] = layout.anchoredObjects ?? [];
    if (!f1 || !f2) throw new Error("expected two floats");
    expect(f2.globalY).toBe(f1.globalY);
    expect(f2.x + f2.width).toBe(f1.x);
  });

  it("float Y reconciliation: float y tracks anchor block after Pass 3 yDelta shift", () => {
    // Fix 2 (Pass 4): if blocks before the anchor grow due to wrapping around a
    // different float, yDelta shifts the anchor block. The FloatLayout.y must
    // follow the anchor's final position, not stay at its Pass 1 position.
    const { schema, fontConfig } = buildStarterKitContext();
    const measurer = createMeasurer();
    // Float A (square-right) on para1 causes para1 to grow (wrapped lines).
    // Float B (square-left) on para2 — its anchor shifts down by yDelta.
    // After Pass 4, float B's y must equal para2's final block.y + offsetY.
    const imgA = schema.nodes["image"]!.create({ src: "", width: 200, height: 80, wrappingMode: "square-right" });
    const imgB = schema.nodes["image"]!.create({ src: "", width: 200, height: 80, wrappingMode: "square-left" });
    const manyWords = "word ".repeat(30).trim();
    const para1 = schema.node("paragraph", null, [imgA, schema.text(manyWords)]);
    const para2 = schema.node("paragraph", null, [imgB, schema.text("anchor text")]);
    const layout = runPipeline(
      schema.node("doc", null, [para1, para2]),
      { pageConfig: defaultPageConfig, fontConfig, measurer },
    );
    const floats = layout.anchoredObjects!;
    expect(floats.length).toBe(2);
    const floatB = floats.find((f) => f.node === imgB)!;
    // Find para2's final block y.
    const allBlocks = layout.pages.flatMap((p) => p.blocks);
    const anchorBlock = allBlocks.find((b) => b.node === para2)!;
    expect(floatB.y).toBeCloseTo(anchorBlock.y, 1);
  });

  it("float Y reconciliation: holds at every anchor-paragraph height", () => {
    // The invariant above is not a property of one word count. A float's own
    // wrap zone can reflow the paragraph above it, which restamps the anchor
    // after the placement was recorded — so it breaks precisely when the
    // reflow changes a preceding block's height. Sweeping the word count
    // walks through both cases on any machine's font metrics, where a single
    // count only samples whichever one that machine happens to land in.
    const { schema, fontConfig } = buildStarterKitContext();
    const measurer = createMeasurer();
    for (const words of [5, 10, 15, 20, 25, 30, 35, 45, 55]) {
      const imgA = schema.nodes["image"]!.create({ src: "", width: 200, height: 80, wrappingMode: "square-right" });
      const imgB = schema.nodes["image"]!.create({ src: "", width: 200, height: 80, wrappingMode: "square-left" });
      const para1 = schema.node("paragraph", null, [imgA, schema.text("word ".repeat(words).trim())]);
      const para2 = schema.node("paragraph", null, [imgB, schema.text("anchor text")]);
      const layout = runPipeline(
        schema.node("doc", null, [para1, para2]),
        { pageConfig: defaultPageConfig, fontConfig, measurer },
      );
      const floatB = layout.anchoredObjects!.find((f) => f.node === imgB)!;
      const anchorBlock = layout.pages.flatMap((p) => p.blocks).find((b) => b.node === para2)!;
      expect(floatB.y, `${words} words`).toBeCloseTo(anchorBlock.y, 1);
    }
  });

  it("float stacking past page bottom: overflowed float moves to next page", () => {
    // Regression: two square-left floats with height > half the page.
    // After Fix 1 stacks float2 below float1, candidateY + height > pageBottom.
    // The float must land on page 2 (page: 2) with y within page 2's bounds,
    // NOT stay on page 1 with y > pageBottom (which made it invisible).
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 300,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    // pageBottom = 300 - 20 = 280. Two floats each 160px tall stacked = 20 + 160 + 160 = 340 > 280,
    // and too wide to sit side by side in the 260px column.
    const img1 = imageNode(schema, { src: "", width: 160, height: 160, wrappingMode: "square-left" });
    const img2 = imageNode(schema, { src: "", width: 160, height: 160, wrappingMode: "square-left" });
    const para1 = schema.node("paragraph", null, [img1, schema.text("first paragraph text")]);
    const para2 = schema.node("paragraph", null, [img2, schema.text("second paragraph text")]);
    const layout = runPipeline(
      schema.node("doc", null, [para1, para2]),
      { pageConfig: smallPage, fontConfig, measurer: createMeasurer() },
    );

    const floats = layout.anchoredObjects!;
    expect(floats.length).toBe(2);
    const pageBottom = smallPage.pageHeight - smallPage.margins.bottom;

    // Every float must fit within its assigned page (y + height ≤ pageBottom).
    for (const f of floats) {
      expect(f.y + f.height).toBeLessThanOrEqual(pageBottom + 0.001);
    }

    // The second float should have overflowed to page 2.
    const f2 = floats[1]!;
    expect(f2.page).toBe(2);
    expect(f2.anchorPage).toBe(2);
    expect(f2.y).toBeGreaterThanOrEqual(smallPage.margins.top - 0.001);
  });

  it("float page overflow: getFloatPosition uses float.page not anchor glyph page", () => {
    // Regression for the scroll-to-page-1 bug:
    // When a float overflows to page 2, its docPos is still in a paragraph on page 1.
    // layout.anchoredObjects[].page must resolve to the visual page.
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 300,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    const img1 = imageNode(schema, { src: "", width: 160, height: 160, wrappingMode: "square-left" });
    const img2 = imageNode(schema, { src: "", width: 160, height: 160, wrappingMode: "square-left" });
    const para1 = schema.node("paragraph", null, [img1, schema.text("first para")]);
    const para2 = schema.node("paragraph", null, [img2, schema.text("second para")]);
    const layout = runPipeline(
      schema.node("doc", null, [para1, para2]),
      { pageConfig: smallPage, fontConfig, measurer: createMeasurer() },
    );

    const floats = layout.anchoredObjects!;
    const f2 = floats.find((f) => f.node === img2)!;

    // Simulate getFloatPosition(sel.from) — sel.from = f2.docPos for a NodeSelection.
    const resolved = floats.find((fl) => fl.docPos === f2.docPos);
    expect(resolved).toBeDefined();
    // The resolved page must be the anchored object's visual page.
    expect(resolved!.page).toBe(2);
    expect(resolved!.anchorPage).toBe(2);
  });

  it("float overflow creates a new page when the anchor is on the last page", () => {
    // Regression: toggling an image at the end of the doc from "inline" to
    // a wrapping / break mode (square-left, square-right, top-bottom) turned
    // the image into a float anchor. If the anchor paragraph's blockY plus
    // the image height exceeded the page bottom, Pass 2 set floatPage to
    // anchor.anchorPage + 1 without creating that page — the float had no
    // tile to render on and silently disappeared while the NodeSelection
    // (and image menu) stayed alive.
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 300,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    // pageBottom = 300 - 20 = 280. Anchor blockY = margins.top = 20 (first
    // block). nodeHeight = 280 so candidateY + nodeHeight = 300 > 280 →
    // Pass 2 moves the float to page 2, which no other block has created.
    const img = schema.nodes["image"]!.create({ src: "", width: 100, height: 280, wrappingMode: "square-left" });
    const para = schema.node("paragraph", null, [schema.text("leading text "), img]);
    const layout = runPipeline(
      schema.node("doc", null, [para]),
      { pageConfig: smallPage, fontConfig, measurer: createMeasurer() },
    );

    const floats = layout.anchoredObjects!;
    expect(floats.length).toBe(1);
    const f = floats[0]!;
    expect(f.anchorPage).toBe(1);
    // The image is taller than the page content area, so v1 keeps it on the
    // anchor page and accepts visual overflow.
    expect(f.page).toBe(1);
    expect(f.anchorPage).toBe(1);
    expect(layout.pages.find((p) => p.pageNumber === f.page)).toBeDefined();
  });

  it("float yDelta: long paragraph is split at page boundary rather than moved wholesale", () => {
    // Regression for the core bug: when float reflow (Pass 3) applies yDelta to
    // a subsequent block, pushing it past pageBottom, the block was previously
    // moved to the next page as a whole unit (leaving blank space on page 1).
    // With the fix, lines that fit on page 1 stay; the rest continue on page 2.
    //
    // Setup: smallPage width=500, height=300, margins=20 → pageBottom=280, contentWidth=460
    // Float: width=400 (square-left) → constrained text width ≈ 52px (460-400-8*2)
    // floatPara (anchor): img + 4 words → Pass 1: 1 line (18px); Pass 3: 4 lines (72px)
    //   → yDelta = 54px
    // afterPara: ~150 words → Pass 1: 13 lines on page 1 (y=38, h=234) + 1 line on page 2
    //   After yDelta: y=92, h=234, bottom=326 > 280 → overflow
    //   splitBlockAtBoundary: 10 lines fit (y=92..272), 3 lines overflow to page 2
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 500,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    const img = schema.nodes["image"]!.create({ src: "", width: 400, height: 50, wrappingMode: "square-left" });
    const floatPara = schema.node("paragraph", null, [img, schema.text("word word word word")]);
    const longText = "word ".repeat(150).trim();
    const afterPara = schema.node("paragraph", null, [schema.text(longText)]);
    const layout = runPipeline(
      schema.node("doc", null, [floatPara, afterPara]),
      { pageConfig: smallPage, fontConfig, measurer: createMeasurer() },
    );

    const pageBottom = smallPage.pageHeight - smallPage.margins.bottom; // 280

    // afterPara must appear on page 1 (not wholly moved to page 2)
    const page1Blocks = layout.pages[0]?.blocks ?? [];
    const afterParaOnPage1 = page1Blocks.find((b) => b.node === afterPara);
    expect(afterParaOnPage1).toBeDefined();

    // The page 1 part must be a split part (continues on next page)
    expect(afterParaOnPage1?.continuesOnNextPage).toBe(true);

    // afterPara must also appear on page 2 (the overflow)
    const page2Blocks = layout.pages[1]?.blocks ?? [];
    const afterParaOnPage2 = page2Blocks.find((b) => b.node === afterPara);
    expect(afterParaOnPage2).toBeDefined();

    // The page 2 part must be a continuation
    expect(afterParaOnPage2?.isContinuation).toBe(true);

    // No text block should overflow the page bottom
    for (const page of layout.pages) {
      for (const block of page.blocks) {
        if (block.lines.length > 0) {
          expect(block.y + block.height).toBeLessThanOrEqual(pageBottom + 0.001);
        }
      }
    }
  });

  it("Pass 3 reflowed block never overflows the page bottom", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 360,
      pageHeight: 400,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    // A one-line anchor ensures the float paragraph is NOT isFirstOnPage,
    // allowing Pass 1 to split it when it overflows.
    const anchor = schema.node("paragraph", null, [schema.text("lead")]);
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 150, wrappingMode: "square-left" });
    const manyWords = "word ".repeat(100).trim();
    const floatPara = schema.node("paragraph", null, [img, schema.text(manyWords)]);
    // Paragraphs after the float get yDelta-shifted. Without the fix they
    // overflow into the bottom margin; with the fix they move to the next page.
    const after1 = schema.node("paragraph", null, [schema.text("after one")]);
    const after2 = schema.node("paragraph", null, [schema.text("after two")]);
    const layout = runPipeline(
      schema.node("doc", null, [anchor, floatPara, after1, after2]),
      { pageConfig: smallPage, fontConfig, measurer: createMeasurer() },
    );

    const pageBottom = smallPage.pageHeight - smallPage.margins.bottom; // 380
    for (const page of layout.pages) {
      for (const block of page.blocks) {
        if (block.lines.length > 0) {
          expect(block.y + block.height).toBeLessThanOrEqual(pageBottom + 0.001);
        }
      }
    }
  });

  it("square wrap places one visual line into all available segments", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "", width: 120, height: 100,
      wrapMode: "square", xAlign: "custom", x: 300,
    });
    const anchorPara = schema.node("paragraph", null, [img]);
    const originalText = "word ".repeat(30).trim();
    const text = schema.node("paragraph", null, [schema.text(originalText)]);
    const layout = runPipeline(schema.node("doc", null, [anchorPara, text]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });

    const firstLine = layout.pages[0]!.blocks[1]!.lines[0]!;
    expect(firstLine.positioned).toBe(true);
    expect(firstLine.segments).toHaveLength(2);
    expect(firstLine.spans.some((span) => span.x < 220)).toBe(true);
    expect(firstLine.spans.some((span) => span.x > 340)).toBe(true);

    // Reconstructing all spans across every line in span-x then line order
    // must equal a prefix of the original text — words must not be dropped,
    // duplicated, or reordered when the line crosses the exclusion hole.
    const reconstructed = layout.pages[0]!.blocks[1]!.lines
      .flatMap((line) =>
        [...line.spans]
          .sort((a, b) => a.x - b.x)
          .filter((s): s is Extract<typeof s, { kind: "text" }> => s.kind === "text")
          .map((s) => s.text),
      )
      .join("")
      .replace(/​/g, "");
    expect(originalText.startsWith(reconstructed.trimEnd())).toBe(true);
    expect(reconstructed.trim().length).toBeGreaterThan(0);
  });
});

// ── Anchored image — yOffset (Phase 1) ───────────────────────────────────────

describe("runPipeline — yOffset (Phase 1)", () => {
  // defaultPageConfig: pageWidth=794, pageHeight=1122, margins=72
  //   contentTop = 72, contentBottom = 1050, contentHeight = 978
  const longText = "word ".repeat(60).trim();

  it("yOffset=0 default: placement.globalY === anchorGlobalY (no-op)", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "", width: 200, height: 200, wrapMode: "square",
    });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const float = layout.anchoredObjects![0]!;
    expect(float.globalY).toBe(float.anchorGlobalY);
    expect(float.clamped).toBeUndefined();
  });

  it("yOffset=40: paint and exclusion shift together", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const baseImg = schema.nodes["image"]!.create({
      src: "", width: 200, height: 200, wrapMode: "square",
    });
    const offsetImg = schema.nodes["image"]!.create({
      src: "", width: 200, height: 200, wrapMode: "square", yOffset: 40,
    });
    const baseDoc = schema.node("doc", null, [
      schema.node("paragraph", null, [baseImg, schema.text(longText)]),
    ]);
    const offsetDoc = schema.node("doc", null, [
      schema.node("paragraph", null, [offsetImg, schema.text(longText)]),
    ]);
    const baseLayout = runPipeline(baseDoc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const offsetLayout = runPipeline(offsetDoc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const base = baseLayout.anchoredObjects![0]!;
    const offset = offsetLayout.anchoredObjects![0]!;

    // Painted top shifts by exactly yOffset.
    expect(offset.globalY - base.globalY).toBe(40);
    expect(offset.y - base.y).toBe(40);
    // Anchor flow position is unchanged — the flow doesn't move with yOffset.
    expect(offset.anchorGlobalY).toBe(base.anchorGlobalY);
  });

  it("legacy floatOffset.y migrates to yOffset on read", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const legacyImg = schema.nodes["image"]!.create({
      src: "", width: 200, height: 200,
      wrappingMode: "square-left",
      floatOffset: { x: 0, y: 40 },
    });
    const newImg = schema.nodes["image"]!.create({
      src: "", width: 200, height: 200, wrapMode: "square", yOffset: 40,
    });
    const legacyDoc = schema.node("doc", null, [
      schema.node("paragraph", null, [legacyImg, schema.text(longText)]),
    ]);
    const newDoc = schema.node("doc", null, [
      schema.node("paragraph", null, [newImg, schema.text(longText)]),
    ]);
    const legacyLayout = runPipeline(legacyDoc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const newLayout = runPipeline(newDoc, {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    expect(legacyLayout.anchoredObjects![0]!.globalY).toBe(
      newLayout.anchoredObjects![0]!.globalY,
    );
  });

  it("negative yOffset wraps flows above the anchor paragraph", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "",
      width: 200,
      height: 90,
      wrapMode: "square",
      xAlign: "center",
      yOffset: -80,
    });
    const before = schema.node("paragraph", null, [schema.text(longText)]);
    const anchorOnly = schema.node("paragraph", null, [img]);

    const layout = runPipeline(schema.node("doc", null, [before, anchorOnly]), {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });

    const firstBlock = layout.pages[0]!.blocks[0]!;
    const anchorBlock = layout.pages[0]!.blocks[1]!;
    expect(anchorBlock.height).toBeGreaterThan(0);
    expect(firstBlock.lines.some((line) => line.positioned)).toBe(true);
  });

  it("page-edge clamp: large positive yOffset clamps to page bottom and sets clamped flag", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 300,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    // contentTop=20, contentBottom=280, contentHeight=260
    // image height=80 → max painted top within page = 280 - 80 = 200 (local) = 200 (global)
    const img = schema.nodes["image"]!.create({
      src: "", width: 100, height: 80, wrapMode: "square", yOffset: 1000,
    });
    const para = schema.node("paragraph", null, [img, schema.text("text")]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: smallPage, fontConfig, measurer: createMeasurer(),
    });
    const float = layout.anchoredObjects![0]!;
    expect(float.page).toBe(1);
    expect(float.anchorPage).toBe(1);
    expect(float.clamped).toBe(true);
    // Painted bottom must not exceed page bottom.
    expect(float.y + float.height).toBeLessThanOrEqual(280 + 0.001);
  });

  it("page-edge clamp: negative yOffset clamps to page top", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 300,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    // Anchor on page 1; large negative yOffset would paint above contentTop.
    const img = schema.nodes["image"]!.create({
      src: "", width: 100, height: 80, wrapMode: "square", yOffset: -500,
    });
    const para = schema.node("paragraph", null, [img, schema.text("text")]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: smallPage, fontConfig, measurer: createMeasurer(),
    });
    const float = layout.anchoredObjects![0]!;
    expect(float.clamped).toBe(true);
    expect(float.y).toBeGreaterThanOrEqual(20 - 0.001);
  });

  it("square stacking: stacks against painted bottom (yOffset-aware)", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    // Two square images at the same xAlign. Without yOffset they stack
    // anchor-bottom against anchor-bottom. With image1.yOffset=100, image2
    // should stack against image1's painted bottom (anchor + 100 + height),
    // not its anchor bottom.
    const img1 = imageNode(schema, { src: "", width: 400, height: 80, wrapMode: "square", yOffset: 100 });
    const img2 = imageNode(schema, { src: "", width: 400, height: 80, wrapMode: "square" });
    const para1 = schema.node("paragraph", null, [img1, schema.text("first")]);
    const para2 = schema.node("paragraph", null, [img2, schema.text("second")]);
    const layout = runPipeline(
      schema.node("doc", null, [para1, para2]),
      { pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer() },
    );
    const floats = layout.anchoredObjects!;
    expect(floats.length).toBe(2);
    const f1 = floats[0]!;
    const f2 = floats[1]!;
    // f2's painted top must be at or below f1's painted bottom + margin.
    expect(f2.globalY).toBeGreaterThanOrEqual(f1.globalY + f1.height);
  });
});

// ── Phase 4: page-level ExclusionManager for square wrap ─────────────────────

describe("runPipeline — page-level square exclusions (Phase 4)", () => {
  it("two square images on same page → text wraps between both rects, not over one of them", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    // contentX=72, contentRight=722, contentWidth=650.
    // imgL painted at xAlign="left"  → x=72,  exclusion [64, 230]
    // imgR painted at xAlign="right" → x=572, exclusion [564, 730]
    // Middle gap available for text: [230, 564].
    const imgL = schema.nodes["image"]!.create({
      src: "", width: 150, height: 200,
      wrapMode: "square", xAlign: "left",
    });
    const imgR = schema.nodes["image"]!.create({
      src: "", width: 150, height: 200,
      wrapMode: "square", xAlign: "right",
    });
    const longText = "word ".repeat(60).trim();
    const para1 = schema.node("paragraph", null, [imgL, imgR, schema.text("a")]);
    const para2 = schema.node("paragraph", null, [schema.text(longText)]);
    const layout = runPipeline(
      schema.node("doc", null, [para1, para2]),
      { pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer() },
    );

    // Both placements present.
    const anchored = layout.anchoredObjects!;
    expect(anchored).toHaveLength(2);
    expect(anchored.every((p) => p.wrapMode === "square")).toBe(true);

    // Text paragraph: wrapped lines must fall entirely between the two
    // images' painted rects. Pre-Phase-4 the second reflow overwrote the
    // first's segment data, so text would land underneath imgL.
    const textBlock = layout.pages[0]!.blocks[1]!;
    const positionedLines = textBlock.lines.filter((l) => l.positioned);
    expect(positionedLines.length).toBeGreaterThan(0);

    // span.x is block-content-relative; add block.x for page-absolute coords.
    const blockX = textBlock.x;
    const A_RIGHT = 72 + 150 + 8; // 230 (page-absolute)
    const B_LEFT = 72 + 650 - 150 - 8; // 564
    for (const line of positionedLines) {
      for (const span of line.spans) {
        if (span.kind !== "text") continue;
        const absX = blockX + span.x;
        expect(absX).toBeGreaterThanOrEqual(A_RIGHT - 1);
        expect(absX + span.width).toBeLessThanOrEqual(B_LEFT + 1);
      }
    }
  });
});

// ── Float image — top-bottom (break) mode ────────────────────────────────────
//
// defaultPageConfig: pageWidth=794, margins=72 all sides
//   contentX = 72, contentRight = 722, contentWidth = 650
//   FLOAT_MARGIN = 8
//
// For a 200×200 image in break mode:
//   floatX = 72 (content left edge, honours attrs.width)
//   float.width = 200 (attrs.width, clamped to contentWidth)
//   exclusion: x=72, right=722 (FULL content width — text can't wrap beside),
//              y=72-8=64, bottom=72+200+8=280
//   skipToY = 280 (first line at y=72 is inside [64,280] → gap to 280)

describe("runPipeline — top-bottom (break) float", () => {
  const longText = "word ".repeat(80).trim();
  const firstLineY = (block: LayoutBlock): number => {
    let y = block.y;
    for (const line of block.lines) {
      if (line.spans.length > 0) return y;
      y += line.lineHeight;
    }
    return y;
  };

  it("contract: anchor and top-bottom object move to the same page near a boundary", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 300,
      pageHeight: 300,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    const img = schema.nodes["image"]!.create({
      src: "",
      width: 100,
      height: 100,
      wrappingMode: "top-bottom",
    });
    const filler = Array.from({ length: 10 }, (_, index) =>
      schema.node("paragraph", null, [schema.text(`filler ${index}`)]),
    );
    const para = schema.node("paragraph", null, [schema.text("leading text "), img]);
    const layout = runPipeline(schema.node("doc", null, [...filler, para]), {
      pageConfig: smallPage,
      fontConfig,
      measurer: createMeasurer(),
    });

    const anchored = layout.anchoredObjects![0]!;
    expect(anchored.wrapMode).toBe("top-bottom");
    expect(anchored.page).toBe(anchored.anchorPage);

    const anchorPage = layout.pages.find((p) => p.pageNumber === anchored.anchorPage)!;
    expect(anchorPage.blocks.some((b) =>
      b.lines.some((line) => line.spans.some((span) => span.kind === "object" && span.node === img)),
    )).toBe(true);
  });

  it("float honours attrs.width and starts at content left", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "top-bottom" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const float = layout.anchoredObjects![0]!;
    const contentX = defaultPageConfig.margins.left; // 72
    // Image keeps its attrs.width — resize handles / ImageMenu W/H actually work.
    expect(float.x).toBeCloseTo(contentX, 1);
    expect(float.width).toBeCloseTo(200, 1);
  });

  it("resize: changing attrs.width changes float.width (regression for forced full-width)", () => {
    // Break mode used to force float.width = contentWidth regardless of
    // attrs.width, which made resize handles and the ImageMenu W/H inputs
    // visually ineffective even though the attrs were updated.
    const { schema, fontConfig } = buildStarterKitContext();
    const small = schema.nodes["image"]!.create({ src: "", width: 150, height: 100, wrappingMode: "top-bottom" });
    const large = schema.nodes["image"]!.create({ src: "", width: 400, height: 100, wrappingMode: "top-bottom" });
    const paraSmall = schema.node("paragraph", null, [small, schema.text(longText)]);
    const paraLarge = schema.node("paragraph", null, [large, schema.text(longText)]);
    const opts = { pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer() };
    const layoutSmall = runPipeline(schema.node("doc", null, [paraSmall]), opts);
    const layoutLarge = runPipeline(schema.node("doc", null, [paraLarge]), opts);
    expect(layoutSmall.anchoredObjects![0]!.width).toBeCloseTo(150, 1);
    expect(layoutLarge.anchoredObjects![0]!.width).toBeCloseTo(400, 1);
  });

  it("no text line overlaps the image zone (text fully above or below)", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "top-bottom" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });

    const float = layout.anchoredObjects![0]!;
    const floatTop    = float.y;
    const floatBottom = float.y + float.height;

    for (const block of layout.pages.flatMap((p) => p.blocks)) {
      let lineY = block.y;
      for (const line of block.lines) {
        if (line.spans.length > 0) {
          const lineBottom = lineY + line.lineHeight;
          const linePage = layout.pages.find((p) => p.blocks.includes(block))!.pageNumber;
          if (linePage !== float.page) {
            lineY += line.lineHeight;
            continue;
          }
          const overlaps = lineY < floatBottom && lineBottom > floatTop;
          expect(overlaps).toBe(false);
        }
        lineY += line.lineHeight;
      }
    }
  });

  it("all words appear in the laid-out lines (no text dropped)", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "top-bottom" });
    const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa";
    const para = schema.node("paragraph", null, [img, schema.text(text)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const rendered = layout.pages
      .flatMap((p) => p.blocks)
      .flatMap((block) => block.lines)
      .flatMap((l) => l.spans.filter((s) => s.kind === "text").map((s) => (s as { kind: "text"; text: string }).text))
      .join(" ")
      .trim();
    // Every word from the source text must be present.
    for (const word of text.split(" ")) {
      expect(rendered).toContain(word);
    }
  });

  it("block height includes the image gap through full-width exclusion", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height: 200, wrappingMode: "top-bottom", margin: ANCHORED_OBJECT_MARGIN });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const blocks = layout.pages.flatMap((p) => p.blocks);
    const textBlock = blocks.find((b) => b.node.type.name === "paragraph")!;
    const float = layout.anchoredObjects![0]!;
    expect(textBlock.height).toBeGreaterThan(200);
    expect(firstLineY(textBlock)).toBeGreaterThanOrEqual(float.y + float.height + 8);
  });

  it("top-bottom full-width exclusion carries the image margin", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "",
      width: 200,
      height: 100,
      wrappingMode: "top-bottom",
      margin: 32,
    });
    const para = schema.node("paragraph", null, [img, schema.text("after image")]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });

    const blocks = layout.pages.flatMap((p) => p.blocks);
    const textBlock = blocks.find((b) => b.node.type.name === "paragraph")!;
    const float = layout.anchoredObjects![0]!;
    expect(firstLineY(textBlock)).toBeCloseTo(float.y + float.height + 32, 3);
  });

  it("exclusion spans full content width (no text constrained to a narrow column)", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    // Use a very wide image to ensure a narrow-column bug would be obvious.
    const img = schema.nodes["image"]!.create({ src: "", width: 400, height: 100, wrappingMode: "top-bottom" });
    const para = schema.node("paragraph", null, [img, schema.text(longText)]);
    const layout = runPipeline(schema.node("doc", null, [para]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    const blocks = layout.pages.flatMap((p) => p.blocks).filter((b) => b.lines.length > 0);
    // All real lines must use normal full-width layout.
    for (const block of blocks) {
      for (const line of block.lines) {
        if (line.spans.length > 0) {
          expect(line.positioned ?? false).toBe(false);
        }
      }
    }
  });
});

// ── Anchored modes — behind / front ──────────────────────────────────────────
//
// behind/front emit a placement with no wrap zone — text flows past the
// image's painted rectangle as if it weren't there (it's painted under or over,
// not beside). Spec: docs/anchored-objects/01-placement-and-wrap-policies.md.

describe("runPipeline — behind / front anchored modes", () => {
  const longText = "word ".repeat(60).trim();

  const buildLayout = (mode: "behind" | "front") => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "", width: 200, height: 200, wrapMode: mode,
    });
    const anchorPara = schema.node("paragraph", null, [img]);
    const text = schema.node("paragraph", null, [schema.text(longText)]);
    return runPipeline(schema.node("doc", null, [anchorPara, text]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
  };

  it("behind: emits a placement with wrapMode='behind'", () => {
    const layout = buildLayout("behind");
    expect(layout.anchoredObjects).toHaveLength(1);
    expect(layout.anchoredObjects![0]!.wrapMode).toBe("behind");
  });

  it("front: emits a placement with wrapMode='front'", () => {
    const layout = buildLayout("front");
    expect(layout.anchoredObjects).toHaveLength(1);
    expect(layout.anchoredObjects![0]!.wrapMode).toBe("front");
  });

  it("behind: emits no wrap zone — following text uses full content width", () => {
    const layout = buildLayout("behind");
    const textBlock = layout.pages[0]!.blocks[1]!;
    for (const line of textBlock.lines) {
      expect(line.positioned ?? false).toBe(false);
    }
  });

  it("front: emits no wrap zone — following text uses full content width", () => {
    const layout = buildLayout("front");
    const textBlock = layout.pages[0]!.blocks[1]!;
    for (const line of textBlock.lines) {
      expect(line.positioned ?? false).toBe(false);
    }
  });
});

describe("runPipeline — a float's wrap distance on each side", () => {
  // The first line under a left float in its own paragraph, the float's bottom
  // 4px above that line, measured from the same blocks laid out without it.
  const firstLineBelowFloat = (margin?: number | WrapDistance) => {
    const { schema, fontConfig } = buildStarterKitContext();
    const body = () => schema.node("paragraph", null, [schema.text("word ".repeat(80).trim())]);
    const bare = runPipeline(schema.node("doc", null, [schema.node("paragraph"), body()]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    }).pages[0]!.blocks;
    const height = bare[1]!.y - bare[0]!.y - 4;
    const img = schema.nodes["image"]!.create({ src: "", width: 200, height, wrapMode: "square", xAlign: "left", ...(margin === undefined ? {} : { margin }) });
    const layout = runPipeline(schema.node("doc", null, [schema.node("paragraph", null, [img]), body()]), {
      pageConfig: defaultPageConfig, fontConfig, measurer: createMeasurer(),
    });
    return layout.pages[0]!.blocks[1]!.lines[0]!;
  };

  it("keeps text beside a float within its distance below, as far out as its distance on that side", () => {
    const line = firstLineBelowFloat({ top: 0, right: 30, bottom: 12, left: 0 });
    expect(line.positioned).toBe(true);
    expect(Math.min(...line.spans.map((span) => span.x))).toBe(200 + 30);
  });

  it("gives a new float Word's default: none above or below, 0.125\" beside", () => {
    const { schema } = buildStarterKitContext();
    expect(schema.nodes["image"]!.create({ src: "" }).attrs["margin"]).toEqual({ top: 0, right: 12, bottom: 0, left: 12 });
    const line = firstLineBelowFloat();
    expect(line.positioned ?? false).toBe(false);
    expect(Math.min(...line.spans.map((span) => span.x))).toBe(0);
  });

  it("lets the line just below a float run full width when Word sets no distance below it", () => {
    for (const margin of [{ top: 0, right: 12, bottom: 0, left: 12 }, { top: 12, right: 12, bottom: 0, left: 12 }]) {
      const line = firstLineBelowFloat(margin);
      expect(line.positioned ?? false).toBe(false);
      expect(Math.min(...line.spans.map((span) => span.x))).toBe(0);
    }
  });
});

describe("runPipeline — anchor-only image paragraphs", () => {
  it("keeps an anchor paragraph's line before the text that follows, as an empty paragraph keeps it", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const img = schema.nodes["image"]!.create({
      src: "",
      width: 160,
      height: 100,
      wrapMode: "square",
      xAlign: "right",
      yOffset: 260,
    });
    const title = schema.node("heading", { level: 2 }, [schema.text("Layout Engine")]);
    const anchor = schema.node("paragraph", null, [img]);
    const body = schema.node("paragraph", null, [schema.text("Scrivr uses a custom layout pipeline.")]);

    const withAnchor = runPipeline(schema.node("doc", null, [title, anchor, body]), {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });
    const withEmpty = runPipeline(schema.node("doc", null, [title, schema.node("paragraph"), body]), {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });

    const anchorBlock = withAnchor.pages.flatMap((page) => page.blocks).find((block) => block.node === anchor)!;
    const bodyWithAnchor = withAnchor.pages.flatMap((page) => page.blocks).find((block) => block.node === body)!;
    const bodyWithEmpty = withEmpty.pages.flatMap((page) => page.blocks).find((block) => block.node === body)!;

    expect(anchorBlock.height).toBeGreaterThan(0);
    expectSamePosition(bodyWithAnchor.y, bodyWithEmpty.y);
  });

  it("square image margin at page bottom does not create an exclusion gap on the next page", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const smallPage = {
      pageWidth: 260,
      pageHeight: 160,
      margins: { top: 20, right: 20, bottom: 20, left: 20 },
    };
    const img = schema.nodes["image"]!.create({
      src: "",
      width: 190,
      height: 60,
      wrapMode: "square",
      xAlign: "center",
      yOffset: 1000,
      margin: 12,
    });
    const filler = schema.node("paragraph", null, [schema.text("one two three four five six seven eight nine ten")]);
    const anchor = schema.node("paragraph", null, [img]);
    const body = schema.node("paragraph", null, [schema.text("body ".repeat(80).trim())]);

    const layout = runPipeline(schema.node("doc", null, [filler, anchor, body]), {
      pageConfig: smallPage,
      fontConfig,
      measurer: createMeasurer(),
    });

    const page2Body = layout.pages[1]!.blocks.find((block) => block.node === body)!;
    expect(page2Body.y).toBe(smallPage.margins.top);
    expect(page2Body.lines[0]!.spans.length).toBeGreaterThan(0);
    for (const line of page2Body.lines.filter((line) => line.spans.length > 0)) {
      expect(line.positioned ?? false).toBe(false);
      expect(Math.min(...line.spans.map((span) => span.x))).toBe(0);
    }
  });
});

// ── Fragment identity fields ───────────────────────────────────────────────────
//
// ── buildFragments — Stage 4 ─────────────────────────────────────────────────

describe("buildFragments — Stage 4", () => {
  const LH = DEFAULT_PARAGRAPH_LINE_HEIGHT;

  const splitPage = {
    pageWidth:  120,
    pageHeight: Math.ceil(10 + 3 * LH + 10), // 74px: 3 lines + 10px margins each side
    margins: { top: 10, right: 10, bottom: 10, left: 10 },
  };

  const fourLineText = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd"; // 4 words → 4 lines
  const sixLineText  = "aaaaaaaaa bbbbbbbbb ccccccccc ddddddddd eeeeeeeee fffffffff"; // 6 lines

  it("layout.fragments is present and non-empty", () => {
    const layout = runPipeline(doc(p("Hello"), p("World")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.fragments).toBeDefined();
    expect(layout.fragments!.length).toBeGreaterThan(0);
  });

  it("layout.fragmentsByPage is present and indexed by page", () => {
    const layout = runPipeline(doc(p("Hello")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.fragmentsByPage).toBeDefined();
    expect(layout.fragmentsByPage![0]).toBeDefined();
  });

  it("unsplit block produces one fragment with fragmentCount=1 and fragmentIndex=0", () => {
    const layout = runPipeline(doc(p("intro")), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const frag = layout.fragments![0]!;
    expect(frag.fragmentIndex).toBe(0);
    expect(frag.fragmentCount).toBe(1);
    expect(frag.sourceNodePos).toBe(layout.pages[0]!.blocks[0]!.nodePos);
  });

  it("unsplit block: LayoutBlock has no fragmentIndex/fragmentCount/sourceNodePos", () => {
    const layout = runPipeline(doc(p("intro")), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const block = layout.pages[0]!.blocks[0]!;
    expect(block.fragmentIndex).toBeUndefined();
    expect(block.fragmentCount).toBeUndefined();
    expect(block.sourceNodePos).toBeUndefined();
  });

  it("two-part split: fragments have fragmentIndex 0 and 1, fragmentCount 2", () => {
    const layout = runPipeline(doc(p("intro"), p(fourLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    // "intro" is fragment 0; split block produces fragments 1 (page 1) and 2 (page 2)
    const splitFrags = layout.fragments!.filter(f => f.fragmentCount === 2);
    expect(splitFrags).toHaveLength(2);
    expect(splitFrags[0]!.fragmentIndex).toBe(0);
    expect(splitFrags[1]!.fragmentIndex).toBe(1);
    expect(splitFrags[0]!.sourceNodePos).toBe(splitFrags[1]!.sourceNodePos);
  });

  it("three-part split: fragmentCount is 3 on all three fragments", () => {
    const layout = runPipeline(doc(p("intro"), p(sixLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const splitFrags = layout.fragments!.filter(f => f.fragmentCount === 3);
    expect(splitFrags).toHaveLength(3);
    expect(splitFrags[0]!.fragmentIndex).toBe(0);
    expect(splitFrags[1]!.fragmentIndex).toBe(1);
    expect(splitFrags[2]!.fragmentIndex).toBe(2);
    expect(splitFrags[0]!.sourceNodePos).toBe(splitFrags[2]!.sourceNodePos);
  });

  it("isFirst / isLast are correct for a three-part split", () => {
    const layout = runPipeline(doc(p("intro"), p(sixLineText)), {
      pageConfig: splitPage,
      measurer: createMeasurer(),
    });
    const [f0, f1, f2] = layout.fragments!.filter(f => f.fragmentCount === 3);
    const isFirst = (f: LayoutFragment) => f.fragmentIndex === 0;
    const isLast  = (f: LayoutFragment) => f.fragmentIndex === f.fragmentCount - 1;

    expect(isFirst(f0!)).toBe(true);
    expect(isLast(f0!)).toBe(false);
    expect(isFirst(f1!)).toBe(false);
    expect(isLast(f1!)).toBe(false);
    expect(isFirst(f2!)).toBe(false);
    expect(isLast(f2!)).toBe(true);
  });

  it("fragmentsByPage groups fragments correctly by page number", () => {
    const layout = runPipeline(doc(p("Page 1"), pageBreak(), p("Page 2")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.fragmentsByPage![0]).toHaveLength(1);
    expect(layout.fragmentsByPage![1]).toHaveLength(1);
    expect(layout.fragmentsByPage![0]![0]!.page).toBe(1);
    expect(layout.fragmentsByPage![1]![0]!.page).toBe(2);
  });

  it("each fragment carries a block reference with correct geometry", () => {
    const layout = runPipeline(doc(p("Hello")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    const frag = layout.fragments![0]!;
    expect(frag.block).toBe(layout.pages[0]!.blocks[0]!);
    expect(frag.x).toBe(frag.block.x);
    expect(frag.y).toBe(frag.block.y);
    expect(frag.width).toBe(frag.block.availableWidth);
    expect(frag.height).toBe(frag.block.height);
    expect(frag.lineCount).toBe(frag.block.lines.length);
    expect(frag.lineStart).toBe(0);
  });

  it("total fragment count equals total block count across all pages", () => {
    const layout = runPipeline(doc(p("A"), p("B"), p("C")), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    const totalBlocks = layout.pages.reduce((s, pg) => s + pg.blocks.length, 0);
    expect(layout.fragments!.length).toBe(totalBlocks);
  });
});

// ── Pipeline stage unit tests ─────────────────────────────────────────────────

describe("buildBlockFlow — Stage 1", () => {
  it("returns one FlowBlock per top-level node", () => {
    const testDoc = doc(p("Hello"), p("World"));
    const measurer = createMeasurer();
    const items = collectLayoutItems(testDoc);
    const cfg = { margins: defaultPageConfig.margins, contentWidth: 650 };
    const { flows, reachedCutoff } = buildBlockFlow(items, 0, cfg, { measurer, fontConfig: defaultFontConfig });
    expect(flows).toHaveLength(2);
    expect(reachedCutoff).toBe(false);
  });

  it("every FlowBlock has height > 0 for non-empty paragraphs", () => {
    const testDoc = doc(p("Line one"), p("Line two"));
    const measurer = createMeasurer();
    const items = collectLayoutItems(testDoc);
    const cfg = { margins: defaultPageConfig.margins, contentWidth: 650 };
    const { flows } = buildBlockFlow(items, 0, cfg, { measurer, fontConfig: defaultFontConfig });
    for (const flow of flows) {
      expect(flow.height).toBeGreaterThan(0);
    }
  });

  it("respects maxBlocks and returns reachedCutoff: true", () => {
    const testDoc = doc(p("A"), p("B"), p("C"), p("D"), p("E"));
    const measurer = createMeasurer();
    const items = collectLayoutItems(testDoc);
    const cfg = { margins: defaultPageConfig.margins, contentWidth: 650 };
    const { flows, reachedCutoff, cutoffIndex } = buildBlockFlow(items, 0, cfg, { measurer, fontConfig: defaultFontConfig }, 3);
    expect(flows).toHaveLength(3);
    expect(reachedCutoff).toBe(true);
    expect(cutoffIndex).toBe(3);
  });

  it("startIndex skips already-processed items", () => {
    const testDoc = doc(p("A"), p("B"), p("C"));
    const measurer = createMeasurer();
    const items = collectLayoutItems(testDoc);
    const cfg = { margins: defaultPageConfig.margins, contentWidth: 650 };
    const { flows } = buildBlockFlow(items, 2, cfg, { measurer, fontConfig: defaultFontConfig });
    expect(flows).toHaveLength(1);
  });

  it("pageBreak item produces a zero-height FlowBlock that starts the next page", () => {
    const testDoc = doc(p("Before"), pageBreak(), p("After"));
    const measurer = createMeasurer();
    const items = collectLayoutItems(testDoc);
    const cfg = { margins: defaultPageConfig.margins, contentWidth: 650 };
    const { flows } = buildBlockFlow(items, 0, cfg, { measurer, fontConfig: defaultFontConfig });
    expect(flows).toHaveLength(3);
    expect(flows[1]!.pageStart).toBe("nextPage");
    expect(flows[1]!.height).toBe(0);
  });
});

describe("paginateFlow — Stage 2", () => {
  // Shared helper: build the per-page metrics lookup the way runPipeline does.
  // With EMPTY_RESOLVED_CHROME, every page produces identical metrics matching
  // the pre-refactor hand-computed formula.
  const makeGeometry = () =>
    createPageGeometry(defaultPageConfig, EMPTY_RESOLVED_CHROME);
  // Pagination emits where flows landed, so they land first, from page 1's top.
  const landed = (flows: FlowBlock[], geometry: PageGeometry): FlowBlock[] => {
    const region = geometry.regionAt(geometry.startOf(1));
    return assignGlobalY(flows, { y: region.top, region, above: OVERFLOW_TOP }, defaultPageConfig, geometry);
  };

  it("single short paragraph fits on page 1", () => {
    const testDoc = doc(p("Hello"));
    const measurer = createMeasurer();
    const { margins } = defaultPageConfig;
    const contentWidth  = defaultPageConfig.pageWidth  - margins.left - margins.right;
    const items = collectLayoutItems(testDoc);
    const cfg = { margins, contentWidth };
    const { flows } = buildBlockFlow(items, 0, cfg, { measurer, fontConfig: defaultFontConfig });
    const initPage = { pageNumber: 1, blocks: [] };
    const geometry = makeGeometry();
    const pr = paginateFlow(landed(flows, geometry), defaultPageConfig, geometry, {
      init: { pages: [], page: initPage, y: geometry.metricsFor(1).contentTop },
    });
    const allPages = [...pr.pages, pr.currentPage];
    expect(allPages).toHaveLength(1);
    expect(allPages[0]!.blocks).toHaveLength(1);
  });

  it("pageBreak FlowBlock forces a new page", () => {
    const testDoc = doc(p("Page 1"), pageBreak(), p("Page 2"));
    const measurer = createMeasurer();
    const { margins } = defaultPageConfig;
    const contentWidth  = defaultPageConfig.pageWidth  - margins.left - margins.right;
    const items = collectLayoutItems(testDoc);
    const cfg = { margins, contentWidth };
    const { flows } = buildBlockFlow(items, 0, cfg, { measurer, fontConfig: defaultFontConfig });
    const initPage = { pageNumber: 1, blocks: [] };
    const geometry = makeGeometry();
    const pr = paginateFlow(landed(flows, geometry), defaultPageConfig, geometry, {
      init: { pages: [], page: initPage, y: geometry.metricsFor(1).contentTop },
    });
    const allPages = [...pr.pages, pr.currentPage];
    expect(allPages).toHaveLength(2);
    expect(allPages[0]!.blocks[0]!.nodePos).toBeLessThan(allPages[1]!.blocks[0]!.nodePos);
  });

  it("earlyTerminated is false when no previousLayout is passed", () => {
    const testDoc = doc(p("Only"));
    const measurer = createMeasurer();
    const { margins } = defaultPageConfig;
    const contentWidth  = defaultPageConfig.pageWidth  - margins.left - margins.right;
    const items = collectLayoutItems(testDoc);
    const { flows } = buildBlockFlow(items, 0, { margins, contentWidth }, { measurer, fontConfig: defaultFontConfig });
    const geometry = makeGeometry();
    const pr = paginateFlow(landed(flows, geometry), defaultPageConfig, geometry, {
      init: { pages: [], page: { pageNumber: 1, blocks: [] }, y: geometry.metricsFor(1).contentTop },
    });
    expect(pr.earlyTerminated).toBe(false);
  });

  // ── Metrics-array contract ─────────────────────────────────────────────────
  //
  // Lock down result.metrics length vs result.pages length on all three
  // delivery paths before PR 5 contributors can silently depend on a specific
  // shape. The contract is: metrics aligns 1:1 with the pages the caller
  // assembles — [...pr.pages, pr.currentPage] on normal completion,
  // pr.pages alone on earlyTerminated, and includes the in-progress page
  // on resumption/partial returns.

  it("metrics contract: normal completion — length == pages.length + 1, pageNumbers match", () => {
    // A doc that paginates cleanly across >1 page (need enough blocks to overflow).
    // 70 one-line paragraphs is enough to spill onto page 2 with the real
    // test measurer.
    const blocks = Array.from({ length: 70 }, (_, i) => p(`Paragraph ${i + 1}`));
    const testDoc = doc(...blocks);
    const measurer = createMeasurer();
    const { margins } = defaultPageConfig;
    const contentWidth = defaultPageConfig.pageWidth - margins.left - margins.right;
    const items = collectLayoutItems(testDoc);
    const { flows } = buildBlockFlow(items, 0, { margins, contentWidth }, { measurer, fontConfig: defaultFontConfig });
    const geometry = makeGeometry();
    const pr = paginateFlow(landed(flows, geometry), defaultPageConfig, geometry, {
      init: { pages: [], page: { pageNumber: 1, blocks: [] }, y: geometry.metricsFor(1).contentTop },
    });
    expect(pr.earlyTerminated).toBe(false);
    expect(pr.pages.length).toBeGreaterThanOrEqual(1);
    expect(pr.metrics).toHaveLength(pr.pages.length + 1);
    // pageNumber alignment: metrics[i] corresponds to pages[i], and the trailing
    // metrics entry is for the currentPage the caller will append.
    for (let i = 0; i < pr.pages.length; i++) {
      expect(pr.metrics[i]!.pageNumber).toBe(pr.pages[i]!.pageNumber);
    }
    expect(pr.metrics[pr.pages.length]!.pageNumber).toBe(pr.currentPage.pageNumber);
  });

  it("metrics contract: end-to-end via runPipeline — DocumentLayout.metrics matches pages", () => {
    // runPipeline consumes paginateFlow's metrics and sets DocumentLayout.metrics.
    // Verify the invariant holds after the post-paginate stages (float, fragments).
    const blocks = Array.from({ length: 70 }, (_, i) => p(`Paragraph ${i + 1}`));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages.length).toBeGreaterThan(1);
    expect(layout.metrics).toHaveLength(layout.pages.length);
    for (let i = 0; i < layout.pages.length; i++) {
      expect(layout.metrics![i]!.pageNumber).toBe(layout.pages[i]!.pageNumber);
    }
  });

  it("metrics contract: resumption partial return — in-progress page included", () => {
    // maxBlocks triggers a partial return (isPartial=true). paginateFlow's
    // metrics must include the currentPage entry because the caller ships
    // [...pr.pages, pr.currentPage] in that path too.
    const blocks = Array.from({ length: 70 }, (_, i) => p(`Paragraph ${i + 1}`));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
      maxBlocks: 10, // stops well before pagination completes
    });
    expect(layout.isPartial).toBe(true);
    expect(layout.metrics).toHaveLength(layout.pages.length);
    for (let i = 0; i < layout.pages.length; i++) {
      expect(layout.metrics![i]!.pageNumber).toBe(layout.pages[i]!.pageNumber);
    }
  });
});

// ── Pageless mode ─────────────────────────────────────────────────────────────

describe("runPipeline — pageless mode", () => {
  it("places all blocks on a single page regardless of document length", () => {
    // Build a doc with enough blocks to overflow a standard page
    const blocks = Array.from({ length: 60 }, (_, i) => p(`Paragraph ${i + 1}`));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: defaultPagelessConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0]!.blocks).toHaveLength(60);
  });

  it("y grows monotonically — blocks are never moved to a new page", () => {
    const blocks = Array.from({ length: 20 }, (_, i) => p(`Line ${i + 1}`));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: defaultPagelessConfig,
      measurer: createMeasurer(),
    });
    const ys = layout.pages[0]!.blocks.map((b) => b.y);
    for (let i = 1; i < ys.length; i++) {
      expect(ys[i]!).toBeGreaterThan(ys[i - 1]!);
    }
  });

  it("ignores pageBreak nodes — no new pages created", () => {
    const layout = runPipeline(doc(p("Before"), pageBreak(), p("After")), {
      pageConfig: defaultPagelessConfig,
      measurer: createMeasurer(),
    });
    expect(layout.pages).toHaveLength(1);
  });

  it("totalContentHeight is greater than zero and grows with content", () => {
    const small = runPipeline(doc(p("A")), {
      pageConfig: defaultPagelessConfig,
      measurer: createMeasurer(),
    });
    const large = runPipeline(doc(...Array.from({ length: 40 }, (_, i) => p(`Para ${i}`))), {
      pageConfig: defaultPagelessConfig,
      measurer: createMeasurer(),
    });
    expect(small.totalContentHeight).toBeGreaterThan(0);
    expect(large.totalContentHeight).toBeGreaterThan(small.totalContentHeight);
  });

  it("totalContentHeight equals y of last block + height + bottom margin", () => {
    const layout = runPipeline(doc(p("Hello"), p("World")), {
      pageConfig: defaultPagelessConfig,
      measurer: createMeasurer(),
    });
    const blocks = layout.pages[0]!.blocks;
    const last = blocks[blocks.length - 1]!;
    const expectedMin = last.y + last.height;
    expect(layout.totalContentHeight).toBeGreaterThan(expectedMin);
    expect(layout.totalContentHeight).toBeLessThanOrEqual(expectedMin + defaultPagelessConfig.margins.bottom + 1);
  });

  it("paged mode totalContentHeight = pageCount * pageHeight", () => {
    // Build a 2-page document
    const blocks = Array.from({ length: 60 }, (_, i) => p(`Para ${i}`));
    const layout = runPipeline(doc(...blocks), {
      pageConfig: defaultPageConfig,
      measurer: createMeasurer(),
    });
    const expected = layout.pages.length * defaultPageConfig.pageHeight;
    expect(layout.totalContentHeight).toBe(expected);
  });

  it("defaultPagelessConfig has pageless: true", () => {
    expect(defaultPagelessConfig.pageless).toBe(true);
    expect(defaultPagelessConfig.pageHeight).toBe(0);
  });
});

// ── pageRectsDigest cache invalidation ────────────────────────────────────────

describe("runPipeline — pageRectsDigest invalidation", () => {
  // Pagination's previousLayout reuse is gated on a digest of the merged
  // anchored-object placements. When placements change between runs, the
  // digest mismatches and pagination is computed fresh against the new wrap
  // zones. A run with previousLayout therefore must match a fresh run.

  it("changed image width drops the pagination cache (cached run matches fresh)", () => {
    const { schema, fontConfig } = buildStarterKitContext();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, fontConfig, measurer };

    const wrapped = "word ".repeat(60).trim();
    const tail = schema.node("paragraph", null, [schema.text("tail")]);
    const makeDoc = (imgWidth: number, imgHeight: number) => {
      const img = schema.nodes["image"]!.create({
        src: "",
        width: imgWidth,
        height: imgHeight,
        wrappingMode: "square-left",
      });
      return schema.node("doc", null, [
        schema.node("paragraph", null, [img, schema.text("anchor")]),
        schema.node("paragraph", null, [schema.text(wrapped)]),
        tail,
      ]);
    };

    const layout1 = runPipeline(makeDoc(120, 80), opts);
    const docB = makeDoc(260, 240);
    const cached = runPipeline(docB, { ...opts, previousLayout: layout1 });
    const fresh = runPipeline(docB, {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });

    const cachedTail = cached.pages.flatMap((p) => p.blocks).find((b) => b.node === tail)!;
    const freshTail = fresh.pages.flatMap((p) => p.blocks).find((b) => b.node === tail)!;
    const cachedFloat = cached.anchoredObjects![0]!;
    const freshFloat = fresh.anchoredObjects![0]!;

    expect(cachedTail.y).toBe(freshTail.y);
    expect(cachedFloat.x).toBe(freshFloat.x);
    expect(cachedFloat.width).toBe(freshFloat.width);
    expect(cachedFloat.height).toBe(freshFloat.height);
  });

  it("identical placements between runs allow previousLayout reuse without divergence", () => {
    // Sanity-check the other direction: when placements digest matches,
    // previousLayout is reused — the cached run must still match the fresh
    // run (correctness over reuse).
    const { schema, fontConfig } = buildStarterKitContext();
    const measurer = createMeasurer();
    const opts = { pageConfig: defaultPageConfig, fontConfig, measurer };

    const para = schema.node("paragraph", null, [schema.text("hello")]);
    const same = schema.node("doc", null, [para, schema.node("paragraph", null, [schema.text("world")])]);

    const layout1 = runPipeline(same, opts);
    const cached = runPipeline(same, { ...opts, previousLayout: layout1 });
    const fresh = runPipeline(same, {
      pageConfig: defaultPageConfig,
      fontConfig,
      measurer: createMeasurer(),
    });

    const cachedFirst = cached.pages[0]!.blocks[0]!;
    const freshFirst = fresh.pages[0]!.blocks[0]!;
    expect(cachedFirst.y).toBe(freshFirst.y);
    expect(cached.pages.length).toBe(fresh.pages.length);
  });
});

// Minimal placement factory for clamp tests — only the fields the clamp
// touches need to be real; the rest can be plausible filler.
function makePlacement(
  overrides: Partial<AnchoredObjectPlacement> & { page: number },
): AnchoredObjectPlacement {
  return {
    docPos: 0,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    wrapMode: "square",
    zIndex: 0,
    // `node` is referenced by downstream paint code, not the clamp itself.
    // Using a non-node value here would fail type-check; the test only ever
    // calls clampPlacementsToPages, which doesn't dereference `node`.
    node: undefined as never,
    anchorGlobalY: 0,
    anchorPage: 1,
    globalY: 0,
    ...overrides,
  };
}

describe("clampPlacementsToPages — phantom-page guard", () => {
  it("clamps placements whose page exceeds the actual page count", () => {
    const placements = [
      makePlacement({ page: 1 }),
      makePlacement({ page: 3 }), // phantom — only 2 real pages
      makePlacement({ page: 5 }), // far phantom
    ];

    const result = clampPlacementsToPages(placements, 2);

    expect(result.map((p) => p.page)).toEqual([1, 2, 2]);
  });

  it("preserves placement.y when clamping (graceful degradation, not relocation)", () => {
    // The clamp is defensive — visual position is not re-projected onto the
    // new page. Asserting `y` is unchanged guards the contract that downstream
    // PDF/hit-test consumers see the same Y they would have seen on the
    // phantom page; the only difference is they now have a valid page index.
    const placements = [makePlacement({ page: 4, y: 999 })];
    const result = clampPlacementsToPages(placements, 2);
    expect(result[0]!.page).toBe(2);
    expect(result[0]!.y).toBe(999);
  });

  it("returns the input reference unchanged when no clamping is needed", () => {
    // Common case allocation-free — every layout pass calls this guard, so
    // the no-op path must not produce a fresh array.
    const placements = [
      makePlacement({ page: 1 }),
      makePlacement({ page: 2 }),
    ];
    const result = clampPlacementsToPages(placements, 2);
    expect(result).toBe(placements);
  });

  it("handles the empty-input case", () => {
    expect(clampPlacementsToPages([], 5)).toEqual([]);
  });

  it("returns the input unchanged when pageCount is 0", () => {
    // Defensive: an empty layout with placements queued (e.g. mid-construction)
    // shouldn't try to clamp to 0 — that would collapse every placement to
    // page 0, which doesn't exist either. Leave them alone; upstream callers
    // build layouts with at least one page before consulting placements.
    const placements = [makePlacement({ page: 3 })];
    const result = clampPlacementsToPages(placements, 0);
    expect(result).toBe(placements);
  });
});

describe("streamed pagination snapshots", () => {
  it("can replay a cursor without mutating the earlier result", () => {
    const d = doc(...Array.from({ length: 100 }, (_, i) => p(`Block ${i}`)));
    const options = { pageConfig: defaultPageConfig, measurer: createMeasurer(), maxBlocks: 40 };
    const first = runPipeline(d, options);
    const snapshot = JSON.stringify(first);
    const second = runPipeline(d, { ...options, resumption: first.resumption! });
    const replay = runPipeline(d, { ...options, resumption: first.resumption! });

    expect(JSON.stringify(first)).toBe(snapshot);
    expect(second.pages).toEqual(replay.pages);
    expect(second.pages.flatMap((page) => page.blocks)).toHaveLength(80);
    // Unchanged completed pages can be shared; only the growing buffers need copies.
    expect(second.pages[0]).toBe(first.pages[0]);
  });

  it("preserves the cursor after pagination throws so the chunk can be retried", () => {
    const d = doc(...Array.from({ length: 100 }, (_, i) => p(`Block ${i}`)));
    const options = { pageConfig: defaultPageConfig, measurer: createMeasurer(), maxBlocks: 40 };
    const first = runPipeline(d, options);
    const snapshot = JSON.stringify(first);
    expect(() => runPipeline(d, {
      ...options,
      resumption: first.resumption!,
      pageChromeContributions: [{
        name: "failing",
        measure: () => ({
          topForPage: (page) => {
            if (page > first.pages.length) throw new Error("measurement failed");
            return 0;
          },
          bottomForPage: () => 0,
          stable: true,
        }),
        render: () => {},
      }],
    })).toThrow("measurement failed");
    expect(JSON.stringify(first)).toBe(snapshot);
    const retry = runPipeline(d, { ...options, resumption: first.resumption! });
    expect(retry.pages.flatMap((page) => page.blocks)).toHaveLength(80);
  });

  it.each([1, 7, 40])("matches a full layout when resumed in %i-block chunks", (maxBlocks) => {
    const d = doc(...Array.from({ length: 100 }, (_, i) =>
      i === 49 ? pageBreak() : p(`Paragraph ${i}`),
    ));
    const options = { pageConfig: defaultPageConfig, measurer: createMeasurer(), maxBlocks };
    let layout = runPipeline(d, options);
    for (let chunk = 0; layout.isPartial && chunk < 100; chunk++) {
      layout = runPipeline(d, { ...options, resumption: layout.resumption!, previousLayout: layout });
    }
    const fresh = runPipeline(d, { pageConfig: options.pageConfig, measurer: options.measurer });
    expect(layout.isPartial).toBeUndefined();
    expect(layout.pages).toEqual(fresh.pages);
    expect(layout.metrics).toEqual(fresh.metrics);
  });

  it("replays the consumed prefix when geometry changes, preserving the chunk budget", () => {
    const d = doc(p("first"), pageBreak(), ...Array.from({ length: 99 }, (_, i) => p(`Block ${i}`)));
    const options = { pageConfig: defaultPageConfig, measurer: createMeasurer(), maxBlocks: 40 };
    const first = runPipeline(d, options);
    const changed = {
      ...options,
      pageChromeContributions: [{
        name: "header",
        measure: () => ({ topForPage: () => 100, bottomForPage: () => 0, stable: true }),
        render: () => {},
      }],
    };
    const second = runPipeline(d, { ...changed, resumption: first.resumption!, previousLayout: first });
    const fresh = runPipeline(d, { ...changed, maxBlocks: 80 });
    expect(second.resumption?.nextItemIndex).toBe(81); // page break is not a block
    expect(second.pages).toEqual(fresh.pages);
    expect(second.metrics).toEqual(fresh.metrics);
  });
});

/**
 * A layout's `version` is the one key paint and hit-testing share: tiles skip
 * repainting when it is unchanged, and the charmap stamps itself with it. A
 * chunk adds to a page that may be painted, if only blank, so each has its own.
 */
describe("the version a streamed chunk publishes", () => {
  const streamed = (maxBlocks = 40) => {
    const d = doc(p("first"), pageBreak(), ...Array.from({ length: 99 }, (_, i) => p(`Block ${i}`)));
    const options = { pageConfig: defaultPageConfig, measurer: createMeasurer(), maxBlocks };
    return { d, options, first: runPipeline(d, options) };
  };

  const tallHeader = (top: number) => [{
    name: "header",
    measure: () => ({ topForPage: () => top, bottomForPage: () => 0, stable: true }),
    render: () => {},
  }];

  it.each([["holds blocks", 40], ["is still blank", 1]])("advances when the page it goes on %s", (_name, maxBlocks) => {
    const { d, options, first } = streamed(maxBlocks);

    const next = runPipeline(d, { ...options, resumption: first.resumption! });

    expect(next.version).toBeGreaterThan(first.version);
  });

  it("advances it when the prefix was re-paginated", () => {
    // Pages 1..n were painted under the old geometry and are about to move.
    // Republishing the same version leaves those tiles unrepainted while the
    // charmap follows the new layout — caret and clicks land on stale pixels.
    const { d, options, first } = streamed();

    const replayed = runPipeline(d, {
      ...options,
      resumption: first.resumption!,
      previousLayout: first,
      pageChromeContributions: tallHeader(100),
    });

    expect(replayed.pages[0]!.blocks[0]!.y).not.toBe(first.pages[0]!.blocks[0]!.y);
    expect(replayed.version).toBeGreaterThan(first.version);
  });
});

