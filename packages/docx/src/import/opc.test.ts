import { describe, it, expect } from "vitest";
import { strToU8, zipSync } from "fflate";
import { readDocxPackage, readPackagePart, relatedParts, resolveOpcTarget } from "./opc";

describe("resolveOpcTarget", () => {
  it("resolves a target relative to the source part's directory", () => {
    // Same media referenced from the body and from a header both land in word/.
    expect(resolveOpcTarget("word/document.xml", "media/image1.png")).toBe("word/media/image1.png");
    expect(resolveOpcTarget("word/header1.xml", "media/image1.png")).toBe("word/media/image1.png");
  });

  it("resolves header/footer part references under word/", () => {
    expect(resolveOpcTarget("word/document.xml", "header1.xml")).toBe("word/header1.xml");
  });

  it("walks ../ segments out of the source directory", () => {
    expect(resolveOpcTarget("word/document.xml", "../customXml/item1.xml")).toBe("customXml/item1.xml");
    expect(resolveOpcTarget("word/embeddings/o.bin", "../media/image1.png")).toBe("word/media/image1.png");
  });

  it("treats a leading slash as package-absolute", () => {
    expect(resolveOpcTarget("word/header1.xml", "/word/media/image1.png")).toBe("word/media/image1.png");
  });
});

describe("relatedParts", () => {
  const NS = "http://schemas.openxmlformats.org/package/2006/relationships";
  const SIGNATURE = "http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature";
  const parts: Record<string, string> = {
    "_rels/.rels": `<Relationships xmlns="${NS}"><Relationship Id="rId1" Type="${SIGNATURE}" Target="/_xmlsignatures/sig1.xml"/></Relationships>`,
    "_xmlsignatures/_rels/origin.sigs.rels": `<Relationships xmlns="${NS}">` +
      `<Relationship Id="rId2" Type="${SIGNATURE}" Target="sig2.xml"/>` +
      `<Relationship Id="rId3" Type="${SIGNATURE}" Target="https://example.com/sig.xml" TargetMode="External"/>` +
      `<Relationship Id="rId4" Type="${SIGNATURE}" Target="sig1.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": "<Relationships",
  };
  const readText = (path: string) => parts[path];

  it("reads the package's own relationships for the empty part name", () => {
    expect(relatedParts(readText, "", SIGNATURE)).toEqual({ parts: ["_xmlsignatures/sig1.xml"], damage: null });
  });

  it("keeps the order the relationships list, resolves them against their part, and leaves external targets out", () => {
    expect(relatedParts(readText, "_xmlsignatures/origin.sigs", SIGNATURE)).toEqual({
      parts: ["_xmlsignatures/sig2.xml", "_xmlsignatures/sig1.xml"],
      damage: null,
    });
  });

  it("gives none for relationships that are missing, and says why for ones that are not readable XML", () => {
    expect(relatedParts(readText, "word/header1.xml", SIGNATURE)).toEqual({ parts: [], damage: null });
    expect(relatedParts(readText, "word/document.xml", SIGNATURE)).toEqual({
      parts: [],
      damage: "word/_rels/document.xml.rels is not readable relationships",
    });
  });
});

describe("a package's parts", () => {
  const bytes = zipSync({ "word/document.xml": strToU8("<w:document/>") });

  it.each(["constructor", "toString", "__proto__"])("has none named %s unless the archive holds one", (name) => {
    const pkg = readDocxPackage(bytes);

    expect(pkg.readBytes(name)).toBeUndefined();
    expect(pkg.readText(name)).toBeUndefined();
    expect(readPackagePart(bytes, name)).toBeUndefined();
  });
});
