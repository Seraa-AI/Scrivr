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
import { itemIndent, resolveListNumbering, ServerEditor, textblockIndent, type TextblockIndent } from "@scrivr/core";
import type { Node as PmNode } from "@scrivr/core/pm";
import { editorWith, fidelityExtensions, importBytes } from "../__tests__/fidelity/fixtures";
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

/** Cases Scrivr draws on purpose otherwise, and how. */
const DIFFERS: Record<string, (word: TextblockIndent) => TextblockIndent> = {
  // A first line hangs no further than its left indent: here 1.6px less than Word's.
  "V-hang-past-left": (word) => ({ ...word, firstLine: -word.left }),
};

describe.each(["probe1", "probe2"])("%s.docx", (probe) => {
  it("indents every paragraph as Word resolves its style, numbering and own indent", async () => {
    const { doc } = await importBytes(new Uint8Array(readFileSync(join(PROBES, `${probe}.docx`))));
    const word = wordIndents(`${probe}.word.txt`);
    const scrivr = scrivrIndents(doc);
    expect(word.size).toBeGreaterThanOrEqual(6);
    for (const [label, expected] of word) {
      const wanted = DIFFERS[label]?.(expected) ?? expected;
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
    const inds = await written({ type: "orderedList", content: [li({ indent: { left: 2138 / 15 } }, p("own")), li({}, p("level"))] });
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
