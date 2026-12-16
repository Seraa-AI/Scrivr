/**
 * Where a band and the body sit on a page, through the extension's own chrome
 * contribution and the real pipeline. Measurement is stubbed so a line is a
 * height this file chose.
 */

import { describe, it, expect } from "vitest";
import {
  ExtensionManager,
  ServerEditor,
  StarterKit,
  runPipeline,
  type TextMeasurerLike,
} from "@scrivr/core";
import type { Node } from "@scrivr/core/pm";
import { HeaderFooter } from "../HeaderFooter";
import { bandContentOf, bandContentOnPage, isResolvedHeaderFooter } from "../resolveChrome";
import type { HeaderFooterDefinition, HeaderFooterPolicy } from "../types";

const measurer: TextMeasurerLike = {
  measureWidth: (text) => text.length * 6,
  measureRun: (text) => ({ totalWidth: text.length * 6, charPositions: [...text].map((_, i) => i * 6) }),
  getFontMetrics: () => ({ ascent: 8, descent: 2, lineHeight: 12, xHeight: 5 }),
  invalidate: () => {},
};

const LETTER = { pageWidth: 816, pageHeight: 1056, margins: { top: 96, right: 96, bottom: 96, left: 96 } };
const pageConfig = { ...LETTER, pageless: false };
const pageChromeContributions = new ExtensionManager([StarterKit, HeaderFooter]).getPageChromeContributions();
const { schema } = new ServerEditor({ extensions: [StarterKit, HeaderFooter] }).getState();

const band = (text: string): HeaderFooterDefinition => ({ content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] } });

function docWith(attrs: Record<string, unknown>, paragraphs = 1): Node {
  return schema.nodeFromJSON({
    type: "doc",
    attrs,
    content: Array.from({ length: paragraphs }, () => ({ type: "paragraph", content: [{ type: "text", text: "body" }] })),
  });
}

const layOut = (doc: Node) => runPipeline(doc, { pageConfig, measurer, pageChromeContributions });

describe("a page without a header or footer", () => {
  it("keeps its margins, as in Word, with the extension loaded", () => {
    const layout = layOut(docWith({}));
    expect(layout.metrics![0]).toMatchObject({ contentTop: 96, contentBottom: 1056 - 96 });
    expect(bandContentOnPage(layout, 1, "header")).toBeNull();
    expect(bandContentOnPage(layout, 1, "footer")).toBeNull();
  });
});

describe("a header or footer that sets no distance from the edge", () => {
  const empty: HeaderFooterDefinition = { content: { type: "doc", content: [{ type: "paragraph" }] } };
  const policy: HeaderFooterPolicy = { enabled: true, differentFirstPage: false, differentOddEven: false, defaultHeader: empty, defaultFooter: empty };

  it("sits 0.5\" from the edge, as Word's, so opening an empty one moves nothing", () => {
    const layout = layOut(docWith({ headerFooter: policy }));
    expect(layout.metrics![0]).toMatchObject({ headerTop: 48, contentTop: 96, contentBottom: 1056 - 96 });
  });
});

describe("where a page's band content sits", () => {
  const policy: HeaderFooterPolicy = {
    enabled: true,
    differentFirstPage: false,
    differentOddEven: true,
    defaultHeader: band("odd"),
    evenPageHeader: band("even"),
  };

  it("is the slot the page shows the number of, placed as it is painted", () => {
    // Numbered from 0, page 1 shows 0: an even page.
    const layout = layOut(docWith({ headerFooter: policy, pageSettings: { ...LETTER, pageNumberStart: 0 } }));
    const payload = layout.chromePayloads?.["headerFooter"];
    if (!isResolvedHeaderFooter(payload)) throw new Error("wrong payload");
    expect(bandContentOnPage(layout, 1, "header")).toEqual(bandContentOf(layout.metrics![0]!, payload.slots.evenPageHeader!, "header"));
  });

  it("is null for a band the page does not have", () => {
    const layout = layOut(docWith({ headerFooter: policy }));
    expect(bandContentOnPage(layout, 1, "footer")).toBeNull();
    expect(bandContentOnPage(layout, 2, "header")).toBeNull();
  });
});
