import { describe, it, expect } from "vitest";
import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { ServerEditor, StarterKit } from "@scrivr/core";
import { applyImportedDocument, exportDocx, importDocx } from "@scrivr/docx";
import { HeaderFooter } from "./HeaderFooter";
import { getHeaderFooterPolicy } from "./getPolicy";
import type { HeaderFooterContent, HeaderFooterPolicy } from "./types";
import { TrackChanges } from "../track-changes/TrackChanges";
import { TrackChangesStatus } from "../track-changes/types";

/**
 * Round-trip: a doc with headers/footers exports to DOCX, then imports back
 * with its chrome intact — text, page-number tokens, images, and
 * different-first-page all reconstruct onto `doc.attrs.headerFooter`.
 */

// 1×1 transparent PNG.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function para(text: string): HeaderFooterContent {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

async function roundTrip(policy: HeaderFooterPolicy): Promise<HeaderFooterPolicy | null> {
  const out = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
  out.setContent({
    type: "doc",
    attrs: { headerFooter: policy },
    content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
  });
  const { bytes } = await exportDocx(out);

  const back = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
  const { doc } = await importDocx(back, bytes);
  return getHeaderFooterPolicy(doc);
}

describe("header/footer DOCX round-trip", () => {
  it("reconstructs header text, footer page number, and different-first-page", async () => {
    const footer: HeaderFooterContent = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "pageNumber" }] }],
    };
    const policy = await roundTrip({
      enabled: true,
      differentFirstPage: true,
      differentOddEven: false,
      defaultHeader: { content: para("My Header") },
      defaultFooter: { content: footer },
      firstPageHeader: { content: para("First Header") },
    });

    expect(policy).not.toBeNull();
    expect(policy!.enabled).toBe(true);
    expect(policy!.differentFirstPage).toBe(true);

    // Header text survives.
    expect(JSON.stringify(policy!.defaultHeader!.content)).toContain("My Header");
    // First-page slot survives.
    expect(JSON.stringify(policy!.firstPageHeader!.content)).toContain("First Header");
    // The page-number token comes back as a live node, not static text.
    expect(JSON.stringify(policy!.defaultFooter!.content)).toContain("pageNumber");
  });

  it("reconstructs an image inside a header", async () => {
    const header: HeaderFooterContent = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "image", attrs: { src: PNG } }] }],
    };
    const policy = await roundTrip({
      enabled: true,
      differentFirstPage: false,
      differentOddEven: false,
      defaultHeader: { content: header },
    });

    expect(policy).not.toBeNull();
    const json = JSON.stringify(policy!.defaultHeader!.content);
    expect(json).toContain("\"image\"");
    // The image src materializes back to a data URL (part-scoped rels resolved).
    expect(json).toContain("data:image/png");
  });

  it("reconstructs odd/even chrome via <w:evenAndOddHeaders>", async () => {
    const policy = await roundTrip({
      enabled: true,
      differentFirstPage: false,
      differentOddEven: true,
      defaultHeader: { content: para("Odd Header") },
      evenPageHeader: { content: para("Even Header") },
    });

    expect(policy).not.toBeNull();
    expect(policy!.differentOddEven).toBe(true);
    expect(JSON.stringify(policy!.defaultHeader!.content)).toContain("Odd Header");
    expect(JSON.stringify(policy!.evenPageHeader!.content)).toContain("Even Header");
  });

  it("gates first-page chrome on <w:titlePg>, not the reference", async () => {
    // Export a doc with a first-page header (writes both the reference AND
    // <w:titlePg/>), then strip <w:titlePg/> from the document. A first
    // reference without titlePg is inactive → differentFirstPage must be false.
    const out = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    out.setContent({
      type: "doc",
      attrs: {
        headerFooter: {
          enabled: true,
          differentFirstPage: true,
          differentOddEven: false,
          defaultHeader: { content: para("Default Header") },
          firstPageHeader: { content: para("First Header") },
        },
      },
      content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
    });
    const { bytes } = await exportDocx(out);

    const entries = unzipSync(bytes);
    const doc = strFromU8(entries["word/document.xml"]!);
    expect(doc).toContain("<w:titlePg");
    entries["word/document.xml"] = strToU8(doc.replace(/<w:titlePg\s*\/>/, ""));
    const stripped = zipSync(entries);

    const back = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    const { doc: imported } = await importDocx(back, stripped);
    const policy = getHeaderFooterPolicy(imported);

    expect(policy).not.toBeNull();
    expect(policy!.differentFirstPage).toBe(false);
  });

  it("keeps a field it does not build as Word last showed it, and says so", async () => {
    const out = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    out.setContent({
      type: "doc",
      attrs: {
        headerFooter: {
          enabled: true,
          differentFirstPage: false,
          differentOddEven: false,
          defaultHeader: { content: para("Header") },
        },
      },
      content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
    });
    const { bytes } = await exportDocx(out);
    const entries = unzipSync(bytes);
    const headerPath = Object.keys(entries).find((p) => /^word\/header\d+\.xml$/.test(p))!;
    const header = strFromU8(entries[headerPath]!);
    entries[headerPath] = strToU8(
      header.replace("</w:p>", '<w:fldSimple w:instr=" STYLEREF 1 "><w:r><w:t>Title</w:t></w:r></w:fldSimple></w:p>'),
    );

    const back = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    const result = await importDocx(back, zipSync(entries));
    expect(JSON.stringify(getHeaderFooterPolicy(result.doc)?.defaultHeader?.content)).toContain('"text":"HeaderTitle"');
    expect(result.report.entries).toContainEqual(expect.objectContaining({ outcome: "changed", kind: "field", reason: '"STYLEREF" field kept as its last result' }));
  });

  it("reads a footer's complex PAGE and NUMPAGES fields as live page numbers, not the numbers Word last showed", async () => {
    const out = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    out.setContent({
      type: "doc",
      attrs: { headerFooter: { enabled: true, differentFirstPage: false, differentOddEven: false, defaultFooter: { content: para("Footer") } } },
      content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
    });
    const { bytes } = await exportDocx(out);
    const entries = unzipSync(bytes);
    const footerPath = Object.keys(entries).find((p) => /^word\/footer\d+\.xml$/.test(p))!;
    const run = (inner: string) => `<w:r>${inner}</w:r>`;
    const field = (instr: string, shown: string) =>
      run('<w:fldChar w:fldCharType="begin"/>') + run(`<w:instrText xml:space="preserve">${instr}</w:instrText>`) +
      run('<w:fldChar w:fldCharType="separate"/>') + run(`<w:t>${shown}</w:t>`) + run('<w:fldChar w:fldCharType="end"/>');
    entries[footerPath] = strToU8(strFromU8(entries[footerPath]!).replace(
      /<w:p>.*<\/w:p>/s,
      `<w:p>${run('<w:t xml:space="preserve">Page </w:t>')}${field(" PAGE ", "2")}${run('<w:t xml:space="preserve"> of </w:t>')}${field(" NUMPAGES  ", "13")}</w:p>`,
    ));

    const { doc } = await importDocx(new ServerEditor({ extensions: [StarterKit, HeaderFooter] }), zipSync(entries));
    const footer = JSON.stringify(getHeaderFooterPolicy(doc)?.defaultFooter?.content);
    expect(footer).toContain('"type":"pageNumber"');
    expect(footer).toContain('"type":"totalPages"');
    expect(footer).not.toMatch(/"text":"(2|13)"/);
  });

  it("leaves a plain document with no headerFooter attr", async () => {
    const back = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    const out = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    out.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }] });
    const { bytes } = await exportDocx(out);
    const { doc } = await importDocx(back, bytes);
    expect(getHeaderFooterPolicy(doc)).toBeNull();
  });
});

/**
 * Importing is two steps, and the second one is where the chrome was lost.
 * `importDocx` reconstructs the policy onto the document it returns; putting
 * that document into an editor has to carry it across, or a file's headers
 * parse perfectly and then land nowhere a reader can see.
 */
describe("putting an imported document into an editor", () => {
  it("keeps the header and footer the file described", async () => {
    const source = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    source.setContent({
      type: "doc",
      attrs: {
        headerFooter: {
          enabled: true,
          differentFirstPage: false,
          differentOddEven: false,
          defaultHeader: { content: para("MASTER SERVICES AGREEMENT") },
          defaultFooter: { content: para("Confidential") },
        },
      },
      content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
    });
    const { bytes } = await exportDocx(source);

    const target = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    const { doc } = await importDocx(target, bytes);
    applyImportedDocument(target, doc);

    const policy = getHeaderFooterPolicy(target.getState().doc);
    expect(policy?.enabled).toBe(true);
    expect(JSON.stringify(policy?.defaultHeader)).toContain("MASTER SERVICES AGREEMENT");
    expect(JSON.stringify(policy?.defaultFooter)).toContain("Confidential");
    // The body still arrives too — the attributes must not cost the content.
    expect(target.getState().doc.textContent).toContain("Body");
  });

  it("clears chrome the incoming file does not have", async () => {
    const plain = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    plain.setContent({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Plain" }] }],
    });
    const { bytes } = await exportDocx(plain);

    const target = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    target.setContent({
      type: "doc",
      attrs: {
        headerFooter: {
          enabled: true,
          differentFirstPage: false,
          differentOddEven: false,
          defaultHeader: { content: para("Stale") },
        },
      },
      content: [{ type: "paragraph", content: [{ type: "text", text: "Old" }] }],
    });
    const { doc } = await importDocx(target, bytes);
    applyImportedDocument(target, doc);

    expect(getHeaderFooterPolicy(target.getState().doc)).toBeNull();
  });

  it("loads as authoritative content when track changes is enabled", async () => {
    const source = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    source.setContent({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Imported" }] }],
    });
    const { bytes } = await exportDocx(source);

    const target = new ServerEditor({
      extensions: [
        StarterKit,
        HeaderFooter,
        TrackChanges.configure({ initialStatus: TrackChangesStatus.enabled }),
      ],
    });
    target.setContent({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Old" }] }],
    });
    const { doc } = await importDocx(target, bytes);
    applyImportedDocument(target, doc);

    expect(target.getState().doc.textContent).toBe("Imported");
    const trackedMarks: string[] = [];
    target.getState().doc.descendants((node) => {
      for (const mark of node.marks) {
        if (mark.type.name === "trackedInsert" || mark.type.name === "trackedDelete") {
          trackedMarks.push(mark.type.name);
        }
      }
    });
    expect(trackedMarks).toEqual([]);
  });
});

describe("header/footer DOCX import — where the bands sit", () => {
  it("places them at the section's header and footer distances, with no gap of Scrivr's own", async () => {
    const exporter = new ServerEditor({
      extensions: [StarterKit, HeaderFooter],
      content: {
        type: "doc",
        attrs: {
          headerFooter: {
            enabled: true, differentFirstPage: false, differentOddEven: false,
            defaultHeader: { content: para("Head") },
            defaultFooter: { content: para("Foot") },
          },
        },
        content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
      },
    });
    const entries = unzipSync((await exportDocx(exporter)).bytes);
    const xml = strFromU8(entries["word/document.xml"]!)
      .replace(/w:header="\d+"/, 'w:header="360"')
      .replace(/w:footer="\d+"/, 'w:footer="540"');
    const importer = new ServerEditor({ extensions: [StarterKit, HeaderFooter] });
    const { doc } = await importDocx(importer, zipSync({ ...entries, "word/document.xml": strToU8(xml) }));
    const policy = getHeaderFooterPolicy(doc);
    expect(policy?.defaultHeader).toMatchObject({ marginTop: 24, margin: 0 });
    expect(policy?.defaultFooter).toMatchObject({ marginBottom: 36, margin: 0 });
  });

  it("writes a band's distance back as the section's", async () => {
    const exporter = new ServerEditor({
      extensions: [StarterKit, HeaderFooter],
      content: {
        type: "doc",
        attrs: {
          headerFooter: {
            enabled: true, differentFirstPage: false, differentOddEven: false,
            defaultHeader: { content: para("Head"), marginTop: 24 },
            defaultFooter: { content: para("Foot"), marginBottom: 36 },
          },
        },
        content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
      },
    });
    const xml = strFromU8(unzipSync((await exportDocx(exporter)).bytes)["word/document.xml"]!);
    expect(xml).toContain(`w:header="360"`);
    expect(xml).toContain(`w:footer="540"`);
  });

  it("writes a band that sets no distance at the page's margin, where layout shows it", async () => {
    const exporter = new ServerEditor({
      extensions: [StarterKit, HeaderFooter],
      content: {
        type: "doc",
        attrs: {
          pageSettings: { pageWidth: 816, pageHeight: 1056, margins: { top: 72, right: 96, bottom: 60, left: 96 } },
          headerFooter: {
            enabled: true, differentFirstPage: false, differentOddEven: false,
            defaultHeader: { content: para("Head") },
            defaultFooter: { content: para("Foot") },
          },
        },
        content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
      },
    });
    const xml = strFromU8(unzipSync((await exportDocx(exporter)).bytes)["word/document.xml"]!);
    expect(xml).toContain(`w:header="1080"`);
    expect(xml).toContain(`w:footer="900"`);
  });

  it("writes the default band's distance, not another band's, when it sets none", async () => {
    const exporter = new ServerEditor({
      extensions: [StarterKit, HeaderFooter],
      content: {
        type: "doc",
        attrs: {
          pageSettings: { pageWidth: 816, pageHeight: 1056, margins: { top: 72, right: 96, bottom: 72, left: 96 } },
          headerFooter: {
            enabled: true, differentFirstPage: true, differentOddEven: false,
            defaultHeader: { content: para("Head") },
            firstPageHeader: { content: para("Cover"), marginTop: 24 },
          },
        },
        content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
      },
    });
    const { bytes, report } = await exportDocx(exporter);
    expect(strFromU8(unzipSync(bytes)["word/document.xml"]!)).toContain(`w:header="1080"`);
    // Word keeps one distance a section: the cover's 24px is lost, and says so.
    expect(report.entries.filter((e) => e.outcome === "changed" && e.kind === "w:pgMar").map((e) => e.reason))
      .toEqual(["headers at different distances from the edge written at one"]);
  });

  it("reports nothing for bands at one distance, or one the policy does not use", async () => {
    const exporter = new ServerEditor({
      extensions: [StarterKit, HeaderFooter],
      content: {
        type: "doc",
        attrs: {
          headerFooter: {
            enabled: true, differentFirstPage: false, differentOddEven: false,
            defaultHeader: { content: para("Head") },
            firstPageHeader: { content: para("Cover"), marginTop: 24 },
          },
        },
        content: [{ type: "paragraph", content: [{ type: "text", text: "Body" }] }],
      },
    });
    const { report } = await exportDocx(exporter);
    expect(report.entries.filter((e) => e.kind === "w:pgMar")).toEqual([]);
  });
});
