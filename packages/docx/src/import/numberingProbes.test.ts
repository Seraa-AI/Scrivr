/**
 * Imported lists are numbered as Word numbers them. The probe documents and
 * the text of the PDF Word saved from each are in `numberingProbes/`: every
 * number Scrivr draws is compared with the one Word drew.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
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

describe.each(["probe1", "probe2", "probe3"])("%s.docx", (probe) => {
  it("draws every number Word draws", async () => {
    const { doc } = await importBytes(new Uint8Array(readFileSync(join(PROBES, `${probe}.docx`))));
    const word = wordLabels(`${probe}.word.txt`);
    const scrivr = scrivrLabels(doc);
    const items = [...word.keys()].filter((text) => !text.startsWith("PROBE"));
    expect(items.length).toBeGreaterThan(5);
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
