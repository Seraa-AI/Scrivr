/**
 * Word signatures checked against the file they came in. The first block
 * reads a file Apache POI signed, so "intact" is measured against a signer
 * that is not Scrivr. The second signs packages here, with the same test
 * key, for the cases no real signer will produce on request.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { importDocx } from "./index";
import { RSA_SHA1, SHA1, signPackage } from "./__tests__/signatures/signPackage";

const extensions = [StarterKit, Field];
const importFresh = (bytes: Uint8Array) => importDocx(new ServerEditor({ extensions }), bytes);

const POI_SIGNED = new Uint8Array(readFileSync(new URL("./__tests__/signatures/poi-signed.docx", import.meta.url)));
/** The GUID of the client's signature line in the POI-signed contract. */
const CLIENT_LINE = "{4B44CD46-F0C7-4C4E-A412-1A9B091C5F0A}";

/** `bytes` with each named part rewritten by its function; `null` deletes the part. */
function edited(bytes: Uint8Array, edits: Record<string, ((xml: string) => string) | null>): Uint8Array {
  const files = unzipSync(bytes);
  for (const [part, edit] of Object.entries(edits)) {
    const before = files[part];
    if (!before) throw new Error(`no part ${part} to edit`);
    if (edit === null) {
      delete files[part];
      continue;
    }
    const after = edit(strFromU8(before));
    // A test that edits nothing proves nothing.
    expect(after).not.toBe(strFromU8(before));
    files[part] = strToU8(after);
  }
  return zipSync(files);
}

const codes = (diagnostics: readonly { code: string }[]) => diagnostics.map((d) => d.code);

describe("a .docx a real signer signed", () => {
  it("verifies as intact, and lists the parts the signature does not cover", async () => {
    const { wordSignatures, diagnostics } = await importFresh(POI_SIGNED);

    expect(wordSignatures).toHaveLength(1);
    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    // POI signs the document's parts and the package's link to the document, not the properties,
    // so the package's relationships are signed only in part.
    expect(wordSignatures[0]?.uncoveredParts).toEqual(["_rels/.rels", "docProps/core.xml", "docProps/custom.xml"]);
    expect(codes(diagnostics)).not.toContain("word-signature-broken");
    // Scrivr imports nothing from the properties but the id, which is never evidence.
    expect(codes(diagnostics)).not.toContain("word-signature-uncovered-parts");
  });

  it("is broken by one byte changed in a part it covers, and names that part", async () => {
    const bytes = edited(POI_SIGNED, { "word/document.xml": (xml) => xml.replace("Client signature: ", "Client signaturE: ") });

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures[0]?.status.kind).toBe("broken");
    expect(wordSignatures[0]?.status).toMatchObject({ reason: expect.stringContaining("word/document.xml") });
    expect(codes(diagnostics)).toContain("word-signature-broken");
  });

  it("is broken when a relationship it selected changes", async () => {
    const bytes = edited(POI_SIGNED, {
      "word/_rels/document.xml.rels": (xml) => xml.replace('Target="styles.xml"', 'Target="./styles.xml"'),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({
      kind: "broken",
      reason: expect.stringContaining("word/_rels/document.xml.rels"),
    });
  });

  it("stays intact when a relationship it did not select is added, and lists that part and the one it brings", async () => {
    // The shape of the attack in "Every Signature is Broken" (USENIX Security 2023).
    const files = unzipSync(
      edited(POI_SIGNED, {
        "word/_rels/document.xml.rels": (xml) =>
          xml.replace(
            "</Relationships>",
            `<Relationship Id="rIdAdded" Target="comments.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"/></Relationships>`,
          ),
      }),
    );
    files["word/comments.xml"] = strToU8(`<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`);

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.uncoveredParts).toEqual(expect.arrayContaining(["word/_rels/document.xml.rels", "word/comments.xml"]));
    // The relationships route the document's links and images, so a change to them is warned.
    expect(diagnostics.find((d) => d.code === "word-signature-uncovered-parts")?.message).toContain("word/_rels/document.xml.rels");
  });

  it("does not call a part the import only lists as unread one the document was imported from", async () => {
    const files = unzipSync(POI_SIGNED);
    files["word/comments.xml"] = strToU8(`<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`);
    const bytes = zipSync(files);

    const { wordSignatures, diagnostics } = await importDocx(new ServerEditor({ extensions }), bytes, { trackUnread: true });

    expect(wordSignatures[0]?.uncoveredParts).toContain("word/comments.xml");
    expect(diagnostics.find((d) => d.code === "word-signature-uncovered-parts")?.message ?? "").not.toContain("word/comments.xml");
  });

  it("stays intact when a part it does not cover changes, such as the document id", async () => {
    const bytes = edited(POI_SIGNED, { "docProps/custom.xml": (xml) => xml.replace("TEST-263-SIGNING", "SOMEONE-ELSES-ID") });

    const { wordSignatures, documentId } = await importFresh(bytes);

    expect(documentId).toBe("SOMEONE-ELSES-ID");
    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.uncoveredParts).toContain("docProps/custom.xml");
  });

  it("is broken when the signature value changes", async () => {
    const bytes = edited(POI_SIGNED, {
      "_xmlsignatures/sig1.xml": (xml) => xml.replace("<SignatureValue Id=\"idPackageSignature-signature-value\">Df1p", "<SignatureValue Id=\"idPackageSignature-signature-value\">Ef1p"),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "broken", reason: expect.stringContaining("signature value") });
  });

  it("is unchecked when a signature line id it did not sign comes before the one it did", async () => {
    // Read first, an unsigned id would tie an intact signature to another field's line.
    const bytes = edited(POI_SIGNED, {
      "_xmlsignatures/sig1.xml": (xml) =>
        xml.replace("<SignedInfo>", `<x:SetupID xmlns:x="urn:x">{00000000-0000-0000-0000-000000000001}</x:SetupID><SignedInfo>`),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("SetupID") });
  });

  it("is unchecked when a certificate it did not sign with comes before the signer's", async () => {
    const certificate = /<X509Certificate>([^<]+)<\/X509Certificate>/.exec(strFromU8(unzipSync(POI_SIGNED)["_xmlsignatures/sig1.xml"]!))![1];
    const bytes = edited(POI_SIGNED, {
      "_xmlsignatures/sig1.xml": (xml) =>
        xml.replace("<SignedInfo>", `<x:X509Certificate xmlns:x="urn:x">${certificate}</x:X509Certificate><SignedInfo>`),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("X509Certificate") });
  });

  it("is unchecked, and the import goes on, when its part nests deeper than any signature does", async () => {
    const bytes = edited(POI_SIGNED, {
      "_xmlsignatures/sig1.xml": (xml) => xml.replace("</Signature>", `<Object>${"<a>".repeat(80)}${"</a>".repeat(80)}</Object></Signature>`),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("deep") });
  });

  it("is broken when a part it covers is missing", async () => {
    const { wordSignatures } = await importFresh(edited(POI_SIGNED, { "word/numbering.xml": null }));

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "broken", reason: expect.stringContaining("word/numbering.xml") });
  });

  it("is broken when a part it covers is given another content type", async () => {
    const bytes = edited(POI_SIGNED, {
      "[Content_Types].xml": (xml) =>
        xml.replace(
          "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.stylesWithEffects+xml",
        ),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "broken", reason: expect.stringContaining("word/styles.xml") });
  });

  it("is unchecked, never intact, when it names a signature algorithm Scrivr can't run", async () => {
    const bytes = edited(POI_SIGNED, {
      "_xmlsignatures/sig1.xml": (xml) =>
        xml.replace("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "http://www.w3.org/2007/05/xmldsig-more#sha3-256-rsa-MGF1"),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({
      kind: "unchecked",
      reason: expect.stringContaining("http://www.w3.org/2007/05/xmldsig-more#sha3-256-rsa-MGF1"),
    });
  });
});

describe("a .docx signed here", () => {
  /** Every part POI's signature covers, given as bytes rather than through relationships. */
  const DOCUMENT_PARTS = ["word/document.xml", "word/numbering.xml", "word/settings.xml", "word/styles.xml"];

  it("verifies as intact when the test signer covers what POI covered", async () => {
    // The check that the helper signs as a real signer does, before the cases below rely on it.
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.fieldId).toBe("client-signature");
  });

  it("verifies a SHA-1 signature, which older Office writes", async () => {
    const bytes = await signPackage(POI_SIGNED, {
      setupId: CLIENT_LINE,
      parts: DOCUMENT_PARTS,
      signatureMethod: RSA_SHA1,
      digestMethod: SHA1,
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
  });

  it("warns when a part the import reads is not covered", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: ["word/document.xml"] });

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.uncoveredParts).toEqual(
      expect.arrayContaining(["word/numbering.xml", "word/settings.xml", "word/styles.xml"]),
    );
    const warning = diagnostics.find((d) => d.code === "word-signature-uncovered-parts");
    expect(warning?.message).toContain("word/styles.xml");
    // The properties are listed, but the document's content does not come from them.
    expect(warning?.message).not.toContain("docProps/");
  });

  it("is unchecked when it does not sign the Office details naming its signature line", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signedObjects: ["idPackageObject"] });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("SetupID") });
  });

  it("is unchecked when its manifest names no part", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: [] });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("no part") });
  });

  it("still lists a part an unsigned relationship calls a signature", async () => {
    const signedHere = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: ["word/document.xml"] });
    const bytes = edited(signedHere, {
      "_rels/.rels": (xml) =>
        xml.replace(
          "</Relationships>",
          `<Relationship Id="rIdOrigin2" Target="word/styles.xml" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin"/></Relationships>`,
        ),
    });

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures[0]?.uncoveredParts).toContain("word/styles.xml");
    expect(diagnostics.find((d) => d.code === "word-signature-uncovered-parts")?.message).toContain("word/styles.xml");
  });

  it("is unchecked when it does not sign its manifest, since then it covers no part", async () => {
    const bytes = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: DOCUMENT_PARTS, signedObjects: ["idOfficeObject"] });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("manifest") });
  });

  it("is unchecked when two elements claim the id a reference names", async () => {
    // A second manifest under the same id is how a signature is wrapped around content it never signed.
    const bytes = await signPackage(POI_SIGNED, {
      setupId: CLIENT_LINE,
      parts: DOCUMENT_PARTS,
      afterSigning: (xml) => xml.replace("</Signature>", `<Object Id="idPackageObject"><Manifest></Manifest></Object></Signature>`),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("idPackageObject") });
  });

  it("is unchecked when a reference names a digest Scrivr can't run", async () => {
    const bytes = await signPackage(POI_SIGNED, {
      setupId: CLIENT_LINE,
      parts: DOCUMENT_PARTS,
      afterSigning: (xml) =>
        xml.replace("http://www.w3.org/2001/04/xmlenc#sha256", "http://www.w3.org/2007/05/xmldsig-more#sha3-256"),
    });

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status).toMatchObject({
      kind: "unchecked",
      reason: expect.stringContaining("http://www.w3.org/2007/05/xmldsig-more#sha3-256"),
    });
  });
});
