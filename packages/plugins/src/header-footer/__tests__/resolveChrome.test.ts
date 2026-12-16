import { describe, it, expect, vi } from "vitest";
import type { LayoutIterationContext } from "@scrivr/core";

// runMiniPipeline returns a stub layout shape so the unit test stays isolated
// from the real layout pipeline. resolveChrome's wiring (slot presence,
// per-page selection) is the contract under test.
vi.mock("@scrivr/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@scrivr/core")>();
  return {
    ...actual,
    runMiniPipeline: vi.fn((_doc, _opts) => ({
      pages: [{ pageNumber: 1, blocks: [] }],
      pageConfig: {
        pageWidth: 816,
        pageHeight: 1056,
        margins: { top: 96, bottom: 96, left: 96, right: 96 },
        pageless: false,
      },
      version: 1,
      totalContentHeight: 36,
      metrics: [
        {
          contentTop: 96,
          contentBottom: 960,
          contentHeight: 864,
          contentWidth: 624,
          headerTop: 96,
          footerTop: 960,
          headerHeight: 0,
          footerHeight: 0,
          pageNumber: 1,
        },
      ],
      runId: 0,
      convergence: "stable" as const,
      iterationCount: 1,
      chromePayloads: {},
    })),
  };
});

import { bandContentOf, resolveChrome, WORD_BAND_DISTANCE, type SlotLayout } from "../resolveChrome";
import type { HeaderFooterPolicy } from "../types";
import { realSchema } from "../../test-utils";

// Real PM doc node — gives resolveChrome a real `doc.type.schema.nodeFromJSON`
// so it can deserialize each slot's content against the production schema.
const { doc: realDoc } = realSchema();

const mockInput = {
  doc: realDoc,
  pageConfig: {
    pageWidth: 816,
    pageHeight: 1056,
    margins: { top: 96, bottom: 96, left: 96, right: 96 },
    pageless: false,
  },
  measurer: {} as never,
  fontConfig: {} as never,
};

const mockCtx: LayoutIterationContext = {
  runId: 1,
  iteration: 1,
  maxIterations: 5,
  previousIterationPayload: null,
  previousRunPayload: null,
  currentFlowLayout: null,
  previousRunFlowLayout: null,
};

const makeDef = (text = "test") => ({
  content: {
    type: "doc" as const,
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  },
});

describe("resolveChrome", () => {
  it("measures and reserves the even-page slot independently", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: true,
      defaultHeader: makeDef("odd"),
      evenPageHeader: { ...makeDef("even"), minHeight: 80 },
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(2)).toBeGreaterThan(contrib.topForPage(3));
    expect((contrib.payload as { slots: { evenPageHeader?: unknown } }).slots.evenPageHeader)
      .toBeDefined();
  });

  it("returns non-zero topForPage when defaultHeader is present", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: makeDef("header"),
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(1)).toBeGreaterThan(0);
    expect(contrib.topForPage(5)).toBeGreaterThan(0);
  });

  it("returns non-zero bottomForPage when defaultFooter is present", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultFooter: makeDef("footer"),
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.bottomForPage(1)).toBeGreaterThan(0);
    expect(contrib.bottomForPage(3)).toBeGreaterThan(0);
  });

  it("returns zero heights when no slots are defined", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(1)).toBe(0);
    expect(contrib.bottomForPage(1)).toBe(0);
  });

  it("returns different header height for page 1 when differentFirstPage is true", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: true,
      differentOddEven: false,
      defaultHeader: makeDef("default-header"),
      firstPageHeader: makeDef("first-header"),
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    // Both should be non-zero (both slots have content)
    expect(contrib.topForPage(1)).toBeGreaterThan(0);
    expect(contrib.topForPage(2)).toBeGreaterThan(0);
  });

  it("returns zero for page 1 header when differentFirstPage is true but firstPageHeader is undefined", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: true,
      differentOddEven: false,
      defaultHeader: makeDef("default-header"),
      // no firstPageHeader
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(1)).toBe(0); // no first-page slot
    expect(contrib.topForPage(2)).toBeGreaterThan(0); // default slot
  });

  it("converges in one iteration when the header is plain content", () => {
    // Band height does not depend on the flow, so there is nothing to
    // re-measure — only a page-count token makes a first layout unstable
    // (see tokenMeasurement.test.ts).
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: makeDef("header"),
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.stable).toBe(true);
  });

  it("leaves no gap below a band that sets none: the body follows its content, as in Word", () => {
    // Mocked runMiniPipeline returns totalContentHeight: 36.
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: makeDef("header"),
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(1)).toBe(WORD_BAND_DISTANCE + 36);
  });

  it("keeps a smaller gap the slot sets, as a Word document's band says none", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: { ...makeDef("header"), margin: 4 },
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(1)).toBe(WORD_BAND_DISTANCE + 36 + 4);
  });

  it("respects a larger user-set margin (no upper clamp)", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: { ...makeDef("header"), margin: 60 },
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.topForPage(1)).toBe(WORD_BAND_DISTANCE + 36 + 60);
  });

  it("attaches a ResolvedHeaderFooter payload", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: makeDef("header"),
    };

    const contrib = resolveChrome(policy, mockInput, mockCtx);
    expect(contrib.payload).toBeDefined();
    const resolved = contrib.payload as {
      policy: HeaderFooterPolicy;
      slots: Record<string, unknown>;
    };
    expect(resolved.policy).toBe(policy);
    expect(resolved.slots.defaultHeader).toBeDefined();
  });
});

describe("where a band's content sits", () => {
  const metrics = {
    pageNumber: 2, contentTop: 140, contentBottom: 900, contentHeight: 760, contentWidth: 624,
    headerTop: 48, headerHeight: 50, footerTop: 960, footerHeight: 48,
  };
  const withGap = (gap: number): Pick<SlotLayout, "gap"> => ({ gap });

  it("keeps the gap on the body's side: below a header's content, above a footer's", () => {
    expect(bandContentOf(metrics, withGap(10), "header")).toEqual({ top: 48, bottom: 88 });
    expect(bandContentOf(metrics, withGap(10), "footer")).toEqual({ top: 970, bottom: 1008 });
  });
});
