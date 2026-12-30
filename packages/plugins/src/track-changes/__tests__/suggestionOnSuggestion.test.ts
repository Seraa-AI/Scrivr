/**
 * A suggestion made inside another author's is drawn in its own author's
 * colour, in text and in table rows, and undo takes back the typist's own
 * addition first. Colours are read off the canvas: the plugin's own overlay
 * paints into a context that records each glyph's fill, and a fill is matched
 * to the author whose colour it is.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as scrivrCore from "@scrivr/core";
import { applyImportedDocument, CharacterMap, defaultEditorTheme, defaultPageConfig, ServerEditor, StarterKit, Table, TRACKED_ATTR_CHANGE_COLOR } from "@scrivr/core";
import { findChanges, TrackChanges, TrackChangesStatus, trackAsSuggestion } from "../index";
import { changeAtCaret } from "../createChangePopover";
import { changeCovering } from "../changeCovering";
import { AUTHOR_COLORS, AUTHOR_ORDER_ATTR, authorOrder, authorStyles } from "../authorStyles";
import { MOVE_COLOR, trackedChangesOverlay } from "../TrackChanges";
import { redo, undo, type Transaction } from "@scrivr/core/pm";
import { setAction, TrackChangesAction } from "../actions";
import type { TrackedChange } from "../types";

type DocNode = Record<string, unknown>;
const p = (text: string): DocNode => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });
const cell = (text: string): DocNode => ({ type: "tableCell", content: [p(text)] });
const row = (...cells: string[]): DocNode => ({ type: "tableRow", content: cells.map(cell) });

const editorFor = (content: unknown, userID: string) =>
  new ServerEditor({
    extensions: [StarterKit, Table, TrackChanges.configure({ userID, initialStatus: TrackChangesStatus.enabled, canAcceptReject: true })],
    content: { type: "doc", content },
  });

/** Alice's pending paragraph and table, as demo-user opens them: loaded with the file, not in demo-user's history. */
function aliceSuggestions(): unknown {
  const alice = editorFor([p("before"), p("after")], "alice");
  const s0 = alice.getState();
  alice.applyTransaction(s0.tr.insert(8, s0.schema.nodeFromJSON(p("Alice para"))));
  const s1 = alice.getState();
  alice.applyTransaction(s1.tr.insert(s1.doc.content.size - 7, s1.schema.nodeFromJSON({ type: "table", content: [row("a1", "a2")] })));
  return alice.getState().doc.toJSON().content;
}

const textAt = (editor: ServerEditor, text: string): number => {
  let at = -1;
  editor.getState().doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(text)) at = pos + node.text.indexOf(text);
    return at < 0;
  });
  if (at < 0) throw new Error(`no "${text}" in the document`);
  return at;
};
const nodeAt = (editor: ServerEditor, type: string): number => {
  let at = -1;
  editor.getState().doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === type) at = pos;
    return at < 0;
  });
  return at;
};
const typeKeys = (editor: ServerEditor, at: number, text: string) =>
  [...text].forEach((key, i) => editor.applyTransaction(editor.getState().tr.insertText(key, at + i)));
const pending = (editor: ServerEditor) => findChanges(editor.getState()).pending;

/** What the overlay did to one page: each glyph's last fill, keyed by position, and every line it stroked, by the call that drew it. */
interface Painted {
  fills: Map<number, string>;
  strokes: Array<{ call: "stroke" | "strokeRect"; style: string; dash: readonly number[] }>;
}

/** A stand-in 2D context recording fills by glyph position (10px a position) and strokes with their dash. */
function recordingContext(painted: Painted): CanvasRenderingContext2D {
  const state: Record<string, unknown> = {};
  let dash: readonly number[] = [];
  const isContext = (value: unknown): value is CanvasRenderingContext2D =>
    typeof value === "object" && value !== null && ["fillRect", "strokeRect", "beginPath", "stroke", "save", "restore"].every((m) => typeof Reflect.get(value, m) === "function");
  const context: unknown = new Proxy(state, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        if (key === "fillRect" && typeof args[0] === "number") painted.fills.set(Math.round(args[0] / 10), String(target["fillStyle"]));
        if (key === "setLineDash" && Array.isArray(args[0])) dash = args[0].filter((n): n is number => typeof n === "number");
        if (key === "stroke" || key === "strokeRect") painted.strokes.push({ call: key, style: String(target["strokeStyle"]), dash });
        if (key === "restore") dash = [];
      };
    },
    set(target, key, value) {
      if (typeof key === "string") target[key] = value;
      return true;
    },
  });
  if (!isContext(context)) throw new Error("no context");
  return context;
}

/**
 * Paints page 1 through the plugin's own overlay, one 10px glyph per text
 * position. Rows are laid out as blocks unless `rowBoxes` is false, as for a
 * table nested in a cell, whose rows aren't the page's blocks. With
 * `objectBoxes`, an inline object other than a line break is laid out as the
 * layout lays out an image: a glyph and a box of its own.
 */
function paint(editor: ServerEditor, rowBoxes = true, objectBoxes = false): Painted {
  const charMap = new CharacterMap();
  const doc = editor.getState().doc;
  doc.descendants((node, pos) => {
    if (node.isText) for (let i = 0; i < node.nodeSize; i++) charMap.registerGlyph({ docPos: pos + i, x: (pos + i) * 10, y: 0, lineY: 0, width: 10, height: 10, page: 1, lineIndex: 0 });
    // As the layout registers one: no width, at the end of the text before it.
    if (node.type.name === "hardBreak") charMap.registerGlyph({ docPos: pos, x: pos * 10, y: 0, lineY: 0, width: 0, height: 10, page: 1, lineIndex: 0, isLineBreak: true });
    if (objectBoxes && node.isInline && node.isLeaf && !node.isText && node.type.name !== "hardBreak") {
      charMap.registerGlyph({ docPos: pos, x: pos * 10, y: 0, lineY: 0, width: 10, height: 10, page: 1, lineIndex: 0 });
      charMap.registerObjectRect({ docPos: pos, x: pos * 10, y: 0, width: 10, height: 10, page: 1 });
    }
  });
  charMap.registerLine({ page: 1, lineIndex: 0, y: 0, height: 10, x: 0, contentWidth: 10 * doc.content.size, startDocPos: 0, endDocPos: doc.content.size });
  const blocks: Array<{ nodePos: number; x: number; y: number; width: number; height: number }> = [];
  if (rowBoxes) doc.descendants((node, pos) => {
    // Boxes sit left of every glyph, so they record no letter's fill.
    if (node.type.name === "tableRow") blocks.push({ nodePos: pos, x: -100, y: 0, width: 10, height: 10 });
  });
  const handler = trackedChangesOverlay({ getState: () => editor.getState(), layout: { pages: [{ pageNumber: 1, blocks }], anchoredObjects: [] } });
  const painted: Painted = { fills: new Map(), strokes: [] };
  handler(recordingContext(painted), 1, defaultPageConfig, charMap, defaultEditorTheme);
  return painted;
}

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
/** The author a painted fill is in, given the document's authors in order, or `null` for no fill or another colour. */
function authorOfFill(fill: string | undefined, authors: readonly string[]): string | null {
  if (!fill) return null;
  const styles = authorStyles(authors);
  return authors.find((author) => fill.startsWith(`rgba(${rgbOf(styles.get(author)!.color)},`)) ?? null;
}
const authorsOf = (editor: ServerEditor) => authorOrder(editor.getState().doc, findChanges(editor.getState()).changes);

/** Whose colour each letter of `text` is painted in, in order, or `null` where nothing is painted. */
const colouredBy = (editor: ServerEditor, text: string, rowBoxes = true): Array<string | null> => {
  const { fills } = paint(editor, rowBoxes);
  const from = textAt(editor, text);
  return [...text].map((_, i) => authorOfFill(fills.get(from + i), authorsOf(editor)));
};
const all = <T,>(text: string, value: T) => [...text].map(() => value);

/** Adds an empty row at the end of Alice's table, as demo-user. */
function addRow(editor: ServerEditor): number {
  const table = nodeAt(editor, "table");
  const end = table + editor.getState().doc.nodeAt(table)!.nodeSize - 1;
  editor.applyTransaction(editor.getState().tr.insert(end, editor.getState().schema.nodeFromJSON(row("", ""))));
  return end + 3; // inside the new row's first paragraph
}

describe("a suggestion inside another author's", () => {
  it("colours demo-user's text inside Alice's paragraph as demo-user's, and Alice's text as hers", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, textAt(editor, "Alice para") + "Alice para".length, " details");

    expect(colouredBy(editor, " details")).toEqual(all(" details", "demo-user"));
    expect(colouredBy(editor, "Alice para")).toEqual(all("Alice para", "alice"));
  });

  it("colours demo-user's text in a cell of Alice's table as demo-user's", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, textAt(editor, "a1") + 2, "+bob");

    expect(colouredBy(editor, "+bob")).toEqual(all("+bob", "demo-user"));
    expect(colouredBy(editor, "a1")).toEqual(all("a1", "alice"));
  });

  it("guards that text in a row demo-user added to Alice's table is left to the row's box", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, addRow(editor), "new");

    expect(pending(editor).some((c) => c.dataTracked.authorID === "demo-user" && c.type === "node-change")).toBe(true);
    expect(colouredBy(editor, "new")).toEqual(all("new", null));
    expect(colouredBy(editor, "a2")).toEqual(all("a2", "alice"));
  });

  it("colours what someone else typed inside that row as their own", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, addRow(editor), "new");
    const carol = editorFor(editor.getState().doc.toJSON().content, "carol");
    typeKeys(carol, textAt(carol, "new") + 3, "!");

    expect([...colouredBy(carol, "new"), ...colouredBy(carol, "!")]).toEqual([null, null, null, "carol"]);
  });

  it("guards that text in a row of Alice's that demo-user removed is left to the row's box", () => {
    const alice = editorFor([{ type: "table", content: [row("x1", "x2")] }, p("after")], "alice");
    const table = alice.getState().doc.firstChild!;
    alice.applyTransaction(alice.getState().tr.insert(table.nodeSize - 1, alice.getState().schema.nodeFromJSON(row("a1", "a2"))));
    const editor = editorFor(alice.getState().doc.toJSON().content, "demo-user");
    const aliceRow = table.nodeSize - 1;
    editor.applyTransaction(editor.getState().tr.delete(aliceRow, aliceRow + editor.getState().doc.nodeAt(aliceRow)!.nodeSize));

    expect(pending(editor).some((c) => c.dataTracked.authorID === "demo-user" && c.type === "node-change" && c.dataTracked.operation === "delete")).toBe(true);
    expect([...colouredBy(editor, "a1"), ...colouredBy(editor, "a2")]).toEqual(all("a1a2", null));
  });

  it("guards that nothing outside an insertion is coloured", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");

    expect(colouredBy(editor, "before")).toEqual(all("before", null));
  });

  it("guards that the words of an added row with no box on the page, as in a nested table, are marked in the row author's colour", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, addRow(editor), "new");

    expect(colouredBy(editor, "new", false)).toEqual(all("new", "demo-user"));
  });
});

describe("a tracked inline object with no frame on the page", () => {
  const schema = editorFor([p("x")], "alice").getState().schema;
  const leaves = Object.values(schema.nodes).filter((type) => type.isInline && type.isLeaf && type.name !== "text").map((type) => type.name);

  it("covers at least the line break, which a layout never frames", () => {
    expect(leaves).toContain("hardBreak");
  });

  it.each(leaves)("guards that an inserted %s is marked in its author's colour", (name) => {
    const editor = editorFor([p("before after")], "alice");
    const node = editor.getState().schema.nodes[name]!.createAndFill();
    if (!node) throw new Error(`${name} can't be made without attrs`);
    editor.applyTransaction(editor.getState().tr.insert(textAt(editor, " after"), node));

    expect(pending(editor)).toHaveLength(1);
    const painted = [...paint(editor).fills.values()].map((fill) => authorOfFill(fill, authorsOf(editor)));
    expect(painted).toContain("alice");
  });

  it.each([
    ["added", "alice"],
    ["removed", "bob"],
  ])("marks a line break %s where the break is, not at the start of its line", (_, author) => {
    const editor = editorFor([p("before after")], "alice");
    const at = textAt(editor, " after");
    editor.applyTransaction(editor.getState().tr.insert(at, editor.getState().schema.nodes["hardBreak"]!.create()));
    const read = author === "alice" ? editor : (() => {
      const plain = { type: "paragraph", content: [{ type: "text", text: "before" }, { type: "hardBreak" }, { type: "text", text: " after" }] };
      const bob = editorFor([plain], "bob");
      bob.applyTransaction(bob.getState().tr.delete(at, at + 1));
      return bob;
    })();
    const { fills, strokes } = paint(read);

    expect([...fills].map(([pos, fill]) => [pos, authorOfFill(fill, authorsOf(read))])).toEqual([[at, author]]);
    expect(strokes).toHaveLength(1);
  });

  it("is framed where the page draws it, with no underline of its own as well", () => {
    const editor = editorFor([p("before after")], "alice");
    const image = editor.getState().schema.nodes["image"]!.createAndFill();
    if (!image) throw new Error("no image");
    editor.applyTransaction(editor.getState().tr.insert(textAt(editor, " after"), image));

    expect(paint(editor, true, true).strokes.map(({ call }) => call)).toEqual(["strokeRect"]);
  });
});

describe("one rule for the colour and the card", () => {
  /** Insertions stacked on one word, as a synced document can hold them. */
  function stacked(...records: Array<{ authorID: string; id: string; createdAt?: number }>) {
    const mark = ({ authorID, ...r }: { authorID: string; id: string; createdAt?: number }) => ({
      type: "trackedInsert",
      attrs: { dataTracked: { ...r, authorID, operation: "insert", status: "pending" } },
    });
    const editor = editorFor([{ type: "paragraph", content: [{ type: "text", text: "word", marks: records.map(mark) }] }], "reader");
    expect(pending(editor)).toHaveLength(records.length);
    return editor;
  }
  const authorOf = (change: TrackedChange | null | undefined) => change?.dataTracked.authorID;
  /** The author the word's second letter is painted in, and the one its card names, for the records in each order. */
  function bothReadings(editor: ServerEditor) {
    const records = pending(editor);
    const painted = authorOfFill(paint(editor).fills.get(2), authorsOf(editor));
    return [records, [...records].reverse()].map((order) => ({ painted, card: authorOf(changeAtCaret(order, editor.getState().doc.resolve(3))) }));
  }

  it("breaks a tie on equal ranges by the later createdAt, whatever order the records come in", () => {
    const editor = stacked({ authorID: "alice", id: "b", createdAt: 1 }, { authorID: "bob", id: "a", createdAt: 2 });

    for (const reading of bothReadings(editor)) expect(reading).toEqual({ painted: "bob", card: "bob" });
  });

  it("then by the greater id, whatever order the records come in", () => {
    const editor = stacked({ authorID: "alice", id: "b", createdAt: 1 }, { authorID: "bob", id: "a", createdAt: 1 });

    for (const reading of bothReadings(editor)) expect(reading).toEqual({ painted: "alice", card: "alice" });
  });

  it("counts a record with no createdAt as the oldest, so colour and card agree in any order", () => {
    const editor = stacked({ authorID: "bob", id: "b", createdAt: 1 }, { authorID: "alice", id: "a" }, { authorID: "carol", id: "c", createdAt: 2 });

    for (const reading of bothReadings(editor)) expect(reading).toEqual({ painted: "carol", card: "carol" });
  });

  it("counts a time that is not a number as none", () => {
    const mark = (authorID: string, id: string, createdAt: unknown) => ({ type: "trackedInsert", attrs: { dataTracked: { id, authorID, operation: "insert", status: "pending", createdAt } } });
    const editor = editorFor([{ type: "paragraph", content: [{ type: "text", text: "word", marks: [mark("alice", "b", "9"), mark("bob", "a", 1)] }] }], "reader");

    for (const reading of bothReadings(editor)) expect(reading).toEqual({ painted: "bob", card: "bob" });
  });

  it("colours each letter by the change the popover names for it, where only insertions cover it", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, textAt(editor, "Alice para") + "Alice para".length, " details");
    typeKeys(editor, textAt(editor, "a1") + 2, "+bob");
    const records = pending(editor);
    expect(records.every((c) => c.dataTracked.operation === "insert")).toBe(true);
    const { fills } = paint(editor);

    editor.getState().doc.descendants((node, pos) => {
      if (!node.isText) return;
      for (let at = pos; at < pos + node.nodeSize; at++) {
        expect(authorOfFill(fills.get(at), authorsOf(editor))).toBe(authorOf(changeCovering(records, at, at + 1)) ?? null);
      }
    });
  });

  it.each([
    ["long", " and many more words"],
    ["short", "XY"],
  ])("names, at a caret right after %s typing inside Alice's text, the typist whose letter it follows", (_, typed) => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    const at = textAt(editor, "Alice para") + "Alice".length;
    typeKeys(editor, at, typed);

    expect(authorOf(changeAtCaret(pending(editor), editor.getState().doc.resolve(at + typed.length)))).toBe("demo-user");
    expect(authorOf(changeAtCaret(pending(editor), editor.getState().doc.resolve(at)))).toBe("alice");
  });

  it("reads the letter after the caret at the start of a block, where there is none before", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    const start = textAt(editor, "Alice para");
    typeKeys(editor, start, "Z");

    expect(authorOf(changeAtCaret(pending(editor), editor.getState().doc.resolve(start)))).toBe("demo-user");
  });

  it("leaves the card to an insertion a formatting change covers exactly, as on main", () => {
    const bob = editorFor([p("before after")], "bob");
    typeKeys(bob, textAt(bob, " after"), " word");
    const carol = editorFor(bob.getState().doc.toJSON().content, "carol");
    const from = textAt(carol, " word");
    carol.applyTransaction(carol.getState().tr.addMark(from, from + " word".length, carol.getState().schema.marks["bold"]!.create()));

    expect(pending(carol).some((c) => c.type === "mark-change")).toBe(true);
    expect(authorOf(changeAtCaret(pending(carol), carol.getState().doc.resolve(from + 2)))).toBe("bob");
  });
});

describe("an author's colour", () => {
  /**
   * The fill each named author's word is painted in, by a fresh copy of the
   * plugin's modules, as another client or a reload runs them. Core holds no
   * colour, and loading it twice would register its selection types twice.
   */
  async function client(content: unknown, authors: readonly string[], paintFirst?: unknown): Promise<Array<string | null>> {
    vi.resetModules();
    vi.doMock("@scrivr/core", () => scrivrCore);
    const plugins = await import("../index");
    const overlay = await import("../TrackChanges");
    vi.doUnmock("@scrivr/core");
    const fresh = (doc: unknown) =>
      new ServerEditor({
        extensions: [StarterKit, Table, plugins.TrackChanges.configure({ userID: "reader", initialStatus: plugins.TrackChangesStatus.enabled })],
        content: { type: "doc", content: doc },
      });
    const paintWith = (editor: ServerEditor) => {
      const charMap = new CharacterMap();
      editor.getState().doc.descendants((node, pos) => {
        if (node.isText) for (let i = 0; i < node.nodeSize; i++) charMap.registerGlyph({ docPos: pos + i, x: (pos + i) * 10, y: 0, lineY: 0, width: 10, height: 10, page: 1, lineIndex: 0 });
      });
      const painted: Painted = { fills: new Map(), strokes: [] };
      overlay.trackedChangesOverlay({ getState: () => editor.getState(), layout: { pages: [{ pageNumber: 1, blocks: [] }], anchoredObjects: [] } })(
        recordingContext(painted), 1, defaultPageConfig, charMap, defaultEditorTheme,
      );
      return painted;
    };
    // Another editor on the page, painted before this one.
    if (paintFirst) paintWith(fresh(paintFirst));
    const editor = fresh(content);
    const { fills } = paintWith(editor);
    return authors.map((author) => fills.get(textAt(editor, author)) ?? null);
  }
  /** One word per author, each that author's pending insertion, made at the time given or all at once. */
  const wordsAt = (...words: Array<[author: string, createdAt: number]>) => [{
    type: "paragraph",
    content: words.flatMap(([author, createdAt]) => [
      { type: "text", text: author, marks: [{ type: "trackedInsert", attrs: { dataTracked: { id: `r-${author}`, authorID: author, operation: "insert", status: "pending", createdAt } } }] },
      { type: "text", text: " " },
    ]),
  }];
  const wordsBy = (...authors: string[]) => wordsAt(...authors.map((author): [string, number] => [author, 1]));

  it("is the same on every client and after a reload, whatever another editor on the page painted first", async () => {
    const doc = wordsBy("ann", "ben");
    const first = await client(doc, ["ann", "ben"]);
    const reloaded = await client(doc, ["ann", "ben"]);
    const besideAnother = await client(doc, ["ann", "ben"], wordsBy("cat", "dan", "eve"));

    expect(first.every((fill) => fill !== null)).toBe(true);
    expect(reloaded).toEqual(first);
    expect(besideAnother).toEqual(first);
  });

  it("does not depend on which author's change comes first in the document", async () => {
    const forward = await client(wordsBy("ann", "ben"), ["ann", "ben"]);
    const backward = await client(wordsBy("ben", "ann"), ["ann", "ben"]);

    expect(backward).toEqual(forward);
  });

  it("stays when an author whose preferred colour it shares joins the document later", async () => {
    // "bob" and "demo-user" prefer the same colour.
    const alone = await client(wordsAt(["demo-user", 1]), ["demo-user"]);
    const joined = await client(wordsAt(["demo-user", 1], ["bob", 2]), ["demo-user", "bob"]);

    expect(joined[0]).toBe(alone[0]);
    expect(joined[1]).not.toBe(joined[0]);
  });

  describe("while a review goes on", () => {
    /** Carol suggests twice, first and last; Frank, who prefers the same colour, in between. */
    const word = (author: string, text: string, createdAt?: number) => ({
      type: "text", text, marks: [{ type: "trackedInsert", attrs: { dataTracked: { id: `r-${text}`, authorID: author, operation: "insert", status: "pending", ...(createdAt === undefined ? {} : { createdAt }) } } }],
    });
    const space = { type: "text", text: " " };
    const review = (firstAt?: number) => editorFor([{ type: "paragraph", content: [word("carol", "one", firstAt), space, word("frank", "two", 2), space, word("carol", "three", 5)] }], "reader");
    const colours = (editor: ServerEditor) => ["two", "three"].map((text) => paint(editor).fills.get(textAt(editor, text)));
    const decide = (editor: ServerEditor, status: "accepted" | "rejected", ...ids: string[]) =>
      editor.applyTransaction(setAction(editor.getState().tr, TrackChangesAction.setChangeStatuses, { accepted: [], rejected: [], [status]: ids }));
    const stored = (editor: ServerEditor) => editor.getState().doc.attrs[AUTHOR_ORDER_ATTR];

    it("guards that the two authors do prefer one colour, so their order shows", () => {
      expect(authorStyles(["carol"]).get("carol")).toEqual(authorStyles(["frank"]).get("frank"));
    });

    it.each(["accepted", "rejected"] as const)("stays for everyone when an author's first suggestion is %s, after a reload too", (status) => {
      const editor = review(1);
      const before = colours(editor);

      decide(editor, status, "r-one");

      expect(pending(editor)).toHaveLength(2);
      expect(colours(editor)).toEqual(before);
      const { content, attrs } = editor.getState().doc.toJSON();
      const reloaded = new ServerEditor({
        extensions: [StarterKit, Table, TrackChanges.configure({ userID: "other", initialStatus: TrackChangesStatus.enabled })],
        content: { type: "doc", attrs, content },
      });
      expect(colours(reloaded)).toEqual(before);
    });

    it("stays when everything by the author who came first is decided", () => {
      const editor = review(1);
      const [frank] = colours(editor);

      decide(editor, "accepted", "r-one", "r-three");

      expect(colours(editor)[0]).toBe(frank);
    });

    it("stays when a suggestion stored without a time is given one", () => {
      const editor = review();
      const before = colours(editor);

      editor.applyTransaction(editor.getState().tr.insertText("x", 1));

      expect(colours(editor)).toEqual(before);
    });

    it("stays when tracking is off and someone deletes an author's first suggestion", () => {
      const editor = new ServerEditor({
        extensions: [StarterKit, Table, TrackChanges.configure({ userID: "reader", initialStatus: TrackChangesStatus.disabled, canAcceptReject: false })],
        content: review(1).getState().doc.toJSON(),
      });
      const before = colours(editor);

      editor.applyTransaction(editor.getState().tr.delete(1, 4));

      expect(colours(editor)).toEqual(before);
    });

    it("writes the order down once two authors prefer one colour, and clears it with the last change", () => {
      const editor = editorFor([p("some text")], "carol");
      const arrives = (author: string, createdAt: number) => {
        const mark = editor.getState().schema.marks["trackedInsert"]!.create(word(author, author, createdAt).marks[0]!.attrs);
        editor.applyTransaction(editor.getState().tr.insert(1, editor.getState().schema.text(author, [mark])).setMeta("initialContent", true));
      };
      const [other] = ["dave", "erin", "gina"].filter((name) => authorStyles([name]).get(name)!.color !== authorStyles(["carol"]).get("carol")!.color);
      arrives("carol", 1);
      arrives(other!, 2);
      expect(stored(editor)).toBeNull();

      arrives("frank", 3);
      expect(stored(editor)).toEqual(["carol", other, "frank"]);

      decide(editor, "accepted", "r-carol", "r-frank");
      expect(stored(editor)).toEqual(["carol", other, "frank"]);
      decide(editor, "accepted", `r-${other}`);
      expect(stored(editor)).toBeNull();
    });

    it("keeps the order an imported document lists, over that of the one it replaces", () => {
      const editor = editorFor([{ type: "paragraph", content: [word("carol", "one", 1), space, word("frank", "two", 2), space, word("dave", "four", 4)] }], "reader");
      const imported = review(1).getState().tr.setDocAttribute(AUTHOR_ORDER_ATTR, ["frank", "carol"]).doc;

      applyImportedDocument(editor, editor.getState().schema.nodeFromJSON(imported.toJSON()));

      expect(authorOrder(editor.getState().doc, pending(editor)).slice(0, 2)).toEqual(["frank", "carol"]);
    });

    it("takes nothing of the document it was opened over", () => {
      const only = (author: string) => editorFor([{ type: "paragraph", content: [word(author, "one", 1)] }], "reader");
      const editor = only("carol");
      const { schema } = editor.getState();

      applyImportedDocument(editor, schema.nodeFromJSON(only("frank").getState().doc.toJSON()));

      expect(stored(editor)).toBeNull();
      expect(paint(editor).fills.get(textAt(editor, "one"))).toEqual(paint(only("frank")).fills.get(textAt(editor, "one")));
    });

    it("clears the order from a document that has it", () => {
      const editor = review(1);
      decide(editor, "accepted", "r-one");
      expect(stored(editor)).toEqual(["carol", "frank"]);
      decide(editor, "accepted", "r-three");

      decide(editor, "accepted", "r-two");
      expect(stored(editor)).toBeNull();
    });

    it("is undone with the decision, in one step", () => {
      const editor = review(1);
      const before = colours(editor);
      decide(editor, "accepted", "r-one");

      undo(editor.getState(), (tr) => editor.applyTransaction(tr));

      expect(pending(editor)).toHaveLength(3);
      expect(colours(editor)).toEqual(before);

      redo(editor.getState(), (tr) => editor.applyTransaction(tr));
      expect(pending(editor)).toHaveLength(2);
      expect(colours(editor)).toEqual(before);
    });

    it("leaves writing the order down to the editor that made the decision", () => {
      const editor = review(1);

      editor.applyTransaction(editor.getState().tr.delete(1, 4).setMeta("isRemote", true));

      expect(pending(editor)).toHaveLength(2);
      expect(stored(editor)).toBeNull();
    });

    it("reads past an order a sync filled with something else", () => {
      const editor = review(1);
      const before = colours(editor);

      editor.applyTransaction(editor.getState().tr.setDocAttribute(AUTHOR_ORDER_ATTR, { carol: 1 }).setMeta("isRemote", true));

      expect(colours(editor)).toEqual(before);
    });
  });

  it("frames an added row and an added object in the line style of an author past the palette", () => {
    const authors = Array.from({ length: AUTHOR_COLORS.length }, (_, i) => `w${String(i).padStart(2, "0")}`);
    const editor = editorFor([...wordsBy(...authors), { type: "table", content: [row("x1")] }, p("end")], "zed");
    editor.applyTransaction(editor.getState().tr.insert(textAt(editor, "end"), editor.getState().schema.nodes["image"]!.create()));
    editor.applyTransaction(editor.getState().tr.insert(nodeAt(editor, "table") + 1, editor.getState().schema.nodeFromJSON(row(""))));

    const frames = paint(editor, true, true).strokes.filter(({ call }) => call === "strokeRect");

    expect(frames).toHaveLength(2);
    expect(frames.every(({ dash }) => dash.length > 0)).toBe(true);
  });

  it("tells any two of 40 authors apart, by colour or by line style", () => {
    const authors = Array.from({ length: 40 }, (_, i) => `author-${i}`);
    const styles = authorStyles(authors);
    const looks = authors.map((author) => `${styles.get(author)!.color} ${styles.get(author)!.dash.join(",")}`);

    expect(new Set(looks).size).toBe(authors.length);
  });

  it("draws an author past the palette with a dashed line", () => {
    const authors = Array.from({ length: AUTHOR_COLORS.length + 1 }, (_, i) => `w${String(i).padStart(2, "0")}`);
    const editor = editorFor(wordsBy(...authors), "reader");
    const dashed = paint(editor).strokes.filter((stroke) => stroke.dash.length > 0);

    expect(dashed.length).toBeGreaterThan(0);
  });

  it.each([
    ["alice", "bob"],
    ["bob", "alice"],
  ])("strikes a word two authors struck in the colour its card names, the later strike, with %s's mark first", (first, second) => {
    // Two strikes of one word, as a sync can stack them: Bob's is the later.
    const struck = (authorID: string) =>
      ({ type: "trackedDelete", attrs: { dataTracked: { id: `d-${authorID}`, authorID, operation: "delete", status: "pending", createdAt: authorID === "bob" ? 2 : 1 } } });
    const editor = editorFor([{ type: "paragraph", content: [{ type: "text", text: "word", marks: [struck(first), struck(second)] }] }], "reader");
    const records = pending(editor);
    expect(records).toHaveLength(2);
    const { fills } = paint(editor);

    for (let at = 1; at < 5; at++) {
      expect(authorOfFill(fills.get(at), authorsOf(editor))).toBe(changeCovering(records, at, at + 1)?.dataTracked.authorID);
      expect(authorOfFill(fills.get(at), authorsOf(editor))).toBe("bob");
    }
  });

  it("is one colour for what the author added and what they struck", () => {
    const alice = editorFor([p("old text")], "alice");
    typeKeys(alice, textAt(alice, " text"), " new");
    alice.applyTransaction(alice.getState().tr.delete(textAt(alice, "old"), textAt(alice, "old") + 3));
    const bob = editorFor(alice.getState().doc.toJSON().content, "bob");
    bob.applyTransaction(bob.getState().tr.delete(textAt(bob, "text"), textAt(bob, "text") + 4));
    const { fills } = paint(bob);
    const authors = authorsOf(bob);

    expect(authorOfFill(fills.get(textAt(bob, "old")), authors)).toBe("alice");
    expect(authorOfFill(fills.get(textAt(bob, " new") + 1), authors)).toBe("alice");
    expect(authorOfFill(fills.get(textAt(bob, "text")), authors)).toBe("bob");
  });
});

describe("a conflict", () => {
  const amber = `rgba(${rgbOf("#f59e0b")},`;

  it("is marked in amber between two suggestions by one agent, as between two authors", () => {
    const editor = editorFor([p("alpha")], "reader");
    const as = (operationId: string, build: (tr: Transaction) => Transaction) =>
      editor.applyTransaction(trackAsSuggestion(build(editor.getState().tr), "ai", { operationId }));
    as("A", (tr) => tr.insertText(" gamma", textAt(editor, "alpha") + 5));
    as("B", (tr) => tr.delete(textAt(editor, "gamma"), textAt(editor, "gamma") + 5));
    expect(pending(editor).filter((c) => c.dataTracked.isConflict)).not.toHaveLength(0);
    const { fills } = paint(editor);

    expect([..."gamma"].map((_, i) => fills.get(textAt(editor, "gamma") + i)?.startsWith(amber))).toEqual(all("gamma", true));
  });

  it("is marked in amber where someone strikes words in a row another author added", () => {
    const alice = editorFor([{ type: "table", content: [row("x1", "x2")] }, p("after")], "alice");
    typeKeys(alice, addRow(alice), "new");
    const bob = editorFor(alice.getState().doc.toJSON().content, "bob");
    const word = textAt(bob, "new");
    bob.applyTransaction(bob.getState().tr.delete(word, word + 2));
    expect(pending(bob).some((c) => c.dataTracked.authorID === "bob" && c.dataTracked.isConflict)).toBe(true);
    const { fills } = paint(bob);

    expect([..."new"].map((_, i) => fills.get(word + i)?.startsWith(amber) ?? false)).toEqual([true, true, false]);
  });

  it("is marked in amber only where the two changes overlap, not over the whole of either", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    const word = textAt(editor, "Alice para");
    editor.applyTransaction(editor.getState().tr.delete(word, word + "Alice".length));
    expect(pending(editor).some((c) => c.dataTracked.isConflict)).toBe(true);
    const { fills } = paint(editor);

    expect([..."Alice"].map((_, i) => fills.get(word + i)?.startsWith(amber))).toEqual(all("Alice", true));
    expect([..." para"].map((_, i) => fills.get(word + 5 + i)?.startsWith(amber))).toEqual(all(" para", false));
  });
});

describe("a conflict beside a third author's suggestion", () => {
  it("is marked in amber only on the letters deleted, not where two insertions overlap", () => {
    const demo = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(demo, textAt(demo, "Alice para") + "Alice para".length, " details");
    const bob = editorFor(demo.getState().doc.toJSON().content, "bob");
    const from = textAt(bob, "ils");
    bob.applyTransaction(bob.getState().tr.delete(from, from + 3));
    const { fills } = paint(bob);

    const amber = [...pending(bob).some((c) => c.dataTracked.isConflict) ? " details" : ""].map((_, i) => fills.get(from - 5 + i)?.startsWith(`rgba(${rgbOf("#f59e0b")},`));
    expect(amber).toEqual([false, false, false, false, false, true, true, true]);
  });
});

describe("the author palette", () => {
  /** CIE76 ΔE between two sRGB colours, through CIE Lab under D65. */
  function deltaE(a: string, b: string): number {
    const lab = (hex: string): [number, number, number] => {
      const linear = (i: number) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const [r, g, bl] = [linear(1), linear(3), linear(5)];
      const x = (r * 0.4124 + g * 0.3576 + bl * 0.1805) / 0.95047;
      const y = r * 0.2126 + g * 0.7152 + bl * 0.0722;
      const z = (r * 0.0193 + g * 0.1192 + bl * 0.9505) / 1.08883;
      const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
      return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
    };
    const [l1, a1, b1] = lab(a);
    const [l2, a2, b2] = lab(b);
    return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
  }
  /** WCAG contrast of a colour's line, drawn opaque, against white and against the 12% wash it is drawn over. */
  function contrasts(hex: string): number[] {
    const luminance = (channels: number[]) => {
      const [r = 0, g = 0, b = 0] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const line = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const wash = line.map((c) => c * 0.12 + 0.88);
    return [[1, 1, 1], wash].map((behind) => (luminance(behind) + 0.05) / (luminance(line) + 0.05));
  }
  const pairs = (items: readonly string[]): Array<[string, string]> => items.flatMap((a, i) => items.slice(i + 1).map((b): [string, string] => [a, b]));
  /** The conflict overlay's amber, drawn by core's `renderTrackedConflict`. */
  const CONFLICT_AMBER = "#f59e0b";
  /** The swatches `Color` offers by default (`Color.ts`), so an insertion never reads as coloured text. */
  const COLOR_SWATCHES = ["#1e293b", "#dc2626", "#2563eb", "#16a34a", "#9333ea", "#ea580c"];

  it("holds 17 authors", () => {
    expect(AUTHOR_COLORS).toHaveLength(17);
  });

  it("keeps any two authors ΔE 20 apart", () => {
    for (const [a, b] of pairs(AUTHOR_COLORS)) expect(deltaE(a, b), `${a} and ${b}`).toBeGreaterThanOrEqual(20);
  });

  it("keeps every author ΔE 15 from a move, which is drawn with two lines rather than one", () => {
    for (const colour of AUTHOR_COLORS) expect(deltaE(colour, MOVE_COLOR), colour).toBeGreaterThanOrEqual(15);
  });

  it("keeps every author ΔE 40 from the formatting and conflict ambers", () => {
    for (const colour of AUTHOR_COLORS) {
      for (const amber of [TRACKED_ATTR_CHANGE_COLOR, CONFLICT_AMBER]) expect(deltaE(colour, amber), `${colour} and ${amber}`).toBeGreaterThanOrEqual(40);
    }
  });

  it("keeps every author ΔE 8 from the text colours Color offers", () => {
    for (const colour of AUTHOR_COLORS) {
      for (const swatch of COLOR_SWATCHES) expect(deltaE(colour, swatch), `${colour} and ${swatch}`).toBeGreaterThanOrEqual(8);
    }
  });

  it("keeps every author's line 3:1 against the page and against its own wash", () => {
    for (const colour of AUTHOR_COLORS) {
      for (const contrast of contrasts(colour)) expect(contrast, colour).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("undo, with another author's suggestion in the document", () => {
  const byDemo = (editor: ServerEditor) => pending(editor).filter((c) => c.dataTracked.authorID === "demo-user");
  const alices = (editor: ServerEditor) => pending(editor).filter((c) => c.dataTracked.authorID === "alice").map((c) => c.id);

  afterEach(() => {
    vi.useRealTimers();
  });

  it("guards that Ctrl+Z takes back demo-user's own addition, newest first, and keeps Alice's", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    const before = alices(editor);
    vi.useFakeTimers({ toFake: ["Date"] });
    typeKeys(editor, textAt(editor, "Alice para") + "Alice para".length, " details");
    // A pause, as between two edits, so each is its own undo step.
    vi.advanceTimersByTime(10_000);
    typeKeys(editor, textAt(editor, "a1") + 2, "+bob");

    editor.commands.undo();
    expect(editor.getState().doc.textContent).not.toContain("+bob");
    expect(editor.getState().doc.textContent).toContain(" details");
    editor.commands.undo();

    expect(byDemo(editor)).toEqual([]);
    expect(alices(editor)).toEqual(before);
  });

  it("guards that Ctrl+Z takes back a row demo-user added, and its text, and keeps Alice's table", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    const before = alices(editor);
    typeKeys(editor, addRow(editor), "new");
    editor.commands.undo();

    expect(byDemo(editor)).toEqual([]);
    expect(alices(editor)).toEqual(before);
  });
});
