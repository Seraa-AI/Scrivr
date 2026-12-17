import { describe, expect, expectTypeOf, it } from "vitest";
import { DOMParser, DOMSerializer } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import { serializeSelectionToHtml } from "../../input/ClipboardSerializer";
import { CellSelection } from "../../table/cellSelection";
import { ServerEditor } from "../../ServerEditor";
import { StarterKit } from "../StarterKit";
import { Heading } from "./Heading";
import { List } from "./List";
import { Paragraph } from "./Paragraph";
import { Document } from "./Document";
import {
  DocumentMarkdownSerializer,
  isNumberFormat,
  resolveListNumbering,
  type BlockLayoutOptions,
  type CopiedRange,
  type CopyHtmlTransform,
  type ListNumbering,
  type NumberFormat,
  type ResolvedListItem,
  type UnitItem,
} from "../../index";

const orderedFrom = (order: number) => new ServerEditor({
  extensions: [StarterKit],
  content: { type: "doc", content: [{
    type: "orderedList",
    attrs: { order },
    content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "x" }] }] }],
  }] },
});

/** The `start` an ordered list writes into copied HTML. */
function htmlStart(editor: ServerEditor): string | null {
  const list = editor.getState().doc.firstChild;
  if (!list) throw new Error("no list");
  const dom = DOMSerializer.fromSchema(editor.getState().schema).serializeNode(list);
  return dom instanceof HTMLElement ? dom.getAttribute("start") : null;
}

describe("where an ordered list starts, in every format it is written to", () => {
  it("numbers from 0 in markdown as on the page", () => {
    expect(orderedFrom(0).getMarkdown().trim()).toBe("0. x");
  });

  it("keeps a huge start within the cap in markdown and in copied HTML", () => {
    const editor = orderedFrom(2147483647);
    expect(editor.getMarkdown().trim()).toBe("32767. x");
    expect(htmlStart(editor)).toBe("32767");
  });
});

describe("a heading in a list, as Word makes one", () => {
  const headingDoc = () => new ServerEditor({
    extensions: [StarterKit],
    content: { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Scope" }] }] },
  });

  const toggles: Array<"toggleBulletList" | "toggleOrderedList"> = ["toggleBulletList", "toggleOrderedList"];
  it.each(toggles)("%s makes a heading a list item and keeps it a heading", (command) => {
    const editor = headingDoc();
    expect(editor.runCommand(command)).toBe(true);

    const item = editor.getState().doc.child(0).child(0);
    expect(item.type.name).toBe("listItem");
    expect(item.child(0).type.name).toBe("heading");
    expect(item.child(0).attrs["level"]).toBe(2);
  });

  it("lifts it back out of the list as a heading", () => {
    const editor = headingDoc();
    editor.runCommand("toggleBulletList");
    editor.runCommand("toggleBulletList");
    expect(editor.getState().doc.child(0).type.name).toBe("heading");
  });

  it("starts a new list item with a paragraph, whatever order the extensions come in", () => {
    const editor = new ServerEditor({
      extensions: [Document, Heading, Paragraph, List],
      content: { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "ab" }] }] }] }] },
    });
    expect(editor.schema.nodes["listItem"]!.contentMatch.defaultType?.name).toBe("paragraph");
  });
});

describe("a list in a sequence, written to markdown", () => {
  const legal = { levels: [{ format: "decimal", text: "%1.", legal: false, start: 1 }, { format: "decimal", text: "%1.%2", legal: false, start: 1 }] };
  const item = (text: string, levelOffset = 0) =>
    ({ type: "listItem", attrs: { levelOffset }, content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }] });
  const counter = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }] };
  const sequenced = (...items: unknown[]) => ({ type: "orderedList", attrs: { sequence: "s", numbering: legal, numberingLevel: 0 }, content: items });
  const editor = () => new ServerEditor({
    extensions: [StarterKit],
    content: { type: "doc", content: [sequenced(item("one"), item("two")), { type: "paragraph", content: [{ type: "text", text: "between" }] }, sequenced(counter, item("a", 1))] },
  });

  it("writes the numbers Word draws, counting across the lists of its sequence, and nothing for a hidden counter", () => {
    expect(editor().getMarkdown().trim().split("\n").filter(Boolean)).toEqual(["1. one", "2. two", "between", "3.1 a"]);
  });
});

describe("a list in a sequence, copied out as HTML", () => {
  it("starts at the number Word draws, so another editor counts on from it", () => {
    const level = { levels: [{ format: "decimal", text: "%1.", legal: false, start: 1 }] };
    const list = (...texts: string[]) => ({
      type: "orderedList",
      attrs: { sequence: "s", numbering: level, numberingLevel: 0 },
      content: texts.map((text) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })),
    });
    const editor = new ServerEditor({
      extensions: [StarterKit],
      content: { type: "doc", content: [list("a", "b"), { type: "paragraph", content: [{ type: "text", text: "between" }] }, list("c", "d")] },
    });
    const doc = editor.getState().doc;
    const second = doc.child(0).nodeSize + doc.child(1).nodeSize;
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(doc, second + 3, second + doc.child(2).nodeSize - 3)));
    const html = serializeSelectionToHtml(editor.getState(), editor.getState().schema, editor.getCopyHtmlTransforms()) ?? "";
    expect(html).toMatch(/<ol start="3"/);
  });
});

describe("lists in copied table cells", () => {
  it("start at the numbers Word draws, in the cells' order, whatever cell the selection began in", () => {
    const level = { levels: [{ format: "decimal", text: "%1.", legal: false, start: 1 }] };
    const item = (text: string) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const cellList = (...texts: string[]) =>
      ({ type: "tableCell", content: [{ type: "orderedList", attrs: { sequence: "s", numbering: level, numberingLevel: 0 }, content: texts.map(item) }] });
    const table = { type: "table", content: [{ type: "tableRow", content: [cellList("a", "b"), cellList("c", "d")] }] };
    const editor = new ServerEditor({
      extensions: [StarterKit.configure({ table: true })],
      content: { type: "doc", content: [{ type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "clause" }] }, table] }] }] },
    });
    const doc = editor.getState().doc;
    const cells: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === "tableCell") cells.push(pos);
      return true;
    });
    const [first, second] = cells;
    if (first === undefined || second === undefined) throw new Error("expected two cells");
    const drags: [number, number][] = [[first, second], [second, first]];
    for (const [anchor, head] of drags) {
      const current = editor.getState().doc;
      editor.applyTransaction(editor.getState().tr.setSelection(new CellSelection(current.resolve(anchor), current.resolve(head))));
      const html = serializeSelectionToHtml(editor.getState(), editor.getState().schema, editor.getCopyHtmlTransforms()) ?? "";
      expect([...html.matchAll(/<ol start="(\d+)"/g)].map((match) => match[1])).toEqual(["1", "3"]);
    }
  });
});

describe("a hidden paragraph in a list, written out", () => {
  const item = (text: string) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  const hidden = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }] };
  const editor = (type: string) => new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [{ type, content: [item("a"), hidden, item("c")] }] } });

  it("is left out of markdown, bullets and numbers alike; a counter still counts", () => {
    expect(editor("bulletList").getMarkdown().split("\n").filter(Boolean)).toEqual(["- a", "- c"]);
    expect(editor("orderedList").getMarkdown().split("\n").filter(Boolean)).toEqual(["1. a", "3. c"]);
  });

  it("numbers each copied item as Word draws it, past a counter the page does not show", () => {
    const e = editor("orderedList");
    const doc = e.getState().doc;
    e.applyTransaction(e.getState().tr.setSelection(TextSelection.create(doc, 3, doc.child(0).nodeSize - 3)));
    const html = serializeSelectionToHtml(e.getState(), e.getState().schema, e.getCopyHtmlTransforms()) ?? "";
    const root = document.createElement("div");
    root.innerHTML = html;
    expect([...root.querySelectorAll("li")].map((li) => li.getAttribute("value"))).toEqual(["1", null, "3"]);
  });

  it("pastes a copied list that opens with a counter back at the numbers it was copied with", () => {
    const counter = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }] };
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [
      paragraph("x"), { type: "orderedList", content: [counter, item("b"), item("c")] }, paragraph("y"),
    ] } });
    const doc = e.getState().doc;
    e.applyTransaction(e.getState().tr.setSelection(TextSelection.create(doc, 1, doc.content.size - 1)));
    const root = document.createElement("div");
    root.innerHTML = serializeSelectionToHtml(e.getState(), e.getState().schema, e.getCopyHtmlTransforms()) ?? "";
    const pasted = DOMParser.fromSchema(e.getState().schema).parse(root);
    const markers: string[] = [];
    const resolved = resolveListNumbering(pasted);
    pasted.descendants((node, pos) => {
      if (node.type.name === "listItem" && node.textContent) markers.push(`${resolved.get(pos)?.marker}${node.textContent}`);
      return true;
    });
    expect(markers).toEqual(["2.b", "3.c"]);
  });

  it("numbers only the items at their list's own level, as copied HTML cannot show a deeper one", () => {
    const deeper = { type: "listItem", attrs: { levelOffset: 1 }, content: [{ type: "paragraph", content: [{ type: "text", text: "b" }] }] };
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [{ type: "orderedList", content: [item("a"), deeper, item("c")] }] } });
    const doc = e.getState().doc;
    e.applyTransaction(e.getState().tr.setSelection(TextSelection.create(doc, 3, doc.child(0).nodeSize - 3)));
    const root = document.createElement("div");
    root.innerHTML = serializeSelectionToHtml(e.getState(), e.getState().schema, e.getCopyHtmlTransforms()) ?? "";
    expect([...root.querySelectorAll("li")].map((li) => li.getAttribute("value"))).toEqual(["1", null, "2"]);
  });

  it("draws no number for a counter's own line when the copy starts inside it", () => {
    const own = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }, { type: "paragraph", content: [{ type: "text", text: "own" }] }] };
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [{ type: "orderedList", content: [item("a"), own, item("b")] }] } });
    const doc = e.getState().doc;
    let ownAt = -1;
    doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === "own") ownAt = pos + 1;
      return ownAt < 0;
    });
    e.applyTransaction(e.getState().tr.setSelection(TextSelection.create(doc, ownAt + 1, doc.child(0).nodeSize - 3)));
    const root = document.createElement("div");
    root.innerHTML = serializeSelectionToHtml(e.getState(), e.getState().schema, e.getCopyHtmlTransforms()) ?? "";
    const items = [...root.querySelectorAll("li")];
    expect(items.map((li) => [li.textContent, li.style.listStyleType, li.getAttribute("value")])).toEqual([["wn", "none", null], ["b", "", "3"]]);
  });

  it("draws no number in copied HTML for a counter that holds a nested list", () => {
    const sub = { type: "bulletList", content: [item("x")] };
    const counter = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }, sub] };
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [{ type: "orderedList", content: [item("a"), counter] }] } });
    const dom = DOMSerializer.fromSchema(e.getState().schema).serializeNode(e.getState().doc.child(0));
    const items = dom instanceof HTMLElement ? [...dom.querySelectorAll(":scope > li")].map((li) => li instanceof HTMLElement ? li.style.listStyleType : null) : [];
    expect(items).toEqual(["", "none"]);
  });

  it("keeps the floating image a counter holds, in markdown and in HTML, drawing no bullet for it", () => {
    const logo = { type: "image", attrs: { src: "https://example.com/logo.png", width: 40, height: 20, wrapMode: "square" } };
    const holder = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true }, content: [logo] }] };
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [{ type: "bulletList", content: [item("a"), holder, item("c")] }] } });
    expect(e.getMarkdown()).toContain("![](https://example.com/logo.png)");
    const dom = DOMSerializer.fromSchema(e.getState().schema).serializeNode(e.getState().doc.child(0));
    const items = dom instanceof HTMLElement ? [...dom.querySelectorAll("li")].map((li) => [li.style.display, li.style.listStyleType]) : [];
    expect(items).toEqual([["", ""], ["", "none"], ["", ""]]);
  });

  it("is hidden in copied HTML, where Scrivr still reads it", () => {
    const e = editor("bulletList");
    const list = e.getState().doc.child(0);
    const dom = DOMSerializer.fromSchema(e.getState().schema).serializeNode(list);
    const items = dom instanceof HTMLElement ? [...dom.querySelectorAll("li")].map((li) => li.style.display) : [];
    expect(items).toEqual(["", "none", ""]);
  });
});

describe("the list numbering surface, as a consumer imports it", () => {
  it("resolves the numbers Word draws from a numbering a consumer writes", () => {
    const format: NumberFormat = "upperRoman";
    const numbering: ListNumbering = { levels: [{ format, text: "Art. %1", legal: false, start: 1 }] };
    const item = { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "x" }] }] };
    const editor = new ServerEditor({
      extensions: [StarterKit],
      content: { type: "doc", content: [{ type: "orderedList", attrs: { sequence: "s", numbering, numberingLevel: 0 }, content: [item, item] }] },
    });
    const items: ResolvedListItem[] = [...resolveListNumbering(editor.getState().doc).values()];
    expect(items.map((resolved) => resolved.marker)).toEqual(["Art. I", "Art. II"]);
    expect(isNumberFormat(format)).toBe(true);
    expect(isNumberFormat("klingon")).toBe(false);
    expect(editor.getMarkdownSerializer()).toBeInstanceOf(DocumentMarkdownSerializer);
  });

  it("names the shapes a copy transform and a block layout are given", () => {
    expectTypeOf<Parameters<CopyHtmlTransform>[1]>().toEqualTypeOf<CopiedRange>();
    expectTypeOf<BlockLayoutOptions["unit"]>().toEqualTypeOf<UnitItem | undefined>();
  });
});
