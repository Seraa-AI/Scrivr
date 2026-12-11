import { describe, expect, it } from "vitest";
import { TextSelection } from "prosemirror-state";
import { Fragment, Slice, type Node } from "prosemirror-model";
import { ServerEditor } from "../../ServerEditor";
import { StarterKit } from "../StarterKit";
import { resolveListNumbering } from "./listNumbering";

/**
 * Editing keeps lists that count apart, apart: two lists of different
 * sequences never merge, whatever path would join them.
 */

type Json = Record<string, unknown>;
const p = (text: string): Json => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] });
const li = (text: string): Json => ({ type: "listItem", content: [p(text)] });
const roman = { levels: [{ format: "lowerRoman", text: "%1.", legal: false, start: 1 }] };
const decimal = { levels: [{ format: "decimal", text: "%1.", legal: false, start: 1 }] };
const ol = (sequence: string | null, numbering: unknown, ...items: Json[]): Json =>
  ({ type: "orderedList", attrs: sequence ? { sequence, numbering, numberingLevel: 0 } : {}, content: items });

/** A server editor that can press the editor's own key bindings. */
class KeyEditor extends ServerEditor {
  press(name: string): boolean {
    const command = this.manager.buildKeymap()[name];
    if (!command) throw new Error(`no binding for ${name}`);
    return command(this.getState(), (tr) => this.applyTransaction(tr));
  }

  /** Where `text` is: `at` characters into the first textblock holding it. */
  posOf(text: string, at = 0): number {
    let found = -1;
    this.getState().doc.descendants((node, pos) => {
      if (found < 0 && node.isTextblock && node.textContent === text) found = pos + 1 + at;
      return found < 0;
    });
    if (found < 0) throw new Error(`no "${text}"`);
    return found;
  }

  select(from: number, to = from): void {
    const { doc } = this.getState();
    this.applyTransaction(this.getState().tr.setSelection(TextSelection.create(doc, from, to)));
  }
}

const editorWith = (...content: Json[]) => new KeyEditor({ extensions: [StarterKit], content: { type: "doc", content } });

/** Each ordered list, as its items' text and markers. */
function lists(doc: Node): string[][] {
  const resolved = resolveListNumbering(doc);
  const out: string[][] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "orderedList") return true;
    const items: string[] = [];
    node.forEach((item, offset) => items.push(`${resolved.get(pos + 1 + offset)?.marker} ${item.textContent}`));
    out.push(items);
    return false;
  });
  return out;
}

describe("two lists that count apart stay apart", () => {
  it("Backspace at the start of the second takes its first item out of the list instead of joining them", () => {
    const editor = editorWith(ol("a", roman, li("i1"), li("i2")), ol("b", decimal, li("d1"), li("d2")));
    editor.select(editor.posOf("d1"));
    expect(editor.press("Backspace")).toBe(true);
    const doc = editor.getState().doc;
    expect(doc.content.content.slice(0, 3).map((node) => node.type.name)).toEqual(["orderedList", "paragraph", "orderedList"]);
    expect(lists(doc)).toEqual([["i. i1", "ii. i2"], ["1. d2"]]);
  });

  it("deleting from one into the other joins the text, and the rest of the second keeps its own count", () => {
    const editor = editorWith(ol("a", roman, li("i1"), li("i2")), ol("b", decimal, li("d1"), li("d2"), li("d3")));
    editor.select(editor.posOf("i2", 1), editor.posOf("d1", 1));
    expect(editor.press("Backspace")).toBe(true);
    expect(lists(editor.getState().doc)).toEqual([["i. i1", "ii. i1"], ["1. d2", "2. d3"]]);
  });

  it("Delete at the end of the first leaves both lists whole", () => {
    const editor = editorWith(ol("a", roman, li("i1")), ol("b", decimal, li("d1")));
    editor.select(editor.posOf("i1", 2));
    editor.press("Delete");
    expect(lists(editor.getState().doc)).toEqual([["i. i1"], ["1. d1"]]);
  });

  it("joins two lists of one sequence, as before", () => {
    const editor = editorWith(ol("a", decimal, li("x1")), ol("a", decimal, li("x2")));
    editor.select(editor.posOf("x2"));
    editor.press("Backspace");
    expect(lists(editor.getState().doc)).toEqual([["1. x1", "2. x2"]]);
  });

  it("joins two lists without a sequence, as before", () => {
    const editor = editorWith(ol(null, null, li("x1")), ol(null, null, li("x2")));
    editor.select(editor.posOf("x1", 2), editor.posOf("x2", 1));
    editor.press("Backspace");
    expect(lists(editor.getState().doc)).toEqual([["1. x12"]]);
  });
});

const legal = {
  levels: [
    { format: "decimal", text: "%1.", legal: false, start: 1 },
    { format: "decimal", text: "%1.%2", legal: false, start: 1 },
  ],
};
const at = (levelOffset: number, text: string): Json => ({ type: "listItem", attrs: { levelOffset }, content: [p(text)] });

describe("restarting and continuing a numbering, as Word does", () => {
  it("restarts the count at the caret's item, keeping the levels above it", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), at(1, "a"), at(1, "b"), at(1, "c")));
    editor.select(editor.posOf("b"));
    expect(editor.runCommand("restartNumbering")).toBe(true);
    expect(lists(editor.getState().doc)).toEqual([["1. one", "1.1 a"], ["1.1 b", "1.2 c"]]);
  });

  it("restarts a list later in the sequence too, which then counts on from the restart", () => {
    const editor = editorWith(ol("s", decimal, li("x1"), li("x2")), p("between"), ol("s", decimal, li("y1")), ol("s", decimal, li("z1")));
    editor.select(editor.posOf("y1"));
    editor.runCommand("restartNumbering");
    expect(lists(editor.getState().doc)).toEqual([["1. x1", "2. x2"], ["1. y1"], ["2. z1"]]);
  });

  it("restarts a list without a sequence at 1", () => {
    const editor = editorWith(ol(null, null, li("a"), li("b")));
    editor.select(editor.posOf("b"));
    editor.runCommand("restartNumbering");
    expect(lists(editor.getState().doc)).toEqual([["1. a"], ["1. b"]]);
  });

  it("continues the numbering of the list before it that looks the same", () => {
    const editor = editorWith(ol("a", decimal, li("x1"), li("x2")), p("between"), ol("b", decimal, li("y1")));
    editor.select(editor.posOf("y1"));
    expect(editor.runCommand("continueNumbering")).toBe(true);
    expect(lists(editor.getState().doc)).toEqual([["1. x1", "2. x2"], ["3. y1"]]);
  });

  it("takes the lists after it that counted with it along", () => {
    const editor = editorWith(ol("a", decimal, li("a1")), p("between"), ol("b", decimal, li("b1")), p("and"), ol("b", decimal, li("b2")));
    editor.select(editor.posOf("b1"));
    editor.runCommand("continueNumbering");
    expect(lists(editor.getState().doc)).toEqual([["1. a1"], ["2. b1"], ["3. b2"]]);
  });

  it("continues a restarted list by undoing its restart", () => {
    const editor = editorWith(ol("s", decimal, li("x1")), p("between"), ol("s", decimal, li("y1")));
    editor.select(editor.posOf("y1"));
    editor.runCommand("restartNumbering");
    editor.runCommand("continueNumbering");
    expect(lists(editor.getState().doc)).toEqual([["1. x1"], ["2. y1"]]);
  });

  it("continues a list without a sequence from the one before it", () => {
    const editor = editorWith(ol(null, null, li("a"), li("b")), p("between"), ol(null, null, li("c")));
    editor.select(editor.posOf("c"));
    editor.runCommand("continueNumbering");
    expect(lists(editor.getState().doc)).toEqual([["1. a", "2. b"], ["3. c"]]);
  });

  it("has nothing to continue where no list before it looks the same", () => {
    const editor = editorWith(ol("a", roman, li("x1")), p("between"), ol("b", decimal, li("y1")));
    editor.select(editor.posOf("y1"));
    expect(editor.runCommand("continueNumbering")).toBe(false);
  });
});

describe("a hidden counter item, which only counts", () => {
  const counter: Json = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }] };
  const clauses = () => editorWith(ol("s", legal, at(0, "one"), counter, at(1, "a"), at(1, "b")));
  const counterPos = (editor: KeyEditor) => editor.posOf("one") + "one".length + 4;

  it("never holds the caret: a move into it goes on past it, in the direction it was going", () => {
    const editor = clauses();
    editor.select(counterPos(editor));
    expect(editor.getState().selection.from).toBe(editor.posOf("a"));
    editor.select(editor.posOf("a"));
    editor.select(counterPos(editor));
    expect(editor.getState().selection.from).toBe(editor.posOf("one", 3));
  });

  it("goes on past it the way the caret was going after a selection made leftward", () => {
    const editor = clauses();
    // Selected from "a" back to the end of "one": the head is the left end.
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, editor.posOf("a"), editor.posOf("one", 3))));
    editor.select(counterPos(editor));
    expect(editor.getState().selection.from).toBe(editor.posOf("a"));
  });

  it("takes the sub-items of the item Backspace joins up, so they keep counting after the counter", () => {
    const sub = { type: "orderedList", content: [li("n1")] };
    const editor = editorWith(ol("s", legal, at(0, "one"), counter, { type: "listItem", content: [p("two"), sub] }));
    editor.select(editor.posOf("two"));
    editor.press("Backspace");
    const doc = editor.getState().doc;
    const resolved = resolveListNumbering(doc);
    const items: string[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === "listItem") items.push(`${resolved.get(pos)?.marker}|${node.firstChild?.textContent}`);
      return true;
    });
    expect(items).toEqual(["1.|onetwo", "|", "2.1|n1"]);
  });

  it("stays when Delete at the end of the item before joins the next item's text on", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), counter, at(0, "two"), at(0, "three")));
    editor.select(editor.posOf("one", 3));
    editor.press("Delete");
    expect(lists(editor.getState().doc)).toEqual([["1. onetwo", " ", "3. three"]]);
  });

  it("stays when Backspace at the start of the next item joins it to the text before", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), counter, at(0, "two"), at(0, "three")));
    editor.select(editor.posOf("two"));
    editor.press("Backspace");
    expect(lists(editor.getState().doc)).toEqual([["1. onetwo", " ", "3. three"]]);
  });
});

describe("changing how a sequence's numbers look", () => {
  const upper = { levels: [{ format: "upperLetter", text: "(%1)", legal: false, start: 1 }] };

  it("changes every list of the caret's sequence at once, so no list keeps the old look", () => {
    const editor = editorWith(ol("s", decimal, li("x1")), p("between"), ol("s", decimal, li("y1")), ol("t", decimal, li("z1")));
    editor.select(editor.posOf("y1"));
    expect(editor.runCommand("setListNumbering", [upper])).toBe(true);
    expect(lists(editor.getState().doc)).toEqual([["(A) x1"], ["(B) y1"], ["1. z1"]]);
    const looks = editor.getState().doc.content.content.filter((node) => node.attrs["sequence"] === "s").map((node) => node.attrs["numbering"]);
    expect(looks).toEqual([upper, upper]);
  });

  it("gives a list without a sequence one of its own", () => {
    const editor = editorWith(ol(null, null, li("a")), p("between"), ol(null, null, li("b")));
    editor.select(editor.posOf("b"));
    editor.runCommand("setListNumbering", [upper]);
    expect(lists(editor.getState().doc)).toEqual([["1. a"], ["(A) b"]]);
  });

  it("forgets the Word format a level was read from once the level changes, and keeps it where it does not", () => {
    const fromWord = {
      levels: [
        { format: "decimal", text: "%1.", legal: false, start: 1, source: { format: "ordinal", text: "%1." } },
        { format: "decimal", text: "%2.", legal: false, start: 1, source: { format: "cardinalText", text: "%2." } },
      ],
    };
    const editor = editorWith(ol("s", fromWord, li("x")));
    editor.select(editor.posOf("x"));
    const first = fromWord.levels[0];
    editor.runCommand("setListNumbering", [{ levels: [first, { ...fromWord.levels[1], format: "lowerRoman", text: "%2)" }] }]);
    const numbering = editor.getState().doc.child(0).attrs["numbering"];
    expect(numbering).toEqual({ levels: [first, { format: "lowerRoman", text: "%2)", legal: false, start: 1 }] });
  });
});

describe("a numbering a caller passes", () => {
  it("is refused when it is not one", () => {
    const editor = editorWith(ol("s", decimal, li("x")));
    editor.select(editor.posOf("x"));
    expect(editor.runCommand("setListNumbering", ["1."])).toBe(false);
    expect(editor.getState().doc.child(0).attrs["numbering"]).toEqual(decimal);
  });
});

describe("the numbering commands on a list that counts in the sequence around it", () => {
  const sub = (...items: Json[]): Json => ({ type: "orderedList", content: items });
  const withSub = (text: string, list: Json): Json => ({ type: "listItem", content: [p(text), list] });
  /** Every numbered item, in order, as its marker and text. */
  const all = (doc: Node) => {
    const resolved = resolveListNumbering(doc);
    const out: string[] = [];
    doc.descendants((node, pos, parent) => {
      if (parent?.type.name === "orderedList") out.push(`${resolved.get(pos)?.marker} ${node.firstChild?.textContent}`);
      return true;
    });
    return out;
  };

  it("restarts a sub-list that continues its parent's sequence, keeping the parent's count", () => {
    const editor = editorWith(ol("s", legal, withSub("one", sub(li("a"), li("b"), li("c")))));
    editor.select(editor.posOf("b"));
    expect(editor.runCommand("restartNumbering")).toBe(true);
    expect(all(editor.getState().doc)).toEqual(["1. one", "1.1 a", "1.1 b", "1.2 c"]);
  });

  it("sets the look of the sequence a sub-list counts in, and the sub-list goes on counting in it", () => {
    const upper = { levels: [{ format: "upperLetter", text: "%1.", legal: false, start: 1 }, { format: "decimal", text: "%1-%2", legal: false, start: 1 }] };
    const editor = editorWith(ol("s", legal, at(0, "one"), withSub("two", sub(li("a")))));
    editor.select(editor.posOf("a"));
    editor.runCommand("setListNumbering", [upper]);
    expect(all(editor.getState().doc)).toEqual(["A. one", "B. two", "B-1 a"]);
  });

  it("has nothing to continue for a sub-list that already continues its parent", () => {
    const editor = editorWith(ol("s", legal, withSub("one", sub(li("a")))));
    editor.select(editor.posOf("a"));
    expect(editor.runCommand("continueNumbering")).toBe(false);
  });

  it("continues from the list at its own depth, not one nested in it", () => {
    const editor = editorWith(ol(null, null, withSub("a1", sub(li("n1"))), li("a2")), p("between"), ol(null, null, li("c1")));
    editor.select(editor.posOf("c1"));
    editor.runCommand("continueNumbering");
    expect(all(editor.getState().doc)).toEqual(["1. a1", "a. n1", "2. a2", "3. c1"]);
  });

  it("keeps where the list before started when it continues it", () => {
    const editor = editorWith({ type: "orderedList", attrs: { order: 5 }, content: [li("a")] }, p("between"), ol(null, null, li("b")));
    editor.select(editor.posOf("b"));
    editor.runCommand("continueNumbering");
    expect(all(editor.getState().doc)).toEqual(["5. a", "6. b"]);
  });

  it("does nothing in a bullet list, even one nested in a numbered item", () => {
    const editor = editorWith(ol(null, null, withSub("a1", { type: "bulletList", content: [li("dot")] }), li("a2")));
    editor.select(editor.posOf("dot"));
    expect(editor.runCommand("restartNumbering")).toBe(false);
    expect(editor.runCommand("continueNumbering")).toBe(false);
  });
});

describe("a replacement across two lists that count apart", () => {
  it("keeps the inserted items in the list it starts in, and the second list's rest in its own", () => {
    const editor = editorWith(ol("a", roman, li("a1"), li("a2")), ol("b", decimal, li("b1"), li("b2"), li("b3")));
    const { schema } = editor.getState();
    const item = (text: string) => schema.node("listItem", null, [schema.node("paragraph", null, [schema.text(text)])]);
    const from = editor.posOf("a2", 1);
    const to = editor.posOf("b1", 1);
    editor.applyTransaction(editor.getState().tr.replace(from, to, new Slice(Fragment.from([item("X"), item("Y")]), 2, 2)));
    expect(lists(editor.getState().doc)).toEqual([["i. a1", "ii. aX", "iii. Y1"], ["1. b2", "2. b3"]]);
  });
});

describe("the numbering commands in a table cell inside a numbered item", () => {
  it("do nothing to the list around the table: Word numbers nothing there", () => {
    const table = { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [p("in a cell")] }] }] };
    const editor = new KeyEditor({
      extensions: [StarterKit.configure({ table: true })],
      content: { type: "doc", content: [ol(null, null, li("a1"), { type: "listItem", content: [p("a2"), table] }, li("a3"))] },
    });
    editor.select(editor.posOf("in a cell"));
    expect(editor.runCommand("restartNumbering")).toBe(false);
    expect(editor.runCommand("continueNumbering")).toBe(false);
  });
});

describe("a deletion from a nested list into the next list", () => {
  it("leaves the second list's rest counting on its own", () => {
    const upper = { levels: [{ format: "upperRoman", text: "%1.", legal: false, start: 1 }] };
    const nested = { type: "orderedList", content: [li("n1")] };
    const editor = editorWith(
      ol("a", decimal, li("a1"), { type: "listItem", content: [p("a2"), nested] }),
      ol("b", upper, li("b1"), li("b2"), li("b3")),
    );
    editor.select(editor.posOf("n1", 1), editor.posOf("b1", 1));
    editor.press("Backspace");
    const lastList = lists(editor.getState().doc).at(-1);
    expect(lastList).toEqual(["I. b2", "II. b3"]);
  });

  it("leaves the second list's rest counting on its own when the deletion ends in a list nested in it", () => {
    const upper = { levels: [{ format: "upperRoman", text: "%1.", legal: false, start: 1 }] };
    const nested = { type: "orderedList", content: [li("m1"), li("m2")] };
    const editor = editorWith(ol("a", decimal, li("a1"), li("a2")), ol("b", upper, { type: "listItem", content: [p("b1"), nested] }, li("b2")));
    editor.select(editor.posOf("a2", 1), editor.posOf("m1", 1));
    editor.press("Backspace");
    const sequenceOfB2: unknown[] = [];
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "orderedList" && node.childCount > 0 && node.lastChild?.textContent === "b2") sequenceOfB2.push(node.attrs["sequence"]);
      return true;
    });
    expect(sequenceOfB2).toEqual(["b"]);
  });
});

describe("Shift-Tab on an item stored deeper than its list can draw", () => {
  it("takes it back a level from where it is drawn, so the first press shows", () => {
    const deep = { type: "listItem", attrs: { levelOffset: 8 }, content: [p("bb")] };
    const editor = editorWith({ type: "orderedList", content: [{ type: "listItem", content: [p("aa"), { type: "orderedList", content: [deep] }] }] });
    editor.select(editor.posOf("bb"));
    editor.press("Shift-Tab");
    const resolved = resolveListNumbering(editor.getState().doc);
    let level = -1;
    editor.getState().doc.descendants((node, pos) => {
      if (node.type.name === "listItem" && node.firstChild?.textContent === "bb") level = resolved.get(pos)?.level ?? -1;
      return true;
    });
    expect(level).toBe(7);
  });
});

describe("joins that must keep their counts", () => {
  const counter: Json = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }] };
  const all = (doc: Node) => {
    const resolved = resolveListNumbering(doc);
    const out: string[] = [];
    doc.descendants((node, pos, parent) => {
      if (parent?.type.name === "orderedList") out.push(`${resolved.get(pos)?.marker}|${node.firstChild?.textContent}`);
      return true;
    });
    return out;
  };

  it("keeps a nested pair apart when the lists around them may merge", () => {
    const lower = { levels: [{ format: "decimal", text: "%1.", legal: false, start: 1 }, { format: "lowerLetter", text: "%2)", legal: false, start: 1 }] };
    const upper = { levels: [{ format: "upperRoman", text: "%1.", legal: false, start: 1 }] };
    const n1 = { type: "orderedList", content: [li("n1"), li("n2")] };
    const x = ol("x", upper, li("m1"), li("m2"), li("m3"));
    const editor = editorWith(ol("s", lower, { type: "listItem", content: [p("a1"), n1] }), ol("s", lower, { type: "listItem", content: [p("b1"), x] }));
    editor.select(editor.posOf("n2", 1), editor.posOf("m1", 1));
    editor.press("Backspace");
    const markers = all(editor.getState().doc);
    expect(markers.filter((entry) => entry.endsWith("|m2") || entry.endsWith("|m3"))).toEqual(["I.|m2", "II.|m3"]);
  });

  it("Delete joins past two counters in a row, and both stay", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), counter, counter, at(0, "two")));
    editor.select(editor.posOf("one", 3));
    editor.press("Delete");
    expect(all(editor.getState().doc)).toEqual(["1.|onetwo", "|", "|"]);
  });

  it("Delete joins the line past a counter that ends its list, rather than consume the counter", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), counter), p("between"), ol("s", legal, at(0, "next")));
    editor.select(editor.posOf("one", 3));
    editor.press("Delete");
    expect(all(editor.getState().doc)).toEqual(["1.|onebetween", "|", "3.|next"]);
  });

  it("Delete at the end of a nested item joins past the outer counter", () => {
    const sub = { type: "orderedList", content: [li("n1")] };
    const editor = editorWith(ol("s", legal, { type: "listItem", content: [p("one"), sub] }, counter, at(0, "two")));
    editor.select(editor.posOf("n1", 2));
    editor.press("Delete");
    expect(all(editor.getState().doc)).toEqual(["1.|one", "1.1|n1two", "|"]);
  });

  it("writes nothing in markdown for the counter itself when it holds a nested list", () => {
    const sub = { type: "bulletList", content: [li("x")] };
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [
      { type: "orderedList", content: [li("a"), { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }, sub] }] },
    ] } });
    expect(e.getMarkdown()).not.toMatch(/2\. /);
  });
});

describe("every pair kept apart, and no line stuck behind a counter", () => {
  const counter: Json = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }] };
  const all = (doc: Node) => {
    const resolved = resolveListNumbering(doc);
    const out: string[] = [];
    doc.descendants((node, pos, parent) => {
      if (parent?.type.name === "orderedList") out.push(`${resolved.get(pos)?.marker}|${node.firstChild?.textContent}`);
      return true;
    });
    return out;
  };

  it("keeps the nested pair apart too when the outer lists count apart", () => {
    const upperLetter = { levels: [{ format: "upperLetter", text: "%1.", legal: false, start: 1 }] };
    const upperRoman = { levels: [{ format: "upperRoman", text: "%1.", legal: false, start: 1 }] };
    const n = { type: "orderedList", content: [li("n1"), li("n2")] };
    const x = ol("x", upperRoman, li("m1"), li("m2"), li("m3"));
    const editor = editorWith(ol("s", decimal, { type: "listItem", content: [p("a1"), n] }), ol("t", upperLetter, { type: "listItem", content: [p("b1"), x] }));
    editor.select(editor.posOf("n2", 1), editor.posOf("m1", 1));
    editor.press("Backspace");
    expect(all(editor.getState().doc).filter((entry) => /\|m[23]$/.test(entry))).toEqual(["I.|m2", "II.|m3"]);
  });

  it("Backspace joins a line below a list that ends in a counter onto the last visible text, keeping the counter", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), counter), p("after"));
    editor.select(editor.posOf("after"));
    editor.press("Backspace");
    expect(all(editor.getState().doc)).toEqual(["1.|oneafter", "|"]);
  });

  it("Delete joins the next visible line past a counter that ends its list", () => {
    const editor = editorWith(ol("s", legal, at(0, "one"), counter), p(""), p("tail"));
    editor.select(editor.posOf("one", 3));
    editor.press("Delete");
    expect(all(editor.getState().doc)).toEqual(["1.|one", "|"]);
    const doc = editor.getState().doc;
    expect([doc.child(0).textContent, doc.child(1).textContent]).toEqual(["one", "tail"]);
  });

  it("Backspace at the first visible item of a list that opens with a counter takes the item out of the list", () => {
    const editor = editorWith(ol("s", legal, counter, at(0, "two"), at(0, "three")));
    editor.select(editor.posOf("two"));
    editor.press("Backspace");
    const doc = editor.getState().doc;
    expect(doc.content.content.some((node) => node.type.name === "paragraph" && node.textContent === "two")).toBe(true);
    // "two" no longer counts, as when Word takes its number away.
    expect(all(doc)).toEqual(["|", "2.|three"]);
  });

  it("Backspace in a counter's own unnumbered line, with nothing visible before, leaves the counter counting", () => {
    const own = { type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }, p("more")] };
    const editor = editorWith(ol("s", legal, own, at(0, "two")));
    editor.select(editor.posOf("more"));
    const before = editor.getState().doc;
    editor.press("Backspace");
    expect(editor.getState().doc.eq(before)).toBe(true);
    expect(all(editor.getState().doc)).toEqual(["|", "2.|two"]);
  });

  const table = (text: string): Json => ({ type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [p(text)] }] }] });
  const withTables = (...content: Json[]) => new KeyEditor({ extensions: [StarterKit.configure({ table: true })], content: { type: "doc", content } });
  const unchangedBy = (editor: KeyEditor, key: string) => {
    const before = editor.getState().doc;
    editor.press(key);
    return editor.getState().doc.eq(before);
  };

  it("never joins a line past a counter into a table cell", () => {
    const editor = withTables(table("cell"), ol("s", legal, counter), p("after"));
    editor.select(editor.posOf("after"));
    expect(unchangedBy(editor, "Backspace")).toBe(true);
  });

  it("never pulls a table cell's text out to a line before a counter", () => {
    const editor = withTables(ol("s", legal, at(0, "one"), counter), table("cell"));
    editor.select(editor.posOf("one", 3));
    expect(unchangedBy(editor, "Delete")).toBe(true);
  });

  it("never pulls a line from outside a table into a cell's list", () => {
    const cell = { type: "tableCell", content: [ol("s", legal, at(0, "one"), counter)] };
    const editor = withTables({ type: "table", content: [{ type: "tableRow", content: [cell] }] }, p("after"));
    editor.select(editor.posOf("one", 3));
    expect(unchangedBy(editor, "Delete")).toBe(true);
  });

  it("never joins a line into a block that cannot hold it, such as code that takes no bold", () => {
    const bold = { type: "paragraph", content: [{ type: "text", text: "after", marks: [{ type: "bold" }] }] };
    const editor = editorWith({ type: "codeBlock", content: [{ type: "text", text: "code" }] }, ol("s", legal, counter), bold);
    editor.select(editor.posOf("after"));
    expect(unchangedBy(editor, "Backspace")).toBe(true);
  });

  it("Backspace takes a numbered item that cannot join out of its list, as Word takes its number away", () => {
    const sub = { type: "orderedList", content: [li("sub")] };
    const editor = editorWith(ol("s", legal, at(0, "one"), counter), ol("t", roman, { type: "listItem", content: [p("b"), sub] }));
    editor.select(editor.posOf("b"));
    editor.press("Backspace");
    const doc = editor.getState().doc;
    expect(doc.child(1).type.name).toBe("paragraph");
    expect(doc.child(1).textContent).toBe("b");
    expect(all(doc).slice(0, 2)).toEqual(["1.|one", "|"]);
  });

  it("does not write a hidden first item as a code block in markdown, however long the list", () => {
    const items = [{ type: "listItem", content: [{ type: "paragraph", attrs: { hiddenMark: true } }, p("unmarked")] }, ...Array.from({ length: 11 }, (_, i) => li(`i${i}`))];
    const e = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [p("intro"), { type: "orderedList", content: items }] } });
    expect(e.getMarkdown()).not.toMatch(/^ {4}unmarked/m);
  });
});
