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
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { importDocx } from "./index";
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

  it("when its picture is not one it signed: the signature is unchecked, so no picture is shown as signed", async () => {
    // A second, unsigned SignatureImage, appended after the signed objects.
    const bytes = await signPackage(POI_SIGNED, {
      setupId: CLIENT_LINE,
      parts: DOCUMENT_PARTS,
      afterSigning: (xml) =>
        xml.replace(
          "</Signature>",
          `<Object><SignatureInfoV1 xmlns="http://schemas.microsoft.com/office/2006/digsig"><SignatureImage>${JPEG}</SignatureImage></SignatureInfoV1></Object></Signature>`,
        ),
    });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("SignatureImage") });
    expect(fieldValues["client-signature"]).toBeUndefined();
  });

  it("when it is not on a Scrivr field: no field is filled", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: "{00000000-0000-0000-0000-000000000000}", parts: DOCUMENT_PARTS });

    const { fieldValues, wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.fieldId).toBeNull();
    expect(Object.values(fieldValues).some((value) => value.kind === "text" && value.text === "Test Signer")).toBe(false);
  });
});
