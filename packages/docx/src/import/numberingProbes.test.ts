/**
 * Imported lists are numbered as Word numbers them. The probe documents and
 * the text of the PDF Word saved from each are in `numberingProbes/`: every
 * number Scrivr draws is compared with the one Word drew.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { resolveListNumbering, ServerEditor } from "@scrivr/core";
import type { Node as PmNode } from "@scrivr/core/pm";
import { editorWith, fidelityExtensions, importBytes } from "../__tests__/fidelity/fixtures";
import { exportDocxBytes } from "../export/export";

const PROBES = join(dirname(fileURLToPath(import.meta.url)), "numberingProbes");

/** Each line of Word's PDF text, keyed by the item text it ends with: `"1.1. P2a-1-L1"` → `"P2a-1-L1" → "1.1."`. */
function wordLabels(file: string): Map<string, string> {
  const labels = new Map<string, string>();
  for (const line of readFileSync(join(PROBES, file), "utf8").split("\n")) {
    const match = /^(?:(\S+)\s+)?(\S+)$/.exec(line.trim());
    if (match?.[2] && /-/.test(match[2])) labels.set(match[2], match[1] ?? "");
  }
  return labels;
}

/** Each numbered item's marker as Scrivr draws it, keyed by its text. */
function scrivrLabels(doc: PmNode): Map<string, string> {
  const resolved = resolveListNumbering(doc);
  const labels = new Map<string, string>();
  doc.descendants((node, pos, parent) => {
    if (node.type.name === "listItem" && parent?.type.name === "orderedList") {
      labels.set(node.firstChild?.textContent ?? "", resolved.get(pos)?.marker ?? "(not numbered)");
    }
    return true;
  });
  return labels;
}

/** How many numbered items each probe holds, at least: a probe that reads back almost nothing fails. */
const PROBE_ITEMS: Record<string, number> = { probe1: 40, probe2: 30, probe3: 6 };

describe.each(["probe1", "probe2", "probe3"])("%s.docx", (probe) => {
  it("draws every number Word draws", async () => {
    const { doc } = await importBytes(new Uint8Array(readFileSync(join(PROBES, `${probe}.docx`))));
    const word = wordLabels(`${probe}.word.txt`);
    const scrivr = scrivrLabels(doc);
    const items = [...word.keys()].filter((text) => !text.startsWith("PROBE"));
    expect(items.length).toBeGreaterThanOrEqual(PROBE_ITEMS[probe] ?? Number.POSITIVE_INFINITY);
    expect(Object.fromEntries(items.map((text) => [text, scrivr.get(text)]))).toEqual(
      Object.fromEntries(items.map((text) => [text, word.get(text)])),
    );
  });
});

describe("a hidden counter paragraph (P5)", () => {
  it("imports as an item that counts and draws nothing", async () => {
    const { doc } = await importBytes(new Uint8Array(readFileSync(join(PROBES, "probe1.docx"))));
    const hidden = [...resolveListNumbering(doc).values()].filter((item) => item.hidden);
    expect(hidden.map((item) => [item.marker, item.path])).toEqual([["", [2]]]);
  });
});

describe.each(["probe1", "probe2"])("%s.docx, exported and imported again", (probe) => {
  it("still draws every number Word draws", async () => {
    const { doc: imported } = await importBytes(new Uint8Array(readFileSync(join(PROBES, `${probe}.docx`))));
    const { doc } = await importBytes(await exportDocxBytes(editorWith(imported)));
    expect(Object.fromEntries(scrivrLabels(doc))).toEqual(Object.fromEntries(scrivrLabels(imported)));
    expect([...resolveListNumbering(doc).values()].filter((item) => item.hidden)).toHaveLength(probe === "probe1" ? 1 : 0);
  });
});

describe("two sequences that look the same", () => {
  it("stay two counts in Word: each has its own abstractNum", async () => {
    const level = { format: "decimal", text: "%1.", legal: false, start: 1 };
    const list = (sequence: string, ...texts: string[]) => ({
      type: "orderedList",
      attrs: { sequence, numbering: { levels: [level] }, numberingLevel: 0 },
      content: texts.map((text) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })),
    });
    const original = new ServerEditor({
      extensions: fidelityExtensions(),
      content: { type: "doc", content: [list("a", "a1", "a2"), list("b", "b1"), list("a", "a3")] },
    });
    const bytes = await exportDocxBytes(original);
    const numbering = strFromU8(unzipSync(bytes)["word/numbering.xml"] ?? new Uint8Array());
    expect(numbering.match(/<w:abstractNum /g)).toHaveLength(2);
    const { doc } = await importBytes(bytes);
    expect(Object.fromEntries(scrivrLabels(doc))).toEqual({ a1: "1.", a2: "2.", b1: "1.", a3: "3." });
  });
});

describe("a hidden paragraph mark, written to Word", () => {
  const exported = async (text: string) => {
    const editor = new ServerEditor({
      extensions: fidelityExtensions(),
      content: { type: "doc", content: [{ type: "paragraph", attrs: { hiddenMark: true }, content: text ? [{ type: "text", text }] : [] }] },
    });
    return strFromU8(unzipSync(await exportDocxBytes(editor))["word/document.xml"] ?? new Uint8Array());
  };

  it("hides an empty paragraph, as the editor does", async () => {
    expect(await exported("")).toContain("<w:vanish/>");
  });

  it("leaves a paragraph with text shown, as the editor shows it", async () => {
    expect(await exported("kept")).not.toContain("<w:vanish/>");
  });
});

describe("an item's later paragraphs, written to Word", () => {
  it("sit where the item's text sits, at its numbering's indent", async () => {
    const numbering = { levels: [{ format: "decimal", text: "%1.", legal: false, start: 1, indent: { left: 30, hanging: 20 } }] };
    const editor = new ServerEditor({
      extensions: fidelityExtensions(),
      content: { type: "doc", content: [{
        type: "orderedList",
        attrs: { sequence: "s", numbering, numberingLevel: 0 },
        content: [{ type: "listItem", content: [
          { type: "paragraph", content: [{ type: "text", text: "first" }] },
          { type: "paragraph", content: [{ type: "text", text: "second" }] },
        ] }],
      }] },
    });
    const xml = strFromU8(unzipSync(await exportDocxBytes(editor))["word/document.xml"] ?? new Uint8Array());
    expect(xml).toMatch(/<w:ind w:left="450"\/>(?:(?!<\/w:p>).)*second/s);
  });
});

describe("a num whose first paragraph is a bullet", () => {
  it("still restarts its numbered items where its startOverride says", async () => {
    const editor = new ServerEditor({
      extensions: fidelityExtensions(),
      content: { type: "doc", content: [{ type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "anchor" }] }] }] }] },
    });
    const files = unzipSync(await exportDocxBytes(editor));
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const numbering = `<w:numbering ${W}><w:abstractNum w:abstractNumId="1">`
      + `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl>`
      + `<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%2."/></w:lvl></w:abstractNum>`
      + `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>`
      + `<w:num w:numId="2"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="5"/></w:lvlOverride></w:num></w:numbering>`;
    const p = (text: string, numId: number, ilvl: number) =>
      `<w:p><w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const body = p("x1", 1, 1) + p("x2", 1, 1) + p("b", 2, 0) + p("y1", 2, 1);
    const document = strFromU8(files["word/document.xml"] ?? new Uint8Array()).replace(/<w:body>.*?(<w:sectPr)/s, `<w:body>${body}$1`);
    const { doc } = await importBytes(zipSync({ ...files, "word/numbering.xml": strToU8(numbering), "word/document.xml": strToU8(document) }));
    const labels = scrivrLabels(doc);
    expect([labels.get("x1"), labels.get("x2"), labels.get("y1")]).toEqual(["1.", "2.", "5."]);
  });
});

describe("a sequence whose first list restarts it, written to Word", () => {
  it("has one num for the restart and one for every other list of the sequence", async () => {
    const level = { format: "decimal", text: "%1.", legal: false, start: 1 };
    const list = (text: string, restartAt: (number | null)[] | null = null) => ({
      type: "orderedList",
      attrs: { sequence: "s", numbering: { levels: [level] }, numberingLevel: 0, restartAt },
      content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }],
    });
    const editor = new ServerEditor({ extensions: fidelityExtensions(), content: { type: "doc", content: [list("a", [3]), list("b"), list("c")] } });
    const numbering = strFromU8(unzipSync(await exportDocxBytes(editor))["word/numbering.xml"] ?? new Uint8Array());
    expect(numbering.match(/<w:num /g)).toHaveLength(2);
  });
});

describe("a list in a table cell inside a numbered item, there and back", () => {
  it("counts on its own in Word, as the editor draws it", async () => {
    const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const li = (text: string, ...more: unknown[]) => ({ type: "listItem", content: [p(text), ...more] });
    const table = { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [{ type: "orderedList", content: [li("a"), li("b")] }] }] }] };
    const editor = new ServerEditor({
      extensions: fidelityExtensions(),
      content: { type: "doc", content: [{ type: "orderedList", content: [li("outer1", table), li("outer2")] }] },
    });
    const before = Object.fromEntries(scrivrLabels(editor.getState().doc));
    expect(before).toEqual({ outer1: "1.", a: "1.", b: "2.", outer2: "2." });
    const { doc } = await importBytes(await exportDocxBytes(editor));
    expect(Object.fromEntries(scrivrLabels(doc))).toEqual(before);
  });
});
