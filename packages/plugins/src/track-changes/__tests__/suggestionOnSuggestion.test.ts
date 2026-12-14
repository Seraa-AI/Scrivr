/**
 * A suggestion made inside another author's is drawn in its own author's
 * colour, in text and in table rows, and undo takes back the typist's own
 * addition first. Which change colours a letter is read through `tintAt`, the
 * rule the canvas paints by: the plugins tests have no canvas.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CharacterMap, defaultEditorTheme, defaultPageConfig, ServerEditor, StarterKit, Table } from "@scrivr/core";
import { findChanges, TrackChanges, TrackChangesStatus } from "../index";
import { changeAtCaret } from "../createChangePopover";
import { changeCovering, tintAt } from "../changeCovering";
import { ATTR_CHANGE_COLOR, DELETE_COLORS, INSERT_COLORS, MOVE_COLOR, trackedChangesOverlay } from "../TrackChanges";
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

/** Who colours each letter of `text`, in order: an author, or `null` where nothing does. */
const colouredBy = (editor: ServerEditor, text: string): Array<string | null> => {
  const from = textAt(editor, text);
  return [...text].map((_, i) => tintAt(pending(editor), from + i)?.dataTracked.authorID ?? null);
};
const all = (text: string, author: string | null) => [...text].map(() => author);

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

  it("leaves text in a row demo-user added to Alice's table to the row's box", () => {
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
});

describe("the canvas", () => {
  /** A stand-in 2D context that records the fill each glyph's box is painted in. */
  function recordingContext(fills: Map<number, string>): CanvasRenderingContext2D {
    const state: Record<string, unknown> = {};
    // The painter only fills, strokes and paths: every method the stand-in answers.
    const isContext = (value: unknown): value is CanvasRenderingContext2D =>
      typeof value === "object" && value !== null && ["fillRect", "strokeRect", "beginPath", "stroke", "save", "restore"].every((m) => typeof Reflect.get(value, m) === "function");
    const context: unknown = new Proxy(state, {
      get(target, key) {
        if (typeof key !== "string") return undefined;
        if (key in target) return target[key];
        return (...args: unknown[]) => {
          if (key === "fillRect" && typeof args[0] === "number") fills.set(Math.round(args[0] / 10), String(target["fillStyle"]));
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
   * table nested in a cell, whose rows aren't the page's blocks.
   */
  function paint(editor: ServerEditor, rowBoxes = true): Map<number, string> {
    const charMap = new CharacterMap();
    const doc = editor.getState().doc;
    doc.descendants((node, pos) => {
      if (node.isText) for (let i = 0; i < node.nodeSize; i++) charMap.registerGlyph({ docPos: pos + i, x: (pos + i) * 10, y: 0, lineY: 0, width: 10, height: 10, page: 1, lineIndex: 0 });
    });
    charMap.registerLine({ page: 1, lineIndex: 0, y: 0, height: 10, x: 0, contentWidth: 10 * doc.content.size, startDocPos: 0, endDocPos: doc.content.size });
    const blocks: Array<{ nodePos: number; x: number; y: number; width: number; height: number }> = [];
    if (rowBoxes) doc.descendants((node, pos) => {
      // Boxes sit left of every glyph, so they record no letter's fill.
      if (node.type.name === "tableRow") blocks.push({ nodePos: pos, x: -100, y: 0, width: 10, height: 10 });
    });
    const handler = trackedChangesOverlay({ getState: () => editor.getState(), layout: { pages: [{ pageNumber: 1, blocks }], anchoredObjects: [] } });
    const fills = new Map<number, string>();
    handler(recordingContext(fills), 1, defaultPageConfig, charMap, defaultEditorTheme);
    return fills;
  }

  /** Every text position's tint, by author, beside the fill the canvas gave it. */
  function tintsAndFills(editor: ServerEditor) {
    const fills = paint(editor);
    const records = pending(editor);
    const letters: Array<{ author: string | null; fill: string | undefined }> = [];
    editor.getState().doc.descendants((node, pos) => {
      if (node.isText) for (let i = 0; i < node.nodeSize; i++) letters.push({ author: tintAt(records, pos + i)?.dataTracked.authorID ?? null, fill: fills.get(pos + i) });
    });
    return letters;
  }

  it.each([
    ["typing in Alice's paragraph and her cell", (editor: ServerEditor) => {
      typeKeys(editor, textAt(editor, "Alice para") + "Alice para".length, " details");
      typeKeys(editor, textAt(editor, "a1") + 2, "+bob");
    }],
    ["a row added to Alice's table", (editor: ServerEditor) => typeKeys(editor, addRow(editor), "new")],
  ])("fills each letter by tintAt after %s", (_, edit) => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    edit(editor);
    const letters = tintsAndFills(editor);

    for (const { author, fill } of letters) expect(fill !== undefined, `${author}`).toBe(author !== null);
    for (const a of letters) {
      for (const b of letters) if (a.author && b.author) expect(a.fill === b.fill).toBe(a.author === b.author);
    }
  });

  it("marks the words of an added row with no box on the page, as in a nested table, in the row author's colour", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, addRow(editor), "new");
    typeKeys(editor, textAt(editor, "Alice para") + "Alice para".length, " details");
    const fills = paint(editor, false);
    const at = (text: string) => [...text].map((_, i) => fills.get(textAt(editor, text) + i));

    expect(at("new")).toEqual(at(" details").slice(0, 3));
    expect(at("new")[0]).toBeDefined();
  });
});

describe("one rule for the colour and the card", () => {
  /** Two authors' insertions stacked on one word, as a synced document can hold them. */
  function stacked(first: { id: string; createdAt: number }, second: { id: string; createdAt: number }) {
    const record = (authorID: string, r: { id: string; createdAt: number }) => ({
      type: "trackedInsert",
      attrs: { dataTracked: { ...r, authorID, operation: "insert", status: "pending" } },
    });
    const editor = editorFor(
      [{ type: "paragraph", content: [{ type: "text", text: "word", marks: [record("alice", first), record("bob", second)] }] }],
      "carol",
    );
    const records = pending(editor);
    expect(records).toHaveLength(2);
    return records;
  }
  const authorOf = (change: TrackedChange | null | undefined) => change?.dataTracked.authorID;

  it("breaks a tie on equal ranges by the later createdAt, whatever order the records come in", () => {
    const records = stacked({ id: "b", createdAt: 1 }, { id: "a", createdAt: 2 });

    for (const order of [records, [...records].reverse()]) {
      expect(authorOf(tintAt(order, 2))).toBe("bob");
      expect(authorOf(changeAtCaret(order, 2))).toBe("bob");
    }
  });

  it("then by the greater id, whatever order the records come in", () => {
    const records = stacked({ id: "b", createdAt: 1 }, { id: "a", createdAt: 1 });

    expect(authorOf(tintAt(records, 2))).toBe("alice");
    expect(authorOf(tintAt([...records].reverse(), 2))).toBe("alice");
    expect(authorOf(changeAtCaret([...records].reverse(), 2))).toBe("alice");
  });

  it("colours each letter by the change the popover names for it, where only insertions cover it", () => {
    const editor = editorFor(aliceSuggestions(), "demo-user");
    typeKeys(editor, textAt(editor, "Alice para") + "Alice para".length, " details");
    typeKeys(editor, textAt(editor, "a1") + 2, "+bob");
    const records = pending(editor);
    expect(records.every((c) => c.dataTracked.operation === "insert")).toBe(true);

    editor.getState().doc.descendants((node, pos) => {
      if (!node.isText) return;
      for (let at = pos; at < pos + node.nodeSize; at++) expect(tintAt(records, at)).toBe(changeCovering(records, at, at + 1) ?? null);
    });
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
  const pairs = (items: readonly string[]): Array<[string, string]> => items.flatMap((a, i) => items.slice(i + 1).map((b): [string, string] => [a, b]));

  it("keeps any two authors ΔE 20 apart", () => {
    for (const [a, b] of pairs(INSERT_COLORS)) expect(deltaE(a, b), `${a} and ${b}`).toBeGreaterThanOrEqual(20);
  });

  it("keeps every author ΔE 15 from a move, which is drawn with two lines rather than one", () => {
    for (const colour of INSERT_COLORS) expect(deltaE(colour, MOVE_COLOR), colour).toBeGreaterThanOrEqual(15);
  });

  it("guards that every author stays ΔE 40 from a deletion or formatting colour", () => {
    for (const colour of INSERT_COLORS) {
      for (const other of [...DELETE_COLORS, ATTR_CHANGE_COLOR]) expect(deltaE(colour, other), `${colour} and ${other}`).toBeGreaterThanOrEqual(40);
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
