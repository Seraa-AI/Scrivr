import { describe, it, expect } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { DOMSerializer, type Node as PMNode, type Schema } from "prosemirror-model";
import { ExtensionManager } from "../extensions/ExtensionManager";
import { StarterKit } from "../extensions/StarterKit";
import { serializeSelectionToHtml, serializeSelectionToText } from "./ClipboardSerializer";
import { PasteTransformer } from "./PasteTransformer";
import type { CopyHtmlTransform } from "../extensions/types";
import { resolveListNumbering } from "../extensions/built-in/listNumbering";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeContext() {
  const manager = new ExtensionManager([StarterKit]);
  const schema = manager.schema;
  const plugins = manager.buildPlugins();
  const transformer = new PasteTransformer(
    schema,
    manager.buildMarkdownParserTokens(),
  );
  return { schema, plugins, transformer };
}

function stateWith(
  schema: Schema,
  plugins: ReturnType<ExtensionManager["buildPlugins"]>,
  blocks: PMNode[],
): EditorState {
  return EditorState.create({ schema, doc: schema.node("doc", null, blocks), plugins });
}

function para(schema: Schema, text: string, attrs: Record<string, unknown> | null = null): PMNode {
  return schema.node("paragraph", attrs, text ? [schema.text(text)] : []);
}

function at(state: EditorState, pos: number): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
}

function select(state: EditorState, from: number, to: number): EditorState {
  return state.apply(
    state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))),
  );
}

/** A DataTransfer stub carrying only the formats a real clipboard would hold. */
function clipboard(data: Record<string, string>): DataTransfer {
  const get = (key: string): string => data[key] ?? "";
  return { getData: get } as unknown as DataTransfer;
}

/** Paste `data` into `state` and return the resulting document. */
function paste(
  transformer: PasteTransformer,
  state: EditorState,
  data: Record<string, string>,
): PMNode {
  const tr = transformer.transform(clipboard(data), state);
  expect(tr).not.toBeNull();
  return state.apply(tr!).doc;
}

/** Block type names in document order — the structural shape of a paste result. */
function shape(doc: PMNode): string[] {
  const names: string[] = [];
  doc.content.forEach((n) => names.push(n.type.name));
  return names;
}

/** Copy the current selection the way `handleCopy` does, as clipboard payloads. */
function copy(state: EditorState, schema: Schema, copyHtmlTransforms: readonly CopyHtmlTransform[] = []): Record<string, string> {
  const html = serializeSelectionToHtml(state, schema, copyHtmlTransforms);
  const text = serializeSelectionToText(state);
  const data: Record<string, string> = {};
  if (text !== null) data["text/plain"] = text;
  if (html !== null) data["text/html"] = html;
  return data;
}

// ── Internal round-trip: copy out of the editor, paste back in ────────────────

describe("clipboard round-trip — same-editor copy and paste", () => {
  it("pastes an inline copy back inline instead of splitting the paragraph", () => {
    const { schema, plugins, transformer } = makeContext();
    // Copy "big " out of "a big cat", then paste it after "a " in a fresh doc.
    const source = select(stateWith(schema, plugins, [para(schema, "a big cat")]), 3, 7);
    const payload = copy(source, schema);

    const target = at(stateWith(schema, plugins, [para(schema, "a cat")]), 3);
    const doc = paste(transformer, target, payload);

    expect(shape(doc)).toEqual(["paragraph"]);
    expect(doc.textContent).toBe("a big cat");
  });

  it("keeps marks on an inline copy", () => {
    const { schema, plugins, transformer } = makeContext();
    let source = stateWith(schema, plugins, [para(schema, "bold text")]);
    source = source.apply(source.tr.addMark(1, 5, schema.marks["bold"]!.create()));
    source = select(source, 1, 5);
    const payload = copy(source, schema);

    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const doc = paste(transformer, target, payload);

    expect(doc.textContent).toBe("bold");
    const text = doc.firstChild!.firstChild!;
    expect(text.marks.map((m) => m.type.name)).toContain("bold");
  });

  it("preserves each block's own align across a multi-block round-trip", () => {
    const { schema, plugins, transformer } = makeContext();
    const source = select(
      stateWith(schema, plugins, [
        para(schema, "centered", { align: "center" }),
        para(schema, "righted", { align: "right" }),
      ]),
      1,
      19,
    );
    const payload = copy(source, schema);

    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const doc = paste(transformer, target, payload);

    expect(shape(doc)).toEqual(["paragraph", "paragraph"]);
    expect(doc.child(0).attrs["align"]).toBe("center");
    expect(doc.child(1).attrs["align"]).toBe("right");
  });

  it("preserves heading level and fontFamily across a round-trip", () => {
    const { schema, plugins, transformer } = makeContext();
    const heading = schema.node("heading", { level: 2, fontFamily: "Verdana" }, [
      schema.text("Title"),
    ]);
    const source = select(
      stateWith(schema, plugins, [heading, para(schema, "body")]),
      0,
      13,
    );
    const payload = copy(source, schema);

    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const doc = paste(transformer, target, payload);

    expect(doc.child(0).type.name).toBe("heading");
    expect(doc.child(0).attrs["level"]).toBe(2);
    expect(doc.child(0).attrs["fontFamily"]).toBe("Verdana");
  });

  it("preserves list structure across a round-trip", () => {
    const { schema, plugins, transformer } = makeContext();
    const item = (t: string): PMNode =>
      schema.node("listItem", null, [para(schema, t)]);
    const list = schema.node("bulletList", null, [item("one"), item("two")]);
    const listDoc = stateWith(schema, plugins, [list, para(schema, "")]);
    const source = select(listDoc, 0, listDoc.doc.content.size);
    const payload = copy(source, schema);

    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const doc = paste(transformer, target, payload);

    expect(shape(doc)).toContain("bulletList");
    const pastedList = doc.child(0);
    expect(pastedList.childCount).toBe(2);
    expect(pastedList.textContent).toBe("onetwo");
  });

  it("keeps a numbered list's numbering and sequence, so a copy continues its count, as Word does", () => {
    const { schema, plugins, transformer } = makeContext();
    const numbering = { levels: [{ format: "upperRoman", text: "Art. %1", legal: false, start: 1 }] };
    const attrs = { sequence: "s1", numbering, numberingLevel: 0, restartAt: [3] };
    const counter = schema.node("listItem", null, [para(schema, "", { hiddenMark: true })]);
    const list = schema.node("orderedList", attrs, [schema.node("listItem", null, [para(schema, "one")]), counter]);
    const source = select(stateWith(schema, plugins, [list, para(schema, "")]), 0, list.nodeSize + 2);
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "")]), 1), copy(source, schema));

    const pasted = doc.child(0);
    expect(pasted.attrs).toMatchObject(attrs);
    expect(pasted.child(1).child(0).attrs["hiddenMark"]).toBe(true);
  });

  it("hides only an empty paragraph a page marks hidden: one with text shows, and stays shown when emptied", () => {
    const { schema, plugins, transformer } = makeContext();
    // The second, as a page pretty-printed it.
    const html = `<p data-hidden-mark>kept</p><p data-hidden-mark>\n  </p>`;
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "")]), 1), { "text/html": html });
    const marks: unknown[] = [];
    doc.forEach((node) => marks.push(node.attrs["hiddenMark"]));
    expect(marks.slice(0, 2)).toEqual([false, true]);
  });

  it("keeps hidden a paragraph a page marks hidden that holds only a floating image", () => {
    const { schema, plugins, transformer } = makeContext();
    const img = (wrap: string) => `<img src="https://example.com/logo.png" width="40" height="20" data-wrap-mode="${wrap}">`;
    const html = [
      `<p data-hidden-mark>${img("square")}</p>`,
      `<p data-hidden-mark><a href="https://example.com">${img("behind")}</a></p>`,
      `<p data-hidden-mark>${img("inline")}</p>`,
      `<p data-hidden-mark>${img("tight")}</p>`,
    ].join("");
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "")]), 1), { "text/html": html });
    const marks: unknown[] = [];
    doc.forEach((node) => marks.push(node.attrs["hiddenMark"]));
    // A wrap mode the editor does not know reads as inline, as the image itself reads it.
    expect(marks.slice(0, 4)).toEqual([true, true, false, false]);
  });

  it("reads how deep a page says an item sits only within the levels a list has", () => {
    const { schema, plugins, transformer } = makeContext();
    const html = `<ol><li data-level-offset="999"><p>deep</p></li><li data-level-offset="-3"><p>flat</p></li><li data-level-offset="x"><p>odd</p></li></ol>`;
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "")]), 1), { "text/html": html });
    const offsets: unknown[] = [];
    doc.child(0).forEach((item) => offsets.push(item.attrs["levelOffset"]));
    expect(offsets).toEqual([8, 0, 0]);
  });

  it("reads a numbering a page writes only as far as it is well formed", () => {
    const { schema, plugins, transformer } = makeContext();
    const html = `<ol data-sequence="s" data-numbering='{"levels":[{"format":"klingon","text":"%1"},{"format":"decimal","text":"${"%2".repeat(200)}","start":-4}]}'><li><p>x</p></li></ol>`;
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "")]), 1), { "text/html": html });
    const levels: unknown = doc.child(0).attrs["numbering"];
    expect(levels).toEqual({ levels: [null, null] });
  });
});

// ── External HTML: openness derived from the pasted shape ─────────────────────

describe("indents through a copy and paste", () => {
  it("keep a paragraph's left, right and hanging indents, copied whole and pasted into an empty line", () => {
    const { schema, plugins, transformer } = makeContext();
    const indents = { indentLeft: 47.6, indentRight: 24, textIndent: -23.8 };
    const source = stateWith(schema, plugins, [para(schema, "hanging", indents), para(schema, "")]);
    const data = copy(select(source, 0, source.doc.child(0).nodeSize), schema);
    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const pasted = paste(transformer, target, data);
    const block = pasted.child(0).textContent === "hanging" ? pasted.child(0) : pasted.child(1);
    expect(block.attrs).toMatchObject(indents);
  });

  it("keep the indent Word and Google Docs write as a paragraph's margin", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const html = `<p style="margin-left:36pt;text-indent:-18pt;margin-top:12pt">word</p><p>after</p>`;
    const pasted = paste(transformer, target, { "text/html": html });
    let word: PMNode | undefined;
    pasted.descendants((node) => { if (node.textContent === "word" && node.isTextblock) word = node; return !word; });
    expect(word?.attrs).toMatchObject({ indentLeft: 48, textIndent: -24 });
  });
});

describe("paste openness — external HTML", () => {
  it("merges an inline-only fragment into the cursor's paragraph", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, { "text/html": "<span>BIG </span>" });

    expect(shape(doc)).toEqual(["paragraph"]);
    // Foreign HTML gets standard whitespace collapsing, so "BIG " loses its
    // trailing space — unlike an internal slice, where the space is content.
    expect(doc.textContent).toBe("HelloBIG world");
  });

  it("merges a single plain paragraph into the cursor's paragraph", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, { "text/html": "<p>BIG</p>" });

    expect(shape(doc)).toEqual(["paragraph"]);
    expect(doc.textContent).toBe("HelloBIG world");
  });

  it("keeps a paragraph that carries non-default attrs as its own block", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, {
      "text/html": `<p style="text-align:center">Centered</p>`,
    });

    expect(shape(doc)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(doc.child(1).attrs["align"]).toBe("center");
  });

  it("merges the first and last of several plain paragraphs, keeping the middle", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, {
      "text/html": "<p>one</p><p>two</p><p>three</p>",
    });

    expect(shape(doc)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(doc.child(0).textContent).toBe("Helloone");
    expect(doc.child(1).textContent).toBe("two");
    expect(doc.child(2).textContent).toBe("three world");
  });

  it("replaces an empty paragraph rather than leaving it before the pasted blocks", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const doc = paste(transformer, target, {
      "text/html": `<p style="text-align:center">Centered</p>`,
    });

    expect(shape(doc)).toEqual(["paragraph"]);
    expect(doc.child(0).attrs["align"]).toBe("center");
  });

  it("keeps a heading as its own block when pasted mid-paragraph", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, { "text/html": "<h1>Title</h1>" });

    expect(shape(doc)).toEqual(["paragraph", "heading", "paragraph"]);
    expect(doc.child(1).textContent).toBe("Title");
  });
});

// ── Placement attrs are foreign input on the way in ───────────────────────────

describe("pasted image placement attrs", () => {
  function pasteImage(html: string): PMNode {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "")]), 1);
    const tr = transformer.transform(clipboard({ "text/html": html }), target);
    expect(tr).not.toBeNull();
    return target.apply(tr!).doc;
  }

  function firstImage(doc: PMNode): PMNode | undefined {
    let found: PMNode | undefined;
    doc.descendants((node) => {
      if (!found && node.type.name === "image") found = node;
    });
    return found;
  }

  const SRC = "https://example.com/a.png";

  it("keeps a wrap mode that the layout engine knows", () => {
    const img = firstImage(
      pasteImage(`<img src="${SRC}" data-wrap-mode="square" data-x-align="center">`),
    );
    expect(img!.attrs["wrapMode"]).toBe("square");
    expect(img!.attrs["xAlign"]).toBe("center");
  });

  it("falls back to the default for a wrap mode outside the enum", () => {
    // PageLayout treats any wrapMode that is not "inline" as an anchored
    // object, so an unrecognised one would lay out as a float no wrap branch
    // handles. Foreign HTML must not be able to put one in the document.
    const img = firstImage(pasteImage(`<img src="${SRC}" data-wrap-mode="bogus">`));
    expect(img!.attrs["wrapMode"]).toBe("inline");
  });

  it("falls back to the default for an alignment outside the enum", () => {
    const img = firstImage(
      pasteImage(`<img src="${SRC}" data-wrap-mode="square" data-x-align="sideways">`),
    );
    expect(img!.attrs["xAlign"]).toBe("left");
  });

  it("ignores a non-numeric or negative placement distance", () => {
    const img = firstImage(
      pasteImage(`<img src="${SRC}" data-margin="-40" data-z-index="abc">`),
    );
    expect(img!.attrs["margin"]).toEqual({ top: 0, right: 12, bottom: 0, left: 12 });
    expect(img!.attrs["zIndex"]).toBe(0);
  });

  it("reads a distance for each side, written top right bottom left, and refuses a negative one", () => {
    const perSide = firstImage(pasteImage(`<img src="${SRC}" data-wrap-mode="square" data-margin="1 2 3 4">`));
    expect(perSide!.attrs["margin"]).toEqual({ top: 1, right: 2, bottom: 3, left: 4 });
    // A negative side is refused, and the image keeps its default distance.
    const negative = firstImage(pasteImage(`<img src="${SRC}" data-wrap-mode="square" data-margin="1 2 -3 4">`));
    expect(negative!.attrs["margin"]).toEqual({ top: 0, right: 12, bottom: 0, left: 12 });
  });

  it("writes a distance for each side the way it reads one", () => {
    const { schema } = makeContext();
    const image = schema.nodes["image"]!.create({ src: SRC, width: 40, height: 20, wrapMode: "square", margin: { top: 1, right: 2, bottom: 3, left: 4 } });
    const dom = DOMSerializer.fromSchema(schema).serializeNode(image);
    expect(dom instanceof HTMLElement ? dom.getAttribute("data-margin") : null).toBe("1 2 3 4");
  });

  it("keeps a negative offset, which is a direction rather than a distance", () => {
    const img = firstImage(
      pasteImage(`<img src="${SRC}" data-wrap-mode="square" data-y-offset="-30">`),
    );
    expect(img!.attrs["yOffset"]).toBe(-30);
  });
});

describe("recorded slice openness is untrusted input", () => {
  it("ignores negative open depths from a hostile page", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, {
      "text/html": `<div data-pm-slice="-5 -5 []"><p>x</p></div>`,
    });

    expect(doc.textContent).toContain("x");
  });

  it("ignores open depths deeper than the pasted content", () => {
    const { schema, plugins, transformer } = makeContext();
    const target = at(stateWith(schema, plugins, [para(schema, "Hello world")]), 6);
    const doc = paste(transformer, target, {
      "text/html": `<div data-pm-slice="99 99 []"><p>x</p></div>`,
    });

    expect(doc.textContent).toContain("x");
  });
});

// ── Tables ───────────────────────────────────────────────────────────────────

describe("clipboard round-trip — tables", () => {
  function tableContext() {
    const manager = new ExtensionManager([StarterKit.configure({ table: true })]);
    const schema = manager.schema;
    const plugins = manager.buildPlugins();
    const transformer = new PasteTransformer(
      schema,
      manager.buildMarkdownParserTokens(),
      { pasteHtmlTransforms: manager.buildPasteHtmlTransforms() },
    );
    return { schema, plugins, transformer, copyTransforms: manager.buildCopyHtmlTransforms() };
  }

  /** Each cell as `text/gridSpan/vMerge`, one entry per row. */
  function tableShape(doc: PMNode): string[][] {
    const rows: string[][] = [];
    doc.descendants((node) => {
      if (node.type.name !== "tableRow") return true;
      const cells: string[] = [];
      node.forEach((cell) => {
        cells.push(`${cell.textContent}/${cell.attrs["gridSpan"]}/${cell.attrs["vMerge"]}`);
      });
      rows.push(cells);
      return false;
    });
    return rows;
  }

  function mergedTable(schema: Schema): PMNode {
    const cell = (text: string, attrs: Record<string, unknown> = {}) =>
      schema.nodes["tableCell"]!.create(attrs, para(schema, text));
    const row = (kids: PMNode[]) => schema.nodes["tableRow"]!.create(null, kids);
    return schema.nodes["table"]!.create({ grid: [200, 100] }, [
      row([cell("Tall", { vMerge: "restart" }), cell("X")]),
      row([cell("", { vMerge: "continue" }), cell("Y")]),
    ]);
  }

  it("copies a merged table out as rowspan, the merge other editors read", () => {
    const { schema, plugins, copyTransforms } = tableContext();
    const state = stateWith(schema, plugins, [mergedTable(schema)]);
    const html = copy(select(state, 0, state.doc.content.size), schema, copyTransforms)["text/html"] ?? "";

    expect(html).toContain(`rowspan="2"`);
    expect(html).not.toContain("data-vmerge");
  });

  // A range from partway into a row copies that row without the cells before
  // it; the merge still belongs to the column it is in.
  it("keeps a merge in its column when the copied range starts partway into a row", () => {
    const { schema, plugins, copyTransforms } = tableContext();
    const cell = (text: string, attrs: Record<string, unknown> = {}) =>
      schema.nodes["tableCell"]!.create(attrs, para(schema, text));
    const row = (kids: PMNode[]) => schema.nodes["tableRow"]!.create(null, kids);
    const table = schema.nodes["table"]!.create({ grid: [100, 100, 100] }, [
      row([cell("A1"), cell("B1", { vMerge: "restart" }), cell("C1")]),
      row([cell("A2"), cell("", { vMerge: "continue" }), cell("C2")]),
    ]);
    const state = stateWith(schema, plugins, [table, para(schema, "after")]);
    let insideB1 = -1;
    state.doc.descendants((node, pos) => {
      if (node.isText && node.text === "B1") insideB1 = pos + 1;
    });
    const html = copy(select(state, insideB1, state.doc.content.size - 1), schema, copyTransforms)["text/html"] ?? "";
    const container = document.createElement("div");
    container.innerHTML = html;
    const cells = Array.from(container.querySelectorAll("td")).map((td) => `${td.textContent}:${td.getAttribute("rowspan") ?? 1}`);

    expect(cells).toEqual(["1:2", "C1:1", "A2:1", "C2:1"]);
  });

  it("pastes its own merged table back unchanged", () => {
    const { schema, plugins, transformer, copyTransforms } = tableContext();
    const original = stateWith(schema, plugins, [mergedTable(schema)]);
    const data = copy(select(original, 0, original.doc.content.size), schema, copyTransforms);

    const empty = stateWith(schema, plugins, [para(schema, "")]);
    const pasted = paste(transformer, empty, data);

    expect(tableShape(pasted)).toEqual(tableShape(original.doc));
  });

  // A merge covers rows, which are not bounded by the column allocation limit.
  it("preserves a vertical merge longer than the column allocation limit", () => {
    const { schema, plugins, transformer, copyTransforms } = tableContext();
    const rows = Array.from({ length: 65 }, (_, index) =>
      schema.nodes["tableRow"]!.create(null, [
        schema.nodes["tableCell"]!.create(
          { vMerge: index === 0 ? "restart" : "continue" },
          para(schema, index === 0 ? "Tall" : ""),
        ),
        schema.nodes["tableCell"]!.create(null, para(schema, `Row ${index}`)),
      ]),
    );
    const table = schema.nodes["table"]!.create({ grid: [200, 100] }, rows);
    const original = stateWith(schema, plugins, [table]);
    const data = copy(select(original, 0, original.doc.content.size), schema, copyTransforms);
    const pasted = paste(transformer, stateWith(schema, plugins, [para(schema, "")]), data);

    expect(tableShape(pasted)).toEqual(tableShape(original.doc));
  });
});

describe("a copied list pasted back, numbered as the page drew it", () => {
  /** Copy `from`..`to` of `list` with the editor's own transforms, paste into an empty document, and read each item's marker. */
  function pastedMarkers(list: (schema: Schema) => PMNode, textFrom: string, fromAt: number, textTo: string, toAt: number): string[] {
    const manager = new ExtensionManager([StarterKit]);
    const { schema, plugins, transformer } = makeContext();
    const source = stateWith(schema, plugins, [list(schema), para(schema, "")]);
    const posOf = (text: string, offset: number) => {
      let found = -1;
      source.doc.descendants((node, pos) => {
        if (found < 0 && node.isTextblock && node.textContent === text) found = pos + 1 + offset;
        return found < 0;
      });
      return found;
    };
    const data = copy(select(source, posOf(textFrom, fromAt), posOf(textTo, toAt)), schema, manager.buildCopyHtmlTransforms());
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "")]), 1), data);
    const resolved = resolveListNumbering(doc);
    const markers: string[] = [];
    doc.descendants((node, pos, parent) => {
      if (parent?.type.name === "orderedList") {
        const text = node.textContent;
        if (text) markers.push(`${resolved.get(pos)?.marker ?? ""}${text}`);
      }
      return true;
    });
    return markers;
  }
  const item = (schema: Schema, text: string, attrs: Record<string, unknown> | null = null) => schema.node("listItem", attrs, [para(schema, text)]);

  it("joins a counter's own line onto the line it is pasted into, as any copy that starts mid-line does", () => {
    const manager = new ExtensionManager([StarterKit]);
    const { schema, plugins, transformer } = makeContext();
    const list = schema.node("orderedList", null, [
      item(schema, "a"),
      schema.node("listItem", null, [para(schema, "", { hiddenMark: true }), para(schema, "own")]),
      item(schema, "b"),
    ]);
    const source = stateWith(schema, plugins, [list, para(schema, "")]);
    const own = 1 + list.child(0).nodeSize + 1 + 2 + 1;
    const data = copy(select(source, own + 1, list.nodeSize - 3), schema, manager.buildCopyHtmlTransforms());
    const doc = paste(transformer, at(stateWith(schema, plugins, [para(schema, "xy")]), 2), data);
    expect(doc.child(0).type.name).toBe("paragraph");
    expect(doc.child(0).textContent).toBe("xwn");
  });

  it("keeps a Tab-deeper item deeper, and the numbers after a run of them, however long", () => {
    const list = (schema: Schema) => schema.node("orderedList", null, [
      item(schema, "b", { levelOffset: 1 }), item(schema, "c", { levelOffset: 1 }), item(schema, "d"),
    ]);
    expect(pastedMarkers(list, "b", 0, "d", 1)).toEqual(["a.b", "b.c", "1.d"]);
  });

  it("keeps the numbers after a Tab-deeper item in the middle of a copy", () => {
    const list = (schema: Schema) => schema.node("orderedList", null, [
      item(schema, "a"), item(schema, "b", { levelOffset: 1 }), item(schema, "c"), item(schema, "d", { levelOffset: 1 }), item(schema, "e"),
    ]);
    expect(pastedMarkers(list, "a", 0, "e", 1)).toEqual(["1.a", "a.b", "2.c", "a.d", "3.e"]);
  });

  it("keeps the number after a deeper item the copy starts on", () => {
    const list = (schema: Schema) => schema.node("orderedList", null, [item(schema, "a"), item(schema, "b", { levelOffset: 1 }), item(schema, "c")]);
    expect(pastedMarkers(list, "b", 0, "c", 1).at(-1)).toBe("2.c");
  });
});
