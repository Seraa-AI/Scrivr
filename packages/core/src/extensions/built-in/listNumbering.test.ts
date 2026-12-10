import { describe, expect, it } from "vitest";
import type { Node } from "prosemirror-model";
import { buildStarterKitContext } from "../../test-utils";
import { ExtensionManager } from "../ExtensionManager";
import { StarterKit } from "../StarterKit";
import { Table } from "./Table";
import { resolveListNumbering, type ListLevelNumbering, type ListNumbering } from "./listNumbering";

const { schema } = buildStarterKitContext();

const paragraph = (text: string, attrs: Record<string, unknown> | null = null) =>
  schema.node("paragraph", attrs, text ? [schema.text(text)] : []);
const item = (text: string, levelOffset = 0, ...nested: Node[]) =>
  schema.node("listItem", { levelOffset }, [paragraph(text), ...nested]);
const hiddenItem = (levelOffset = 0) =>
  schema.node("listItem", { levelOffset }, [paragraph("", { hiddenMark: true })]);
const ordered = (attrs: Record<string, unknown> | null, ...items: Node[]) => schema.node("orderedList", attrs, items);
const bullets = (...items: Node[]) => schema.node("bulletList", null, items);
const doc = (...blocks: Node[]) => schema.node("doc", null, blocks);

/**
 * Each numbered item as Word's PDF shows it: its marker, a space and its
 * text, or the text alone when no marker is drawn.
 */
function labels(root: Node): string[] {
  const resolved = resolveListNumbering(root);
  const out: string[] = [];
  root.descendants((node, pos, parent) => {
    if (parent?.type.name !== "orderedList") return true;
    const marker = resolved.get(pos)?.marker ?? "?";
    out.push(marker ? `${marker} ${node.firstChild?.textContent ?? ""}` : (node.firstChild?.textContent ?? ""));
    return true;
  });
  return out;
}

const level = (format: ListLevelNumbering["format"], text: string, extra: Partial<ListLevelNumbering> = {}): ListLevelNumbering =>
  ({ format, text, legal: false, start: 1, ...extra });

/** Word's legal outline: `1.`, `1.1.`, `1.1.1.` */
function legal(depth: number, extra: Record<number, Partial<ListLevelNumbering>> = {}): ListNumbering {
  const levels = Array.from({ length: depth }, (_, k) =>
    level("decimal", Array.from({ length: k + 1 }, (_, i) => `%${i + 1}.`).join(""), extra[k]));
  return { levels };
}

/** A run of items at Word levels (`ilvl`) in one sequence, named as the probe names them. */
const run = (tag: string, ilvls: number[]) => ilvls.map((ilvl, i) => item(`${tag}-${i}-L${ilvl}`, ilvl));
const sequenceOf = (sequence: string, numbering: ListNumbering, extra: Record<string, unknown> = {}) =>
  ({ sequence, numbering, numberingLevel: 0, ...extra });

// Expected labels are Word for Mac 16's own rendering of the probe documents
// (docx/src/import/numberingProbes), read back from its PDF.
describe("numbering counts as Word counts", () => {
  it("counts one sequence across lists: two lists on one abstractNum are one count (P1)", () => {
    const one = legal(1);
    const d = doc(
      ordered(sequenceOf("s", one), item("P1-a"), item("P1-b")),
      paragraph("between"),
      ordered(sequenceOf("s", one), item("P1-c"), item("P1-d")),
      ordered(sequenceOf("s", one), item("P1-e")),
    );
    expect(labels(d)).toEqual(["1. P1-a", "2. P1-b", "3. P1-c", "4. P1-d", "5. P1-e"]);
  });

  it("resets the shared count where a list restarts it, then all continue together (S)", () => {
    const one = legal(1);
    const d = doc(
      ordered(sequenceOf("s", one), item("S-a"), item("S-b")),
      ordered(sequenceOf("s", one, { restartAt: [1] }), item("S-c"), item("S-d")),
      ordered(sequenceOf("s", one), item("S-e"), item("S-f")),
      ordered(sequenceOf("s", one), item("S-g")),
    );
    expect(labels(d)).toEqual(["1. S-a", "2. S-b", "1. S-c", "2. S-d", "3. S-e", "4. S-f", "5. S-g"]);
  });

  const outline = [0, 1, 2, 2, 1, 2, 0, 2, 0, 1, 2];

  it("restarts a level only after a level shallower than the one it names (P2a, lvlRestart 1)", () => {
    const d = doc(ordered(sequenceOf("s", legal(3, { 2: { restart: 1 } })), ...run("P2a", outline)));
    expect(labels(d)).toEqual([
      "1. P2a-0-L0", "1.1. P2a-1-L1", "1.1.1. P2a-2-L2", "1.1.2. P2a-3-L2", "1.2. P2a-4-L1",
      "1.2.3. P2a-5-L2", "2. P2a-6-L0", "2.1.1. P2a-7-L2", "3. P2a-8-L0", "3.1. P2a-9-L1", "3.1.1. P2a-10-L2",
    ]);
  });

  it("never restarts a level whose restart is 0 (P2c)", () => {
    const d = doc(ordered(sequenceOf("s", legal(3, { 2: { restart: 0 } })), ...run("P2c", outline)));
    expect(labels(d)).toEqual([
      "1. P2c-0-L0", "1.1. P2c-1-L1", "1.1.1. P2c-2-L2", "1.1.2. P2c-3-L2", "1.2. P2c-4-L1",
      "1.2.3. P2c-5-L2", "2. P2c-6-L0", "2.1.4. P2c-7-L2", "3. P2c-8-L0", "3.1. P2c-9-L1", "3.1.5. P2c-10-L2",
    ]);
  });

  it("draws no number at a level whose restart names itself or a deeper level (P2b, Q25–27)", () => {
    const d = doc(
      ordered(sequenceOf("b", legal(3, { 2: { restart: 2 } })), ...run("P2b", outline)),
      paragraph("between"),
      ordered(sequenceOf("q25", legal(4, { 1: { restart: 1 } })), ...run("Q25", [0, 1, 1, 0, 1])),
      paragraph("between"),
      ordered(sequenceOf("q26", legal(4, { 2: { restart: 3 } })), ...run("Q26", [0, 1, 2, 2, 1, 2, 0, 2])),
    );
    expect(labels(d)).toEqual([
      "1. P2b-0-L0", "1.1. P2b-1-L1", "P2b-2-L2", "P2b-3-L2", "1.2. P2b-4-L1",
      "P2b-5-L2", "2. P2b-6-L0", "P2b-7-L2", "3. P2b-8-L0", "3.1. P2b-9-L1", "P2b-10-L2",
      "1. Q25-0-L0", "Q25-1-L1", "Q25-2-L1", "2. Q25-3-L0", "Q25-4-L1",
      "1. Q26-0-L0", "1.1. Q26-1-L1", "Q26-2-L2", "Q26-3-L2", "1.2. Q26-4-L1", "Q26-5-L2", "2. Q26-6-L0", "Q26-7-L2",
    ]);
  });

  it("restarts a level after any level shallower than the one it names (Q24, lvlRestart 2)", () => {
    const d = doc(ordered(sequenceOf("s", legal(4, { 3: { restart: 2 } })), ...run("Q24", [0, 1, 3, 3, 2, 3, 0, 3, 1, 3])));
    expect(labels(d)).toEqual([
      "1. Q24-0-L0", "1.1. Q24-1-L1", "1.1.1.1. Q24-2-L3", "1.1.1.2. Q24-3-L3", "1.1.2. Q24-4-L2",
      "1.1.2.3. Q24-5-L3", "2. Q24-6-L0", "2.1.1.1. Q24-7-L3", "2.2. Q24-8-L1", "2.2.1.1. Q24-9-L3",
    ]);
  });

  it("starts a level at its start, which may be 0 (P3)", () => {
    const d = doc(ordered(sequenceOf("s", { levels: [level("decimal", "%1.", { start: 0 })] }), item("P3-a"), item("P3-b")));
    expect(labels(d)).toEqual(["0. P3-a", "1. P3-b"]);
  });

  it("shows a level not yet counted at its start, and counts it there (P4)", () => {
    const numbering = legal(3, { 0: { start: 5 }, 1: { start: 3 } });
    const d = doc(ordered(sequenceOf("s", numbering), ...[1, 1, 2, 0, 1].map((ilvl, i) => item(`P4-${"abcde"[i]}`, ilvl))));
    expect(labels(d)).toEqual(["5.3. P4-a", "5.4. P4-b", "5.4.1. P4-c", "6. P4-d", "6.3. P4-e"]);
  });

  it("counts an empty item whose mark is hidden and draws nothing for it; the next item draws its own label (P5)", () => {
    const d = doc(ordered(sequenceOf("s", legal(3)), item("P5-head"), hiddenItem(), item("P5-a", 1), item("P5-b", 1)));
    expect(labels(d)).toEqual(["1. P5-head", "", "2.1. P5-a", "2.2. P5-b"]);
    const hidden = [...resolveListNumbering(d).values()].filter((resolved) => resolved.hidden);
    expect(hidden).toHaveLength(1);
  });

  it("hides the counter's own paragraph only: the items nested in it draw", () => {
    const counter = schema.node("listItem", null, [paragraph("", { hiddenMark: true }), ordered(null, item("P5-a"), item("P5-b"))]);
    const d = doc(ordered(sequenceOf("s", legal(3)), item("P5-head"), counter));
    expect(labels(d)).toEqual(["1. P5-head", "", "2.1. P5-a", "2.2. P5-b"]);
  });

  it("draws an item that holds text, its mark hidden or not: the model never hides content", () => {
    const withText = schema.node("listItem", null, [paragraph("kept", { hiddenMark: true })]);
    const d = doc(ordered(sequenceOf("s", legal(1)), item("a"), withText));
    expect(labels(d)).toEqual(["1. a", "2. kept"]);
  });
});

describe("a level's look", () => {
  it("formats each number in its own level's format, or all in decimal when the level is legal", () => {
    const numbering: ListNumbering = {
      levels: [
        level("upperRoman", "Article %1"),
        level("lowerLetter", "(%2)"),
        level("decimal", "%1.%2.%3", { legal: true }),
      ],
    };
    const d = doc(ordered(sequenceOf("s", numbering), item("a", 0), item("b", 1), item("c", 1), item("d", 2)));
    expect(labels(d)).toEqual(["Article I a", "(a) b", "(b) c", "1.2.1 d"]);
  });

  it("pads decimalZero to two digits and writes upper letters and numerals", () => {
    const numbering: ListNumbering = {
      levels: [level("decimalZero", "%1"), level("upperLetter", "%2)"), level("lowerRoman", "%3")],
    };
    const items = [item("a"), ...Array.from({ length: 10 }, (_, i) => item(`n${i}`))];
    const d = doc(ordered(sequenceOf("s", numbering), ...items, item("x", 1), item("y", 2)));
    expect(labels(d).slice(-3)).toEqual(["11 n9", "A) x", "i y"]);
    expect(labels(d)[0]).toBe("01 a");
  });

  it("uses the level's own indent, or the built-in one where the definition has none", () => {
    const numbering: ListNumbering = {
      levels: [level("decimal", "%1.", { indent: { left: 30, hanging: 20 } }), level("decimal", "%1.%2.")],
    };
    const d = doc(ordered(sequenceOf("s", numbering), item("a"), item("b", 1)));
    const [a, b] = [...resolveListNumbering(d).values()];
    expect(a?.indent).toEqual({ left: 30, hanging: 20 });
    expect(b?.indent).toEqual({ left: 96, hanging: 24 });
  });

  it("follows the first list of a sequence where copies of the definition differ", () => {
    const d = doc(
      ordered(sequenceOf("s", { levels: [level("upperRoman", "%1.")] }), item("a")),
      ordered(sequenceOf("s", { levels: [level("decimal", "%1)")] }), item("b")),
    );
    expect(labels(d)).toEqual(["I. a", "II. b"]);
  });
});

describe("which sequence a list counts in", () => {
  it("counts a list with no sequence of its own nested in a sequenced item one level deeper in that sequence", () => {
    const d = doc(ordered(
      sequenceOf("s", legal(3)),
      item("one", 0, ordered(null, item("one-a"), item("one-b"))),
      item("two", 0, ordered(null, item("two-a"))),
    ));
    expect(labels(d)).toEqual(["1. one", "1.1. one-a", "1.2. one-b", "2. two", "2.1. two-a"]);
  });

  it("counts an independent sequence nested inside an item apart from the one around it", () => {
    const roman: ListNumbering = { levels: [level("lowerRoman", "%1.")] };
    const d = doc(ordered(
      sequenceOf("outer", legal(3), { numberingLevel: 2 }),
      item("2.2.3", 0, ordered(sequenceOf("inner", roman), item("first"), item("second"))),
      item("2.2.4"),
    ));
    expect(labels(d)).toEqual(["1.1.1. 2.2.3", "i. first", "ii. second", "1.1.2. 2.2.4"]);
  });

  it("numbers a list from its sequence level: a list that starts at level 2 draws 1.1.1", () => {
    const d = doc(ordered(sequenceOf("s", legal(3), { numberingLevel: 2 }), item("a"), item("b")));
    expect(labels(d)).toEqual(["1.1.1. a", "1.1.2. b"]);
  });

  it("draws a sequence with no definition in the built-in look of its levels", () => {
    const d = doc(ordered({ sequence: "s", numbering: null }, item("a"), item("b", 1)));
    expect(labels(d)).toEqual(["1. a", "a. b"]);
  });

  it("draws no number at a level its numbering does not define, as Word does, and counts on (U)", () => {
    const d = doc(ordered(sequenceOf("s", legal(1)), item("U-0-L0"), item("U-1-L1", 1), item("U-3-L2", 2), item("U-4-L0")));
    expect(labels(d)).toEqual(["1. U-0-L0", "U-1-L1", "U-3-L2", "2. U-4-L0"]);
  });

  it("reads a level that is not one as a level the numbering does not define", () => {
    const d = doc(ordered({ sequence: "s", numbering: { levels: [{ format: "klingon" }] } }, item("a")));
    expect(labels(d)).toEqual(["a"]);
  });

  it("draws the built-in look for a numbering that is not one at all", () => {
    const d = doc(ordered({ sequence: "s", numbering: "1." }, item("a"), item("b", 1)));
    expect(labels(d)).toEqual(["1. a", "a. b"]);
  });
});

describe("lists without a sequence draw as they always have", () => {
  it("numbers each level in the built-in formats by depth", () => {
    const third = ordered(null, item("i"), item("ii"));
    const second = ordered(null, item("a", 0, third), item("b"));
    const d = doc(ordered(null, item("one", 0, second), item("two")));
    expect(labels(d)).toEqual(["1. one", "a. a", "i. i", "ii. ii", "b. b", "2. two"]);
  });

  it("starts at the list's order, and each list counts on its own", () => {
    const d = doc(ordered({ order: 4 }, item("x"), item("y")), paragraph("p"), ordered(null, item("z")));
    expect(labels(d)).toEqual(["4. x", "5. y", "1. z"]);
  });

  it("counts a Tabbed item one level deeper, and restarts deeper levels after a shallower item", () => {
    const d = doc(ordered({ order: 3 }, item("deeper", 1), item("top"), item("in", 1), item("in2", 1), item("top2"), item("in3", 1)));
    expect(labels(d)).toEqual(["a. deeper", "3. top", "a. in", "b. in2", "4. top2", "a. in3"]);
  });

  it("starts each list nested in an item afresh, even beside another in the same item", () => {
    const d = doc(ordered(null, item("one", 0, ordered(null, item("a")), ordered({ order: 5 }, item("e")))));
    expect(labels(d)).toEqual(["1. one", "a. a", "e. e"]);
  });

  it("numbers an ordered list nested in a bullet item by its depth", () => {
    const d = doc(bullets(item("dot", 0, ordered(null, item("a"), item("b")))));
    expect(labels(d)).toEqual(["a. a", "b. b"]);
  });

  it("indents an item by its depth, a quarter inch hung", () => {
    const d = doc(ordered(null, item("one", 0, ordered(null, item("a")))));
    expect([...resolveListNumbering(d).values()].map((resolved) => resolved.indent)).toEqual([
      { left: 48, hanging: 24 },
      { left: 96, hanging: 24 },
    ]);
  });
});

describe("where a list's nesting starts over", () => {
  const withTables = new ExtensionManager([StarterKit, Table]).schema;
  const cellList = (...nodes: Node[]) => withTables.node("table", null, [
    withTables.node("tableRow", null, [withTables.node("tableCell", null, nodes)]),
  ]);
  const p = (text: string) => withTables.node("paragraph", null, [withTables.text(text)]);
  const li = (text: string, ...nested: Node[]) => withTables.node("listItem", null, [p(text), ...nested]);

  it("starts a list in a table cell at the top level, as layout lays the cell out, whatever item holds the table", () => {
    const inCell = withTables.node("orderedList", null, [li("in the cell")]);
    const doc = withTables.node("doc", null, [
      withTables.node("orderedList", { sequence: "s", numbering: legal(2), numberingLevel: 0 }, [li("outer", cellList(inCell))]),
    ]);
    const markers = [...resolveListNumbering(doc).values()].map((item) => item.marker);
    expect(markers).toEqual(["1.", "1."]);
  });
});

describe("the numbering of one document", () => {
  it("is worked out once, however often it is asked", () => {
    const d = doc(ordered(sequenceOf("s", legal(1)), item("a")));
    expect(resolveListNumbering(d)).toBe(resolveListNumbering(d));
  });
});
