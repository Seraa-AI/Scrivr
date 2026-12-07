import { describe, expect, it } from "vitest";
import { DOMParser, DOMSerializer, type Node } from "prosemirror-model";
import { buildStarterKitContext } from "../../test-utils";
import { itemIndent } from "./listNumbering";

/** Indents in HTML: what copy writes, paste reads back exactly. */

const { schema } = buildStarterKitContext();
const serializer = DOMSerializer.fromSchema(schema);
const parser = DOMParser.fromSchema(schema);

function html(node: Node): HTMLElement {
  const dom = serializer.serializeNode(node);
  if (!(dom instanceof HTMLElement)) throw new Error("not an element");
  return dom;
}

function parsed(markup: string): Node {
  const root = document.createElement("div");
  root.innerHTML = markup;
  return parser.parse(root);
}

describe("a paragraph's indents in HTML", () => {
  const para = schema.nodes["paragraph"]!.create({ indentLeft: 142.5, indentRight: 48, textIndent: -23.8 }, schema.text("x"));

  it("are written as its margins and a signed text-indent", () => {
    const { style } = html(para);
    expect([style.marginLeft, style.marginRight, style.textIndent]).toEqual(["142.5px", "48px", "-23.8px"]);
  });

  it("are read back exactly, not rounded to steps", () => {
    const back = parsed(html(para).outerHTML).firstChild;
    expect(back?.attrs).toMatchObject({ indent: 0, indentLeft: 142.5, indentRight: 48, textIndent: -23.8 });
  });

  it("write a saved document's step indent as its length", () => {
    expect(html(schema.nodes["paragraph"]!.create({ indent: 2 })).style.marginLeft).toBe("48px");
  });

  it("read the same way on a heading", () => {
    const heading = schema.nodes["heading"]!.create({ level: 2, indentLeft: 30, textIndent: -12 }, schema.text("h"));
    expect(parsed(html(heading).outerHTML).firstChild?.attrs).toMatchObject({ indentLeft: 30, textIndent: -12 });
  });

  it("read negative margins and a hang past the margin as they are, from a pasted page", () => {
    expect(parsed('<p style="margin-left:-10px;margin-right:-5px;text-indent:-40px">x</p>').firstChild?.attrs)
      .toMatchObject({ indentLeft: -10, indentRight: -5, textIndent: -40 });
  });
});

describe("a list item's own indent in HTML", () => {
  const list = (indent: unknown) =>
    schema.nodes["orderedList"]!.create(null, schema.nodes["listItem"]!.create({ ownIndent: indent }, schema.nodes["paragraph"]!.create(null, schema.text("x"))));

  it("round-trips through a copy, so a paste back keeps it", () => {
    const item = parsed(html(list({ left: 47.6, hanging: 23.8 })).outerHTML).firstChild?.firstChild;
    expect(item && itemIndent(item)).toEqual({ left: 47.6, hanging: 23.8 });
  });

  it("writes only the lengths it sets", () => {
    const li = html(list({ left: 0 })).querySelector("li");
    expect([li?.getAttribute("data-indent-left"), li?.getAttribute("data-indent-hanging")]).toEqual(["0", null]);
  });

  it("reads anything but a length as unset", () => {
    const item = parsed('<ol><li data-indent-left="" data-indent-hanging="wide"><p>x</p></li></ol>').firstChild?.firstChild;
    expect(item?.attrs["ownIndent"]).toBeNull();
  });

  it("keeps a bullet list's numbering through a copy, so its levels stay where they were", () => {
    const numbering = { levels: [{ format: "decimal", text: "", legal: false, start: 1, indent: { left: 72, hanging: 36 } }] };
    const list = schema.nodes["bulletList"]!.create({ numbering }, schema.nodes["listItem"]!.create(null, schema.nodes["paragraph"]!.create(null, schema.text("x"))));
    expect(parsed(html(list).outerHTML).firstChild?.attrs["numbering"]).toEqual(numbering);
  });

  it("reads an item's own indent within Word's range, 22 inches either way", () => {
    const item = parsed(html(list({ left: -9999, hanging: 9999 })).outerHTML).firstChild?.firstChild;
    expect(item && itemIndent(item)).toEqual({ left: -2112, hanging: 2112 });
  });

  it("keeps a negative left and a negative hang, a number set in past its text", () => {
    const item = parsed(html(list({ left: -24, hanging: -18 })).outerHTML).firstChild?.firstChild;
    expect(item && itemIndent(item)).toEqual({ left: -24, hanging: -18 });
  });
});
