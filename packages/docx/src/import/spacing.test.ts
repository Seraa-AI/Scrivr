/**
 * Imported paragraphs are spaced as Word spaces them: `<w:spacing>` and
 * `<w:contextualSpacing>` resolved per attribute through `docDefaults`, the
 * style's `basedOn` chain and the paragraph's own, with HTML autospacing as
 * 14pt everywhere but a table cell's top and bottom (docx spacingProbes).
 */
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { documentParagraphSpacing, paragraphSpacing, ServerEditor, StarterKit, twipsToPx, type ParagraphSpacing } from "@scrivr/core";
import type { Node as PmNode } from "@scrivr/core/pm";
import { importDocx } from "./import";
import { exportDocx, exportDocxBytes } from "../export/export";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** An exported document with `body` in place of its own, and `styles` as its whole styles part. */
async function docx(body: string, styles: string): Promise<Uint8Array> {
  const entries = unzipSync(await exportDocxBytes(new ServerEditor({ content: "anchor" })));
  const document = strFromU8(entries["word/document.xml"] ?? new Uint8Array());
  entries["word/document.xml"] = strToU8(document.replace(/<w:body>[\s\S]*?(<w:sectPr)/, `<w:body>${body}$1`));
  entries["word/styles.xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}>${styles}</w:styles>`);
  return zipSync(entries);
}

const defaults = (pPr: string) => `<w:docDefaults><w:pPrDefault><w:pPr>${pPr}</w:pPr></w:pPrDefault></w:docDefaults>`;
const style = (id: string, pPr: string, basedOn?: string, isDefault = false) =>
  `<w:style w:type="paragraph" w:styleId="${id}"${isDefault ? ' w:default="1"' : ""}><w:name w:val="${id}"/>` +
  `${basedOn ? `<w:basedOn w:val="${basedOn}"/>` : ""}<w:pPr>${pPr}</w:pPr></w:style>`;
const para = (text: string, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const cell = (...paragraphs: string[]) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${paragraphs.join("")}</w:tc>`;
const table = (...cells: string[]) =>
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${cells.map(() => '<w:gridCol w:w="4000"/>').join("")}</w:tblGrid><w:tr>${cells.join("")}</w:tr></w:tbl>`;

async function imported(body: string, styles = "") {
  return importDocx(new ServerEditor({ extensions: [StarterKit.configure({ table: true })] }), await docx(body, styles));
}

/** Each text block's spacing, by its text. */
function spacingByText(doc: PmNode): Map<string, ParagraphSpacing & { type: string }> {
  const out = new Map<string, ParagraphSpacing & { type: string }>();
  doc.descendants((node) => {
    if (node.isTextblock) out.set(node.textContent, { ...paragraphSpacing(node), type: node.type.name });
    return !node.isTextblock;
  });
  return out;
}

const pt = (points: number) => (points * 4) / 3;

describe("an imported paragraph's spacing", () => {
  it("is Word's own default where nothing sets it: no space, a single line", async () => {
    const { doc } = await imported(para("a"));
    expect(spacingByText(doc).get("a")).toMatchObject({ before: 0, after: 0, line: { rule: "auto", value: 1 }, contextual: false });
  });

  it("is the document's defaults, then its style's, then its own, each attribute on its own", async () => {
    const styles =
      defaults('<w:spacing w:after="160" w:line="259" w:lineRule="auto"/>') +
      style("Normal", "", undefined, true) +
      style("BodyText", '<w:spacing w:before="240"/>', "Normal") +
      style("Tight", '<w:spacing w:line="240" w:lineRule="auto"/>', "BodyText");
    const { doc } = await imported(
      para("defaults") +
      para("style", '<w:pStyle w:val="BodyText"/>') +
      para("chain", '<w:pStyle w:val="Tight"/>') +
      para("own", '<w:pStyle w:val="Tight"/><w:spacing w:after="0"/>'),
      styles,
    );
    const spacing = spacingByText(doc);
    expect(spacing.get("defaults")).toMatchObject({ before: 0, after: twipsToPx(160), line: { rule: "auto", value: 259 / 240 } });
    expect(spacing.get("style")).toMatchObject({ before: twipsToPx(240), after: twipsToPx(160), line: { rule: "auto", value: 259 / 240 } });
    expect(spacing.get("chain")).toMatchObject({ before: twipsToPx(240), after: twipsToPx(160), line: { rule: "auto", value: 1 } });
    expect(spacing.get("own")).toMatchObject({ before: twipsToPx(240), after: 0, line: { rule: "auto", value: 1 } });
  });

  it("reads an exact or at-least line as a length, and a line with no rule as a multiple", async () => {
    const { doc } = await imported(
      para("exact", '<w:spacing w:line="360" w:lineRule="exact"/>') +
      para("atLeast", '<w:spacing w:line="480" w:lineRule="atLeast"/>') +
      para("bare", '<w:spacing w:line="360"/>'),
    );
    const spacing = spacingByText(doc);
    expect(spacing.get("exact")?.line).toEqual({ rule: "exact", value: twipsToPx(360) });
    expect(spacing.get("atLeast")?.line).toEqual({ rule: "atLeast", value: twipsToPx(480) });
    expect(spacing.get("bare")?.line).toEqual({ rule: "auto", value: 1.5 });
  });

  it("is not a run's character spacing", async () => {
    const { doc } = await imported('<w:p><w:r><w:rPr><w:spacing w:val="-3"/></w:rPr><w:t>a</w:t></w:r></w:p>');
    expect(spacingByText(doc).get("a")).toMatchObject({ before: 0, after: 0 });
  });

  it("drops its own space against the same style where contextualSpacing is on, through its style or its own", async () => {
    const styles = style("Normal", "", undefined, true) + style("ListParagraph", "<w:contextualSpacing/>", "Normal");
    const { doc } = await imported(
      para("listed", '<w:pStyle w:val="ListParagraph"/>') +
      para("off", '<w:pStyle w:val="ListParagraph"/><w:contextualSpacing w:val="0"/>') +
      para("own", "<w:contextualSpacing/>") +
      para("plain"),
      styles,
    );
    const spacing = spacingByText(doc);
    expect(spacing.get("listed")).toMatchObject({ contextual: true, style: "ListParagraph" });
    expect(spacing.get("off")).toMatchObject({ contextual: false, style: "ListParagraph" });
    // A paragraph in the default style is in the style Scrivr's own paragraphs are in.
    expect(spacing.get("own")).toMatchObject({ contextual: true, style: null });
    expect(spacing.get("plain")).toMatchObject({ contextual: false, style: null });
  });

  it("takes HTML autospacing as 14pt, over the space it would have", async () => {
    const { doc } = await imported(para("auto", '<w:spacing w:before="100" w:beforeAutospacing="1" w:after="100" w:afterAutospacing="1"/>'));
    expect(spacingByText(doc).get("auto")).toMatchObject({ before: pt(14), after: pt(14) });
  });

  it("lets a paragraph turn off the autospacing its style sets", async () => {
    const styles = style("Web", '<w:spacing w:before="100" w:beforeAutospacing="1" w:after="100" w:afterAutospacing="1"/>');
    const { doc } = await imported(para("off", '<w:pStyle w:val="Web"/><w:spacing w:before="0" w:beforeAutospacing="0"/>'), styles);
    expect(spacingByText(doc).get("off")).toMatchObject({ before: 0, after: pt(14) });
  });

  it("drops autospacing at a table cell's top and bottom, and keeps it between and a set space anywhere", async () => {
    const auto = '<w:spacing w:beforeAutospacing="1" w:afterAutospacing="1"/>';
    const { doc } = await imported(
      table(
        cell(para("top", auto), para("bottom", auto)),
        cell(para("set", '<w:spacing w:before="240" w:after="240"/>')),
      ) + para("after the table"),
    );
    const spacing = spacingByText(doc);
    expect(spacing.get("top")).toMatchObject({ before: 0, after: pt(14) });
    expect(spacing.get("bottom")).toMatchObject({ before: pt(14), after: 0 });
    expect(spacing.get("set")).toMatchObject({ before: twipsToPx(240), after: twipsToPx(240) });
  });

  it("in a table cell is its table style's over the document's defaults, and its own style's over that, Normal included", async () => {
    const tableStyle =
      '<w:style w:type="table" w:styleId="TS"><w:name w:val="TS"/><w:pPr><w:spacing w:after="480" w:line="480" w:lineRule="auto"/></w:pPr></w:style>';
    const styled = (...paragraphs: string[]) => table(cell(...paragraphs)).replace("<w:tblPr>", '<w:tblPr><w:tblStyle w:val="TS"/>');
    const plainNormal = style("Normal", "", undefined, true) + style("Body", '<w:spacing w:after="60"/>', "Normal");
    const { doc } = await imported(
      styled(para("normal"), para("body", '<w:pStyle w:val="Body"/>'), para("direct", '<w:spacing w:after="0"/>')) + para("outside"),
      defaults('<w:spacing w:after="160"/>') + plainNormal + tableStyle,
    );
    const spacing = spacingByText(doc);
    expect(spacing.get("normal")).toMatchObject({ after: twipsToPx(480), line: { rule: "auto", value: 2 } });
    expect(spacing.get("body")).toMatchObject({ after: twipsToPx(60), line: { rule: "auto", value: 2 } });
    expect(spacing.get("direct")).toMatchObject({ after: 0, line: { rule: "auto", value: 2 } });
    expect(spacing.get("outside")).toMatchObject({ after: twipsToPx(160), line: { rule: "auto", value: 1 } });

    const spacedNormal = style("Normal", '<w:spacing w:after="120" w:line="360" w:lineRule="auto"/>', undefined, true);
    const { doc: withNormal } = await imported(styled(para("normal")), spacedNormal + tableStyle);
    expect(spacingByText(withNormal).get("normal")).toMatchObject({ after: twipsToPx(120), line: { rule: "auto", value: 1.5 } });
  });

  it("in a table naming no style is the document's default table style's", async () => {
    const tableNormal =
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:pPr><w:spacing w:after="0"/></w:pPr></w:style>';
    const { doc } = await imported(table(cell(para("cell"))), defaults('<w:spacing w:after="160"/>') + tableNormal);
    expect(spacingByText(doc).get("cell")).toMatchObject({ after: 0 });
  });

  it("is a heading's too", async () => {
    const styles = style("Heading1", '<w:spacing w:before="480" w:after="120" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="0"/>');
    const { doc } = await imported(para("Title", '<w:pStyle w:val="Heading1"/>'), styles);
    expect(spacingByText(doc).get("Title")).toMatchObject({ type: "heading", before: twipsToPx(480), after: twipsToPx(120), style: "Heading1" });
  });

  it("is a list item's paragraph's too", async () => {
    const { doc } = await imported(
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr><w:r><w:t>item</w:t></w:r></w:p>',
    );
    expect(spacingByText(doc).get("item")).toMatchObject({ after: 0, line: { rule: "auto", value: 276 / 240 } });
  });

  it("reads a space set in lines as hundredths of 12pt, over the same element's points", async () => {
    const { doc, report } = await imported(
      para("lines", '<w:spacing w:beforeLines="100" w:before="480" w:afterLines="50"/>') +
      para("two", '<w:spacing w:before="0" w:beforeLines="200"/>'),
    );
    const spacing = spacingByText(doc);
    expect(spacing.get("lines")).toMatchObject({ before: pt(12), after: pt(6) });
    expect(spacing.get("two")).toMatchObject({ before: pt(24) });
    expect(report.entries).not.toContainEqual(expect.objectContaining({ kind: "w:spacing" }));
  });
});

describe("an imported document's default paragraph spacing", () => {
  it("is its Normal paragraph's, so a paragraph it gains later is spaced as Word would", async () => {
    const styles = defaults('<w:spacing w:after="160" w:line="259" w:lineRule="auto"/>') + style("Normal", '<w:spacing w:before="40"/>', undefined, true);
    const { doc } = await imported(para("a"), styles);
    expect(documentParagraphSpacing(doc)).toEqual({ before: twipsToPx(40), after: twipsToPx(160), line: { rule: "auto", value: 259 / 240 } });
  });

  it("is Word's own where the document sets none", async () => {
    const { doc } = await imported(para("a"));
    expect(documentParagraphSpacing(doc)).toEqual({ before: 0, after: 0, line: { rule: "auto", value: 1 } });
  });
});

describe("an imported paragraph's mark", () => {
  const fontOf = (doc: PmNode, text: string) => {
    let attrs: Record<string, unknown> | undefined;
    doc.descendants((node) => {
      if (node.isTextblock && node.textContent === text && !attrs) attrs = { fontFamily: node.attrs["fontFamily"], fontSize: node.attrs["fontSize"] };
      return !attrs;
    });
    return attrs;
  };

  it("gives a blank paragraph its font, which the line is as tall as, its own over its style's; one with text keeps its runs'", async () => {
    const styles =
      '<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Book Antiqua" w:hAnsi="Book Antiqua"/></w:rPr></w:style>';
    const { doc } = await imported(
      '<w:p><w:pPr><w:rPr><w:sz w:val="28"/></w:rPr></w:pPr></w:p>' +
      '<w:p><w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/></w:rPr></w:pPr><w:r><w:t>own</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/></w:rPr></w:pPr></w:p>',
      styles,
    );
    const blanks: unknown[] = [];
    doc.descendants((node) => {
      if (node.type.name === "paragraph" && node.content.size === 0) blanks.push({ fontFamily: node.attrs["fontFamily"], fontSize: node.attrs["fontSize"] });
      return true;
    });
    expect(blanks.slice(0, 2)).toEqual([{ fontFamily: "Book Antiqua", fontSize: 28 / 1.5 }, { fontFamily: "Georgia", fontSize: 22 / 1.5 }]);
    // A paragraph with text is set by its runs, which carry their own font.
    expect(fontOf(doc, "own")).toEqual({ fontFamily: null, fontSize: null });
  });

  it("gives a run in a paragraph naming no style the default style's font, as Word does", async () => {
    const styles = '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/></w:rPr></w:style>';
    const { doc } = await imported(para("run"), styles);
    const families: unknown[] = [];
    doc.descendants((node) => {
      for (const mark of node.marks) if (mark.type.name === "fontFamily") families.push(mark.attrs["family"]);
    });
    expect(families).toEqual(["Aptos"]);
  });

  it("is a blank heading's too", async () => {
    const styles = '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:sz w:val="32"/></w:rPr></w:style>';
    const { doc } = await imported('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr></w:p>', styles);
    let size: unknown;
    doc.descendants((node) => {
      if (node.type.name === "heading") size = node.attrs["fontSize"];
      return true;
    });
    expect(size).toBe(32 / 1.5);
  });

  it("is a paragraph's that holds only a floating image, hidden or not", async () => {
    const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const holder = (attrs: Record<string, unknown>) => ({
      type: "paragraph",
      attrs: { fontFamily: "Georgia", fontSize: 28 / 1.5, ...attrs },
      content: [{ type: "image", attrs: { src: PNG, width: 40, height: 40, wrapMode: "square", xAlign: "center" } }],
    });
    const editor = new ServerEditor({ extensions: [StarterKit] });
    editor.setContent({ type: "doc", content: [holder({}), holder({ hiddenMark: true }), { type: "paragraph", content: [{ type: "text", text: "after" }] }] });
    const back = await importDocx(new ServerEditor({ extensions: [StarterKit] }), await exportDocxBytes(editor));
    const holders: unknown[] = [];
    back.doc.forEach((node) => {
      if (node.childCount > 0 && node.textContent === "") {
        holders.push({ fontFamily: node.attrs["fontFamily"], fontSize: node.attrs["fontSize"], hiddenMark: node.attrs["hiddenMark"] });
      }
    });
    expect(holders).toEqual([
      { fontFamily: "Georgia", fontSize: 28 / 1.5, hiddenMark: false },
      { fontFamily: "Georgia", fontSize: 28 / 1.5, hiddenMark: true },
    ]);
  });

  it("goes back out as the paragraph mark's font, nothing reported lost", async () => {
    const { doc } = await imported('<w:p><w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="28"/></w:rPr></w:pPr></w:p>');
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
    editor.setContent(doc.toJSON());
    const { bytes, report } = await exportDocx(editor);
    expect(report.entries).not.toContainEqual(expect.objectContaining({ reason: "font not written" }));
    const back = await importDocx(new ServerEditor({ extensions: [StarterKit] }), bytes);
    expect(fontOf(back.doc, "")).toEqual({ fontFamily: "Georgia", fontSize: 28 / 1.5 });
  });
});
