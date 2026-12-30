/**
 * Word signatures read back as evidence. The signed packages here are built
 * in the shape ECMA-376 Part 2 §13 and Office give a signed `.docx`: an
 * origin part the package points to, one XML-DSig part per signature, and
 * Office's `SignatureInfoV1` naming the signature line it signed. The
 * certificate is a real one, made with `keytool` for these tests. The last
 * block reads a file a real signer produced, so the shape is not only ours.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Field, ServerEditor, StarterKit, hashArtifact } from "@scrivr/core";
import { exportDocxBytes, importDocx, type WordSignatureEvidence } from "./index";
import { TEST_SIGNER_CERTIFICATE } from "./__tests__/signatures/testCertificate";

const extensions = [StarterKit, Field];

const UUID_FIELD = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const NAMED_FIELD = "client-signature";

const signatureField = (nodeId: string, role: string) => ({
  type: "field",
  attrs: { nodeId, kind: "signature", fill: "signer", role, required: true, width: 180, height: 44 },
});

async function exportedContract(): Promise<Uint8Array> {
  const editor = new ServerEditor({
    extensions,
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Signed by the client: " }, signatureField(NAMED_FIELD, "client")] },
        { type: "paragraph", content: [{ type: "text", text: "Witness: " }, signatureField(UUID_FIELD, "witness")] },
      ],
    },
  });
  return exportDocxBytes(editor, { documentId: "TEST-263-SIGNING" });
}

/** The GUIDs Word signs each field's line under, by field id, read from the export. */
function signatureLineIds(bytes: Uint8Array): Record<string, string> {
  const document = strFromU8(unzipSync(bytes)["word/document.xml"]!);
  const ids: Record<string, string> = {};
  for (const sdt of document.split("<w:sdt>").slice(1)) {
    const field = /scrivr:field:id=([^&"]+)/.exec(sdt)?.[1];
    const line = /<o:signatureline (?:[^>]* )?id="(\{[0-9A-F-]{36}\})"/.exec(sdt)?.[1];
    if (field && line) ids[decodeURIComponent(field)] = line;
  }
  return ids;
}

interface SignatureSpec {
  setupId: string;
  signatureText?: string;
  signatureTime?: string;
  certificate?: string;
}

/** One `sigN.xml` as Office writes it: XML-DSig, the signing time, and Office's details. */
function signaturePart(spec: SignatureSpec): string {
  const time =
    spec.signatureTime === undefined
      ? ""
      : `<SignatureProperty Id="idSignatureTime" Target="#idPackageSignature">` +
        `<mdssi:SignatureTime xmlns:mdssi="http://schemas.openxmlformats.org/package/2006/digital-signature">` +
        `<mdssi:Format>YYYY-MM-DDThh:mm:ssTZD</mdssi:Format><mdssi:Value>${spec.signatureTime}</mdssi:Value>` +
        `</mdssi:SignatureTime></SignatureProperty>`;
  const certificate = spec.certificate ?? TEST_SIGNER_CERTIFICATE;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>` +
    `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#" Id="idPackageSignature">` +
    `<SignedInfo><CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>` +
    `<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/></SignedInfo>` +
    `<SignatureValue>AAAA</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${certificate}</X509Certificate></X509Data></KeyInfo>` +
    `<Object Id="idPackageObject"><Manifest/><SignatureProperties>${time}</SignatureProperties></Object>` +
    `<Object Id="idOfficeObject"><SignatureProperties>` +
    `<SignatureProperty Id="idOfficeV1Details" Target="#idPackageSignature">` +
    `<SignatureInfoV1 xmlns="http://schemas.microsoft.com/office/2006/digsig">` +
    `<SetupID>${spec.setupId}</SetupID>` +
    `<SignatureText>${spec.signatureText ?? ""}</SignatureText>` +
    `<SignatureImage/><SignatureComments/><WindowsVersion>10.0</WindowsVersion>` +
    `<OfficeVersion>16.0</OfficeVersion><ApplicationVersion>16.0</ApplicationVersion>` +
    `<Monitors>1</Monitors><HorizontalResolution>1920</HorizontalResolution><VerticalResolution>1080</VerticalResolution>` +
    `<ColorDepth>32</ColorDepth><SignatureProviderId>{00000000-0000-0000-0000-000000000000}</SignatureProviderId>` +
    `<SignatureProviderUrl/><SignatureProviderDetails>9</SignatureProviderDetails>` +
    `<SignatureType>${spec.setupId === "" ? 1 : 2}</SignatureType>` +
    `</SignatureInfoV1></SignatureProperty></SignatureProperties></Object>` +
    `<Object Id="idValidSigLnImg">AQAAAA==</Object><Object Id="idInvalidSigLnImg">AQAAAA==</Object>` +
    `</Signature>`
  );
}

const ORIGIN_TYPE = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin";
const SIGNATURE_TYPE = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";

/** `bytes` with Office's signature parts added, one per spec. */
function signed(bytes: Uint8Array, specs: SignatureSpec[]): Uint8Array {
  const files = unzipSync(bytes);
  const rootRels = strFromU8(files["_rels/.rels"]!).replace(
    "</Relationships>",
    `<Relationship Id="rIdSignatureOrigin" Type="${ORIGIN_TYPE}" Target="_xmlsignatures/origin.sigs"/></Relationships>`,
  );
  const sigRels = specs
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${SIGNATURE_TYPE}" Target="sig${i + 1}.xml"/>`)
    .join("");
  const types = strFromU8(files["[Content_Types].xml"]!).replace(
    "</Types>",
    `<Default Extension="sigs" ContentType="application/vnd.openxmlformats-package.digital-signature-origin"/>` +
      specs
        .map(
          (_, i) =>
            `<Override PartName="/_xmlsignatures/sig${i + 1}.xml" ContentType="application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml"/>`,
        )
        .join("") +
      `</Types>`,
  );
  return zipSync({
    ...files,
    "[Content_Types].xml": strToU8(types),
    "_rels/.rels": strToU8(rootRels),
    "_xmlsignatures/origin.sigs": new Uint8Array(),
    "_xmlsignatures/_rels/origin.sigs.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sigRels}</Relationships>`,
    ),
    ...Object.fromEntries(specs.map((spec, i) => [`_xmlsignatures/sig${i + 1}.xml`, strToU8(signaturePart(spec))])),
  });
}

const importFresh = (bytes: Uint8Array) => importDocx(new ServerEditor({ extensions }), bytes);

describe("Word signatures as evidence", () => {
  it("maps each signature to the field whose line was signed, whatever the field's id", async () => {
    const exported = await exportedContract();
    const lines = signatureLineIds(exported);
    const bytes = signed(exported, [
      { setupId: lines[NAMED_FIELD]!, signatureText: "Ann Lee", signatureTime: "2026-12-09T03:10:00Z" },
      { setupId: lines[UUID_FIELD]!, signatureText: "Bo Chen", signatureTime: "2026-12-09T04:20:00Z" },
    ]);

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures.map((s) => [s.part, s.fieldId, s.signerText, s.signedAt])).toEqual([
      ["_xmlsignatures/sig1.xml", NAMED_FIELD, "Ann Lee", "2026-12-09T03:10:00.000Z"],
      ["_xmlsignatures/sig2.xml", UUID_FIELD, "Bo Chen", "2026-12-09T04:20:00.000Z"],
    ]);
    expect(diagnostics.filter((d) => d.code.startsWith("word-signature"))).toEqual([]);
  });

  it("matches a signature line's GUID whatever its case", async () => {
    const exported = await exportedContract();
    const bytes = signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]!.toLowerCase() }]);

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.fieldId).toBe(NAMED_FIELD);
  });

  it("reads the signer's certificate: subject, issuer, serial number, validity and DER bytes", async () => {
    const exported = await exportedContract();
    const bytes = signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]);

    const certificate = (await importFresh(bytes)).wordSignatures[0]?.certificate;

    expect(certificate).toMatchObject({
      subject: "CN=Test Signer,O=Scrivr test fixture",
      issuer: "CN=Test Signer,O=Scrivr test fixture",
      serialNumber: "E53CA7402C9D0A",
      notBefore: "2026-12-09T02:56:27.000Z",
      // After 2049, a certificate writes its date as GeneralizedTime, not UTCTime.
      notAfter: "2126-11-15T02:56:27.000Z",
    });
    expect(certificate?.der).toEqual(Uint8Array.from(atob(TEST_SIGNER_CERTIFICATE), (c) => c.charCodeAt(0)));
  });

  it("marks every signature unchecked, since this release does not verify them", async () => {
    const exported = await exportedContract();
    const bytes = signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]);

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.status.kind).toBe("unchecked");
  });

  it("names the exact file the evidence came from", async () => {
    const exported = await exportedContract();
    const bytes = signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]);

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]?.fileHash).toBe(await hashArtifact(bytes));
  });

  it("returns a signature on no field, such as one added from File > Info, and reports it", async () => {
    const bytes = signed(await exportedContract(), [{ setupId: "", signatureText: "" }]);

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures).toHaveLength(1);
    expect(wordSignatures[0]).toMatchObject({ fieldId: null, signerText: null });
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-not-on-field");
  });

  it("reports a signature whose line is not a Scrivr field's", async () => {
    const bytes = signed(await exportedContract(), [{ setupId: "{11111111-2222-3333-4444-555555555555}" }]);

    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(wordSignatures[0]?.fieldId).toBeNull();
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-not-on-field");
  });

  it("keeps a signature whose time or certificate the file does not give, with those left null", async () => {
    const exported = await exportedContract();
    const bytes = signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]!, certificate: "not base64 DER" }]);

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures[0]).toMatchObject({ fieldId: NAMED_FIELD, signedAt: null, certificate: null });
  });

  it("reports a signature part that is not readable XML, and returns the rest", async () => {
    const exported = await exportedContract();
    const lines = signatureLineIds(exported);
    const files = unzipSync(signed(exported, [{ setupId: lines[NAMED_FIELD]! }, { setupId: lines[UUID_FIELD]! }]));
    files["_xmlsignatures/sig1.xml"] = strToU8("<Signature");

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures.map((s) => s.fieldId)).toEqual([UUID_FIELD]);
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it("returns no signatures for a file nobody signed, and warns of none", async () => {
    const { wordSignatures, diagnostics } = await importFresh(await exportedContract());

    expect(wordSignatures satisfies WordSignatureEvidence[]).toEqual([]);
    expect(diagnostics.map((d) => d.code)).not.toContain("word-signature-unreadable");
  });

  it("reports signature relationships that won't parse, rather than drop every signature unseen", async () => {
    const exported = await exportedContract();
    const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
    files["_xmlsignatures/_rels/origin.sigs.rels"] = strToU8("<Relationships");

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it("reports package relationships that won't parse, since they are the only way to a signature", async () => {
    const files = unzipSync(await exportedContract());
    files["_rels/.rels"] = strToU8("<Relationships");

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it("reports an origin relationship with no Target, rather than drop every signature unseen", async () => {
    const exported = await exportedContract();
    const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
    files["_rels/.rels"] = strToU8(strFromU8(files["_rels/.rels"]!).replace(' Target="_xmlsignatures/origin.sigs"', ""));

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it("returns a signature the package lists twice once", async () => {
    const exported = await exportedContract();
    const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
    const rels = "_xmlsignatures/_rels/origin.sigs.rels";
    files[rels] = strToU8(
      strFromU8(files[rels]!).replace(
        "</Relationships>",
        `<Relationship Id="rIdAgain" Type="${SIGNATURE_TYPE}" Target="sig1.xml"/></Relationships>`,
      ),
    );

    const { wordSignatures } = await importFresh(zipSync(files));

    expect(wordSignatures.map((s) => s.part)).toEqual(["_xmlsignatures/sig1.xml"]);
  });

  it("reports two signature relationships that share one Id, rather than return one of them unseen", async () => {
    const exported = await exportedContract();
    const line = signatureLineIds(exported)[NAMED_FIELD]!;
    const files = unzipSync(signed(exported, [{ setupId: line }, { setupId: line }]));
    const rels = "_xmlsignatures/_rels/origin.sigs.rels";
    files[rels] = strToU8(strFromU8(files[rels]!).replace(/Id="[^"]*"/g, 'Id="rIdSame"'));

    const { diagnostics } = await importFresh(zipSync(files));

    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it("reports a signature relationship with no Target, rather than drop the signature unseen", async () => {
    const exported = await exportedContract();
    const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
    const rels = "_xmlsignatures/_rels/origin.sigs.rels";
    files[rels] = strToU8(strFromU8(files[rels]!).replace(/ Target="[^"]*"/, ""));

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it("reports a signature part the package lists but does not hold", async () => {
    const exported = await exportedContract();
    const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
    delete files["_xmlsignatures/sig1.xml"];

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
  });

  it.each([
    ["origin", "_rels/.rels", 'Target="_xmlsignatures/origin.sigs"'],
    ["signature", "_xmlsignatures/_rels/origin.sigs.rels", 'Target="sig1.xml"'],
  ])("reports the %s relationship to a part named like an object's own member as missing, and imports the document", async (_, rels, target) => {
    const exported = await exportedContract();
    for (const name of ["constructor", "__proto__", "toString"]) {
      const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
      files[rels] = strToU8(strFromU8(files[rels]!).replace(target, `Target="/${name}"`));

      const { doc, wordSignatures, diagnostics } = await importFresh(zipSync(files));

      expect(doc.textContent).toContain("Signed by the client");
      expect(wordSignatures).toEqual([]);
      expect(diagnostics.map((d) => d.code)).toContain("word-signature-unreadable");
    }
  });

  it.each<[string, (files: Record<string, Uint8Array>) => void]>([
    ["the package's relationship to the origin is gone", (files) => {
      files["_rels/.rels"] = strToU8(strFromU8(files["_rels/.rels"]!).replace(/<Relationship Id="rIdSignatureOrigin"[^>]*>/, ""));
    }],
    ["the package's relationships are gone", (files) => { delete files["_rels/.rels"]; }],
    ["the origin's relationships are gone", (files) => { delete files["_xmlsignatures/_rels/origin.sigs.rels"]; }],
    ["the signature's relationship is marked external", (files) => {
      const rels = "_xmlsignatures/_rels/origin.sigs.rels";
      files[rels] = strToU8(strFromU8(files[rels]!).replace("/>", ' TargetMode="External"/>'));
    }],
    ["the signature's relationship has no Type", (files) => {
      const rels = "_xmlsignatures/_rels/origin.sigs.rels";
      files[rels] = strToU8(strFromU8(files[rels]!).replace(/ Type="[^"]*"/, ""));
    }],
  ])("reports a signature nothing points to, when %s", async (_, damage) => {
    const exported = await exportedContract();
    const files = unzipSync(signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]! }]));
    damage(files);

    const { wordSignatures, diagnostics } = await importFresh(zipSync(files));

    expect(wordSignatures).toEqual([]);
    const warning = diagnostics.find((d) => d.code === "word-signature-unreadable" && d.message.includes("_xmlsignatures/sig1.xml"));
    expect(warning?.message).toContain("nothing in the package points to it");
  });

  it("returns both signatures whose relationships share one Id", async () => {
    const exported = await exportedContract();
    const lines = signatureLineIds(exported);
    const files = unzipSync(signed(exported, [{ setupId: lines[NAMED_FIELD]! }, { setupId: lines[UUID_FIELD]! }]));
    const rels = "_xmlsignatures/_rels/origin.sigs.rels";
    files[rels] = strToU8(strFromU8(files[rels]!).replace(/Id="[^"]*"/g, 'Id="rIdSame"'));

    const { wordSignatures } = await importFresh(zipSync(files));

    expect(wordSignatures.map((s) => s.fieldId)).toEqual([NAMED_FIELD, UUID_FIELD]);
  });

  it("gives null for a signing time in a zone that does not exist", async () => {
    const exported = await exportedContract();
    const bytes = signed(exported, [{ setupId: signatureLineIds(exported)[NAMED_FIELD]!, signatureTime: "2026-12-09T09:00:00+99:99" }]);

    expect((await importFresh(bytes)).wordSignatures[0]?.signedAt).toBeNull();
  });

  it("reads a signing time stated in another zone as UTC, and gives null for a day that does not exist", async () => {
    const exported = await exportedContract();
    const lines = signatureLineIds(exported);
    const bytes = signed(exported, [
      { setupId: lines[NAMED_FIELD]!, signatureTime: "2026-12-09T06:10:00+03:00" },
      { setupId: lines[UUID_FIELD]!, signatureTime: "2026-02-30T00:00:00Z" },
    ]);

    const { wordSignatures } = await importFresh(bytes);

    expect(wordSignatures.map((s) => s.signedAt)).toEqual(["2026-12-09T03:10:00.000Z", null]);
  });

  it("warns when two fields share a signature line, so a signature on it could belong to either", async () => {
    const editor = new ServerEditor({
      extensions,
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [signatureField(UUID_FIELD, "client")] },
          { type: "paragraph", content: [signatureField(UUID_FIELD.toUpperCase(), "witness")] },
        ],
      },
    });

    const { diagnostics } = await importFresh(await exportDocxBytes(editor, { documentId: "TEST" }));

    expect(diagnostics.map((d) => d.code)).toContain("field-signature-line-shared");
  });
});

describe("a .docx signed by a real signer", () => {
  // Scrivr's export of the two-field contract, with the client's line signed by
  // Apache POI 5.4.1 using the test certificate. POI writes Office's
  // `SignatureInfoV1` and a drawn signature image, but no `SignatureText`.
  const bytes = new Uint8Array(readFileSync(new URL("./__tests__/signatures/poi-signed.docx", import.meta.url)));

  it("reads the signature as evidence on the client's field", async () => {
    const { wordSignatures, diagnostics } = await importFresh(bytes);

    expect(diagnostics.map((d) => d.code)).not.toContain("word-signature-unreadable");
    expect(diagnostics.map((d) => d.code)).not.toContain("word-signature-not-on-field");
    expect(wordSignatures).toHaveLength(1);
    const [signature] = wordSignatures;
    expect(signature).toMatchObject({
      part: "_xmlsignatures/sig1.xml",
      fieldId: NAMED_FIELD,
      signedAt: "2026-12-09T07:19:25.000Z",
      signerText: null,
      status: { kind: "unchecked" },
      fileHash: await hashArtifact(bytes),
    });
    expect(signature?.certificate).toMatchObject({
      subject: "CN=Test Signer,O=Scrivr test fixture",
      issuer: "CN=Test Signer,O=Scrivr test fixture",
      serialNumber: "E53CA7402C9D0A",
      notBefore: "2026-12-09T02:56:27.000Z",
      notAfter: "2126-11-15T02:56:27.000Z",
    });
  });
});
