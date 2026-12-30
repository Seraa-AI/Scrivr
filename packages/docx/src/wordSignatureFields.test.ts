/**
 * A Word signature fills the field whose signature line it signed: with the
 * signer's picture when it prints, else their typed text, dated when Word
 * says it was signed. Only an intact signature fills a field — a broken or
 * unchecked one is still returned as evidence, but a filled field would
 * print as signed.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Field, ServerEditor, StarterKit, createSnapshot, fieldKindsOf } from "@scrivr/core";
import { applyImportedDocument, importDocx } from "./index";
import { signPackage } from "./__tests__/signatures/signPackage";

const extensions = [StarterKit, Field];
const importFresh = (bytes: Uint8Array) => importDocx(new ServerEditor({ extensions }), bytes);

const POI_SIGNED = new Uint8Array(readFileSync(new URL("./__tests__/signatures/poi-signed.docx", import.meta.url)));
/** The GUID of the client's signature line in the POI-signed contract. */
const CLIENT_LINE = "{4B44CD46-F0C7-4C4E-A412-1A9B091C5F0A}";
/** Every part the document is imported from, so a signature over them fills its field. */
const DOCUMENT_PARTS = ["word/document.xml", "word/_rels/document.xml.rels", "word/numbering.xml", "word/settings.xml", "word/styles.xml"];
/** When the test signer says it signed. */
const SIGNED_HERE_AT = "2026-12-11T09:00:00.000Z";

/** A JPEG's opening bytes, base64: what `safeDrawingUrl` reads a JPEG by. */
const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQ==";
/** An EMF record header, base64: the picture Word itself draws, which a PDF can't embed. */
const EMF = "AQAAAGwAAAAAAAAAAAAAAA==";

const codes = (diagnostics: readonly { code: string }[]) => diagnostics.map((d) => d.code);

function poiSignatureImage(): string {
  const signature = strFromU8(unzipSync(POI_SIGNED)["_xmlsignatures/sig1.xml"]!);
  const image = /<SignatureImage>([^<]*)<\/SignatureImage>/.exec(signature)?.[1];
  if (!image) throw new Error("the POI fixture has no SignatureImage");
  return image;
}

describe("a Word signature fills its field", () => {
  it("with the signer's picture, when it opens as a PNG, dated when Word says it was signed", async () => {
    const { fieldValues, wordSignatures } = await importFresh(POI_SIGNED);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(fieldValues["client-signature"]).toEqual({
      kind: "image",
      src: `data:image/png;base64,${poiSignatureImage()}`,
      signedAt: "2026-12-09T07:19:25.000Z",
    });
  });

  it("with a JPEG picture as a JPEG", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signatureImage: JPEG });

    const { fieldValues } = await importFresh(bytes);

    expect(fieldValues["client-signature"]).toEqual({ kind: "image", src: `data:image/jpeg;base64,${JPEG}`, signedAt: SIGNED_HERE_AT });
  });

  it("with what the signer typed, when there is no picture", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS });

    const { fieldValues } = await importFresh(bytes);

    expect(fieldValues["client-signature"]).toEqual({ kind: "text", text: "Test Signer", signedAt: SIGNED_HERE_AT });
  });

  it("with what the signer typed, when the picture is one a PDF can't print, and says the picture was left out", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signatureImage: EMF });

    const { fieldValues, diagnostics } = await importFresh(bytes);

    expect(fieldValues["client-signature"]).toEqual({ kind: "text", text: "Test Signer", signedAt: SIGNED_HERE_AT });
    const warning = diagnostics.find((d) => d.code === "word-signature-image-not-printable");
    expect(warning?.message).toContain("what the signer typed");
  });

  it("not at all when the picture can't print and nothing was typed, and says so", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signatureText: null, signatureImage: EMF });

    const { fieldValues, wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(fieldValues["client-signature"]).toBeUndefined();
    const warning = diagnostics.find((d) => d.code === "word-signature-image-not-printable");
    expect(warning?.message).toContain("_xmlsignatures/sig1.xml");
    expect(warning?.message).toContain("left empty");
  });

  it("not even with a name typed into its field in Word, when the signature has nothing to show", async () => {
    const files = unzipSync(POI_SIGNED);
    const document = strFromU8(files["word/document.xml"]!);
    const typed = document.replace("<w:sdtContent><w:r><w:pict>", "<w:sdtContent><w:r><w:t>Mallory</w:t></w:r><w:r><w:pict>");
    if (typed === document) throw new Error("expected the signature line's content control");
    files["word/document.xml"] = strToU8(typed);
    const bytes = await signPackage(zipSync(files), { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signatureText: null });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it("not at all when there is no picture and nothing was typed, and says the signature has nothing to show", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signatureText: null });

    const { fieldValues, diagnostics } = await importFresh(bytes);

    expect(fieldValues["client-signature"]).toBeUndefined();
    expect(codes(diagnostics)).toContain("word-signature-nothing-to-show");
    expect(codes(diagnostics)).not.toContain("word-signature-image-not-printable");
  });
});

describe("a Word signature leaves its field empty", () => {
  it("when it is broken, though it is still returned", async () => {
    const files = unzipSync(POI_SIGNED);
    files["word/document.xml"] = strToU8(strFromU8(files["word/document.xml"]!).replace("Client signature: ", "Client signaturE: "));

    const { fieldValues, wordSignatures } = await importFresh(zipSync(files));

    expect(wordSignatures[0]?.status.kind).toBe("broken");
    expect(wordSignatures[0]?.fieldId).toBe("client-signature");
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it("when it is broken, even of a name typed into its field in Word", async () => {
    const files = unzipSync(POI_SIGNED);
    const document = strFromU8(files["word/document.xml"]!);
    const typed = document.replace("<w:sdtContent><w:r><w:pict>", "<w:sdtContent><w:r><w:t>Mallory</w:t></w:r><w:r><w:pict>");
    if (typed === document) throw new Error("expected the signature line's content control");
    files["word/document.xml"] = strToU8(typed);

    const { fieldValues, wordSignatures } = await importFresh(zipSync(files));

    expect(wordSignatures[0]?.status.kind).toBe("broken");
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it("when it is unchecked", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: [] });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status.kind).toBe("unchecked");
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it("when it does not cover the part naming its signature line: the line could have been moved to another field", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: ["word/numbering.xml", "word/settings.xml", "word/styles.xml"] });

    const { fieldValues, wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(fieldValues["client-signature"]).toBeUndefined();
    const warning = diagnostics.find((d) => d.code === "word-signature-uncovered-parts");
    expect(warning?.message).toContain("word/document.xml");
    expect(warning?.message).toContain("left empty");
  });

  it("when it holds a second picture, one it did not sign: no picture is shown as signed", async () => {
    const bytes = await signPackage(POI_SIGNED, {
      setupId: CLIENT_LINE,
      parts: DOCUMENT_PARTS,
      signatureImage: poiSignatureImage(),
      afterSigning: (xml) => xml.replace("<SignedInfo>", `<Object><SignatureImage>${JPEG}</SignatureImage></Object><SignedInfo>`),
    });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("2 SignatureImage") });
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it("when the only picture it holds is outside what it signs", async () => {
    const bytes = await signPackage(POI_SIGNED, {
      setupId: CLIENT_LINE,
      parts: DOCUMENT_PARTS,
      afterSigning: (xml) => xml.replace("</Signature>", `<Object><SignatureImage>${JPEG}</SignatureImage></Object></Signature>`),
    });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("SignatureImage is outside") });
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it.each([[["Ann Lee", "Mallory"]], [["Ann Lee", "Mallory", "Trent"]]])("when intact signatures by %j are on its line, and says so once: anyone can add another", async (signers) => {
    const signed = await Promise.all(
      signers.map((signatureText) => signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signatureText })),
    );
    const files = unzipSync(signed[0]!);
    const rels = "_xmlsignatures/_rels/origin.sigs.rels";
    signed.forEach((bytes, i) => {
      files[`_xmlsignatures/sig${i + 1}.xml`] = unzipSync(bytes)["_xmlsignatures/sig1.xml"]!;
    });
    files[rels] = strToU8(
      strFromU8(files[rels]!).replace(/<Relationship .*\/>/, (one) =>
        signers.map((_, i) => one.replace("rId1", `rId${i + 1}`).replace("sig1.xml", `sig${i + 1}.xml`)).join(""),
      ),
    );

    const { fieldValues, wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures.map((s) => [s.status.kind, s.signerText])).toEqual(signers.map((name) => ["intact", name]));
    expect(fieldValues["client-signature"]).toBeUndefined();
    const warnings = diagnostics.filter((d) => d.code === "word-signature-line-signed-twice");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain("client-signature");
  });

  it("but not when only one of two on its line holds: a broken one takes nothing from it", async () => {
    const files = unzipSync(await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS }));
    files["_xmlsignatures/sig2.xml"] = strToU8(strFromU8(files["_xmlsignatures/sig1.xml"]!).replace("Test Signer<", "Mallory<"));
    const rels = "_xmlsignatures/_rels/origin.sigs.rels";
    files[rels] = strToU8(strFromU8(files[rels]!).replace(/<Relationship .*\/>/, (one) => one + one.replace("rId1", "rId2").replace("sig1.xml", "sig2.xml")));

    const { fieldValues } = await importFresh(zipSync(files));

    expect(fieldValues["client-signature"]).toMatchObject({ kind: "text", text: "Test Signer" });
  });

  it("when it is not on a Scrivr field: no field is filled", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: "{00000000-0000-0000-0000-000000000000}", parts: DOCUMENT_PARTS });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.fieldId).toBeNull();
    expect(Object.values(fieldValues).some((value) => value.kind === "text" && value.text === "Test Signer")).toBe(false);
  });
});

describe("a field a Word signature fills", () => {
  it("is filled with no date when the signature states none, and says so", async () => {
    const undated = (xml: string) => xml.replace("2026-12-11T09:00:00Z", "yesterday");
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, beforeSigning: undated });

    const { fieldValues, diagnostics } = await importFresh(bytes);

    expect(fieldValues["client-signature"]).toEqual({ kind: "text", text: "Test Signer" });
    expect(codes(diagnostics)).toContain("word-signature-undated");
  });

  it("is filled whatever the field's id, even one named like an object's own member", async () => {
    const files = unzipSync(POI_SIGNED);
    const document = strFromU8(files["word/document.xml"]!);
    const renamed = document.replaceAll("id=client-signature", "id=__proto__");
    if (renamed === document) throw new Error("expected the client's field id");
    files["word/document.xml"] = strToU8(renamed);
    const { fieldValues } = await importFresh(await signPackage(zipSync(files), { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS }));

    expect(Object.entries(fieldValues)).toContainEqual(["__proto__", { kind: "text", text: "Test Signer", signedAt: SIGNED_HERE_AT }]);
  });
});

describe("a signed file sealed with its evidence", () => {
  async function imported(bytes: Uint8Array = POI_SIGNED) {
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true }), Field] });
    const { doc, documentId, wordSignatures } = await importDocx(editor, bytes);
    const seal = () =>
      createSnapshot(editor.getState().doc, {
        kinds: fieldKindsOf(editor),
        assignedRoles: ["client", "witness"].filter((role) => roles(doc).includes(role)),
        evidence: { documentId, wordSignatures },
      });
    return { editor, doc, seal };
  }

  function roles(doc: Awaited<ReturnType<typeof importFresh>>["doc"]): string[] {
    const found: string[] = [];
    doc.descendants((node) => {
      if (node.type.name === "field") found.push(String(node.attrs.role));
    });
    return found;
  }

  it("seals once the import is applied, and not the document that was open before", async () => {
    const { editor, doc, seal } = await imported();
    const before = await seal();
    applyImportedDocument(editor, doc);
    const after = await seal();

    expect(before).toMatchObject({ ok: false });
    expect(after).toMatchObject({ ok: true, snapshot: { evidence: { wordSignatures: [{ status: { kind: "intact" } }] } } });
  });

  const cell = (text: string, more = "") => `<w:tc><w:tcPr>${more}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
  const table = (...rows: string[]) =>
    `<w:tbl><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>${rows.map((row) => `<w:tr>${row}</w:tr>`).join("")}</w:tbl>`;
  const paragraph = `<w:p><w:r><w:t>Last</w:t></w:r></w:p>`;

  it.each([
    ["a heading", `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Schedule 1</w:t></w:r></w:p>`],
    ["a numbered clause", `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Clause</w:t></w:r></w:p>`],
    ["a table", table(cell("A") + cell("B"))],
    ["a table with a short row", table(cell("A") + cell("B"), cell("C")) + paragraph],
    ["a table whose merge starts nowhere", table(cell("A", "<w:vMerge/>") + cell("B")) + paragraph],
    ["an empty line", paragraph + "<w:p/>"],
  ])("seals after it is opened when it ends with %s, and not once changed", async (_, ending) => {
    const files = unzipSync(POI_SIGNED);
    const xml = strFromU8(files["word/document.xml"]!);
    const at = xml.lastIndexOf("<w:sectPr");
    files["word/document.xml"] = strToU8(xml.slice(0, at) + ending + xml.slice(at));
    const signed = await signPackage(zipSync(files), { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS });

    const { editor, doc, seal } = await imported(signed);
    applyImportedDocument(editor, doc);
    // What an editor does to any document it opens, it has done by the first change to it.
    editor.applyTransaction(editor.getState().tr.setMeta("addToHistory", false));

    expect(await seal()).toMatchObject({ ok: true });
    editor.applyTransaction(editor.getState().tr.insertText("Changed ", 1));
    expect(await seal()).toEqual({ ok: false, refusal: { reason: "evidence-of-other-content" } });
  });

  it("is refused once the text is changed: the signature is not on the new terms", async () => {
    const { editor, doc, seal } = await imported();
    applyImportedDocument(editor, doc);
    editor.applyTransaction(editor.getState().tr.insertText("Changed ", 1));

    expect(await seal()).toEqual({ ok: false, refusal: { reason: "evidence-of-other-content" } });
  });
});
