/**
 * One dispatch can end in a round of several transactions: the reader's edit,
 * then what plugins ordered before TrackChanges append to it. Each is recorded
 * where it landed, even when a later one in the round moved the text around
 * it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState, Plugin, TextSelection, sinkListItem } from "@scrivr/core/pm";
import type { Node as PmNode, Transaction } from "@scrivr/core/pm";
import { Extension, ServerEditor, StarterKit } from "@scrivr/core";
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

/** Each block's text once every pending change is rejected. */
const rejectedBlocks = (state: EditorState): string[] => {
  const ids = pending(state).map((c) => c.id);
  const after = state.apply(setAction(state.tr, TrackChangesAction.setChangeStatuses, { accepted: [], rejected: ids })).doc;
  const out: string[] = [];
  after.forEach((block) => out.push(block.textContent));
  return out;
};

/** Each block's text once every pending change is accepted. */
const acceptedBlocks = (state: EditorState): string[] => {
  const ids = pending(state).map((c) => c.id);
  const after = state.apply(setAction(state.tr, TrackChangesAction.setChangeStatuses, { accepted: ids, rejected: [] })).doc;
  const out: string[] = [];
  after.forEach((block) => out.push(block.textContent));
  return out;
};

/** The text once every pending change is accepted, or every one rejected. */
const decided = (state: EditorState, decision: "accepted" | "rejected") => {
  const ids = pending(state).map((c) => c.id);
  const statuses = decision === "accepted" ? { accepted: ids, rejected: [] } : { accepted: [], rejected: ids };
  return state.apply(setAction(state.tr, TrackChangesAction.setChangeStatuses, statuses)).doc.textContent;
};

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
  const blocksOf = (editor: ServerEditor, decision: "accepted" | "rejected") => {
    const state = editor.getState();
    const ids = pending(state).map((c) => c.id);
    const statuses = decision === "accepted" ? { accepted: ids, rejected: [] } : { accepted: [], rejected: ids };
    const out: string[] = [];
    state.apply(setAction(state.tr, TrackChangesAction.setChangeStatuses, statuses)).doc.forEach((block) => out.push(block.textContent));
    return out.filter(Boolean);
  };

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
