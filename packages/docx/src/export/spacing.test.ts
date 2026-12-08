/**
 * A paragraph's spacing is written as Word reads it: `<w:spacing>` with its
 * line rule, `<w:contextualSpacing/>`, and the Word style contextual spacing
 * compares, which comes back on import as it went out.
 */
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { paragraphSpacing, ServerEditor, StarterKit } from "@scrivr/core";
import { exportDocxBytes } from "./export";
import { importDocx } from "../import/import";

type Attrs = Record<string, unknown>;
const paragraph = (text: string, attrs: Attrs = {}) => ({ type: "paragraph", attrs, content: [{ type: "text", text }] });
const heading = (text: string, attrs: Attrs = {}) => ({ type: "heading", attrs: { level: 1, ...attrs }, content: [{ type: "text", text }] });

async function exported(...blocks: object[]) {
  return exportedDoc(null, ...blocks);
}

async function exportedDoc(defaultParagraphSpacing: Attrs | null, ...blocks: object[]) {
  const editor = new ServerEditor({ extensions: [StarterKit] });
  editor.setContent({ type: "doc", attrs: { defaultParagraphSpacing }, content: blocks });
  const bytes = await exportDocxBytes(editor);
  const parts = unzipSync(bytes);
  return {
    bytes,
    document: strFromU8(parts["word/document.xml"] ?? new Uint8Array()),
    styles: strFromU8(parts["word/styles.xml"] ?? new Uint8Array()),
  };
}

/** The `<w:pPr>` of the paragraph holding `text`. */
function pPrOf(document: string, text: string): string {
  const paragraphXml = document.split("<w:p>").find((p) => p.includes(`>${text}<`)) ?? "";
  return /<w:pPr>(.*?)<\/w:pPr>/.exec(paragraphXml)?.[1] ?? "";
}

/** The attributes of the `<w:spacing>` in a `<w:pPr>`, or null where it has none. */
function spacingOf(pPr: string): Record<string, string> | null {
  const element = /<w:spacing ([^>]*)\/>/.exec(pPr)?.[1];
  if (element === undefined) return null;
  return Object.fromEntries([...element.matchAll(/w:(\w+)="([^"]*)"/g)].map(([, name, value]) => [name ?? "", value ?? ""]));
}

describe("a paragraph's spacing, exported", () => {
  it("is written in twips with its line rule, and its contextual spacing", async () => {
    const { document } = await exported(
      paragraph("exact", { spaceBefore: 8, spaceAfter: 0, lineSpacing: { rule: "exact", value: 16 }, contextualSpacing: true }),
      paragraph("auto", { lineSpacing: { rule: "auto", value: 1.15 } }),
      paragraph("atLeast", { spaceAfter: 12, lineSpacing: { rule: "atLeast", value: 24 } }),
    );
    expect(spacingOf(pPrOf(document, "exact"))).toEqual({ before: "120", after: "0", line: "240", lineRule: "exact" });
    expect(pPrOf(document, "exact")).toContain("<w:contextualSpacing/>");
    expect(spacingOf(pPrOf(document, "auto"))).toEqual({ line: "276", lineRule: "auto" });
    expect(spacingOf(pPrOf(document, "atLeast"))).toEqual({ after: "180", line: "360", lineRule: "atLeast" });
  });

  it("is nothing for a paragraph that sets none, which the document's defaults space", async () => {
    const { document } = await exported(paragraph("plain"));
    expect(spacingOf(pPrOf(document, "plain"))).toBeNull();
    expect(pPrOf(document, "plain")).not.toContain("w:contextualSpacing");
  });

  it("names the paragraph's Word style once, and Normal not at all, since it is the document's default", async () => {
    const { document, styles } = await exported(
      paragraph("listed", { paragraphStyle: "ListParagraph", contextualSpacing: true }),
      paragraph("again", { paragraphStyle: "ListParagraph" }),
      paragraph("normal", { paragraphStyle: "Normal" }),
    );
    expect(pPrOf(document, "listed")).toContain('<w:pStyle w:val="ListParagraph"/>');
    expect(pPrOf(document, "normal")).not.toContain("w:pStyle");
    expect(styles.match(/w:styleId="ListParagraph"/g)).toHaveLength(1);
    expect(styles.match(/w:styleId="Normal"/g)).toHaveLength(1);
  });

  it("is a heading's too, over its style's", async () => {
    const { document } = await exported(heading("Title", { spaceBefore: 0, spaceAfter: 4, lineSpacing: { rule: "auto", value: 1 } }));
    expect(spacingOf(pPrOf(document, "Title"))).toEqual({ before: "0", after: "60", line: "240", lineRule: "auto" });
  });

  it("comes back on import as it went out", async () => {
    const attrs = { spaceBefore: 8, spaceAfter: 4, lineSpacing: { rule: "exact", value: 16 }, contextualSpacing: true, paragraphStyle: "ListParagraph" };
    const { bytes } = await exported(paragraph("round", attrs), heading("Heading", { spaceAfter: 6, lineSpacing: { rule: "atLeast", value: 20 } }));
    const { doc } = await importDocx(new ServerEditor({ extensions: [StarterKit] }), bytes);
    const spacing = new Map<string, ReturnType<typeof paragraphSpacing>>();
    doc.descendants((node) => {
      if (node.isTextblock) spacing.set(node.textContent, paragraphSpacing(node));
      return !node.isTextblock;
    });
    expect(spacing.get("round")).toEqual({ before: 8, after: 4, line: { rule: "exact", value: 16 }, contextual: true, style: "ListParagraph" });
    expect(spacing.get("Heading")).toMatchObject({ after: 6, line: { rule: "atLeast", value: 20 } });
  });
});

describe("a document's default paragraph spacing, exported", () => {
  const pPrDefault = (styles: string) => spacingOf(/<w:pPrDefault>(.*?)<\/w:pPrDefault>/.exec(styles)?.[1] ?? "");

  it("is the document's defaults in Word", async () => {
    const { styles } = await exportedDoc({ before: 4, after: 12, line: { rule: "auto", value: 1.08 } }, paragraph("a"));
    expect(pPrDefault(styles)).toEqual({ before: "60", after: "180", line: "259", lineRule: "auto" });
  });

  it("is Scrivr's own in a document that has none", async () => {
    const { styles } = await exported(paragraph("a"));
    expect(pPrDefault(styles)).toEqual({ after: "150", line: "276", lineRule: "auto" });
  });
});

describe("a block's own font, exported", () => {
  it("sets its runs in Word, where a run of its own font keeps that", async () => {
    const { document } = await exported({
      type: "paragraph",
      attrs: { fontFamily: "Georgia", fontSize: 20 },
      content: [
        { type: "text", text: "plain " },
        { type: "text", text: "marked", marks: [{ type: "fontFamily", attrs: { family: "Arial" } }, { type: "fontSize", attrs: { size: 12 } }] },
      ],
    });
    const runOf = (text: string) => document.split("<w:r>").find((r) => r.includes(`>${text}<`)) ?? "";
    expect(runOf("plain ")).toContain('<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>');
    expect(runOf("plain ")).toContain('<w:sz w:val="30"/>');
    expect(runOf("marked")).toContain('<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>');
    expect(runOf("marked")).toContain('<w:sz w:val="18"/>');
  });
});
