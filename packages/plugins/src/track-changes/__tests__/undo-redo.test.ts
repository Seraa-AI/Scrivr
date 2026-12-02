import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { doc, p, h, schema, TestEditor } from "./helpers";
import { CHANGE_OPERATION } from "../types";

// ── Undo / redo in suggestion mode ────────────────────────────────────────────
//
// Core invariant: a single Ctrl+Z should fully revert the user's intent —
// both the tracked mark AND the underlying content change — atomically.
// The track-changes plugin returns its tracking transaction from
// appendTransaction in the same tick, so ProseMirror's history groups them
// into one entry.

describe("undo/redo — text deletion", () => {
  let editor: TestEditor;

  beforeEach(() => {
    editor = new TestEditor(doc(p("hello")));
  });

  it("deleting a character marks it as trackedDelete (not removed from doc)", () => {
    editor.deleteRange(5, 6); // delete "o"

    expect(editor.text).toBe("hello"); // "o" still present in doc (tracked)
    expect(editor.pendingChanges).toHaveLength(1);
    expect(editor.pendingChanges[0]!.dataTracked.operation).toBe(CHANGE_OPERATION.delete);
  });

  it("undo after delete fully reverts: no tracked marks, doc unchanged", () => {
    editor.deleteRange(5, 6);
    editor.undo();

    expect(editor.text).toBe("hello");
    expect(editor.pendingChanges).toHaveLength(0);
  });

  it("redo after undo re-applies the tracked deletion", () => {
    editor.deleteRange(5, 6);
    editor.undo();
    editor.redo();

    expect(editor.text).toBe("hello");
    expect(editor.pendingChanges).toHaveLength(1);
    expect(editor.pendingChanges[0]!.dataTracked.operation).toBe(CHANGE_OPERATION.delete);
  });

  it("multiple undos work independently for separate deletions", () => {
    // Use non-adjacent chars ("h" at 1 and "o" at 5) so they stay as separate
    // marks — adjacent same-author deletions are correctly merged into one.
    editor = new TestEditor(doc(p("hello")));
    editor.deleteRange(5, 6); // delete "o" → first trackedDelete
    editor.deleteRange(2, 3); // delete "e" (non-adjacent) → second trackedDelete

    expect(editor.pendingChanges).toHaveLength(2);

    editor.undo(); // undo second deletion ("e")
    expect(editor.pendingChanges).toHaveLength(1);

    editor.undo(); // undo first deletion ("o")
    expect(editor.pendingChanges).toHaveLength(0);
  });
});

describe("undo/redo — text insertion", () => {
  let editor: TestEditor;

  beforeEach(() => {
    editor = new TestEditor(doc(p("hello")));
  });

  it("inserting text marks it as trackedInsert", () => {
    editor.insertAt(6, " world"); // after "hello" inside paragraph

    expect(editor.text).toBe("hello world");
    expect(editor.pendingChanges).toHaveLength(1);
    expect(editor.pendingChanges[0]!.dataTracked.operation).toBe(CHANGE_OPERATION.insert);
  });

  it("undo after insert fully reverts: no tracked marks, original text restored", () => {
    editor.insertAt(6, " world");
    editor.undo();

    expect(editor.text).toBe("hello");
    expect(editor.pendingChanges).toHaveLength(0);
  });

  it("redo after undo re-applies the tracked insertion", () => {
    editor.insertAt(6, " world");
    editor.undo();
    editor.redo();

    expect(editor.text).toBe("hello world");
    expect(editor.pendingChanges).toHaveLength(1);
    expect(editor.pendingChanges[0]!.dataTracked.operation).toBe(CHANGE_OPERATION.insert);
  });
});

describe("undo/redo — a word typed one key at a time", () => {
  afterEach(() => vi.useRealTimers());

  /**
   * Types `word` at `at`, one transaction per key, `apart` ms between keys. The
   * system clock moves with each key: history takes the previous key's time from
   * the transaction tracking appends to it, which is stamped from the clock.
   */
  const typeKeys = (editor: TestEditor, at: number, word: string, apart: number) => {
    let time = Date.now();
    [...word].forEach((key, i) => {
      vi.setSystemTime((time += apart));
      editor.dispatch(editor.state.tr.insertText(key, at + i));
    });
  };

  it("undoes keys typed within the group delay as one step, as Word and Google Docs do", () => {
    const editor = new TestEditor(doc(p("Hello")));
    typeKeys(editor, 6, " world", 10);
    expect(editor.pendingChanges).toHaveLength(1);

    editor.undo();

    expect(editor.text).toBe("Hello");
    expect(editor.pendingChanges).toHaveLength(0);
  });

  it("undoes a word typed inside another author's proposed paragraph as one step", () => {
    const editor = new TestEditor(doc(p("Hello")), "alice");
    // Alice's paragraph is already in the document, as loaded, not in this user's undo history.
    editor.dispatch(editor.state.tr.insert(7, p("Her clause")).setMeta("addToHistory", false));
    editor.setUserID("user1");
    const alicesChange = editor.pendingChanges.map(change => change.id);
    typeKeys(editor, 11, " big", 10);
    expect(editor.text).toBe("HelloHer big clause");

    editor.undo();

    expect(editor.text).toBe("HelloHer clause");
    expect(editor.pendingChanges.map(change => change.id)).toEqual(alicesChange);
  });

  it("undoes a key typed soon after a paste without undoing the paste", () => {
    const empty = schema.nodes.paragraph!.create();
    const editor = new TestEditor(doc(p("one"), empty, p("two")));
    const blocks = () => {
      const found: string[] = [];
      editor.state.doc.forEach(block => found.push(block.textContent));
      return found;
    };
    // A copied paragraph pasted on an empty line replaces that line, as PasteTransformer does.
    const emptyLineAt = editor.state.doc.child(0).nodeSize;
    editor.dispatch(editor.state.tr.replaceWith(emptyLineAt, emptyLineAt + empty.nodeSize, p("one")).setMeta("uiEvent", "paste"));
    const startOfTwo = emptyLineAt + editor.state.doc.child(1).nodeSize + 1;
    // The key goes into the next paragraph: not next to the paste, so the two are separate undo steps.
    vi.setSystemTime(Date.now() + 10);
    editor.dispatch(editor.state.tr.insertText("x", startOfTwo));
    expect(blocks()).toEqual(["one", "one", "xtwo"]);

    editor.undo();

    expect(blocks()).toEqual(["one", "one", "two"]);
  });

  it("undoes a word retyped over the author's own suggested word as one step", () => {
    const editor = new TestEditor(doc(p("Hello")));
    typeKeys(editor, 6, "abc", 10);
    // Typing over a selection replaces it; the first key does, the rest follow it.
    vi.setSystemTime(Date.now() + 10);
    editor.dispatch(editor.state.tr.insertText("t", 6, 9));
    typeKeys(editor, 7, "he", 10);
    expect(editor.text).toBe("Hellothe");

    editor.undo();

    expect(editor.text).toBe("Hello");
  });

  it("undoes keys typed further apart than the group delay one at a time", () => {
    const editor = new TestEditor(doc(p("Hello")));
    typeKeys(editor, 6, " world", 600);

    editor.undo();

    expect(editor.text).toBe("Hello worl");
  });
});

describe("undo/redo — sequence of mixed edits", () => {
  it("undo/redo through insert then delete", () => {
    const editor = new TestEditor(doc(p("hello")));

    editor.insertAt(6, "!"); // "hello!"
    editor.deleteRange(2, 3); // delete "e" → trackedDelete

    expect(editor.pendingChanges).toHaveLength(2);

    editor.undo(); // undo the delete
    expect(editor.pendingChanges).toHaveLength(1);
    expect(editor.pendingChanges[0]!.dataTracked.operation).toBe(CHANGE_OPERATION.insert);

    editor.undo(); // undo the insert
    expect(editor.text).toBe("hello");
    expect(editor.pendingChanges).toHaveLength(0);
  });

  it("redo restores edits in order after full undo", () => {
    const editor = new TestEditor(doc(p("hello")));

    editor.insertAt(6, "!");
    editor.undo();
    editor.redo();

    expect(editor.text).toBe("hello!");
    expect(editor.pendingChanges).toHaveLength(1);
  });
});

describe("undo/redo — node attribute change (paragraph → heading)", () => {
  it("undo after heading change reverts to paragraph", () => {
    const editor = new TestEditor(doc(p("hello")));

    // Change paragraph to heading by dispatching a setNodeMarkup transaction
    const { schema } = editor.state;
    const tr = editor.state.tr.setNodeMarkup(0, schema.nodes.heading, { level: 2 });
    editor.dispatch(tr);

    expect(editor.pendingChanges).toHaveLength(1);
    expect(editor.pendingChanges[0]!.type).toBe("node-attr-change");

    editor.undo();

    expect(editor.pendingChanges).toHaveLength(0);
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
  });
});
