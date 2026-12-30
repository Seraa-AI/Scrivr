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
  CUSTOM_PROPERTIES_NOT_KEPT,
  CUSTOM_PROPERTIES_PART,
  customPropertiesPart,
  DOCUMENT_ID_NOT_WRITTEN,
  DOCUMENT_ID_PROPERTY,
  DOCUMENT_ID_UNREADABLE,
  DocxExportError,
  DocxImportError,
  exportDocx,
  importDocx,
  readDocumentId,
} from "./index";
import type { CustomPropertiesPart } from "./index";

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

/**
 * A host's own packager: the least a file needs, plus the id it was handed,
 * written with the part Scrivr builds for it. `override: false` leaves out the
 * part's content type, as a packager can forget to.
 */
function packagerWritingTheId(ctx: DocxContext, { override = true } = {}): DocxPackage {
  const part = customPropertiesPart(ctx.documentId ?? "");
  const types = override ? `<Override PartName="${part.override.partName}" ContentType="${part.override.contentType}"/>` : "";
  return {
    parts: [
      { path: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types}</Types>` },
      { path: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${part.relationship.type}" Target="${part.relationship.target}"/></Relationships>` },
      { path: part.path, data: part.data },
    ],
  };
}

/** A Word file whose custom properties are `customXml`, related as Word relates them. */
function wordFileWithProperties(customXml: string): Uint8Array {
  const files = parts(readFileSync(new URL("./wordTestFiles/01-administrative-f9355274cbfe.docx", import.meta.url)));
  files["docProps/custom.xml"] = customXml;
  files["_rels/.rels"] = files["_rels/.rels"]!.replace(
    "</Relationships>",
    '<Relationship Id="rIdScrivrTest" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>',
  );
  return zip(files);
}

/** Word's saved properties, holding `value` as the id's text exactly as Word wrote it. */
const wordSavedId = (value: string) => WORD_SAVED_CUSTOM_XML.replace("CUSTOMPROP-2222", value);

const UNREADABLE = expect.objectContaining({ level: "warning", code: DOCUMENT_ID_UNREADABLE });
const NOT_KEPT = expect.objectContaining({ level: "warning", code: CUSTOM_PROPERTIES_NOT_KEPT });
const NOT_WRITTEN = expect.objectContaining({ level: "warning", code: DOCUMENT_ID_NOT_WRITTEN });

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
    expect(readDocumentId(wordFileWithProperties(WORD_SAVED_CUSTOM_XML))).toBe("CUSTOMPROP-2222");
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
    const imported = await importDocx(editor(), bytes);
    expect(imported.documentId).toBeNull();
    // A file with no id is not a damaged one.
    expect(imported.diagnostics).not.toContainEqual(UNREADABLE);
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
    const imported = await importDocx(editor(), zip(files));
    expect(imported.documentId).toBeNull();
    // Scrivr's file, but damaged: a person has to look, so it can't read as one with no id.
    expect(imported.diagnostics).toContainEqual(UNREADABLE);
  });

  it("warns when the package's relationships are damaged, though the properties are whole", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["_rels/.rels"] = "<Relationships><Relationship";

    expect(readDocumentId(zip(files))).toBeNull();
    const imported = await importDocx(editor(), zip(files));
    expect(imported.documentId).toBeNull();
    // The relationships that would point to the id can't be read, so this may be Scrivr's file.
    expect(imported.diagnostics).toContainEqual(UNREADABLE);
  });

  it("warns when the package's relationships are empty or not relationships at all", async () => {
    for (const rels of ["", "not xml", "<Foo/>", "\u0000\u0001binary"]) {
      const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
      files["_rels/.rels"] = rels;

      expect(readDocumentId(zip(files))).toBeNull();
      expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
    }
  });

  it("warns when the id is there twice, rather than pick one", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace(
      "</Properties>",
      '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="ScrivrDocumentId"><vt:lpwstr>AGR-2</vt:lpwstr></property></Properties>',
    );

    expect(readDocumentId(zip(files))).toBeNull();
    const imported = await importDocx(editor(), zip(files));
    expect(imported.documentId).toBeNull();
    expect(imported.diagnostics).toContainEqual(UNREADABLE);
  });

  it("warns when the package points to custom properties twice, rather than read one", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom2.xml"] = files["docProps/custom.xml"]!;
    const rel = files["_rels/.rels"]!.match(/<Relationship [^>]*custom\.xml"[^>]*\/>/)?.[0];
    if (!rel) throw new Error("expected the custom properties relationship");
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(
      "</Relationships>",
      `${rel.replace(/Id="[^"]*"/, 'Id="rIdSecond"').replace("custom.xml", "custom2.xml")}</Relationships>`,
    );

    expect(readDocumentId(zip(files))).toBeNull();
    const imported = await importDocx(editor(), zip(files));
    expect(imported.documentId).toBeNull();
    expect(imported.diagnostics).toContainEqual(UNREADABLE);
  });

  it("warns when the package's relationships are missing but its custom properties hold an id", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    delete files["_rels/.rels"];

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
  });

  it("warns when nothing points to custom properties the package holds", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(/<Relationship [^>]*custom-properties"[^>]*\/>/, "");

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
  });

  it("gives null without a warning for custom properties nothing points to that hold no id, as another writer's may", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(/<Relationship [^>]*custom-properties"[^>]*\/>/, "");
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace('name="ScrivrDocumentId"', 'name="Department"');

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).not.toContainEqual(UNREADABLE);
  });

  it("warns when custom properties nothing points to won't parse, as they may hold the id", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(/<Relationship [^>]*custom-properties"[^>]*\/>/, "");
    files["docProps/custom.xml"] = "not xml";

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
  });

  it("names the other custom properties an export drops, even when the pointer to them is damaged", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(/<Relationship [^>]*custom-properties"[^>]*\/>/, "");
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace(
      "</Properties>",
      '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="Department"><vt:lpwstr>Legal</vt:lpwstr></property></Properties>',
    );

    const { diagnostics } = await importDocx(editor(), zip(files));
    expect(diagnostics).toContainEqual(UNREADABLE);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ code: CUSTOM_PROPERTIES_NOT_KEPT, message: expect.stringContaining("Department") }),
    );
  });

  it("says the custom properties part is missing when the package points to one it doesn't hold", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    delete files["docProps/custom.xml"];

    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(
      expect.objectContaining({ code: DOCUMENT_ID_UNREADABLE, message: expect.stringContaining("is not in the package") }),
    );
  });

  it("reads the id through the Strict OOXML relationship type, as Word's Strict Open XML format writes it", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-strict" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties",
      "http://purl.oclc.org/ooxml/officeDocument/relationships/customProperties",
    );

    expect(readDocumentId(zip(files))).toBe("AGR-strict");
    expect((await importDocx(editor(), zip(files))).diagnostics).not.toContainEqual(UNREADABLE);
  });

  it.each([
    ["no Target", (rel: string) => rel.replace(/ Target="[^"]*"/, "")],
    ["no Id", (rel: string) => rel.replace(/ Id="[^"]*"/, "")],
  ])("warns when the custom-properties relationship has %s", async (_, damage) => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["_rels/.rels"] = files["_rels/.rels"]!.replace(/<Relationship [^>]*custom-properties"[^>]*\/>/, damage);

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
  });

  it("warns when two custom-properties relationships share one Id, rather than read the later", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/other.xml"] = files["docProps/custom.xml"]!.replace("AGR-1", "AGR-2");
    const rel = files["_rels/.rels"]!.match(/<Relationship [^>]*custom-properties"[^>]*\/>/)?.[0];
    if (!rel) throw new Error("expected the custom properties relationship");
    files["_rels/.rels"] = files["_rels/.rels"]!.replace("</Relationships>", `${rel.replace("docProps/custom.xml", "docProps/other.xml")}</Relationships>`);

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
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
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
  });

  it("gives null for an id whose value holds markup, rather than read its text as the id", async () => {
    for (const value of ["AGR<b>-1</b>", "<b>AGR-1</b>"]) {
      const bytes = wordFileWithProperties(wordSavedId(value));

      expect(readDocumentId(bytes)).toBeNull();
      expect((await importDocx(editor(), bytes)).diagnostics).toContainEqual(UNREADABLE);
    }
  });

  it("gives null for a blank id in the file", async () => {
    const files = parts((await exportDocx(editor(), { documentId: "AGR-1" })).bytes);
    files["docProps/custom.xml"] = files["docProps/custom.xml"]!.replace("<vt:lpwstr>AGR-1</vt:lpwstr>", "<vt:lpwstr>  </vt:lpwstr>");

    expect(readDocumentId(zip(files))).toBeNull();
    expect((await importDocx(editor(), zip(files))).diagnostics).toContainEqual(UNREADABLE);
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

  it("refuses a null id rather than make a new one, which would re-id a known file", async () => {
    // A record that lost its id; leaving the option out is how a host asks for a new one.
    const options: Parameters<typeof exportDocx>[1] = JSON.parse('{ "documentId": null }');

    await expect(exportDocx(editor(), options)).rejects.toThrow(DocxExportError);
  });

  it("hands a host's own packager the id, given or made, and claims it once written", async () => {
    const given = await exportDocx(editor(), { documentId: "AGR-1", overrides: { onFinalize: packagerWritingTheId } });
    const made = await exportDocx(editor(), { overrides: { onFinalize: packagerWritingTheId } });

    expect(given.documentId).toBe("AGR-1");
    expect(readDocumentId(given.bytes)).toBe("AGR-1");
    expect(made.documentId).toMatch(UUID);
    expect(readDocumentId(made.bytes)).toBe(made.documentId);
    expect([...given.diagnostics, ...made.diagnostics]).not.toContainEqual(NOT_WRITTEN);
  });

  it("says so when a host's own packager leaves the id out", async () => {
    const result = await exportDocx(editor(), {
      documentId: "AGR-1",
      overrides: { onFinalize: () => ({ parts: [] }) },
    });

    expect(result.documentId).toBeNull();
    expect(result.diagnostics).toContainEqual(NOT_WRITTEN);
  });

  it("survives a Scrivr round trip when the host passes it back", async () => {
    const first = await exportDocx(editor(), { documentId: "AGR-1" });
    const imported = await importDocx(editor(), first.bytes);
    const again = new ServerEditor({ extensions: [StarterKit], content: imported.doc.toJSON() });

    const second = await exportDocx(again, imported.documentId === null ? {} : { documentId: imported.documentId });

    expect(readDocumentId(second.bytes)).toBe("AGR-1");
  });
});

describe("an id in the form Word saves it", () => {
  it("reads a carriage return Word escaped", () => {
    // Measured in desktop Word 16: "a\r\nb" and "a\rb" were saved this way.
    expect(readDocumentId(wordFileWithProperties(wordSavedId("a_x000d_\nb")))).toBe("a\r\nb");
    expect(readDocumentId(wordFileWithProperties(wordSavedId("a_x000d_b")))).toBe("a\rb");
  });

  it("writes a carriage return as Word does, so the id reads back as given", async () => {
    for (const id of ["a\r\nb", "a\rb"]) {
      const { bytes, documentId } = await exportDocx(editor(), { documentId: id });

      expect(parts(bytes)["docProps/custom.xml"]).toContain("_x000D_");
      expect(documentId).toBe(id);
      expect(readDocumentId(bytes)).toBe(id);
    }
  });

  it("keeps an id that holds the escape form itself", async () => {
    // Word decodes an unescaped "_x0041_" when it opens the file: "AGR_x0041_1" came back "AGRA1".
    const { bytes } = await exportDocx(editor(), { documentId: "AGR_x0041_1" });

    expect(parts(bytes)["docProps/custom.xml"]).toContain("AGR_x005F_x0041_1");
    expect(readDocumentId(bytes)).toBe("AGR_x0041_1");
  });

  it("gives null for an escape naming a character no file holds, which could not be exported again", async () => {
    const bytes = wordFileWithProperties(wordSavedId("AGR_xD800_1"));

    expect(readDocumentId(bytes)).toBeNull();
    expect((await importDocx(editor(), bytes)).diagnostics).toContainEqual(UNREADABLE);
  });

  it("decodes an escape in either case, and what it decodes to is not read again", () => {
    expect(readDocumentId(wordFileWithProperties(wordSavedId("A_x005f_x0042_")))).toBe("A_x0042_");
  });
});

describe("custom properties an export does not keep", () => {
  const withMatterNumber = WORD_SAVED_CUSTOM_XML.replace(
    "</Properties>",
    '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="MatterNumber"><vt:lpwstr>M-77</vt:lpwstr></property></Properties>',
  );

  it("names the ones besides the id, which the next export won't carry", async () => {
    const imported = await importDocx(editor(), wordFileWithProperties(withMatterNumber));

    expect(imported.documentId).toBe("CUSTOMPROP-2222");
    expect(imported.diagnostics).toContainEqual(NOT_KEPT);
    expect(imported.diagnostics.find((d) => d.code === CUSTOM_PROPERTIES_NOT_KEPT)?.message).toContain("MatterNumber");
  });

  it("says nothing when the id is all there is", async () => {
    const imported = await importDocx(editor(), wordFileWithProperties(WORD_SAVED_CUSTOM_XML));

    expect(imported.documentId).toBe("CUSTOMPROP-2222");
    expect(imported.diagnostics).not.toContainEqual(NOT_KEPT);
  });
});

describe("a host's packager and the part Scrivr builds for it", () => {
  it("is named through the package entry, with the property it writes", () => {
    const part: CustomPropertiesPart = customPropertiesPart("AGR-1");

    expect(DOCUMENT_ID_PROPERTY).toBe("ScrivrDocumentId");
    // Apps match on these strings; changing one breaks them.
    expect([DOCUMENT_ID_UNREADABLE, CUSTOM_PROPERTIES_NOT_KEPT, DOCUMENT_ID_NOT_WRITTEN]).toEqual([
      "document-id-unreadable",
      "custom-properties-not-kept",
      "document-id-not-written",
    ]);
    expect(part.data).toContain(`name="${DOCUMENT_ID_PROPERTY}"`);
  });

  it("names the part, its relationship and its content type, and escapes the id as an export does", () => {
    const part = customPropertiesPart(`a<b & "c"\r\n_x0041_`);

    expect(part.path).toBe(CUSTOM_PROPERTIES_PART.path);
    expect(part.override).toEqual({ partName: "/docProps/custom.xml", contentType: CUSTOM_PROPERTIES_PART.contentType });
    expect(part.relationship).toEqual({ type: CUSTOM_PROPERTIES_PART.relationshipType, target: CUSTOM_PROPERTIES_PART.path });
    expect(part.data).toContain("a&lt;b &amp;");
    expect(part.data).toContain("_x000D_");
    expect(part.data).toContain("_x005F_x0041_");
  });

  it("claims no id when the package leaves out the part's content type", async () => {
    const result = await exportDocx(editor(), {
      documentId: "AGR-1",
      overrides: { onFinalize: (ctx) => packagerWritingTheId(ctx, { override: false }) },
    });

    // The id is in the file; only the missing content type stops the claim.
    expect(readDocumentId(result.bytes)).toBe("AGR-1");
    // Word repairs such a package by dropping the part, and the id with it.
    expect(result.documentId).toBeNull();
    expect(result.diagnostics).toContainEqual(NOT_WRITTEN);
  });
});
