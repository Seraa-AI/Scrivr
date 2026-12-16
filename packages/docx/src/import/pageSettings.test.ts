import { describe, it, expect } from "vitest";
import { ServerEditor, type DocxReport } from "@scrivr/core";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { exportDocxBytes } from "../export/export";
import { importDocx } from "./import";

/** An exported one-paragraph document whose body section is `sectPr`, with `body` before it. */
async function docWithSection(sectPr: string, body = ""): Promise<Uint8Array> {
  const entries = unzipSync(await exportDocxBytes(new ServerEditor({ content: "anchor" })));
  const original = strFromU8(entries["word/document.xml"]!);
  const swapped = original.replace(/<w:sectPr[\s\S]*<\/w:sectPr>/, body + sectPr);
  return zipSync({ ...entries, "word/document.xml": strToU8(swapped) });
}

const pageOf = async (sectPr: string, body = "") => {
  const { doc, report } = await importDocx(new ServerEditor(), await docWithSection(sectPr, body));
  return { settings: doc.attrs["pageSettings"], report };
};

const changedReasons = (report: DocxReport, kind: string) =>
  report.entries.filter((e) => e.outcome === "changed" && e.kind === kind).map((e) => e.reason);

/** The sale agreement's section: Letter, 1" margins, header and footer 0.5" from the edge, numbered from 0. */
const AGREEMENT =
  `<w:sectPr><w:pgSz w:h="15840" w:w="12240"/>` +
  `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>` +
  `<w:pgNumType w:start="0"/><w:titlePg/></w:sectPr>`;

describe("DOCX import — the page a document is set on", () => {
  it("carries Word's page size, margins and page-number start onto the document", async () => {
    const { settings } = await pageOf(AGREEMENT);
    expect(settings).toEqual({
      pageWidth: 816,
      pageHeight: 1056,
      margins: { top: 96, right: 96, bottom: 96, left: 96 },
      pageNumberStart: 0,
    });
  });

  it("keeps a twip that is no whole pixel, rather than rounding the page", async () => {
    // A4 with 2.5cm margins: 11906 × 16838 twips, 1417 to the margin.
    const { settings } = await pageOf(
      `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`,
    );
    expect(settings).toMatchObject({ pageWidth: 11906 / 15, pageHeight: 16838 / 15, margins: { left: 1417 / 15 } });
    expect(settings).not.toHaveProperty("pageNumberStart");
  });

  it("takes a landscape page's size as the file gives it, without swapping", async () => {
    const { settings } = await pageOf(
      `<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`,
    );
    expect(settings).toMatchObject({ pageWidth: 1056, pageHeight: 816 });
  });

  it("gives what a section leaves out Word's defaults: Letter and 1\" margins", async () => {
    const { settings } = await pageOf(`<w:sectPr><w:pgMar w:left="720"/></w:sectPr>`);
    expect(settings).toEqual({ pageWidth: 816, pageHeight: 1056, margins: { top: 96, right: 96, bottom: 96, left: 48 } });
  });

  it("reports what the page loses: a gutter, a margin Word holds fixed, and sections before the last", async () => {
    const { settings, report } = await pageOf(
      `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="-1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="360"/></w:sectPr>`,
      `<w:p><w:pPr><w:sectPr><w:pgSz w:w="15840" w:h="12240"/></w:sectPr></w:pPr></w:p>`,
    );
    // A negative top margin is Word's "exactly": the body starts there even under a taller header.
    expect(settings).toMatchObject({ margins: { top: 96 } });
    expect(changedReasons(report, "w:sectPr")).toEqual([
      "gutter ignored",
      "fixed top margin taken as a minimum",
      "an earlier section's page ignored: the document takes its last section's",
    ]);
  });
});

describe("DOCX import — lengths a section writes", () => {
  it("reads a length with a unit, as ECMA-376 allows", async () => {
    const { settings } = await pageOf(
      `<w:sectPr><w:pgSz w:w="8.5in" w:h="11in"/><w:pgMar w:top="2.54cm" w:right="72pt" w:bottom="25.4mm" w:left="6pc"/></w:sectPr>`,
    );
    const inch = expect.closeTo(96, 6);
    expect(settings).toMatchObject({ pageWidth: 816, pageHeight: 1056, margins: { top: inch, right: inch, bottom: inch, left: inch } });
  });

  it("takes Word's default for a length it cannot read, and reports it", async () => {
    const { settings, report } = await pageOf(
      `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="wide" w:bottom="1440" w:left="-720" w:header="-360"/><w:pgNumType w:start="-1"/></w:sectPr>`,
    );
    expect(settings).toEqual({ pageWidth: 816, pageHeight: 1056, margins: { top: 96, right: 96, bottom: 96, left: 96 } });
    expect(changedReasons(report, "w:sectPr")).toEqual([
      `w:pgMar w:right="wide" unreadable: Word's default used`,
      `w:pgMar w:left="-720" unreadable: Word's default used`,
      `w:pgMar w:header="-360" unreadable: Word's default used`,
      `w:pgNumType w:start="-1" unreadable: numbered from 1`,
    ]);
  });

  it("counts a section that ends inside a content control", async () => {
    const { report } = await pageOf(
      AGREEMENT,
      `<w:sdt><w:sdtContent><w:p><w:pPr><w:sectPr><w:pgSz w:w="15840" w:h="12240"/></w:sectPr></w:pPr></w:p></w:sdtContent></w:sdt>`,
    );
    expect(changedReasons(report, "w:sectPr")).toEqual(["an earlier section's page ignored: the document takes its last section's"]);
  });
});

describe("DOCX export — the page a document is set on", () => {
  it("writes the document's page and page-number start back, as import reads them", async () => {
    const pageSettings = { pageWidth: 559, pageHeight: 794, margins: { top: 60, right: 50, bottom: 70, left: 40 }, pageNumberStart: 3 };
    const exporter = new ServerEditor({
      content: { type: "doc", attrs: { pageSettings }, content: [{ type: "paragraph", content: [{ type: "text", text: "A5" }] }] },
    });
    const bytes = await exportDocxBytes(exporter);
    const xml = strFromU8(unzipSync(bytes)["word/document.xml"]!);
    expect(xml).toContain(`<w:pgSz w:h="11910" w:w="8385"/>`);
    expect(xml).toContain(`<w:pgNumType w:start="3"/>`);
    const { doc } = await importDocx(new ServerEditor(), bytes);
    expect(doc.attrs["pageSettings"]).toEqual(pageSettings);
  });

  it("writes its editor's page for a document that sets none", async () => {
    const xml = strFromU8(unzipSync(await exportDocxBytes(new ServerEditor({ content: "plain" })))["word/document.xml"]!);
    // The default page: A4 at 72px margins.
    expect(xml).toContain(`<w:pgSz w:h="16845" w:w="11910"/>`);
    expect(xml).toContain(`w:left="1080"`);
    expect(xml).not.toContain("w:pgNumType");
  });

  it("reports page numbers Word shows in another format", async () => {
    const { report } = await pageOf(`<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgNumType w:fmt="lowerRoman" w:start="1"/></w:sectPr>`);
    expect(changedReasons(report, "w:pgNumType")).toEqual([`"lowerRoman" page numbers shown as plain numbers`]);
  });
});
