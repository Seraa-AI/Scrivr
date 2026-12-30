/**
 * Word signatures checked against the file they came in. The first block
 * reads a file Apache POI signed, so "intact" is measured against a signer
 * that is not Scrivr. The second signs packages here, with the same test
 * key, for the cases no real signer will produce on request.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { importDocx } from "./index";
import { RSA_SHA1, SHA1, SHA256, digest, hash, signPackage, type SignOptions } from "./__tests__/signatures/signPackage";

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

  it("is reported as unreadable, and the import goes on, when its part nests deeper than any signature does", async () => {
    const bytes = edited(POI_SIGNED, {
      "_xmlsignatures/sig1.xml": (xml) => xml.replace("</Signature>", `<Object>${"<a>".repeat(80)}${"</a>".repeat(80)}</Object></Signature>`),
    });

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures).toEqual([]);
    expect(diagnostics.find((d) => d.code === "word-signature-unreadable")?.message).toContain("deep");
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

describe("a signed .docx someone changed without the signer's key", () => {
  const PARTS = ["word/document.xml", "word/numbering.xml", "word/settings.xml", "word/styles.xml"];
  const RELS = "word/_rels/document.xml.rels";
  const HYPERLINK = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
  const relationshipIds = ["rIdLink", "rIdNumbering", "rIdSettings", "rIdStyles"];

  /**
   * Markup two XML readers disagree about: the instruction ends at the first
   * `?>`, so what follows is a comment, but a reader that honours the quote
   * in it runs on to the second, and sees `hidden` as live.
   */
  const hiddenFromAStrictParser = (hidden: string) => `<?x " ?><!-- " ?>${hidden}<!-- -->`;

  /** The POI contract with a link in it, unsigned: `target` as the relationship writes it, or `null` for none. */
  function linked(target: string | null): Uint8Array {
    const relationship = target === null ? "" : `<Relationship Id="rIdLink" Target="${target}" TargetMode="External" Type="${HYPERLINK}"/>`;
    return edited(POI_SIGNED, {
      "word/document.xml": (xml) =>
        xml.replace(
          "<w:body>",
          `<w:body><w:p><w:hyperlink xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdLink"><w:r><w:t>Terms</w:t></w:r></w:hyperlink></w:p>`,
        ),
      ...(relationship === "" ? {} : { [RELS]: (xml: string) => xml.replace("</Relationships>", `${relationship}</Relationships>`) }),
    });
  }

  const signLinked = (target: string | null, options: Partial<SignOptions> = {}) =>
    signPackage(linked(target), { setupId: CLIENT_LINE, parts: PARTS, relationships: { [RELS]: { ids: relationshipIds } }, ...options });

  const addRelationship = (bytes: Uint8Array, xml: string) =>
    edited(bytes, { [RELS]: (rels) => rels.replace("</Relationships>", `${xml}</Relationships>`) });

  function linkOf(doc: Awaited<ReturnType<typeof importFresh>>["doc"]): unknown {
    let href: unknown = null;
    doc.descendants((node) => {
      const link = node.marks.find((mark) => mark.type.name === "link");
      if (link) href = link.attrs.href;
    });
    return href;
  }

  it("reports only the signer's own details, never ones only another XML reader would see", async () => {
    const forged =
      `<SetupID>{00000000-0000-0000-0000-000000000001}</SetupID><SignatureText>Mallory</SignatureText>` +
      `<SignatureTime><Value>2020-01-01T00:00:00Z</Value></SignatureTime><X509Certificate>AAAA</X509Certificate>`;
    const genuine = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: PARTS });
    const [before] = (await importFresh(genuine)).wordSignatures;

    const bytes = edited(genuine, {
      "_xmlsignatures/sig1.xml": (xml) => xml.replace("<SignedInfo>", `${hiddenFromAStrictParser(forged)}<SignedInfo>`),
    });
    const [after] = (await importFresh(bytes)).wordSignatures;

    expect(after).toMatchObject({ fieldId: "client-signature", signerText: "Test Signer", signedAt: before?.signedAt, certificate: before?.certificate });
  });

  it("covers the relationships it signed, by id or by type, whatever a target escapes", async () => {
    const byType = { ids: ["rIdNumbering", "rIdSettings", "rIdStyles"], types: [HYPERLINK] };
    for (const selection of [{ ids: relationshipIds }, byType]) {
      const { doc, wordSignatures, diagnostics } = await importFresh(
        await signLinked("https://good.example/?a=1&amp;b=2", { relationships: { [RELS]: selection } }),
      );

      expect(linkOf(doc)).toBe("https://good.example/?a=1&b=2");
      expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
      expect(wordSignatures[0]?.uncoveredParts).not.toContain(RELS);
      expect(codes(diagnostics)).not.toContain("word-signature-uncovered-parts");
    }
  });

  const evil = `Id="rIdLink" Target="https://evil.example/" TargetMode="External"`;
  it.each([
    ["is in another namespace", `<x:Relationship xmlns:x="urn:x" ${evil} Type="${HYPERLINK}"/>`],
    ["only another XML reader sees", hiddenFromAStrictParser(`<Relationship ${evil} Type="${HYPERLINK}"/>`)],
  ])("does not cover a link redirected by a relationship that %s", async (_, relationship) => {
    const { doc, wordSignatures, diagnostics } = await importFresh(addRelationship(await signLinked("https://good.example/"), relationship));

    expect(linkOf(doc)).toBe("https://evil.example/");
    expect(wordSignatures[0]?.uncoveredParts).toContain(RELS);
    expect(diagnostics.find((d) => d.code === "word-signature-uncovered-parts")?.message).toContain(RELS);
  });

  it("does not cover a link whose relationship passes as one of the signatures' own", async () => {
    const type = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/x/relationships/hyperlink";
    const signedWithoutLink = await signLinked(null, { relationships: { [RELS]: { ids: ["rIdNumbering", "rIdSettings", "rIdStyles"] } } });

    const { doc, wordSignatures } = await importFresh(addRelationship(signedWithoutLink, `<Relationship ${evil} Type="${type}"/>`));

    expect(linkOf(doc)).toBe("https://evil.example/");
    expect(wordSignatures[0]?.uncoveredParts).toContain(RELS);
  });

  it("does not cover the document when the package names another part as its main one", async () => {
    // Word would show the signer the part the package names; the import reads word/document.xml.
    const files = unzipSync(
      edited(POI_SIGNED, { "_rels/.rels": (xml) => xml.replace('Target="word/document.xml"', 'Target="word/real.xml"') }),
    );
    files["word/real.xml"] = files["word/document.xml"]!;
    const { wordSignatures, diagnostics } = await importFresh(
      await signPackage(zipSync(files), { setupId: CLIENT_LINE, parts: [...PARTS, "word/real.xml", RELS] }),
    );

    expect(wordSignatures[0]?.coversDocument).toBe(false);
    expect(diagnostics.find((d) => d.code === "word-signature-uncovered-parts")?.message).toContain("word/real.xml");
  });

  it("says whether an intact signature covers what the document was imported from", async () => {
    const whole = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: [...PARTS, RELS] });
    const settingsOnly = await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: ["word/settings.xml"] });

    expect((await importFresh(whole)).wordSignatures[0]).toMatchObject({ status: { kind: "intact" }, coversDocument: true });
    expect((await importFresh(settingsOnly)).wordSignatures[0]).toMatchObject({ status: { kind: "intact" }, coversDocument: false });
  });

  it.each([
    ["the signer's typed name", (xml: string) => xml.replace("Test Signer</SignatureText>", "Mallory</SignatureText>"), "#idOfficeObject"],
    ["the signing time", (xml: string) => xml.replace("2026-12-11T09:00:00Z", "2020-01-01T09:00:00Z"), "#idPackageObject"],
  ])("is broken when %s changes", async (_, afterSigning, named) => {
    const { wordSignatures } = await importFresh(await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: PARTS, afterSigning }));

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "broken", reason: expect.stringContaining(named) });
  });

  it("is broken when a part changes and its digest in the manifest is rewritten to match", async () => {
    const files = unzipSync(await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: PARTS }));
    const before = files["word/document.xml"]!;
    const after = strToU8(strFromU8(before).replace("Client signature: ", "Client signaturE: "));
    const signature = strFromU8(files["_xmlsignatures/sig1.xml"]!);
    const rewritten = signature.replace(await hash(SHA256, before), await hash(SHA256, after));
    expect(rewritten).not.toBe(signature);

    const { wordSignatures } = await importFresh(
      zipSync({ ...files, "word/document.xml": after, "_xmlsignatures/sig1.xml": strToU8(rewritten) }),
    );

    expect(wordSignatures[0]?.status).toMatchObject({ kind: "broken", reason: expect.stringContaining("#idPackageObject") });
  });
});

describe("a signature Scrivr can't check", () => {
  const PARTS = ["word/document.xml"];
  const statusOf = async (options: Partial<SignOptions>) => {
    const { wordSignatures, diagnostics } = await importFresh(await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: PARTS, ...options }));
    return { status: wordSignatures[0]?.status, uncoveredParts: wordSignatures[0]?.uncoveredParts, diagnostics };
  };
  const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
  const RELATIONSHIP_TRANSFORM = "http://schemas.openxmlformats.org/package/2006/RelationshipTransform";

  it("is warned about, with why", async () => {
    const { status, diagnostics } = await statusOf({
      afterSigning: (xml) => xml.replace("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"),
    });

    expect(status?.kind).toBe("unchecked");
    expect(diagnostics.find((d) => d.code === "word-signature-unchecked")?.message).toContain("ecdsa-sha256");
  });

  it.each(["constructor", "toString", "__proto__"])("names its algorithm %s, and the document still imports", async (algorithm) => {
    const digested = await statusOf({ afterSigning: (xml) => xml.replace(`<DigestMethod Algorithm="${SHA256}">`, `<DigestMethod Algorithm="${algorithm}">`) });
    const signed = await statusOf({ afterSigning: (xml) => xml.replace("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", algorithm) });

    expect(digested.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining(`with ${algorithm}`) });
    expect(signed.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining(`with ${algorithm}`) });
  });

  it.each<[string, Partial<SignOptions>, string]>([
    ["is canonicalized another way", { afterSigning: (xml) => xml.replace(C14N, "urn:other") }, "canonicalized with urn:other"],
    ["signs something outside itself", { afterSigning: (xml) => xml.replace('URI="#idOfficeObject"', 'URI="https://example.com/"') }, "outside itself"],
    [
      "transforms what it signs another way",
      { afterSigning: (xml) => xml.replace('URI="#idOfficeObject">', 'URI="#idOfficeObject"><Transforms><Transform Algorithm="urn:other"/></Transforms>') },
      "urn:other",
    ],
    ["transforms a part another way", { manifestReferences: transformed("urn:other") }, "urn:other"],
    // Office canonicalizes only relationships, and what a canonical form leaves out, the import would still read.
    ["canonicalizes a part that is not relationships", { manifestReferences: transformed(C14N) }, C14N],
    ["holds two signature values", { afterSigning: (xml) => xml.replace("<KeyInfo>", "<SignatureValue>AAAA</SignatureValue><KeyInfo>") }, "exactly one SignatureValue"],
    ["has a reference that names nothing", { afterSigning: (xml) => xml.replace(' URI="#idOfficeObject"', "") }, "names nothing"],
    ["names something that is no part", { manifestReferences: transformed(C14N).replace("/docProps", "docProps") }, "not a part of the package"],
    ["selects relationships from a part that holds none", { manifestReferences: transformed(RELATIONSHIP_TRANSFORM) }, "not a relationships part"],
    ["names a part twice", { parts: ["word/document.xml", "word/document.xml"] }, "twice"],
    [
      "holds two of a detail it reports",
      { afterSigning: (xml) => xml.replace("</SignatureInfoV1>", "<SignatureText>Mallory</SignatureText></SignatureInfoV1>") },
      "2 SignatureText elements",
    ],
    ["holds two signing times", { afterSigning: (xml) => xml.replace("</SignatureInfoV1>", "<SignatureTime/></SignatureInfoV1>") }, "2 SignatureTime elements"],
    ["carries a certificate that can't be read", { afterSigning: (xml) => xml.replace(/<X509Certificate>[^<]*/, "<X509Certificate>AAAA") }, "certificate can't be read"],
    ["carries no certificate", { afterSigning: (xml) => xml.replace(/<KeyInfo>.*<\/KeyInfo>/, "") }, "no RSA certificate"],
  ])("%s", async (_, options, reason) => {
    expect((await statusOf(options)).status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining(reason) });
  });

  it("still lists the relationships it signs only in part, when it stopped at its details", async () => {
    const { status, uncoveredParts } = await statusOf({
      relationships: { "_rels/.rels": { ids: ["rIdDocument"] } },
      signedObjects: ["idPackageObject"],
    });

    expect(status?.kind).toBe("unchecked");
    expect(uncoveredParts).toContain("_rels/.rels");
    expect(uncoveredParts).not.toContain("word/document.xml");
  });

  it("is broken when its signature value is not base64", async () => {
    const { status } = await statusOf({ afterSigning: (xml) => xml.replace("<SignatureValue>", "<SignatureValue>*") });

    expect(status).toMatchObject({ kind: "broken", reason: expect.stringContaining("not base64") });
  });

  it("is not returned when its part is another kind of XML", async () => {
    const { status, diagnostics } = await statusOf({ afterSigning: () => "<Signature/>" });

    expect(status).toBeUndefined();
    expect(diagnostics.find((d) => d.code === "word-signature-unreadable")?.message).toContain("not an XML-DSig signature");
  });

  it("does not fail the import when checking it throws", async () => {
    const verify = vi.spyOn(crypto.subtle, "verify").mockRejectedValue(new Error("no such key"));
    try {
      expect((await statusOf({})).status?.kind).toBe("unchecked");
    } finally {
      verify.mockRestore();
    }
  });

  it("does not fail the import, or hold it up, when its part is built to be costly to read", async () => {
    const wide = `<Object>${"<SetupID/>".repeat(200_000)}</Object>`;
    const declarations = Array.from({ length: 6_000 }, (_, i) => ` xmlns:p${i}="urn:${i}"`).join("");
    const scoped = `<Object><a${declarations}>${"<b/>".repeat(24_000)}</a></Object>`;

    const widely = await statusOf({ afterSigning: (xml) => xml.replace("</Signature>", `${wide}</Signature>`) });
    const deeply = await statusOf({ afterSigning: (xml) => xml.replace("</Signature>", `${scoped}</Signature>`) });

    expect(widely.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("SetupID") });
    expect(deeply.status).toEqual({ kind: "intact" });
  });
});

/** A manifest reference to a part Scrivr imports nothing from, transformed by `algorithm`. */
function transformed(algorithm: string): string {
  return (
    `<Reference URI="/docProps/core.xml"><Transforms><Transform Algorithm="${algorithm}"></Transform></Transforms>` +
    `${digest(SHA256, "AAAA")}</Reference>`
  );
}

describe("what a signature may name in more than one way", () => {
  /** The POI contract with `word/numbering.xml` stored under `entry` and declared under that name. */
  function renamed(entry: string): Uint8Array {
    const files = unzipSync(
      edited(POI_SIGNED, { "[Content_Types].xml": (xml) => xml.replace('PartName="/word/numbering.xml"', `PartName="/${entry}"`) }),
    );
    files[entry] = files["word/numbering.xml"]!;
    delete files["word/numbering.xml"];
    return zipSync(files);
  }

  it("covers the package's relationships when it leaves out only the ones to the signatures", async () => {
    const { wordSignatures } = await importFresh(
      await signPackage(POI_SIGNED, {
        setupId: CLIENT_LINE,
        parts: ["word/document.xml"],
        relationships: { "_rels/.rels": { ids: ["rIdDocument", "rIdCustomProperties", "rId3"] } },
      }),
    );

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.uncoveredParts).not.toContain("_rels/.rels");
  });

  it("finds a part whose name differs only in case", async () => {
    const bytes = await signPackage(renamed("word/Numbering.xml"), {
      setupId: CLIENT_LINE,
      parts: ["word/Numbering.xml"],
      // Signed with the name in the case the file holds it, then stated in another, as the signature may.
    });
    const files = unzipSync(bytes);
    files["word/NUMBERING.xml"] = files["word/Numbering.xml"]!;
    delete files["word/Numbering.xml"];

    const { wordSignatures } = await importFresh(zipSync(files));

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.uncoveredParts).not.toContain("word/NUMBERING.xml");
  });

  it.each(["word/a%20b.xml", "word/a b.xml"])("finds a part whose escaped name is stored as %s", async (entry) => {
    const files = unzipSync(await signPackage(renamed("word/a%20b.xml"), { setupId: CLIENT_LINE, parts: ["word/a%20b.xml"] }));
    const data = files["word/a%20b.xml"]!;
    delete files["word/a%20b.xml"];

    const { wordSignatures } = await importFresh(zipSync({ ...files, [entry]: data }));

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.uncoveredParts).not.toContain(entry);
  });

  it.each([
    ["http://www.w3.org/2001/04/xmldsig-more#sha384", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha384"],
    ["http://www.w3.org/2001/04/xmlenc#sha512", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"],
  ])("verifies %s digests under %s", async (digestMethod, signatureMethod) => {
    const { wordSignatures } = await importFresh(
      await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: ["word/document.xml"], digestMethod, signatureMethod }),
    );

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
  });

  it("verifies with the first certificate, the signer's, when a chain follows it", async () => {
    const chain = (xml: string) => xml.replace("</X509Data>", "<X509Certificate>AAAA</X509Certificate></X509Data>");

    const { wordSignatures } = await importFresh(
      await signPackage(POI_SIGNED, { setupId: CLIENT_LINE, parts: ["word/document.xml"], afterSigning: chain }),
    );

    expect(wordSignatures[0]?.status).toEqual({ kind: "intact" });
    expect(wordSignatures[0]?.certificate?.subject).toContain("Test Signer");
  });
});
