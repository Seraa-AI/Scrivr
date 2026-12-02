import { describe, it, expect } from "vitest";
import { ServerEditor, StarterKit } from "@scrivr/core";
import { Fragment, Slice, type Transaction } from "@scrivr/core/pm";
import { doc, p, TestEditor } from "./helpers";
import { findChanges, planChangeReview, TrackChanges, TrackChangesStatus } from "../index";
import { setAction, TrackChangesAction } from "../actions";
import { trackChangesPluginKey } from "../engine/trackChangesPlugin";

/** Types `text` one key per transaction, as a keyboard does. */
const typeKeys = (editor: TestEditor, at: number, text: string) => {
  [...text].forEach((key, i) => editor.insertAt(at + i, key));
  return editor;
};

const creation = (editor: TestEditor) =>
  editor.pendingChanges.find(c => c.type === "node-change" && c.dataTracked.operation === "insert")!;
const textBy = (editor: TestEditor, authorID: string) =>
  editor.pendingChanges.filter(c => c.type === "text-change" && c.dataTracked.authorID === authorID);

/** Alice's suggested paragraph "new" before an existing "tail"; its text ends at 4. */
const aliceSuggestsParagraph = () => {
  const editor = new TestEditor(doc(p("tail")), "alice");
  editor.dispatch(editor.state.tr.insert(0, p("new")));
  return editor;
};

describe("typing inside a suggested block", () => {
  it("records a word typed in another author's suggested block as one change", () => {
    const editor = aliceSuggestsParagraph();
    const id = creation(editor).id;
    typeKeys(editor.setUserID("bob"), 4, " details");

    const bob = textBy(editor, "bob");
    expect(bob).toHaveLength(1);
    expect(bob[0]!.dataTracked.dependsOn).toEqual([id]);
    const changeSet = trackChangesPluginKey.getState(editor.state)!.changeSet;
    const plan = planChangeReview(changeSet, { accepted: [], rejected: [id] });
    expect(plan.status === "blocked" && plan.reason === "dependent-changes"
      ? plan.dependencies.flatMap(d => d.dependentIds)
      : []).toEqual([bob[0]!.id]);
  });

  it("records a word the creator types in their own suggested block as one change", () => {
    const editor = aliceSuggestsParagraph();
    const id = creation(editor).id;
    typeKeys(editor, 4, " details");

    const typed = textBy(editor, "alice");
    expect(typed).toHaveLength(1);
    expect(typed[0]!.dataTracked.creationId).toBe(id);
    expect(editor.state.doc.textBetween(typed[0]!.from, typed[0]!.to)).toBe("new details");
  });

  it("records a word the creator types after their block was closed as one change", () => {
    const editor = aliceSuggestsParagraph();
    const id = creation(editor).id;
    editor.setUserID("bob").insertAt(2, "x");
    typeKeys(editor.setUserID("alice"), 5, " details");

    const typed = textBy(editor, "alice").filter(c => c.dataTracked.dependsOn?.includes(id));
    expect(typed).toHaveLength(1);
    expect(editor.state.doc.textBetween(typed[0]!.from, typed[0]!.to)).toBe(" details");
  });

  it("guards against merging two authors' typing in the same block", () => {
    const editor = aliceSuggestsParagraph();
    typeKeys(editor.setUserID("bob"), 4, " ab");
    typeKeys(editor.setUserID("carol"), 7, "cd");

    const read = (authorID: string) =>
      textBy(editor, authorID).map(c => editor.state.doc.textBetween(c.from, c.to)).join("");
    expect(read("bob")).toBe(" ab");
    expect(read("carol")).toBe("cd");
  });

  it("keeps a cut a move when its deletion merges with the cutter's earlier one", () => {
    // The cut is remembered by its deletion's id, which merging renames.
    const editor = new ServerEditor({
      extensions: [StarterKit, TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled })],
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "tail" }] }] },
    });
    const apply = (change: (tr: Transaction) => Transaction) => editor.applyTransaction(change(editor.getState().tr));
    const { schema } = editor.getState();
    apply(tr => tr.insert(0, schema.nodes.paragraph!.create(null, schema.text("new words"))));
    apply(tr => setAction(tr, TrackChangesAction.setUserID, "bob"));
    apply(tr => tr.delete(9, 10));
    apply(tr => tr.delete(5, 9).setMeta("uiEvent", "cut"));
    const end = editor.getState().doc.content.size - 1;
    apply(tr => tr.replace(end, end, new Slice(Fragment.from(schema.text("word")), 0, 0)).setMeta("uiEvent", "paste"));

    expect(findChanges(editor.getState()).pending.filter(c => c.dataTracked.moveId)).toHaveLength(2);
  });

  it("keeps a formatted paste into the creator's own block part of the block", () => {
    const editor = aliceSuggestsParagraph();
    const id = creation(editor).id;
    const { schema } = editor.state;
    const bold = schema.marks.bold!.create();
    editor.dispatch(editor.state.tr
      .replaceWith(4, 4, [schema.text("x"), schema.text("y", [bold]), schema.text("z")])
      .setMeta("uiEvent", "paste"));

    const changeSet = trackChangesPluginKey.getState(editor.state)!.changeSet;
    expect(planChangeReview(changeSet, { accepted: [], rejected: [id] }).status).not.toBe("blocked");
    editor.rejectChanges([id]);
    expect(editor.text).toBe("tail");
  });

  it("keeps a formatted paste part of the block after the creator types next to it", () => {
    const editor = aliceSuggestsParagraph();
    const id = creation(editor).id;
    const { schema } = editor.state;
    const bold = schema.marks.bold!.create();
    editor.dispatch(editor.state.tr
      .replaceWith(4, 4, [schema.text("x"), schema.text("y", [bold]), schema.text("z")])
      .setMeta("uiEvent", "paste"));
    editor.insertAt(5, "q");

    const changeSet = trackChangesPluginKey.getState(editor.state)!.changeSet;
    expect(planChangeReview(changeSet, { accepted: [], rejected: [id] }).status).not.toBe("blocked");
    editor.rejectChanges([id]);
    expect(editor.text).toBe("tail");
  });

  it("keeps a cut a move when the cutter deletes next to it before pasting", () => {
    const editor = new ServerEditor({
      extensions: [StarterKit, TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled })],
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "tail" }] }] },
    });
    const apply = (change: (tr: Transaction) => Transaction) => editor.applyTransaction(change(editor.getState().tr));
    const { schema } = editor.getState();
    apply(tr => tr.insert(0, schema.nodes.paragraph!.create(null, schema.text("new words"))));
    apply(tr => setAction(tr, TrackChangesAction.setUserID, "bob"));
    apply(tr => tr.delete(5, 9).setMeta("uiEvent", "cut"));
    apply(tr => tr.delete(9, 10));
    const end = editor.getState().doc.content.size - 1;
    apply(tr => tr.replace(end, end, new Slice(Fragment.from(schema.text("word")), 0, 0)).setMeta("uiEvent", "paste"));

    expect(findChanges(editor.getState()).pending.filter(c => c.dataTracked.moveId)).toHaveLength(2);
  });

  it("records a word typed backwards, each key before the last, as one change", () => {
    const editor = aliceSuggestsParagraph();
    editor.setUserID("bob");
    for (const key of ["c", "b", "a"]) editor.insertAt(4, key);

    const bob = textBy(editor, "bob");
    expect(bob).toHaveLength(1);
    expect(editor.state.doc.textBetween(bob[0]!.from, bob[0]!.to)).toBe("abc");
  });

  it("keeps the piece a split change continues when its author types next to it", () => {
    const editor = typeKeys(aliceSuggestsParagraph().setUserID("bob"), 4, "hello");
    // Carol's key splits Bob's word: "llo" continues "he" by naming it.
    editor.setUserID("carol").insertAt(6, "C");
    typeKeys(editor.setUserID("bob"), 6, "ab");

    const ids = new Set(editor.pendingChanges.map(c => c.id));
    const continued = editor.pendingChanges.map(c => c.dataTracked.continuesId).filter(id => id !== undefined);
    expect(continued.length).toBeGreaterThan(0);
    expect(continued.filter(id => !ids.has(id))).toEqual([]);
  });
});
