import { describe, it, expect } from "vitest";
import { resolveSlot, resolveSlotKey, slotKeyFor } from "../resolveSlot";
import type { HeaderFooterPolicy, HeaderFooterDefinition } from "../types";

const makeDef = (text = "test"): HeaderFooterDefinition => ({
  content: {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  },
});

const basePolicy: HeaderFooterPolicy = {
  enabled: true,
  differentFirstPage: false,
  differentOddEven: false,
  defaultHeader: makeDef("default-header"),
  defaultFooter: makeDef("default-footer"),
};

describe("resolveSlot", () => {
  it("returns null for null policy", () => {
    expect(resolveSlot(null, { pageNumber: 1 }, "header")).toBeNull();
  });

  it("returns null when disabled", () => {
    expect(resolveSlot({ ...basePolicy, enabled: false }, { pageNumber: 1 }, "header")).toBeNull();
  });

  it("returns default header for any page when differentFirstPage is false", () => {
    expect(resolveSlot(basePolicy, { pageNumber: 1 }, "header")).toBe(basePolicy.defaultHeader);
    expect(resolveSlot(basePolicy, { pageNumber: 5 }, "header")).toBe(basePolicy.defaultHeader);
  });

  it("returns default footer for any page when differentFirstPage is false", () => {
    expect(resolveSlot(basePolicy, { pageNumber: 1 }, "footer")).toBe(basePolicy.defaultFooter);
    expect(resolveSlot(basePolicy, { pageNumber: 3 }, "footer")).toBe(basePolicy.defaultFooter);
  });

  it("returns first-page header for page 1 when differentFirstPage is true", () => {
    const policy: HeaderFooterPolicy = {
      ...basePolicy,
      differentFirstPage: true,
      firstPageHeader: makeDef("first-header"),
    };
    expect(resolveSlot(policy, { pageNumber: 1 }, "header")).toBe(policy.firstPageHeader);
  });

  it("returns default header for page 2+ when differentFirstPage is true", () => {
    const policy: HeaderFooterPolicy = {
      ...basePolicy,
      differentFirstPage: true,
      firstPageHeader: makeDef("first-header"),
    };
    expect(resolveSlot(policy, { pageNumber: 2 }, "header")).toBe(policy.defaultHeader);
    expect(resolveSlot(policy, { pageNumber: 10 }, "header")).toBe(policy.defaultHeader);
  });

  it("returns null when first-page slot is undefined and differentFirstPage is true", () => {
    const policy: HeaderFooterPolicy = {
      ...basePolicy,
      differentFirstPage: true,
      // firstPageHeader intentionally omitted
    };
    expect(resolveSlot(policy, { pageNumber: 1 }, "header")).toBeNull();
  });

  it("returns null when default slot is undefined", () => {
    const policy: HeaderFooterPolicy = {
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      // no defaultHeader
    };
    expect(resolveSlot(policy, { pageNumber: 1 }, "header")).toBeNull();
  });

  it("returns first-page footer for page 1 when differentFirstPage is true", () => {
    const policy: HeaderFooterPolicy = {
      ...basePolicy,
      differentFirstPage: true,
      firstPageFooter: makeDef("first-footer"),
    };
    expect(resolveSlot(policy, { pageNumber: 1 }, "footer")).toBe(policy.firstPageFooter);
  });

  it("routes even pages to their distinct header and footer slots", () => {
    const policy: HeaderFooterPolicy = {
      ...basePolicy,
      differentOddEven: true,
      evenPageHeader: makeDef("even-header"),
      evenPageFooter: makeDef("even-footer"),
    };
    expect(resolveSlotKey(policy, { pageNumber: 2 }, "header")).toBe("evenPageHeader");
    expect(resolveSlotKey(policy, { pageNumber: 2 }, "footer")).toBe("evenPageFooter");
    expect(resolveSlotKey(policy, { pageNumber: 3 }, "header")).toBe("defaultHeader");
  });

  it("tells odd from even by the number a page shows, and the first page by where it sits", () => {
    const policy: HeaderFooterPolicy = {
      ...basePolicy,
      differentFirstPage: true,
      differentOddEven: true,
      firstPageHeader: makeDef("first-header"),
      evenPageHeader: makeDef("even-header"),
    };
    // Numbered from 0: the first sheet shows 0, the second 1, the third 2.
    expect(resolveSlotKey(policy, { pageNumber: 1, shownPageNumber: 0 }, "header")).toBe("firstPageHeader");
    expect(resolveSlotKey(policy, { pageNumber: 2, shownPageNumber: 1 }, "header")).toBe("defaultHeader");
    expect(resolveSlotKey(policy, { pageNumber: 3, shownPageNumber: 2 }, "header")).toBe("evenPageHeader");
  });

  it("names the slot a page takes for editing by the same rule it paints by, filled or not", () => {
    const policy: HeaderFooterPolicy = { ...basePolicy, differentOddEven: true };
    // Numbered from 2: the first sheet shows 2, an even page with no even header yet.
    expect(resolveSlotKey(policy, { pageNumber: 1, shownPageNumber: 2 }, "header")).toBeNull();
    expect(slotKeyFor(policy, { pageNumber: 1, shownPageNumber: 2 }, "header")).toBe("evenPageHeader");
    expect(slotKeyFor(policy, { pageNumber: 2, shownPageNumber: 3 }, "footer")).toBe("defaultFooter");
  });
});
