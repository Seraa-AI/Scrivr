import { describe, it, expect } from "vitest";
import { doc, p, TestEditor } from "./helpers";
import { CHANGE_OPERATION } from "../types";
import { planReviewOfChangeSet } from "../index";
import { trackChangesPluginKey } from "../index";

/**
 * A node is either proposed for deletion or it is not. Deleting content that is
 * already a pending deletion proposes nothing new, so it must not stack a second
 * record — two identical records are each other's dependency, which leaves the
 * reviewer with twin cards that can never be resolved.
 */

const deletions = (editor: TestEditor) =>
  editor.pendingChanges.filter(
    c => c.type === "node-change" && c.dataTracked.operation === CHANGE_OPERATION.delete,
  );

const deleteFirstParagraph = (editor: TestEditor) => editor.deleteRange(0, 5);

const twice = (second?: string) => {
  const editor = new TestEditor(doc(p("one"), p("two")));
  deleteFirstParagraph(editor);
  if (second) editor.setUserID(second);
  deleteFirstParagraph(editor);
  return editor;
};

describe("deleting already-deleted content", () => {
  it("keeps one deletion record, not two", () => {
    expect(deletions(twice())).toHaveLength(1);
  });

  it("still keeps one when a second author deletes it", () => {
    expect(deletions(twice("bob"))).toHaveLength(1);
  });

  it("leaves the same change set as deleting it once", () => {
    const once = new TestEditor(doc(p("one"), p("two")));
    deleteFirstParagraph(once);

    const shape = (editor: TestEditor) =>
      editor.pendingChanges
        .map(c => `${c.type} ${c.dataTracked.operation} ${c.from}-${c.to}`)
        .sort();

    expect(shape(twice())).toEqual(shape(once));
  });

  it("leaves the same change set when a second author deletes it", () => {
    const once = new TestEditor(doc(p("one"), p("two")));
    deleteFirstParagraph(once);

    const shape = (editor: TestEditor) =>
      editor.pendingChanges
        .map(c => `${c.type} ${c.dataTracked.operation} ${c.dataTracked.authorID} ${c.from}-${c.to}`)
        .sort();

    expect(shape(twice("bob"))).toEqual(shape(once));
  });

  it("leaves the deletion acceptable as one decision", () => {
    const editor = twice();
    const plan = planReviewOfChangeSet(trackChangesPluginKey.getState(editor.state)!.changeSet, {
      accepted: editor.pendingChanges.map(c => c.id),
      rejected: [],
    });
    expect(plan.status).toBe("ready");

    editor.acceptChanges(editor.pendingChanges.map(c => c.id));
    expect(editor.text).toBe("two");
    expect(editor.pendingChanges).toEqual([]);
  });

  it("leaves the deletion rejectable", () => {
    const editor = twice();
    editor.rejectChanges(editor.pendingChanges.map(c => c.id));

    expect(editor.text).toBe("onetwo");
    expect(editor.pendingChanges).toEqual([]);
  });
});

describe("deleting text between two struck runs that are different records", () => {
  /** Each letter, with the ids of the deletion records striking it. */
  const strikes = (editor: TestEditor) => {
    const out: string[] = [];
    editor.state.doc.descendants(node => {
      if (!node.isText) return;
      const ids = node.marks.flatMap(m => {
        const record: unknown = m.attrs.dataTracked;
        return m.type.name === "trackedDelete" && typeof record === "object" && record !== null && "id" in record ? [String(record.id)] : [];
      });
      for (const letter of node.text ?? "") out.push(`${letter}:${ids.join(",")}`);
    });
    return out;
  };

  it("strikes each letter once, as one record, when it joins struck runs on both sides", () => {
    const editor = new TestEditor(doc(p("abcyd")));
    editor.deleteRange(1, 4);
    editor.deleteRange(5, 6);

    editor.deleteRange(4, 5);

    const struck = strikes(editor);
    const id = struck[0]!.split(":")[1]!;
    expect(id).not.toContain(",");
    expect(struck).toEqual(["a", "b", "c", "y", "d"].map(letter => `${letter}:${id}`));
  });
});
