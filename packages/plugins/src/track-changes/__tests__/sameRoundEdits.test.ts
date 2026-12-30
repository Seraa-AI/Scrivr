/**
 * One dispatch can end in a round of several transactions: the reader's edit,
 * then what plugins ordered before TrackChanges append to it. Each is recorded
 * where it landed, even when a later one in the round moved the text around
 * it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState, Fragment, Plugin, Slice, TextSelection, history, sinkListItem, undo } from "@scrivr/core/pm";
import type { Node as PmNode, Transaction } from "@scrivr/core/pm";
import { Extension, NORMALIZATION_META, ServerEditor, StarterKit } from "@scrivr/core";
import { doc, p } from "./helpers";
import { TrackChanges } from "../TrackChanges";
import { TrackChangesStatus } from "../types";
import { setAction, TrackChangesAction } from "../actions";
import { trackChangesPlugin, trackChangesPluginKey } from "../engine/trackChangesPlugin";

/**
 * A host plugin, ordered before TrackChanges, that answers the reader's next
 * edit with its own. `armed` holds it back while an editor loads.
 */
const hostAnswering = (edit: (tr: Transaction) => Transaction, host = { armed: true }) =>
  new Plugin({
    appendTransaction: (trs, _old, state) => {
      if (!host.armed || !trs.some((tr) => tr.docChanged)) return null;
      host.armed = false;
      return edit(state.tr);
    },
  });

const suggesting = (host: Plugin, content = doc(p("start"))) =>
  EditorState.create({ doc: content, plugins: [host, trackChangesPlugin({ userID: "alice", skipTrsWithMetas: [HOST_SKIP] })] });

/** The meta a host marks an edit with for tracking to skip. */
const HOST_SKIP = "hostSkip";

/** The paragraph's text as runs: `+` marks a tracked insertion, `-` a tracked deletion. */
const runs = (state: EditorState): string[] => {
  const out: string[] = [];
  state.doc.descendants((node: PmNode) => {
    if (!node.isText) return;
    const tag = node.marks.some((m) => m.type.name === "trackedInsert")
      ? "+"
      : node.marks.some((m) => m.type.name === "trackedDelete")
        ? "-"
        : "";
    out.push(`${node.text}${tag}`);
  });
  return out;
};

const pending = (state: EditorState) => {
  const tracking = trackChangesPluginKey.getState(state);
  if (!tracking) throw new Error("TrackChanges is not installed");
  return tracking.changeSet.pending;
};

const pendingOps = (state: EditorState) => pending(state).map((c) => c.dataTracked.operation).sort();

/** How many deletion marks each text node carries: one record strikes a letter once. */
const deletionMarks = (state: EditorState): number[] => {
  const out: number[] = [];
  state.doc.descendants((node: PmNode) => {
    if (node.isText) out.push(node.marks.filter((m) => m.type.name === "trackedDelete").length);
  });
  return out;
};

/** Every call to `Date.now` a millisecond later than the one before, as a slow machine would see it. */
const clockTicking = () => {
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => ++now);
};

type Decision = "accepted" | "rejected";

/** Each block's text once every pending change is accepted, or every one rejected. */
const blocksOnce = (decision: Decision, state: EditorState): string[] => {
  const ids = pending(state).map((c) => c.id);
  const statuses = decision === "accepted" ? { accepted: ids, rejected: [] } : { accepted: [], rejected: ids };
  return blockTexts(state.apply(setAction(state.tr, TrackChangesAction.setChangeStatuses, statuses)).doc);
};

const blockTexts = (d: PmNode): string[] => {
  const out: string[] = [];
  d.forEach((block) => out.push(block.textContent));
  return out;
};

const rejectedBlocks = (state: EditorState) => blocksOnce("rejected", state);
const acceptedBlocks = (state: EditorState) => blocksOnce("accepted", state);
const decided = (state: EditorState, decision: Decision) => blocksOnce(decision, state).join("");

describe("a round where a host edit lands in front of the reader's", () => {
  it("records the reader's typing where it was typed, and touches nothing else", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", 1)));

    const next = state.apply(state.tr.insertText("x", 3));

    expect(next.doc.textContent).toBe("Zstxart");
    expect(runs(next)).toEqual(["Z+", "st", "x+", "art"]);
    expect(pendingOps(next)).toEqual(["insert", "insert"]);
  });

  it("records the reader's deletion on the text they deleted", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", 1)));

    const next = state.apply(state.tr.delete(3, 4));

    expect(next.doc.textContent).toBe("Zstart");
    expect(runs(next)).toEqual(["Z+", "st", "a-", "rt"]);
    expect(pendingOps(next)).toEqual(["delete", "insert"]);
  });

  it("records the reader's typing where it was typed when the host's edit removes text in front", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(1, 2)));

    const next = state.apply(state.tr.insertText("x", 3));

    expect(next.doc.textContent).toBe("stxart");
    expect(runs(next)).toEqual(["s-", "t", "x+", "art"]);
    expect(pendingOps(next)).toEqual(["delete", "insert"]);
  });
});

describe("a round where a host edit lands at the edge of the reader's", () => {
  it("records both when the host inserts at the start of the reader's typing", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", 3)));

    const next = state.apply(state.tr.insertText("x", 3));

    // One author's insertions side by side read as one.
    expect(runs(next)).toEqual(["st", "Zx+", "art"]);
    expect(decided(next, "accepted")).toBe("stZxart");
    expect(decided(next, "rejected")).toBe("start");
  });

  // A guard: the reader's typing ends where the host's begins, so nothing of
  // it moves.
  it("guards against losing either when the host inserts at the end of the reader's typing", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", 4)));

    const next = state.apply(state.tr.insertText("x", 3));

    expect(runs(next)).toEqual(["st", "xZ+", "art"]);
    expect(decided(next, "accepted")).toBe("stxZart");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("keeps the reader's deleted text in front of what the host inserts where it was", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", 3)));

    const next = state.apply(state.tr.delete(3, 4));

    expect(runs(next)).toEqual(["st", "a-", "Z+", "rt"]);
    expect(decided(next, "accepted")).toBe("stZrt");
    expect(decided(next, "rejected")).toBe("start");
  });
});

describe("a round where a host edit lands inside or over the reader's", () => {
  it("keeps the host's insertion inside the reader's pasted text, written once", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", 4)));

    const next = state.apply(state.tr.insertText("xy", 3));

    expect(runs(next)).toEqual(["st", "xZy+", "art"]);
    expect(decided(next, "accepted")).toBe("stxZyart");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("drops a letter the host took out of the reader's pasted text, as never there", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(4, 5)));

    const next = state.apply(state.tr.insertText("xyz", 3));

    expect(runs(next)).toEqual(["st", "xz+", "art"]);
    expect(decided(next, "accepted")).toBe("stxzart");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("records nothing when the host takes out what the reader typed", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(3, 4)));

    const next = state.apply(state.tr.insertText("*", 3));

    expect(runs(next)).toEqual(["start"]);
    expect(pending(next)).toEqual([]);
  });

  it("strikes only what was there before when the host replaces a word the reader just typed into", () => {
    // Autocorrect: `sth`, with the `h` just typed, becomes `the`.
    const state = suggesting(hostAnswering((tr) => tr.insertText("the", 1, 4)));

    const next = state.apply(state.tr.insertText("h", 3));

    expect(runs(next)).toEqual(["the+", "st-", "art"]);
    expect(decided(next, "accepted")).toBe("theart");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("strikes the host's deletion around the reader's in the order the letters stood", () => {
    // The reader takes out the `a`; the host takes out the `t` and `r` either side of it.
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 4)));

    const next = state.apply(state.tr.delete(3, 4));

    expect(runs(next)).toEqual(["s", "tar-", "t"]);
    expect(decided(next, "accepted")).toBe("st");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("strikes a host deletion right before the reader's in the order the letters stood", () => {
    // The reader takes out the `a`; the host takes out the `t` right before it.
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 3)));

    const next = state.apply(state.tr.delete(3, 4));

    expect(runs(next)).toEqual(["s", "ta-", "rt"]);
    expect(decided(next, "accepted")).toBe("srt");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("strikes a host deletion over several places the reader deleted, letters in order", () => {
    // The reader takes out `e`, then `c`; the host takes out `b` to `f`, across both places.
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 5)), doc(p("abcdefg")));

    const next = state.apply(state.tr.delete(5, 6).delete(3, 4));

    expect(runs(next)).toEqual(["a", "bcdef-", "g"]);
    expect(decided(next, "accepted")).toBe("ag");
    expect(decided(next, "rejected")).toBe("abcdefg");
  });

  it("records nothing of the reader's typing a host deletion takes out in several places", () => {
    // The reader types `X` after `d`, then `Y` after `b`; the host takes out `b` to `e`, both included.
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 8)), doc(p("abcdefg")));

    const next = state.apply(state.tr.insertText("X", 5).insertText("Y", 3));

    expect(runs(next)).toEqual(["a", "bcde-", "fg"]);
    expect(decided(next, "accepted")).toBe("afg");
    expect(decided(next, "rejected")).toBe("abcdefg");
  });

  it("strikes text the host deletes between two of the reader's deletions where it stood", () => {
    // The reader takes out `e`, then `c`; the host takes out the `d` between them.
    const state = suggesting(hostAnswering((tr) => tr.delete(3, 4)), doc(p("abcdefg")));

    const next = state.apply(state.tr.delete(5, 6).delete(3, 4));

    expect(runs(next)).toEqual(["ab", "cde-", "fg"]);
    expect(decided(next, "rejected")).toBe("abcdefg");
  });

  it("strikes a host deletion between the reader's two in `start` in order", () => {
    // The reader takes out the last `t`, then the `a`; the host takes out the `r` between them.
    const state = suggesting(hostAnswering((tr) => tr.delete(3, 4)));

    const next = state.apply(state.tr.delete(5, 6).delete(3, 4));

    expect(runs(next)).toEqual(["st", "art-"]);
    expect(decided(next, "accepted")).toBe("st");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("keeps a paragraph the reader deleted when the host's deletion runs across its place", () => {
    // The reader takes out the `cd` paragraph; the host takes out `b` to `e`, across where it stood.
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 6)), doc(p("ab"), p("cd"), p("ef")));

    const next = state.apply(state.tr.delete(4, 8));

    expect(decided(next, "rejected")).toBe("abcdef");
    expect(rejectedBlocks(next)).toEqual(["ab", "cd", "ef"]);
    expect(decided(next, "accepted")).toBe("af");
  });

  describe("on a clock that moves between records", () => {
    afterEach(() => vi.restoreAllMocks());

    it("strikes each letter once when the host's deletion joins the reader's", () => {
      clockTicking();
      // The reader takes out the `a`; the host takes out the `r` right after it.
      const state = suggesting(hostAnswering((tr) => tr.delete(3, 4)));

      const next = state.apply(state.tr.delete(3, 4));

      expect(runs(next)).toEqual(["st", "ar-", "t"]);
      expect(deletionMarks(next)).toEqual([0, 1, 0]);
    });
  });
});

describe("a round where an edit tracking doesn't record comes first", () => {
  it("strikes a host deletion of text a collaborator wrote in the round, as text that was there", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(3, 4)));

    const next = state.apply(state.tr.insertText("XY", 3).setMeta("isRemote", true));

    expect(runs(next)).toEqual(["st", "X-", "Yart"]);
    expect(decided(next, "rejected")).toBe("stXYart");
  });

  it("strikes what a host replaces of text a collaborator wrote in the round", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Q", 3, 4)));

    const next = state.apply(state.tr.insertText("XY", 3).setMeta("isRemote", true));

    expect(runs(next)).toEqual(["st", "Q+", "X-", "Yart"]);
    expect(decided(next, "rejected")).toBe("stXYart");
  });

  it("strikes what a skipped host wrote inside the reader's typing when a later host deletes across both", () => {
    const state = EditorState.create({
      doc: doc(p("start")),
      plugins: [
        hostAnswering((tr) => tr.insertText("QQ", 4).setMeta(HOST_SKIP, true)),
        hostAnswering((tr) => tr.delete(3, 8)),
        trackChangesPlugin({ userID: "alice", skipTrsWithMetas: [HOST_SKIP] }),
      ],
    });

    const next = state.apply(state.tr.insertText("xyz", 3));

    // The reader's typing is gone with nothing to record; the skipped host's text was there, so it is struck.
    expect(runs(next)).toEqual(["st", "QQ-", "art"]);
    expect(decided(next, "rejected")).toBe("stQQart");
  });

  it("keeps a paragraph the reader deleted when a skipped host deletion runs across its place", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 6).setMeta(HOST_SKIP, true)), doc(p("ab"), p("cd"), p("ef")));

    const next = state.apply(state.tr.delete(4, 8));

    // The host's deletion is real; the reader's is still a suggestion.
    expect(rejectedBlocks(next)).toEqual(["af", "cd"]);
    expect(acceptedBlocks(next)).toEqual(["af"]);
  });
});

describe("a round where a host replaces what the reader just wrote", () => {
  it("records only the curled quote when the host curls the one the reader typed", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("\u201c", 3, 4)));

    const next = state.apply(state.tr.insertText('"', 3));

    expect(runs(next)).toEqual(["st", "\u201c+", "art"]);
    expect(decided(next, "rejected")).toBe("start");
  });

  it("keeps the letter the reader replaced when the host deletes what replaced it", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(3, 4)));

    const next = state.apply(state.tr.insertText("X", 3, 4));

    expect(runs(next)).toEqual(["st", "a-", "rt"]);
    expect(decided(next, "rejected")).toBe("start");
  });

  it("records the host's word in place of the reader's when the host corrects a replacement", () => {
    // Autocorrect: the reader replaces `ar` with `teh`, and the host makes it `the`.
    const state = suggesting(hostAnswering((tr) => tr.insertText("the", 3, 6)));

    const next = state.apply(state.tr.insertText("teh", 3, 5));

    expect(runs(next)).toEqual(["st", "the+", "ar-", "t"]);
    expect(decided(next, "accepted")).toBe("stthet");
    expect(decided(next, "rejected")).toBe("start");
  });

  it("records nothing of a letter the host replaced inside the reader's typing", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Y", 4, 5)));

    const next = state.apply(state.tr.insertText("xyz", 3));

    expect(runs(next)).toEqual(["st", "xYz+", "art"]);
    expect(decided(next, "rejected")).toBe("start");
  });
});

describe("a round where a host deletes around the reader's replacement", () => {
  it.each([
    ["the letter before it", 2, 3],
    ["the letter after it", 4, 5],
    ["across it", 2, 5],
  ])("keeps every letter when the host deletes %s", (_, from, to) => {
    // The reader replaces the `a` with `X`; the host deletes next to it, or across it.
    const state = suggesting(hostAnswering((tr) => tr.delete(from, to)));

    const next = state.apply(state.tr.insertText("X", 3, 4));

    expect(decided(next, "rejected")).toBe("start");
  });
});

describe("a round where a host replaces text around the reader's deletion", () => {
  it.each([
    ["the whole word", 1, 5, "Q"],
    ["across it", 2, 5, "sQ"],
    ["from where it was", 3, 5, "stQ"],
    ["up to where it was", 1, 3, "Qrt"],
  ])("keeps every letter when the host replaces %s", (_, from, to, accepted) => {
    // The reader takes out the `a`; the host replaces text that ran up to it, or across it.
    const state = suggesting(hostAnswering((tr) => tr.insertText("Q", from, to)));

    const next = state.apply(state.tr.delete(3, 4));

    expect(decided(next, "rejected")).toBe("start");
    expect(decided(next, "accepted")).toBe(accepted);
  });
});

describe("a round where a host replaces more than the reader's replacement, on both sides", () => {
  const undone = (state: EditorState, edit: (tr: Transaction) => Transaction) => {
    let current = state.apply(edit(state.tr));
    undo(current, (tr) => { current = current.apply(tr); });
    return current.doc.textContent;
  };
  const withHistory = (host: Plugin) =>
    EditorState.create({ doc: doc(p("start")), plugins: [history(), host, trackChangesPlugin({ userID: "alice" })] });

  it.each<[string, (tr: Transaction) => Transaction, (tr: Transaction) => Transaction, string]>([
    ["a letter, and a host the word around it", (tr) => tr.insertText("X", 3, 4), (tr) => tr.insertText("Q", 2, 5), "sQt"],
    ["two letters, and a host both and more", (tr) => tr.insertText("XY", 3, 5), (tr) => tr.insertText("Q", 1, 6), "Q"],
    ["a letter, and a host two and types again", (tr) => tr.insertText("X", 3, 4), (tr) => tr.insertText("Q", 2, 4).insertText("Z", 3), "sQZrt"],
  ])("writes each letter once when the reader replaces %s", (_, reader, host, accepted) => {
    const state = suggesting(hostAnswering(host));
    const round = state.apply(reader(state.tr));

    expect(decided(round, "accepted")).toBe(accepted);
    expect(decided(round, "rejected")).toBe("start");
    expect(undone(withHistory(hostAnswering(host)), reader)).toBe("start");
  });
});

describe("a round where a host types where the reader deleted, then deletes in front of it", () => {
  it.each<[string, (tr: Transaction) => Transaction, (tr: Transaction) => Transaction, string]>([
    ["one letter", (tr) => tr.delete(3, 4), (tr) => tr.insertText("Z", 3).delete(2, 3), "sZrt"],
    ["two letters", (tr) => tr.delete(3, 5), (tr) => tr.insertText("Z", 3).delete(2, 3), "sZt"],
    ["one letter, the host typing twice", (tr) => tr.delete(3, 4), (tr) => tr.insertText("Z", 3).insertText("W", 4).delete(2, 3), "sZWrt"],
  ])("strikes both in the order the letters stood, the reader deleting %s", (_, reader, host, accepted) => {
    const state = suggesting(hostAnswering(host));

    const next = state.apply(reader(state.tr));

    expect(decided(next, "rejected")).toBe("start");
    expect(decided(next, "accepted")).toBe(accepted);
  });

  it("does so when two hosts make the edits, a transaction each", () => {
    const hosts = [hostAnswering((tr) => tr.insertText("Z", 3)), hostAnswering((tr) => tr.delete(2, 3))];
    const state = EditorState.create({ doc: doc(p("start")), plugins: [...hosts, trackChangesPlugin({ userID: "alice" })] });

    const next = state.apply(state.tr.delete(3, 4));

    expect(decided(next, "rejected")).toBe("start");
    expect(decided(next, "accepted")).toBe("sZrt");
  });
});

describe("a round where a host edits across paragraphs the reader's edit touched", () => {
  type Edit = (tr: Transaction) => Transaction;
  const para = (text: string) => (tr: Transaction, at: number) => tr.insert(at, p(text));
  it.each<[string, Edit, Edit]>([
    ["types at a paragraph's end, and a host replaces from inside it into the next", (tr) => tr.insertText("XY", 3), (tr) => tr.insertText("Q", 4, 8)],
    ["replaces a letter, and a host replaces from inside it into the next paragraph", (tr) => tr.insertText("XY", 2, 3), (tr) => tr.insertText("Q", 3, 7)],
    ["adds a paragraph, and a host deletes it with text on both sides", (tr) => para("XY")(tr, 4), (tr) => tr.delete(2, 10)],
    ["presses Enter, and a host deletes that break and the next", (tr) => tr.split(3), (tr) => tr.delete(3, 7)],
    ["presses Enter, and a host types over the break", (tr) => tr.split(5), (tr) => tr.insertText("Q", 5, 7)],
  ])("reads as each made in turn when the reader %s", (_, reader, host) => {
    const state = suggesting(hostAnswering(host), doc(p("ab"), p("cd")));

    const next = state.apply(reader(state.tr));

    expect(rejectedBlocks(next)).toEqual(["ab", "cd"]);
    expect(acceptedBlocks(next)).toEqual(blockTexts(host(EditorState.create({ doc: reader(state.tr).doc }).tr).doc));
  });

  it("takes out each of the paragraphs the reader added when a host deletes across them all", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(2, 16)), doc(p("ab"), p("cd"), p("ef")));

    const next = state.apply(para("Y")(para("X")(state.tr, 4), 11));

    expect(rejectedBlocks(next)).toEqual(["ab", "cd", "ef"]);
    expect(acceptedBlocks(next)).toEqual(["af"]);
  });

  it("still takes the reader's new paragraph back on Reject when a host joins it to the next", () => {
    const state = suggesting(hostAnswering((tr) => tr.delete(3, 5)), doc(p("ab"), p("cd")));

    const next = state.apply(para("XY")(state.tr, 0));

    expect(rejectedBlocks(next)).toEqual(["ab", "cd"]);
  });
});

it("puts the reader's deleted text after what a host writes over its place, when a second host writes over that", () => {
  const hosts = [hostAnswering((tr) => tr.insertText("Q", 1, 3)), hostAnswering((tr) => tr.insertText("Z", 1, 3))];
  const state = EditorState.create({ doc: doc(p("start")), plugins: [...hosts, trackChangesPlugin({ userID: "alice" })] });

  const next = state.apply(state.tr.delete(2, 4));

  expect(decided(next, "rejected")).toBe("start");
  expect(decided(next, "accepted")).toBe("Z");
});

it.each<[string, (tr: Transaction) => Transaction, [number, number, string], [number, number]]>([
  ["types", (tr) => tr.insertText("XY", 2), [3, 7, ""], [3, 4]],
  ["deletes", (tr) => tr.delete(2, 5), [1, 2, "Q"], [2, 3]],
])("keeps every letter when the reader %s and two hosts then take out text around it, one after the other", (_, reader, [from, to, text], second) => {
  const hosts = [hostAnswering((tr) => (text ? tr.insertText(text, from, to) : tr.delete(from, to))), hostAnswering((tr) => tr.delete(...second))];
  const state = EditorState.create({ doc: doc(p("smart")), plugins: [...hosts, trackChangesPlugin({ userID: "alice" })] });

  const next = state.apply(reader(state.tr));

  expect(decided(next, "rejected")).toBe("smart");
});

describe("text an untracked edit writes inside what the reader wrote in the same dispatch", () => {
  const { schema } = doc(p("")).type;
  const bobs = schema.marks["trackedInsert"]!.create({ dataTracked: { id: "bobs", authorID: "bob", operation: "insert", status: "pending", createdAt: 1, updatedAt: 1, statusUpdateAt: 0, reviewedByID: null } });
  const untracked = (edit: (tr: Transaction) => Transaction) => suggesting(hostAnswering((tr) => edit(tr).setMeta(HOST_SKIP, true)));

  it("is no suggestion of the reader's, so Reject all keeps it", () => {
    const state = untracked((tr) => tr.insertText("Q", 3));

    const next = state.apply(state.tr.insertText("XY", 2));

    expect(runs(next)).toEqual(["s", "X+", "Q", "Y+", "tart"]);
    expect(decided(next, "rejected")).toBe("sQtart");
    expect(decided(next, "accepted")).toBe("sXQYtart");
  });

  it("stays its author's suggestion when it is one", () => {
    const state = untracked((tr) => tr.insert(3, schema.text("Q", [bobs])));

    const next = state.apply(state.tr.insertText("XY", 2));

    const authors = pending(next).map((c) => c.dataTracked.authorID);
    expect(new Set(authors)).toEqual(new Set(["alice", "bob"]));
    const q = pending(next).filter((c) => c.dataTracked.authorID === "bob");
    expect(q.map((c) => next.doc.textBetween(c.from, c.to))).toEqual(["Q"]);
  });

  it("is still the reader's when it is written over theirs, as a curled quote is", () => {
    const state = untracked((tr) => tr.insertText("Q", 3, 4));

    const next = state.apply(state.tr.insertText("XY", 2));

    expect(decided(next, "rejected")).toBe("start");
  });

  it("is still the reader's when a repair wrote it, such as a missing table cell", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Q", 3).setMeta(NORMALIZATION_META, true)));

    const next = state.apply(state.tr.insertText("XY", 2));

    expect(decided(next, "rejected")).toBe("start");
  });

  it("leaves both halves the reader's when it breaks their paragraph in two", () => {
    const state = untracked((tr) => tr.split(2));

    const next = state.apply(state.tr.insert(0, p("XY")));

    expect(acceptedBlocks(next)).toEqual(["X", "Y", "start"]);
    expect(rejectedBlocks(next)).toEqual(["start"]);
  });

  it("stays another author's paragraph when it is one", () => {
    const attrs = bobs.attrs["dataTracked"];
    const theirs = schema.nodes["paragraph"]!.create({ dataTracked: [attrs] }, schema.text("Q", [bobs]));
    const state = untracked((tr) => tr.insert(3, theirs));

    const next = state.apply(state.tr.insert(0, [p("X"), p("Y")]));

    expect(next.doc.child(1).attrs["dataTracked"]).toEqual([attrs]);
    expect(new Set(pending(next).map((c) => c.dataTracked.authorID))).toEqual(new Set(["alice", "bob"]));
  });

  it("keeps the break it makes between the reader's letters", () => {
    const pasted = Slice.maxOpen(Fragment.from([p("Q"), p("W")]));
    const state = untracked((tr) => tr.replace(3, 3, pasted));

    const next = state.apply(state.tr.insertText("XY", 2));

    expect(acceptedBlocks(next)).toEqual(["sXQ", "WYtart"]);
    expect(rejectedBlocks(next)).toEqual(["sQ", "Wtart"]);
  });

  it("still has a tracked change to its styling recorded", () => {
    const hosts = [
      hostAnswering((tr) => tr.insert(0, p("Q")).setMeta(HOST_SKIP, true)),
      hostAnswering((tr) => tr.setNodeAttribute(0, "align", "center")),
    ];
    const state = EditorState.create({ doc: doc(p("start")), plugins: [...hosts, trackChangesPlugin({ userID: "alice", skipTrsWithMetas: [HOST_SKIP] })] });

    const next = state.apply(state.tr.insertText("x", 3));

    expect(pendingOps(next)).toEqual(["insert", "set_attrs"]);
  });

  const bobsParagraph = (text: string) => schema.nodes["paragraph"]!.create({ dataTracked: [bobs.attrs["dataTracked"]] }, schema.text(text, [bobs]));

  it("leaves the paragraph around it to the author who added that", () => {
    const host = hostAnswering((tr) => tr.insertText("Q", 3).setMeta(HOST_SKIP, true));
    const state = suggesting(host, doc(bobsParagraph("ab")));

    const next = state.apply(state.tr.insertText("XY", 2));

    expect(next.doc.child(0).attrs["dataTracked"]).toEqual([expect.objectContaining({ id: "bobs", authorID: "bob" })]);
    expect(runs(next).join("")).toContain("Q");
  });

  it.each([
    ["text", 3, schema.text("Q", [bobs])],
    ["a paragraph", 0, bobsParagraph("Q")],
  ])("is left alone when it is %s the reader wrote nothing around", (_, at, node) => {
    const state = suggesting(new Plugin({}));

    const { transactions } = state.applyTransaction(state.tr.insert(at, node).setMeta("isRemote", true));

    expect(transactions.filter((tr) => tr.docChanged)).toHaveLength(1);
  });

  it("keeps a paragraph written between two the reader added", () => {
    const state = untracked((tr) => tr.insert(3, p("Q")));

    const next = state.apply(state.tr.insert(0, [p("X"), p("Y")]));

    expect(rejectedBlocks(next)).toEqual(["Q", "start"]);
    expect(acceptedBlocks(next)).toEqual(["X", "Q", "Y", "start"]);
  });
});

it("keeps a host's replacement away from the reader's edit one replacement", () => {
  const state = suggesting(hostAnswering((tr) => tr.insertText("Q", 6, 8)));

  const next = state.apply(state.tr.insertText("XY", 2));

  const replaced = pending(next).filter((c) => c.dataTracked.groupId !== undefined);
  expect(replaced.map((c) => c.dataTracked.operation).sort()).toEqual(["delete", "insert"]);
  expect(new Set(replaced.map((c) => c.dataTracked.groupId)).size).toBe(1);
});

it("cuts every step of a host's transaction at the round's text, not only the first it can", () => {
  const state = suggesting(hostAnswering((tr) => tr.insertText("Q", 2, 6).insertText("Z", 1, 4)));

  const next = state.apply(state.tr.insertText("XY", 2, 3));

  expect(decided(next, "rejected")).toBe("start");
  expect(decided(next, "accepted")).toBe("Z");
});

describe("any one edit by the reader and any one by a host, within one paragraph", () => {
  /** Every insertion, deletion and replacement of `d`'s one paragraph. */
  const everyEdit = (d: PmNode, text: string) => {
    const end = d.content.size - 1;
    const edits: { name: string; run: (tr: Transaction) => Transaction }[] = [];
    for (let from = 1; from <= end; from++) {
      edits.push({ name: `insert at ${from}`, run: (tr) => tr.insertText(text, from) });
      for (let to = from + 1; to <= end; to++) {
        edits.push({ name: `delete ${from}-${to}`, run: (tr) => tr.delete(from, to) });
        edits.push({ name: `replace ${from}-${to}`, run: (tr) => tr.insertText(text, from, to) });
      }
    }
    return edits;
  };

  const before = doc(p("abcd"));

  it.each(everyEdit(before, "XY"))("is rejected to the text before both, and accepted to the text after both: $name", (reader) => {
    const afterReader = reader.run(EditorState.create({ doc: before }).tr).doc;
    const wrong = everyEdit(afterReader, "Q").filter((host) => {
      const state = suggesting(hostAnswering(host.run), before);
      const next = state.apply(reader.run(state.tr));
      const after = host.run(EditorState.create({ doc: afterReader }).tr).doc.textContent;
      return decided(next, "rejected") !== "abcd" || decided(next, "accepted") !== after;
    });

    expect(wrong.map(({ name }) => name)).toEqual([]);
  });
});

describe("a round in an editor with StarterKit", () => {
  /** A StarterKit editor whose host plugin answers the reader's next edit with `edit`. */
  function editorWith(edit: (tr: Transaction) => Transaction, blocks: string[]) {
    const host = { armed: false };
    const editor = new ServerEditor({
      extensions: [
        StarterKit,
        Extension.create({ name: "host", addProseMirrorPlugins: () => [hostAnswering(edit, host)] }),
        TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled, canAcceptReject: true }),
      ],
      content: { type: "doc", content: blocks.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) },
    });
    host.armed = true;
    return editor;
  }
  /** Without the empty paragraph StarterKit keeps at the document's end. */
  const blocksOf = (editor: ServerEditor, decision: Decision) => blocksOnce(decision, editor.getState()).filter(Boolean);

  it("records the reader's typing where it was typed, behind a host's insertion", () => {
    const editor = editorWith((tr) => tr.insertText("Z", 1), ["start"]);

    editor.applyTransaction(editor.getState().tr.insertText("x", 3));

    expect(editor.getState().doc.textContent).toBe("Zstxart");
    expect(blocksOf(editor, "rejected")).toEqual(["start"]);
  });

  it("strikes a host deletion across the reader's in the order the letters stood", () => {
    const editor = editorWith((tr) => tr.delete(2, 4), ["start"]);

    editor.applyTransaction(editor.getState().tr.delete(3, 4));

    expect(blocksOf(editor, "rejected")).toEqual(["start"]);
    expect(blocksOf(editor, "accepted")).toEqual(["st"]);
  });

  it("keeps a paragraph the reader deleted when the host's deletion runs across its place", () => {
    const editor = editorWith((tr) => tr.delete(2, 6), ["ab", "cd", "ef"]);

    editor.applyTransaction(editor.getState().tr.delete(4, 8));

    expect(blocksOf(editor, "rejected")).toEqual(["ab", "cd", "ef"]);
    expect(blocksOf(editor, "accepted")).toEqual(["af"]);
  });

  it("records Enter in the reader's paragraph when the host adds one in front", () => {
    const editor = editorWith((tr) => tr.insert(0, tr.doc.type.schema.nodes["paragraph"]!.create(null, tr.doc.type.schema.text("H"))), ["one", "start"]);

    editor.applyTransaction(editor.getState().tr.split(8));

    expect(blocksOf(editor, "rejected")).toEqual(["one", "start"]);
    expect(blocksOf(editor, "accepted")).toEqual(["H", "one", "st", "art"]);
  });

  it("records Backspace joining the reader's paragraphs when the host adds one in front", () => {
    const editor = editorWith((tr) => tr.insert(0, tr.doc.type.schema.nodes["paragraph"]!.create(null, tr.doc.type.schema.text("H"))), ["one", "start"]);

    editor.applyTransaction(editor.getState().tr.join(5));

    expect(blocksOf(editor, "rejected")).toEqual(["one", "start"]);
    expect(blocksOf(editor, "accepted")).toEqual(["H", "onestart"]);
  });

  it("records only the curled quote when the host curls the one the reader typed", () => {
    const editor = editorWith((tr) => tr.insertText("\u201c", 3, 4), ["start"]);

    editor.applyTransaction(editor.getState().tr.insertText('"', 3));

    expect(blocksOf(editor, "accepted")).toEqual(["st\u201cart"]);
    expect(blocksOf(editor, "rejected")).toEqual(["start"]);
  });
});

describe("a round where a host edit lands in front of a split or a join", () => {
  it("records Enter in the reader's paragraph when the host types in the one before", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("ZZZ", 1)), doc(p("one"), p("start")));

    const next = state.apply(state.tr.split(8));

    expect(rejectedBlocks(next)).toEqual(["one", "start"]);
  });

  it("records Enter in the reader's paragraph when the host adds one in front", () => {
    const state = suggesting(hostAnswering((tr) => tr.insert(0, p("H"))), doc(p("one"), p("start")));

    const next = state.apply(state.tr.split(8));

    expect(rejectedBlocks(next)).toEqual(["one", "start"]);
    expect(acceptedBlocks(next)).toEqual(["H", "one", "st", "art"]);
  });

  it("records Backspace joining the reader's paragraphs when the host adds one in front", () => {
    const state = suggesting(hostAnswering((tr) => tr.insert(0, p("H"))), doc(p("one"), p("start")));

    const next = state.apply(state.tr.join(5));

    expect(pendingOps(next)).toContain("node_join");
    expect(acceptedBlocks(next)).toEqual(["H", "onestart"]);
    expect(rejectedBlocks(next)).toEqual(["one", "start"]);
  });
});

describe("a round where a host edit lands in front of a list move", () => {
  it("records the move on the item the reader moved", () => {
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const item = (text: string) => ({ type: "listItem", content: [paragraph(text)] });
    const host = { armed: false };
    const editor = new ServerEditor({
      extensions: [
        StarterKit,
        Extension.create({ name: "host", addProseMirrorPlugins: () => [hostAnswering((tr) => tr.insertText("Z", 1), host)] }),
        TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled }),
      ],
      content: { type: "doc", content: [paragraph("start"), { type: "bulletList", content: [item("one"), item("two")] }] },
    });
    let inTwo = 0;
    editor.getState().doc.descendants((node, pos) => {
      if (node.isText && node.text === "two") inTwo = pos + 1;
    });
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, inTwo)));
    const state = editor.getState();
    host.armed = true;

    const listItem = state.schema.nodes["listItem"];
    if (!listItem) throw new Error("StarterKit has no listItem");

    const sank = sinkListItem(listItem)(state, (tr) => editor.applyTransaction(tr));

    const recorded: string[] = [];
    editor.getState().doc.descendants((node) => {
      const records: unknown = node.attrs.dataTracked;
      if (!node.isText && Array.isArray(records) && records.length) recorded.push(`${node.type.name}:${node.textContent}`);
    });
    expect(sank).toBe(true);
    expect(editor.getState().doc.textContent).toBe("Zstartonetwo");
    expect(recorded).toEqual(["paragraph:two"]);
  });
});

describe("a round where a host edit lands behind the reader's", () => {
  // A guard: positions in front of an edit don't move, so this is recorded
  // right without mapping through the rest of the round.
  it("guards against recording either edit anywhere but where it landed", () => {
    const state = suggesting(hostAnswering((tr) => tr.insertText("Z", tr.doc.content.size - 1)));

    const next = state.apply(state.tr.insertText("x", 3));

    expect(next.doc.textContent).toBe("stxartZ");
    expect(runs(next)).toEqual(["st", "x+", "art", "Z+"]);
  });
});
