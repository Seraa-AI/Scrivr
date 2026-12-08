import { describe, expect, it } from "vitest";
import { buildStarterKitContext } from "../test-utils";
import { paragraphSpacing } from "./paragraphSpacing";

const { schema } = buildStarterKitContext();
const para = (attrs: Record<string, unknown>) => schema.nodes["paragraph"]!.create(attrs);

describe("a paragraph's spacing", () => {
  it("is what it sets: before and after in px, a line rule, contextual spacing against its style", () => {
    expect(paragraphSpacing(para({
      spaceBefore: 8, spaceAfter: 16, lineSpacing: { rule: "auto", value: 1.15 }, contextualSpacing: true, paragraphStyle: "ListParagraph",
    }))).toEqual({ before: 8, after: 16, line: { rule: "auto", value: 1.15 }, contextual: true, style: "ListParagraph" });
  });

  it("leaves what it does not set to its block style and the default line", () => {
    expect(paragraphSpacing(para({}))).toEqual({ before: null, after: null, line: null, contextual: false, style: null });
  });

  it("reads an exact or at-least line in px", () => {
    expect(paragraphSpacing(para({ lineSpacing: { rule: "exact", value: 16 } })).line).toEqual({ rule: "exact", value: 16 });
    expect(paragraphSpacing(para({ lineSpacing: { rule: "atLeast", value: 32 } })).line).toEqual({ rule: "atLeast", value: 32 });
  });

  it("reads anything else as unset: a negative space, an unknown rule, a line of no height", () => {
    expect(paragraphSpacing(para({
      spaceBefore: -4, spaceAfter: Number.NaN, lineSpacing: { rule: "double", value: 2 }, contextualSpacing: "yes", paragraphStyle: 3,
    }))).toEqual({ before: null, after: null, line: null, contextual: false, style: null });
    expect(paragraphSpacing(para({ lineSpacing: { rule: "auto", value: 0 } })).line).toBeNull();
  });

  it("is the same on a heading", () => {
    const heading = schema.nodes["heading"]!.create({ level: 2, spaceAfter: 6, lineSpacing: { rule: "exact", value: 20 } });
    expect(paragraphSpacing(heading)).toMatchObject({ after: 6, line: { rule: "exact", value: 20 } });
  });
});
