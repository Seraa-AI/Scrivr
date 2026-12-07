/**
 * A document id travels with the file: an export writes it as a custom
 * document property, and it comes back before anything else is read.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { ServerEditor, StarterKit } from "@scrivr/core";
import type { DocxContext, DocxPackage } from "@scrivr/core";
// Through the barrel, as a host imports them.
import {
  CUSTOM_PROPERTIES_PART,
  DOCUMENT_ID_PROPERTY,
  DocxExportError,
  DocxImportError,
  exportDocx,
  importDocx,
  readDocumentId,
} from "./index";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function editor() {
  return new ServerEditor({
    extensions: [StarterKit],
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Agreement." }] }] },
  });
}

/** The package as text by part, to rewrite one part and zip it again. */
function parts(bytes: Uint8Array): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, strFromU8(data)]));
}

const zip = (files: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));

/** `docProps/custom.xml` exactly as desktop Word 16 saved it, measured on 2026-12-07. */
const WORD_SAVED_CUSTOM_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" ' +
  'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
  '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="ScrivrDocumentId">' +
  "<vt:lpwstr>CUSTOMPROP-2222</vt:lpwstr></property></Properties>";

/** A host's own packager: the least a file needs, plus the id it was handed. */
function packagerWritingTheId(ctx: DocxContext): DocxPackage {
  const id = (ctx.documentId ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return {
    parts: [
      { path: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${CUSTOM_PROPERTIES_PART.path}" ContentType="${CUSTOM_PROPERTIES_PART.contentType}"/></Types>` },
      { path: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${CUSTOM_PROPERTIES_PART.relationshipType}" Target="${CUSTOM_PROPERTIES_PART.path}"/></Relationships>` },
      { path: CUSTOM_PROPERTIES_PART.path, data: `<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="${DOCUMENT_ID_PROPERTY}"><vt:lpwstr>${id}</vt:lpwstr></property></Properties>` },
    ],
  };
}

describe("a document id travels with the file", () => {
  it("writes the host's id, and hands it back before and with the import", async () => {
    const { bytes, documentId } = await exportDocx(editor(), { documentId: "AGR-2026-0042" });

    expect(documentId).toBe("AGR-2026-0042");
    expect(readDocumentId(bytes)).toBe("AGR-2026-0042");
    expect((await importDocx(editor(), bytes)).documentId).toBe("AGR-2026-0042");
  });

  it("makes a UUID when the host gives none, and says which", async () => {
    const { bytes, documentId } = await exportDocx(editor());

    expect(documentId).toMatch(UUID);
    expect(readDocumentId(bytes)).toBe(documentId);
  });

  it("makes a new id on each export without one", async () => {
    const first = await exportDocx(editor());
    const second = await exportDocx(editor());

    expect(first.documentId).not.toBe(second.documentId);
  });

  it("keeps an id with characters XML escapes", async () => {
    const id = `a<b & "c" 'd'>`;
    const { bytes } = await exportDocx(editor(), { documentId: id });

    expect(readDocumentId(bytes)).toBe(id);
  });

  it("is a custom property Word lists, and a valid package part", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);

    expect(files["docProps/custom.xml"]).toContain('name="ScrivrDocumentId"');
    expect(files["docProps/custom.xml"]).toContain("<vt:lpwstr>AGR-1</vt:lpwstr>");
    // The serializer writes attributes in name order.
    expect(files["_rels/.rels"]).toContain(
      'Target="docProps/custom.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties"',
    );
    expect(files["[Content_Types].xml"]).toContain(
      'ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml" PartName="/docProps/custom.xml"',
    );
  });

  it("reads the property as Word saves it", () => {
    const files = parts(readFileSync(new URL("./wordTestFiles/01-administrative-f9355274cbfe.docx", import.meta.url)));
    files["docProps/custom.xml"] = WORD_SAVED_CUSTOM_XML;
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(
      "</Relationships>",
      '<Relationship Id="rIdScrivrTest" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>',
    );

    expect(readDocumentId(zip(files))).toBe("CUSTOMPROP-2222");
  });

  it("finds the properties where the package's relationship points", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-moved" })).bytes);
    files["docProps/elsewhere.xml"] = files["docProps/custom.xml"]!;
    delete files["docProps/custom.xml"];
    files["_rels/.rels"] = files["_rels/.rels"]!.replace('Target="docProps/custom.xml"', 'Target="/docProps/elsewhere.xml"');

    expect(readDocumentId(zip(files))).toBe("AGR-moved");
  });

  it("gives null for a file made outside Scrivr", async () => {
    const bytes = readFileSync(new URL("./wordTestFiles/01-administrative-f9355274cbfe.docx", import.meta.url));

    expect(readDocumentId(bytes)).toBeNull();
    expect((await importDocx(editor(), bytes)).documentId).toBeNull();
  });

  it("gives null when the custom properties hold no Scrivr id", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace('name="ScrivrDocumentId"', 'name="Client"');

    expect(readDocumentId(zip(files))).toBeNull();
  });

  it("gives null when the custom properties are not readable XML", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom.xml"] = "<Properties><property";

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).documentId).toBeNull();
  });

  it("reads relationships written with a namespace prefix", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-prefixed" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!
      .replace("<Relationships xmlns=", "<pr:Relationships xmlns:pr=")
      .replace("</Relationships>", "</pr:Relationships>")
      .replace(/<Relationship /g, "<pr:Relationship ");

    expect(readDocumentId(zip(files))).toBe("AGR-prefixed");
  });

  it("gives null for a property that holds no text, such as a number", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace("<vt:lpwstr>AGR-1</vt:lpwstr>", "<vt:i4>42</vt:i4>");

    expect(readDocumentId(zip(files))).toBeNull();
  });

  it("gives null for a blank id in the file", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace("<vt:lpwstr>AGR-1</vt:lpwstr>", "<vt:lpwstr>  </vt:lpwstr>");

    expect(readDocumentId(zip(files))).toBeNull();
  });

  it("refuses bytes that are not a package", () => {
    expect(() => readDocumentId(strToU8("not a docx"))).toThrow(DocxImportError);
  });

  it("refuses a blank id, which would route the file nowhere", async () => {
    await expect(exportDocx(editor(), { documentId: "   " })).rejects.toThrow(DocxExportError);
  });

  it("refuses an id with characters an XML file cannot hold", async () => {
    await expect(exportDocx(editor(), { documentId: "AGR\u0000-1" })).rejects.toThrow(DocxExportError);
  });

  it("refuses an id that is not a string, as a host's untyped record can give", async () => {
    // A database key reaching JavaScript as a number.
    const options: Parameters<typeof exportDocx>[1] = JSON.parse('{ "documentId": 42 }');

    await expect(exportDocx(editor(), options)).rejects.toThrow(DocxExportError);
  });

  it("hands a host's own packager the id, given or made, and claims it once written", async () => {
    const given = await exportDocx(editor(), { documentId: "AGR-1", overrides: { onFinalize: packagerWritingTheId } });
    const made = await exportDocx(editor(), { overrides: { onFinalize: packagerWritingTheId } });

    expect(given.documentId).toBe("AGR-1");
    expect(readDocumentId(given.bytes)).toBe("AGR-1");
    expect(made.documentId).toMatch(UUID);
    expect(readDocumentId(made.bytes)).toBe(made.documentId);
    expect([...given.diagnostics, ...made.diagnostics]).not.toContainEqual(expect.objectContaining({ code: "document-id-not-written" }));
  });

  it("says so when a host's own packager leaves the id out", async () => {
    const result = await exportDocx(editor(), {
      documentId: "AGR-1",
      overrides: { onFinalize: () => ({ parts: [] }) },
    });

    expect(result.documentId).toBeNull();
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ level: "warning", code: "document-id-not-written" }));
  });

  it("survives a Scrivr round trip when the host passes it back", async () => {
    const first = await exportDocx(editor(), { documentId: "AGR-1" });
    const imported = await importDocx(editor(), first.bytes);
    const again = new ServerEditor({ extensions: [StarterKit], content: imported.doc.toJSON() });

    const second = await exportDocx(again, imported.documentId === null ? {} : { documentId: imported.documentId });

    expect(readDocumentId(second.bytes)).toBe("AGR-1");
  });
});
