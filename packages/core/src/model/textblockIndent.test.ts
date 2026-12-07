import { describe, expect, it } from "vitest";
import { buildStarterKitContext } from "../test-utils";
import { textblockIndent } from "./textblockIndent";

const { schema } = buildStarterKitContext();
const para = (attrs: Record<string, unknown>) => schema.nodes["paragraph"]!.create(attrs);

describe("a text block's indent", () => {
  it("is its left, right and first-line lengths in px", () => {
    expect(textblockIndent(para({ indentLeft: 142.5, indentRight: 48, textIndent: -23.8 }))).toEqual({
      left: 142.5,
      right: 48,
      firstLine: -23.8,
    });
  });

  it("is nothing on a block that sets none", () => {
    expect(textblockIndent(para({}))).toEqual({ left: 0, right: 0, firstLine: 0 });
  });

  it("keeps a saved document's step indent where it was drawn: 24px a step", () => {
    expect(textblockIndent(para({ indent: 2 })).left).toBe(48);
    expect(textblockIndent(para({ indent: 1, indentLeft: 10 })).left).toBe(34);
  });

  it("is nothing on a node without indent attrs", () => {
    expect(textblockIndent(schema.nodes["horizontalRule"]!.create())).toEqual({ left: 0, right: 0, firstLine: 0 });
  });

  it("keeps a negative left or right indent, which Word draws into the margin", () => {
    expect(textblockIndent(para({ indentLeft: -48, indentRight: -24 }))).toEqual({ left: -48, right: -24, firstLine: 0 });
  });

  it("reads a non-numeric length as none", () => {
    expect(textblockIndent(para({ indentLeft: Number.NaN, indentRight: "wide" }))).toEqual({ left: 0, right: 0, firstLine: 0 });
  });

  it("keeps each length within Word's range, 22 inches either way, however it was set", () => {
    expect(textblockIndent(para({ indentLeft: -9999, indentRight: 9999, textIndent: -9999 }))).toEqual({ left: -2112, right: 2112, firstLine: -2112 });
  });

  it("hangs a first line past its left indent, into the margin, as Word does", () => {
    expect(textblockIndent(para({ indentLeft: 42.9, textIndent: -44.5 })).firstLine).toBe(-44.5);
  });
});
