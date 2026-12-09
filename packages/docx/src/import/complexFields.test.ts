/**
 * A Word field is one field however it is written: a `w:fldSimple`, or the
 * complex form, runs that open it (`w:fldChar begin`), give its instruction
 * (`w:instrText`), separate it from its last result and close it. A field an
 * extension builds becomes its node; any other keeps the result Word last
 * showed, as Word itself does until the field is updated.
 */
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Extension, ServerEditor, StarterKit, type DocxInlineTransform } from "@scrivr/core";
import type { Node as PmNode } from "@scrivr/core/pm";
import { importDocx } from "./import";
import { exportDocxBytes } from "../export/export";

/** Rebuild an exported document with `body` spliced in before its sectPr. */
async function docWithBody(body: string): Promise<Uint8Array> {
  const entries = unzipSync(await exportDocxBytes(new ServerEditor({ content: "anchor" })));
  entries["word/document.xml"] = strToU8(strFromU8(entries["word/document.xml"] ?? new Uint8Array()).replace("<w:sectPr", `${body}<w:sectPr`));
  return zipSync(entries);
}

const run = (inner: string) => `<w:r>${inner}</w:r>`;
const text = (value: string) => run(`<w:t xml:space="preserve">${value}</w:t>`);
const char = (type: "begin" | "separate" | "end") => run(`<w:fldChar w:fldCharType="${type}"/>`);
const instr = (value: string) => run(`<w:instrText xml:space="preserve">${value}</w:instrText>`);
/** A complex field: its instruction, then the result Word last showed. */
const field = (instruction: string, result: string) => char("begin") + instr(instruction) + char("separate") + text(result) + char("end");

/** Builds a PAGE field as the text "#", so a test can see it was read as one field. */
const PageAsHash = Extension.create({
  name: "pageAsHash",
  addImports() {
    const page: DocxInlineTransform = (inline, marks, ctx) =>
      inline.type === "field" && inline.instr.trim().split(/\s+/)[0] === "PAGE" ? ctx.schema.text("#", marks) : null;
    return { docx: { inlines: { field: page } } };
  },
});

async function imported(body: string, options: { trackUnread?: boolean } = {}) {
  return importDocx(new ServerEditor({ extensions: [StarterKit, PageAsHash] }), await docWithBody(body), options);
}

const paragraphs = (doc: PmNode) => {
  const out: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) out.push(node.textContent);
    return !node.isTextblock;
  });
  return out;
};

describe("a complex field", () => {
  it("is one field, built by its handler, and its last result is not left behind", async () => {
    const { doc } = await imported(`<w:p>${text("Page ")}${field(" PAGE ", "2")}${text(" of 13")}</w:p>`);
    expect(paragraphs(doc)).toContain("Page # of 13");
  });

  it("reads an instruction split across runs as one", async () => {
    const { doc } = await imported(`<w:p>${char("begin")}${instr(" PA")}${instr("GE ")}${char("separate")}${text("2")}${char("end")}</w:p>`);
    expect(paragraphs(doc)).toContain("#");
  });

  it("keeps the result Word last showed when nothing builds it, and says so", async () => {
    const { doc, report } = await imported(`<w:p>${text("see clause ")}${field(" REF _Ref1 \\h ", "4.2.1")}</w:p>`);
    expect(paragraphs(doc)).toContain("see clause 4.2.1");
    expect(report.entries).toContainEqual({ outcome: "changed", kind: "field", reason: '"REF" field kept as its last result', owner: null, count: 1 });
    expect(report.entries).not.toContainEqual(expect.objectContaining({ outcome: "dropped", kind: "field" }));
  });

  it("reports nothing of a kept field as dropped, though a handler looked at it and passed", async () => {
    const bold = (inner: string) => `<w:r><w:rPr><w:b/></w:rPr>${inner}</w:r>`;
    const body = bold('<w:fldChar w:fldCharType="begin"/>') + bold('<w:instrText xml:space="preserve"> REF _Ref1 </w:instrText>') +
      bold('<w:fldChar w:fldCharType="separate"/>') + bold("<w:t>4.2.1</w:t>") + bold('<w:fldChar w:fldCharType="end"/>');
    const { report } = await imported(`<w:p>${body}</w:p>`);
    expect(report.entries.filter((entry) => entry.outcome === "dropped")).toEqual([]);
  });

  it("shows its last result in that result's own formatting, as Word does, not the formatting of the run that opens it", async () => {
    const bold = (inner: string) => `<w:r><w:rPr><w:b/></w:rPr>${inner}</w:r>`;
    const body = bold('<w:fldChar w:fldCharType="begin"/>') + bold('<w:instrText xml:space="preserve"> REF _Ref1 </w:instrText>') +
      bold('<w:fldChar w:fldCharType="separate"/>') + text("plain") + bold('<w:fldChar w:fldCharType="end"/>');
    const { doc } = await imported(`<w:p>${body}</w:p>`);
    let marks: string[] = ["?"];
    doc.descendants((node) => {
      if (node.isText && node.text === "plain") marks = node.marks.map((mark) => mark.type.name);
      return true;
    });
    expect(marks).toEqual([]);
  });

  it("does not fail an import that must lose nothing: the field's text is kept", async () => {
    const bytes = await docWithBody(`<w:p><w:fldSimple w:instr=" REF _Ref1 \\h ">${text("4.2.1")}</w:fldSimple></w:p>`);
    const { doc } = await importDocx(new ServerEditor({ extensions: [StarterKit] }), bytes, { unsupported: "throw" });
    expect(paragraphs(doc)).toContain("4.2.1");
  });

  it("keeps a simple field's last result the same way", async () => {
    const { doc } = await imported(`<w:p><w:fldSimple w:instr=" REF _Ref1 \\h ">${text("4.2.1")}</w:fldSimple></w:p>`);
    expect(paragraphs(doc)).toContain("4.2.1");
  });

  it("links its result to a HYPERLINK field's target", async () => {
    const { doc } = await imported(`<w:p>${field(' HYPERLINK "https://example.com/terms" ', "the terms")}</w:p>`);
    let href: unknown;
    doc.descendants((node) => {
      if (node.isText && node.text === "the terms") href = node.marks.find((mark) => mark.type.name === "link")?.attrs["href"];
      return true;
    });
    expect(href).toBe("https://example.com/terms");
  });

  it("takes a field nested in its instruction as the text that field shows", async () => {
    const nested = char("begin") + instr(' IF ') + char("begin") + instr(" PAGE ") + char("separate") + text("1") + char("end") +
      instr(' = 1 "first" "later" ') + char("separate") + text("first") + char("end");
    const { doc } = await imported(`<w:p>${nested}</w:p>`);
    expect(paragraphs(doc)).toContain("first");
  });

  it("keeps the text of a field that runs on past its paragraph, and says so", async () => {
    const { doc, report } = await imported(
      `<w:p>${char("begin")}${instr(" TOC \\o ")}${char("separate")}${text("1 Parties")}</w:p>` +
        `<w:p>${text("2 Sale")}${char("end")}</w:p>`,
    );
    expect(paragraphs(doc)).toEqual(expect.arrayContaining(["1 Parties", "2 Sale"]));
    expect(report.entries).toContainEqual(expect.objectContaining({ outcome: "changed", kind: "field", reason: '"TOC" field kept as its last result' }));
  });

  it("reports what sits in a field's instruction that is not its instruction, as Word does not show it", async () => {
    const { doc, report } = await imported(`<w:p>${char("begin")}${instr(" REF _Ref1 ")}${text("stray")}${char("separate")}${text("4.2.1")}${char("end")}</w:p>`);
    expect(paragraphs(doc)).toContain("4.2.1");
    expect(report.entries).toContainEqual(expect.objectContaining({ outcome: "dropped", kind: "text", reason: "inside a field's instruction" }));
  });

  it("reads a HYPERLINK switch written against its argument, and reports a link that names no target", async () => {
    const linked = await imported(`<w:p>${field(' HYPERLINK \\l"_Toc1" ', "Parties")}</w:p>`);
    let href: unknown;
    linked.doc.descendants((node) => {
      if (node.isText && node.text === "Parties") href = node.marks.find((mark) => mark.type.name === "link")?.attrs["href"];
      return true;
    });
    expect(href).toBe("#_Toc1");

    const unlinked = await imported(`<w:p>${field(" HYPERLINK ", "nowhere")}</w:p>`);
    expect(paragraphs(unlinked.doc)).toContain("nowhere");
    expect(unlinked.report.entries).toContainEqual(expect.objectContaining({ outcome: "dropped", kind: "hyperlink", reason: "a HYPERLINK field naming no target; its text is kept" }));
  });

  it("reads its markers and instruction, so none is listed as unread", async () => {
    const { report } = await imported(`<w:p>${field(" PAGE ", "2")}</w:p>`, { trackUnread: true });
    const unread = (report.unread ?? []).filter((element) => /w:(fldChar|instrText)$/.test(element.path));
    expect(unread).toEqual([]);
  });
});
