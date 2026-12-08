import { describe, expect, it } from "vitest";
import { DOMParser, DOMSerializer, type Node } from "prosemirror-model";
import { buildStarterKitContext } from "../../test-utils";
import { paragraphSpacing } from "../../model/paragraphSpacing";
import { cleanPastedHtml } from "../../input/PasteTransformer";

/**
 * Spacing in HTML: what copy writes, paste reads back exactly; another
 * page's CSS is read as CSS means it; Word's HTML, measured from what Word
 * writes (docx spacingProbes), as Word means it.
 */

const { schema } = buildStarterKitContext();
const serializer = DOMSerializer.fromSchema(schema);
const parser = DOMParser.fromSchema(schema);

function html(node: Node): HTMLElement {
  const dom = serializer.serializeNode(node);
  if (!(dom instanceof HTMLElement)) throw new Error("not an element");
  return dom;
}

function parsed(markup: string, clean = false): Node {
  const root = document.createElement("div");
  root.innerHTML = markup;
  if (clean) cleanPastedHtml(root);
  return parser.parse(root);
}

const spacingOf = (markup: string, clean = false) => {
  const block = parsed(markup, clean).firstChild;
  if (!block) throw new Error("nothing parsed");
  return paragraphSpacing(block);
};

const PT = 4 / 3;

describe("a paragraph's spacing in HTML", () => {
  const spaced = {
    spaceBefore: 8, spaceAfter: 16, lineSpacing: { rule: "auto", value: 1.15 }, contextualSpacing: true, paragraphStyle: "ListParagraph",
  };

  it("is written as CSS another page reads, its margins and line height", () => {
    const { style } = html(schema.nodes["paragraph"]!.create(spaced, schema.text("x")));
    expect([style.marginTop, style.marginBottom]).toEqual(["8px", "16px"]);
    expect(Number(style.lineHeight)).toBeCloseTo(1.15 * 1.2);
  });

  it("is read back exactly, every attribute", () => {
    for (const lineSpacing of [{ rule: "auto", value: 1.15 }, { rule: "exact", value: 16 }, { rule: "atLeast", value: 30 }]) {
      const node = schema.nodes["paragraph"]!.create({ ...spaced, lineSpacing }, schema.text("x"));
      expect(spacingOf(html(node).outerHTML)).toEqual({ before: 8, after: 16, line: lineSpacing, contextual: true, style: "ListParagraph" });
    }
  });

  it("is nothing for a paragraph that sets none", () => {
    const { style } = html(schema.nodes["paragraph"]!.create(null, schema.text("x")));
    expect([style.marginTop, style.marginBottom, style.lineHeight]).toEqual(["", "", ""]);
    expect(spacingOf("<p>x</p>")).toEqual({ before: null, after: null, line: null, contextual: false, style: null });
  });

  it("reads no block size from a font-size of nothing, the whitespace trick", () => {
    expect(parsed('<p style="font-size:0">x</p>').firstChild?.attrs["fontSize"]).toBeNull();
  });

  it("is read the same way on a heading", () => {
    const heading = schema.nodes["heading"]!.create({ level: 2, spaceAfter: 6, lineSpacing: { rule: "exact", value: 20 } }, schema.text("h"));
    expect(spacingOf(html(heading).outerHTML)).toMatchObject({ after: 6, line: { rule: "exact", value: 20 } });
  });

  it("is read from another page's CSS as CSS means it: a line-height length is the line, a number is of the font, whose normal line is 1.2", () => {
    expect(spacingOf('<p style="margin-top:12pt;margin-bottom:6px;line-height:20px">x</p>')).toMatchObject({
      before: 12 * PT, after: 6, line: { rule: "exact", value: 20 },
    });
    expect(spacingOf('<p style="line-height:1.38">x</p>').line).toEqual({ rule: "auto", value: expect.closeTo(1.15, 6) });
    expect(spacingOf('<p style="line-height:180%">x</p>').line).toEqual({ rule: "auto", value: expect.closeTo(1.5, 6) });
    expect(spacingOf('<p style="line-height:normal">x</p>').line).toBeNull();
  });

  it("pasted from Google Docs keeps its spacing", () => {
    const docs = '<b id="docs-internal-guid-1" style="font-weight:normal"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt"><span>x</span></p></b>';
    expect(spacingOf(docs, true)).toMatchObject({ before: 0, after: 0, line: { rule: "auto", value: expect.closeTo(1.15, 6) } });
  });

  it("pasted from Word is read as Word means it: a percentage is its multiple, a bare length at least, a rule exactly", () => {
    const word = (style: string) => `<p class="MsoNormal" style="${style}"><span>x</span></p>`;
    expect(spacingOf(word("margin-top:24.0pt;margin-bottom:12.0pt;line-height:115%"), true)).toMatchObject({
      before: 24 * PT, after: 12 * PT, line: { rule: "auto", value: expect.closeTo(1.15, 6) },
    });
    expect(spacingOf(word("line-height:12.0pt;mso-line-height-rule:exactly"), true).line).toEqual({ rule: "exact", value: 12 * PT });
    expect(spacingOf(word("line-height:24.0pt"), true).line).toEqual({ rule: "atLeast", value: 24 * PT });
    expect(spacingOf(word("mso-margin-top-alt:auto;mso-margin-bottom-alt:auto"), true)).toMatchObject({ before: 14 * PT, after: 14 * PT });
  });
});
