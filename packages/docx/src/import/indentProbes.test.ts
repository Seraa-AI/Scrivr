/**
 * Imported paragraphs are indented as Word indents them. The probe documents
 * and the indents Word resolved for each paragraph are in `indentProbes/`:
 * every paragraph's left, first-line and right indent is compared with Word's.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import {
  defaultTabStop,
  itemIndent,
  resolveListNumbering,
  ServerEditor,
  textblockIndent,
  WORD_DEFAULT_TAB_STOP,
  type ItemIndent,
  type TextblockIndent,
} from "@scrivr/core";
import type { DocxIndent, DocxListItem } from "../index";
import type { Node as PmNode } from "@scrivr/core/pm";
import { editorWith, fidelityExtensions, importBytes } from "../__tests__/fidelity/fixtures";
import { layOut, pinnedFaceMeasurer } from "../__tests__/fidelity/layoutLog";
import { exportDocxBytes } from "../export/export";

const PROBES = join(dirname(fileURLToPath(import.meta.url)), "indentProbes");
const PX_PER_PT = 4 / 3;

/** Word's resolved indents for each paragraph, in px, keyed by its case label. */
function wordIndents(file: string): Map<string, TextblockIndent> {
  const indents = new Map<string, TextblockIndent>();
  for (const line of readFileSync(join(PROBES, file), "utf8").split("\n")) {
    const match = /^(\S+) .*left=(\S+) first=(\S+) right=(\S+)/.exec(line);
    if (!match?.[1]) continue;
    const [left, firstLine, right] = [match[2], match[3], match[4]].map((pt) => Number(pt) * PX_PER_PT);
    indents.set(match[1], { left: left ?? NaN, firstLine: firstLine ?? NaN, right: right ?? NaN });
  }
  return indents;
}

/** Each paragraph's indents as Scrivr lays it out: a list item's text and hang are its own where it sets them, else its level's. */
function scrivrIndents(doc: PmNode): Map<string, TextblockIndent> {
  const numbering = resolveListNumbering(doc);
  const indents = new Map<string, TextblockIndent>();
  doc.descendants((node, pos, parent, index) => {
    if (node.type.name !== "paragraph") return true;
    const label = node.textContent.split(" ")[0] ?? "";
    const own = textblockIndent(node);
    const level = parent?.type.name === "listItem" && index === 0 ? numbering.get(pos - 1)?.indent : undefined;
    if (!parent || !level) {
      indents.set(label, own);
      return false;
    }
    const item = itemIndent(parent);
    indents.set(label, { left: item.left ?? level.left, firstLine: -(item.hanging ?? level.hanging), right: own.right });
    return false;
  });
  return indents;
}

/** How many paragraphs each probe's Word output holds: a probe that reads back almost nothing fails. */
const PROBE_PARAGRAPHS: Record<string, number> = { probe1: 23, probe2: 6, probe9: 3 };

describe.each(["probe1", "probe2", "probe9"])("%s.docx", (probe) => {
  it("indents every paragraph as Word resolves its style, numbering and own indent", async () => {
    const { doc } = await importBytes(new Uint8Array(readFileSync(join(PROBES, `${probe}.docx`))));
    const word = wordIndents(`${probe}.word.txt`);
    const scrivr = scrivrIndents(doc);
    expect(word.size).toBe(PROBE_PARAGRAPHS[probe]);
    for (const [label, wanted] of word) {
      const actual = scrivr.get(label);
      expect({ label, left: actual?.left, firstLine: actual?.firstLine, right: actual?.right }).toEqual({
        label,
        left: expect.closeTo(wanted.left, 2),
        firstLine: expect.closeTo(wanted.firstLine, 2),
        right: expect.closeTo(wanted.right, 2),
      });
    }
  });
});

describe.each(["probe1", "probe2"])("%s.docx, exported and imported again", (probe) => {
  it("indents every paragraph as it did", async () => {
    const { doc: imported } = await importBytes(new Uint8Array(readFileSync(join(PROBES, `${probe}.docx`))));
    const { doc } = await importBytes(await exportDocxBytes(editorWith(imported)));
    const round = (indents: Map<string, TextblockIndent>) =>
      Object.fromEntries([...indents].map(([label, { left, firstLine, right }]) => [label, [left, firstLine, right].map((px) => Math.round(px * 15))]));
    expect(round(scrivrIndents(doc))).toEqual(round(scrivrIndents(imported)));
  });
});

describe("indents, written to Word", () => {
  type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };
  const p = (text: string, attrs: Record<string, unknown> = {}): Json => ({ type: "paragraph", attrs, content: [{ type: "text", text }] });
  const li = (attrs: Record<string, unknown>, ...content: Json[]): Json => ({ type: "listItem", attrs, content });
  /** Each `w:p`'s `w:ind`, keyed by its text. */
  const written = async (...content: Json[]) => {
    const editor = new ServerEditor({ extensions: fidelityExtensions(), content: { type: "doc", content } });
    const xml = strFromU8(unzipSync(await exportDocxBytes(editor))["word/document.xml"] ?? new Uint8Array());
    const inds = new Map<string, string>();
    for (const [, body = ""] of xml.matchAll(/<w:p>(.*?)<\/w:p>/g)) {
      const text = /<w:t[^>]*>([^<]*)<\/w:t>/.exec(body)?.[1] ?? "";
      inds.set(text, /<w:ind [^>]*\/>/.exec(body)?.[0] ?? "");
    }
    return inds;
  };

  it("writes a paragraph's left, right and hanging indents in twips", async () => {
    const inds = await written(p("x", { indentLeft: 2138 / 15, indentRight: 48, textIndent: -357 / 15 }));
    expect(inds.get("x")).toBe('<w:ind w:hanging="357" w:left="2138" w:right="720"/>');
  });

  it("writes a positive first-line indent as one, and a saved step indent as its length", async () => {
    const inds = await written(p("first", { indentLeft: 240, textIndent: 48 }), p("steps", { indent: 2 }));
    expect([inds.get("first"), inds.get("steps")]).toEqual(['<w:ind w:firstLine="720" w:left="3600"/>', '<w:ind w:left="720"/>']);
  });

  it("writes an item's own indent on its numbered paragraph, leaving the rest to its level", async () => {
    const inds = await written({ type: "orderedList", content: [li({ ownIndent: { left: 2138 / 15 } }, p("own")), li({}, p("level"))] });
    expect([inds.get("own"), inds.get("level")]).toEqual(['<w:ind w:left="2138"/>', ""]);
  });

  it("measures a paragraph inside an item from the item's text, once, however deep", async () => {
    const inds = await written({
      type: "bulletList",
      content: [li({}, p("a"), p("a-more", { indentLeft: 24 }), { type: "bulletList", content: [li({}, p("b"), p("b-more"))] })],
    });
    expect([inds.get("a-more"), inds.get("b-more")]).toEqual(['<w:ind w:left="1080"/>', '<w:ind w:left="1440"/>']);
  });
});

describe("a document's default tab stop", () => {
  it("is read from settings.xml (probe5: 500 twips), and Word's own when it sets none (probe4)", async () => {
    const own = await importBytes(new Uint8Array(readFileSync(join(PROBES, "probe5.docx"))));
    const none = await importBytes(new Uint8Array(readFileSync(join(PROBES, "probe4.docx"))));
    expect([own.doc.attrs["defaultTabStop"], none.doc.attrs["defaultTabStop"]]).toEqual([500 / 15, null]);
    expect([defaultTabStop(own.doc), defaultTabStop(none.doc)]).toEqual([500 / 15, WORD_DEFAULT_TAB_STOP]);
  });

  it("is written back to settings.xml", async () => {
    const editor = new ServerEditor({ extensions: fidelityExtensions(), content: { type: "doc", attrs: { defaultTabStop: 500 / 15 }, content: [{ type: "paragraph" }] } });
    const settings = strFromU8(unzipSync(await exportDocxBytes(editor))["word/settings.xml"] ?? new Uint8Array());
    expect(settings).toContain('<w:defaultTabStop w:val="500"/>');
  });
});

describe("a numbered paragraph's first line, written to Word", () => {
  type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };
  const ind = async (item: Record<string, unknown>, lead: Record<string, unknown> = {}) => {
    const content: Json[] = [{ type: "orderedList", content: [{ type: "listItem", attrs: item, content: [{ type: "paragraph", attrs: lead, content: [{ type: "text", text: "x" }] }] }] }];
    const editor = new ServerEditor({ extensions: fidelityExtensions(), content: { type: "doc", content } });
    const xml = strFromU8(unzipSync(await exportDocxBytes(editor))["word/document.xml"] ?? new Uint8Array());
    return /<w:ind [^>]*\/>/.exec(xml)?.[0] ?? "";
  };

  it("writes a number set in past its text as a first-line indent", async () => {
    expect(await ind({ ownIndent: { left: 96, hanging: -24 } })).toBe('<w:ind w:firstLine="360" w:left="1440"/>');
  });

  it("folds the paragraph's own first-line indent into where the number sits", async () => {
    expect(await ind({}, { textIndent: 24 })).toBe('<w:ind w:firstLine="0"/>');
    expect(await ind({ ownIndent: { hanging: 30 } }, { textIndent: -6 })).toBe('<w:ind w:hanging="540"/>');
  });
});

describe("a bullet list (probe6)", () => {
  /** Where Word drew each item's bullet and text, in px from the margin, read from its PDF. */
  const word: Record<string, { bullet: number; text: number }> = {
    B0x: { bullet: 27 * PX_PER_PT, text: 54 * PX_PER_PT },
    B1x: { bullet: 85 * PX_PER_PT, text: 100 * PX_PER_PT },
    B2x: { bullet: -7 * PX_PER_PT, text: 20 * PX_PER_PT },
  };
  const probe = async () => (await importBytes(new Uint8Array(readFileSync(join(PROBES, "probe6.docx"))))).doc;

  /** Where Scrivr draws each labelled item's bullet and text, in px from the margin. */
  function drawn(doc: PmNode): Record<string, { bullet: number; text: number }> {
    const layout = layOut(editorWith(doc), pinnedFaceMeasurer());
    const margin = layout.pageConfig.margins.left;
    const blocks = layout.pages.flatMap((page) => page.blocks);
    return Object.fromEntries(Object.keys(word).map((label) => {
      const block = blocks.find((candidate) => candidate.node.textContent.startsWith(label));
      return [label, { bullet: (block?.marker?.x ?? NaN) - margin, text: (block?.x ?? NaN) - margin }];
    }));
  }

  it("draws each bullet and its text where Word does: by its level, or the item's own indent", async () => {
    const placed = drawn(await probe());
    for (const [label, expected] of Object.entries(word)) {
      expect({ label, ...placed[label] }).toEqual({
        label,
        bullet: expect.closeTo(expected.bullet, 2),
        text: expect.closeTo(expected.text, 2),
      });
    }
  });

  it("writes each level's indent back to Word, so it comes back where it was", async () => {
    const doc = await probe();
    const bytes = await exportDocxBytes(editorWith(doc));
    const numbering = strFromU8(unzipSync(bytes)["word/numbering.xml"] ?? new Uint8Array());
    expect(numbering).toContain('<w:ind w:hanging="540" w:left="1080"/>');
    expect(numbering).toContain('<w:lvlText w:val="o"/>');
    expect(drawn((await importBytes(bytes)).doc)).toEqual(drawn(doc));
  });
});

describe("a bullet item with Word numbering, written to Word", () => {
  type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };
  const p = (text: string, attrs: Record<string, unknown> = {}): Json => ({ type: "paragraph", attrs, content: [{ type: "text", text }] });
  const numbering = { levels: [{ format: "decimal", text: "", legal: false, start: 1, indent: { left: 72, hanging: 36 }, source: { format: "bullet", text: "o" } }] };

  it("puts the item's other blocks, and its lead's own indents, against the level the screen uses", async () => {
    const content: Json[] = [{ type: "bulletList", attrs: { numbering }, content: [{ type: "listItem", content: [p("lead", { indentLeft: 24, textIndent: 12 }), p("more")] }] }];
    const editor = new ServerEditor({ extensions: fidelityExtensions(), content: { type: "doc", content } });
    const xml = strFromU8(unzipSync(await exportDocxBytes(editor))["word/document.xml"] ?? new Uint8Array());
    const inds = new Map<string, string>();
    for (const [, body = ""] of xml.matchAll(/<w:p>(.*?)<\/w:p>/g)) {
      inds.set(/<w:t[^>]*>([^<]*)<\/w:t>/.exec(body)?.[1] ?? "", /<w:ind [^>]*\/>/.exec(body)?.[0] ?? "");
    }
    expect([inds.get("lead"), inds.get("more")]).toEqual(['<w:ind w:hanging="360" w:left="1440"/>', '<w:ind w:left="1080"/>']);
  });
});

describe("the indent types, from the packages' barrels", () => {
  it("describe what import produces and what an item reads back", () => {
    const paragraph: DocxIndent = { left: 47.6, firstLine: -23.8 };
    expect(paragraph.firstLine).toBe(-23.8);
    const item: DocxListItem = { content: [], indent: { left: 47.6, hanging: 23.8 } };
    const read: ItemIndent | undefined = item.indent;
    expect(read).toEqual({ left: 47.6, hanging: 23.8 });
  });
});

