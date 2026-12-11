/**
 * One reader for every relationships part, so the document's images, headers
 * and links and the package's custom properties are found the same way.
 */
import { describe, expect, it } from "vitest";
import { readRelationshipMap } from "./relationships";

const NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const IMAGE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const CUSTOM = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties";

describe("readRelationshipMap", () => {
  it("reads relationships written with a namespace prefix", () => {
    const map = readRelationshipMap(
      `<pr:Relationships xmlns:pr="${NS}"><pr:Relationship Id="rId5" Type="${IMAGE}" Target="media/image1.png"/></pr:Relationships>`,
    );

    expect(map.get("rId5")).toEqual({ id: "rId5", type: "image", target: "media/image1.png" });
  });

  it("names the custom properties relationship", () => {
    const map = readRelationshipMap(
      `<Relationships xmlns="${NS}"><Relationship Id="rId9" Type="${CUSTOM}" Target="docProps/custom.xml"/></Relationships>`,
    );

    expect(map.get("rId9")?.type).toBe("customProperties");
  });
});
