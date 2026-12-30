/**
 * What `coversDocument` promises: while a signature is intact and covers the
 * document, everything the import built the document from is what the signer
 * signed. Each case changes a signed file as someone without the key could.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { signPackage, type SignOptions } from "./__tests__/signatures/signPackage";
import { TEST_SIGNER_CERTIFICATE, certificateNaming } from "./__tests__/signatures/testCertificate";
import { importDocx } from "./index";

type Files = Record<string, Uint8Array>;

const POI_SIGNED = new Uint8Array(readFileSync(new URL("./__tests__/signatures/poi-signed.docx", import.meta.url)));
const CLIENT_LINE = "{4B44CD46-F0C7-4C4E-A412-1A9B091C5F0A}";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const SIGNATURE = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";
const RELS = "word/_rels/document.xml.rels";
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

function edited(bytes: Uint8Array, edit: (files: Files) => void): Uint8Array {
  const files = unzipSync(bytes);
  edit(files);
  return zipSync(files);
}

/** Replaces `from` in a part, which must hold it: an edit that misses proves nothing. */
function replace(files: Files, part: string, from: string, to: string): void {
  const text = strFromU8(files[part]!);
  if (!text.includes(from)) throw new Error(`${part} does not hold ${from}`);
  files[part] = strToU8(text.replace(from, () => to));
}

const rename = (from: string, to: string) => (files: Files) => {
  files[to] = files[from]!;
  delete files[from];
};

const relationship = (id: string, type: string, target: string, more = "") =>
  `<Relationship Id="${id}" Target="${target}" Type="${OFFICE}/${type}"${more}/>`;

const IMAGE =
  `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
  `<wp:extent cx="914400" cy="914400"/><wp:docPr id="9" name="p"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
  `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
  `<pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

/** The POI contract with a link, a picture, a header and a style, so each has something to lose. */
function contract(without: readonly string[] = []): Uint8Array {
  return edited(POI_SIGNED, (files) => {
    const paragraph = `<w:p><w:pPr><w:pStyle w:val="Big"/></w:pPr><w:hyperlink r:id="rIdLink"><w:r><w:t>Terms</w:t></w:r></w:hyperlink></w:p>`;
    replace(files, "word/document.xml", "<w:body>", `<w:body>${paragraph}${IMAGE}`);
    replace(files, "word/document.xml", "<w:sectPr>", `<w:sectPr><w:headerReference w:type="default" r:id="rIdHdr"/>`);
    const added =
      relationship("rIdLink", "hyperlink", "https://good.example/", ` TargetMode="External"`) +
      relationship("rIdImg", "image", "media/image1.png") +
      relationship("rIdHdr", "header", "header1.xml");
    replace(files, RELS, "</Relationships>", `${added}</Relationships>`);
    const style = `<w:style w:type="paragraph" w:styleId="Big"><w:name w:val="Big"/><w:rPr><w:b/></w:rPr></w:style>`;
    replace(files, "word/styles.xml", "</w:styles>", `${style}</w:styles>`);
    files["word/header1.xml"] = strToU8(`<w:hdr xmlns:w="${WORD}"><w:p><w:r><w:t>Confidential</w:t></w:r></w:p></w:hdr>`);
    files["word/media/image1.png"] = PNG;
    replace(files, "[Content_Types].xml", "</Types>", `<Default ContentType="image/png" Extension="png"/></Types>`);
    for (const part of without) delete files[part];
  });
}

const PARTS = ["word/document.xml", "word/numbering.xml", "word/settings.xml", "word/styles.xml", "word/header1.xml", "word/media/image1.png"];
const RELATIONSHIPS = ["rIdNumbering", "rIdSettings", "rIdStyles", "rIdLink", "rIdImg", "rIdHdr"];

function signed(without: readonly string[] = [], options: Partial<SignOptions> = {}): Promise<Uint8Array> {
  const parts = PARTS.filter((part) => !without.includes(part));
  return signPackage(contract(without), { setupId: CLIENT_LINE, parts, relationships: { [RELS]: { ids: RELATIONSHIPS } }, ...options });
}

async function opened(bytes: Uint8Array) {
  const headers: string[] = [];
  const result = await importDocx(new ServerEditor({ extensions: [StarterKit, Field] }), bytes, {
    // As an extension that keeps headers walks them.
    overrides: {
      onBeforeImport(ctx) {
        for (const { relId } of ctx.section?.headers ?? []) headers.push(ctx.walkPart?.(relId)?.textContent ?? "");
      },
    },
  });
  const json = JSON.stringify(result.doc.toJSON());
  const [signature] = result.wordSignatures;
  return {
    signature,
    holds: signature?.status.kind === "intact" && signature.coversDocument,
    document: {
      link: json.includes("good.example"),
      image: json.includes("data:image/png"),
      bold: json.includes('"bold"'),
      headers,
    },
    warnings: result.diagnostics.filter((d) => d.code === "word-signature-uncovered-parts").map((d) => d.message),
  };
}

const AS_SIGNED = { link: true, image: true, bold: true, headers: ["Confidential"] };

describe("a signature that covers the document", () => {
  it("holds for the file as it was signed", async () => {
    expect(await opened(await signed())).toMatchObject({ holds: true, document: AS_SIGNED, warnings: [] });
  });

  it.each([
    ["word/styles.xml", "word/Styles.xml"],
    ["word/header1.xml", "word/Header1.xml"],
    ["word/media/image1.png", "word/media/Image1.PNG"],
    ["word/media/image1.png", "word/media/image%31.png"],
    [RELS, "word/_rels/Document.xml.rels"],
  ])("loses nothing when %s is stored as %s: the import finds what the signature does", async (from, to) => {
    expect(await opened(edited(await signed(), rename(from, to)))).toMatchObject({ holds: true, document: AS_SIGNED });
  });

  it.each(["rIdLink", "rIdImg", "rIdHdr"])("no longer covers it when an added relationship takes the Id %s", async (id) => {
    const shadow = `<x:Relationship xmlns:x="urn:x" Id="${id}" Target="z" Type="${SIGNATURE}"/>`;
    const { holds, warnings } = await opened(edited(await signed(), (files) => replace(files, RELS, "</Relationships>", `${shadow}</Relationships>`)));

    expect(holds).toBe(false);
    expect(warnings[0]).toContain(RELS);
  });

  it("no longer covers it when its relationships are hidden from the import", async () => {
    const hidden = edited(await signed(), (files) => {
      replace(files, RELS, "</Relationships>", `<?y " ?></Relationships>`);
      const text = strFromU8(files[RELS]!);
      files[RELS] = strToU8(text.replace(/<Relationships [^>]*>/, (root) => `${root}<?x " ?>`));
    });

    expect((await opened(hidden)).holds).toBe(false);
  });

  it.each([
    ["word/settings.xml", `<Signature xmlns="${DSIG}" xmlns:w="${WORD}"><w:evenAndOddHeaders/></Signature>`],
    ["word/styles.xml", `<?x " ?><Signature xmlns="${DSIG}"/><!-- " ?><w:styles xmlns:w="${WORD}"></w:styles><!-- -->`],
  ])("no longer covers it when an added %s passes as a signature", async (part, xml) => {
    const genuine = await signed([part]);
    const forged = edited(genuine, (files) => {
      files[part] = strToU8(xml);
      const added = `<Relationship Id="rIdZ" Type="${SIGNATURE}" Target="/${part}"/>`;
      replace(files, "_xmlsignatures/_rels/origin.sigs.rels", "</Relationships>", `${added}</Relationships>`);
    });

    const { signature, holds } = await opened(forged);

    expect(holds).toBe(false);
    expect(signature?.uncoveredParts).toContain(part);
  });

  it("covers a document that links to a picture outside the file, which is not one the file has lost", async () => {
    const linked = edited(contract(["word/media/image1.png"]), (files) => {
      replace(files, RELS, 'Target="media/image1.png"', 'Target="https://good.example/image1.png" TargetMode="External"');
    });
    const parts = PARTS.filter((part) => part !== "word/media/image1.png");
    const bytes = await signPackage(linked, { setupId: CLIENT_LINE, parts, relationships: { [RELS]: { ids: RELATIONSHIPS } } });

    expect(await opened(bytes)).toMatchObject({ holds: true, document: { image: false } });
  });

  it("does not come to cover it when a part it left out is taken away", async () => {
    const without = await signed([], { parts: PARTS.filter((part) => part !== "word/header1.xml") });
    const { holds, warnings } = await opened(edited(without, (files) => delete files["word/header1.xml"]));

    expect((await opened(without)).holds).toBe(false);
    expect(holds).toBe(false);
    expect(warnings[0]).toContain("word/header1.xml");
  });

  it("does not come to cover it when a relationship it left out is taken away", async () => {
    const ids = RELATIONSHIPS.filter((id) => id !== "rIdLink");
    const without = await signed([], { relationships: { [RELS]: { ids } } });
    const link = relationship("rIdLink", "hyperlink", "https://good.example/", ` TargetMode="External"`);
    const { holds, warnings } = await opened(edited(without, (files) => replace(files, RELS, link, "")));

    expect((await opened(without)).holds).toBe(false);
    expect(holds).toBe(false);
    expect(warnings[0]).toContain("rIdLink");
  });
});

describe("a relationship a signature left out", () => {
  it.each(["rIdLink", "rIdHdr"])("%s can't be swapped for one that passes as a signature's, to hide what it named", async (id) => {
    const ids = RELATIONSHIPS.filter((other) => other !== id);
    const without = await signed([], { relationships: { [RELS]: { ids } } });
    const swapped = edited(without, (files) => {
      const text = strFromU8(files[RELS]!);
      const [original] = new RegExp(`<Relationship Id="${id}"[^>]*>`).exec(text) ?? [];
      replace(files, RELS, original!, `<Relationship Id="${id}" Target="x" Type="${SIGNATURE}"/>`);
    });

    const { holds, warnings } = await opened(swapped);

    expect(holds).toBe(false);
    expect(warnings[0]).toContain(RELS);
  });
});

describe("the part a signature signs as the package's document", () => {
  const decoy = () =>
    edited(contract(), (files) => {
      files["word/real.xml"] = files["word/document.xml"]!;
      replace(files, "_rels/.rels", 'Target="word/document.xml"', 'Target="word/real.xml"');
    });
  const sign = (options: Partial<SignOptions> = {}) =>
    signPackage(decoy(), { setupId: CLIENT_LINE, parts: [...PARTS, "word/real.xml"], relationships: { [RELS]: { ids: RELATIONSHIPS } }, ...options });

  it("must be the one imported, even when the import's parser can't see which it is", async () => {
    const genuine = await sign();
    const hidden = edited(genuine, (files) => {
      const [link] = /<Relationship Id="rIdDocument"[^>]*>/.exec(strFromU8(files["_rels/.rels"]!)) ?? [];
      replace(files, "_rels/.rels", link!, `<?x " ?>${link}<?y " ?>`);
    });

    expect((await opened(genuine)).warnings[0]).toContain("word/real.xml");
    expect((await opened(hidden)).warnings[0]).toContain("word/real.xml");
  });

  it("must be signed: else anyone could name another", async () => {
    const unsigned = await sign({ relationships: { [RELS]: { ids: RELATIONSHIPS }, "_rels/.rels": { ids: ["rId3"] } } });
    const renamed = edited(unsigned, (files) => replace(files, "_rels/.rels", "word/real.xml", "word/document.xml"));

    expect((await opened(renamed)).signature).toMatchObject({ status: { kind: "intact" }, coversDocument: false });
  });

  it.each([
    ["none", { ids: ["rId3"] }, (files: Files) => replace(files, "_rels/.rels", "docProps/core.xml", "docProps/./core.xml")],
    ["two", { ids: ["rIdDocument", "rIdOther"] }, (files: Files) => replace(files, "_rels/.rels", "</Relationships>", `${relationship("rIdOther", "officeDocument", "word/other.xml")}</Relationships>`)],
    ["one outside the file", { ids: ["rIdDocument"] }, (files: Files) => replace(files, "_rels/.rels", 'Target="word/document.xml"', 'Target="word/document.xml" TargetMode="External"')],
  ])("is not known when it signs %s", async (_, selection, prepare) => {
    const bytes = await signPackage(edited(contract(), prepare), {
      setupId: CLIENT_LINE,
      parts: PARTS,
      relationships: { [RELS]: { ids: RELATIONSHIPS }, "_rels/.rels": selection },
    });

    const { signature, warnings } = await opened(bytes);

    expect(signature).toMatchObject({ status: { kind: "intact" }, coversDocument: false });
    expect(warnings[0]).toContain("does not sign which part of the file is its document");
  });

  it("is found when the package's relationships are signed whole, as bytes", async () => {
    expect((await opened(await signed([], { parts: [...PARTS, "_rels/.rels"] }))).holds).toBe(true);
  });
});

describe("the signer's certificate", () => {
  it.each([
    ["signed here", () => signed()],
    ["POI signed", () => Promise.resolve(POI_SIGNED)],
  ])("can't be given another name around the same key in a file %s", async (_, file) => {
    const forged = edited(await file(), (files) => {
      const part = "_xmlsignatures/sig1.xml";
      const text = strFromU8(files[part]!);
      const changed = text.replace(/<X509Certificate>[^<]*/, `<X509Certificate>${certificateNaming("Evil Signer")}`);
      expect(changed).not.toBe(text);
      files[part] = strToU8(changed);
    });

    const { signature } = await opened(forged);

    expect(signature?.certificate?.subject).toContain("Evil Signer");
    expect(signature?.status).toMatchObject({ kind: "broken", reason: expect.stringContaining("no certificate it carries is the one it signed") });
  });

  it("is unchecked when the signature does not sign which it is", async () => {
    const { signature } = await opened(await signed([], { signedObjects: ["idPackageObject", "idOfficeObject"] }));

    expect(signature?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("which certificate is its signer's") });
  });

  it("is reported missing when none it carries can be read", async () => {
    const bytes = await signed([], { afterSigning: (xml) => xml.replace(TEST_SIGNER_CERTIFICATE, "AAAA") });
    const { wordSignatures, diagnostics } = await importDocx(new ServerEditor({ extensions: [StarterKit, Field] }), bytes);

    expect(wordSignatures[0]).toMatchObject({ status: { kind: "broken" }, certificate: null });
    expect(diagnostics.find((d) => d.code === "word-signature-broken")?.message).toContain("no certificate it carries can be read");
  });
});

describe("a signature built to hold up the import", () => {
  const FAST = 2_000;
  const reference = (id: string) => `<Reference URI="#${id}"><DigestMethod Algorithm="${DSIG}sha1"/><DigestValue>AAAA</DigestValue></Reference>`;

  it.each([
    ["one element many times", () => ({ references: reference("idOfficeObject").repeat(16_000), elements: "" })],
    [
      "many elements",
      () => {
        const ids = Array.from({ length: 16_000 }, (_, i) => `e${i}`);
        return { references: ids.map(reference).join(""), elements: `<Object>${ids.map((id) => `<a Id="${id}"/>`).join("")}</Object>` };
      },
    ],
  ])("by signing %s is unchecked at once", async (_, build) => {
    const { references, elements } = build();
    const bytes = await signed([], {
      afterSigning: (xml) => xml.replace("</SignedInfo>", `${references}</SignedInfo>`).replace("</Signature>", `${elements}</Signature>`),
    });

    const start = performance.now();
    const { signature } = await opened(bytes);

    expect(performance.now() - start).toBeLessThan(FAST);
    expect(signature?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("more than 16 elements") });
  });

  it("by naming a large relationships part over and over is unchecked at once", async () => {
    const extra = Array.from({ length: 4_000 }, (_, i) => relationship(`x${i}`, "other", "y")).join("");
    const holding = edited(contract(), (files) => replace(files, RELS, "</Relationships>", `${extra}</Relationships>`));
    const again = `<Reference URI="/${RELS}"><Transforms><Transform Algorithm="http://schemas.openxmlformats.org/package/2006/RelationshipTransform"><mdssi:RelationshipsGroupReference xmlns:mdssi="http://schemas.openxmlformats.org/package/2006/digital-signature" SourceType="${OFFICE}/other"></mdssi:RelationshipsGroupReference></Transform></Transforms><DigestMethod Algorithm="${DSIG}sha1"></DigestMethod><DigestValue>AAAA</DigestValue></Reference>`;
    const bytes = await signPackage(holding, { setupId: CLIENT_LINE, parts: PARTS, manifestReferences: again.repeat(4_000) });

    const start = performance.now();
    const { signature } = await opened(bytes);

    expect(performance.now() - start).toBeLessThan(FAST);
    expect(signature?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining("twice") });
  });

  it.each([
    ["carrying", (xml: string) => xml.replace("</X509Data>", `${"<X509Certificate>AAAA</X509Certificate>".repeat(17)}</X509Data>`), {}, "carries more than 16 certificates"],
    ["naming", undefined, { signingCertificates: 17 }, "names more than 16 certificates"],
  ])("by %s many certificates is unchecked", async (_, afterSigning, options, reason) => {
    const { signature } = await opened(await signed([], { ...options, ...(afterSigning ? { afterSigning } : {}) }));

    expect(signature?.status).toMatchObject({ kind: "unchecked", reason: expect.stringContaining(reason) });
  });

  it("by its number leaves the rest unchecked, and returns every one", async () => {
    const many = edited(await signed(), (files) => {
      const rels = "_xmlsignatures/_rels/origin.sigs.rels";
      const added: string[] = [];
      for (let i = 2; i <= 60; i++) {
        files[`_xmlsignatures/sig${i}.xml`] = files["_xmlsignatures/sig1.xml"]!;
        added.push(`<Relationship Id="more${i}" Type="${SIGNATURE}" Target="sig${i}.xml"/>`);
      }
      replace(files, rels, "</Relationships>", `${added.join("")}</Relationships>`);
    });

    const { wordSignatures } = await importDocx(new ServerEditor({ extensions: [StarterKit, Field] }), many);

    expect(wordSignatures.map((s) => s.status.kind)).toEqual([...Array(50).fill("intact"), ...Array(10).fill("unchecked")]);
  });

  it("names the first few of the many parts that changed, and says how many more", async () => {
    const extra = Array.from({ length: 40 }, (_, i) => `word/extra${i}.xml`);
    const holding = edited(contract(), (files) => {
      for (const part of extra) files[part] = strToU8("<a/>");
    });
    const bytes = await signPackage(holding, { setupId: CLIENT_LINE, parts: [...PARTS, ...extra] });
    const { signature } = await opened(edited(bytes, (files) => extra.forEach((part) => (files[part] = strToU8("<b/>")))));

    expect(signature?.status).toMatchObject({ kind: "broken", reason: expect.stringMatching(/extra0.*extra4\.xml and 35 more$/) });
  });
});
