import { describe, it, expect } from "vitest";
import { doc, p, TestEditor } from "./helpers";
import { planReviewOfChangeSet } from "../index";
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
    const plan = planReviewOfChangeSet(changeSet, { accepted: [], rejected: [id] });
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
});
