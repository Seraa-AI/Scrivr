/**
 * A field decides who signs what, so adding, removing or changing one in
 * suggesting mode is a change a reviewer decides, as text is.
 */
import { describe, expect, it } from "vitest";
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { TextSelection, type Node as PmNode } from "@scrivr/core/pm";
import { TrackChanges } from "../TrackChanges";
import { TrackChangesStatus } from "../types";
import { trackChangesPluginKey } from "../engine/trackChangesPlugin";

const signature = {
  type: "field",
  attrs: { nodeId: "sig", kind: "signature", fill: "signer", role: "Client", required: true },
};

function createEditor(content: unknown[] = [{ type: "text", text: "Sign here: " }]) {
  return new ServerEditor({
    extensions: [
      StarterKit,
      Field,
      TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled, canAcceptReject: true }),
    ],
    content: { type: "doc", content: [{ type: "paragraph", attrs: { nodeId: "p" }, content }] },
  });
}

const pending = (editor: ServerEditor) => trackChangesPluginKey.getState(editor.getState())!.changeSet.pending;

function fields(editor: ServerEditor): PmNode[] {
  const found: PmNode[] = [];
  editor.getState().doc.descendants((node) => {
    if (node.type.name === "field") found.push(node);
  });
  return found;
}

function fieldPos(editor: ServerEditor): number {
  let at = -1;
  editor.getState().doc.descendants((node, pos) => {
    if (node.type.name === "field") at = pos;
  });
  return at;
}

const decide = (editor: ServerEditor, status: "accepted" | "rejected") =>
  editor.commands.setChangeStatuses(status, pending(editor).map((change) => change.id));

describe("a field added in suggesting mode", () => {
  const insert = () => {
    const editor = createEditor();
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, 12)));
    editor.commands.insertField({ kind: "signature", fill: "signer", role: "Client", required: true });
    return editor;
  };

  it("is a pending insertion of the field, by its author", () => {
    const editor = insert();
    const [change] = pending(editor);
    expect(pending(editor)).toHaveLength(1);
    expect(change).toMatchObject({ type: "node-change", dataTracked: { operation: "insert", authorID: "alice" } });
    expect(change!.type === "node-change" && change!.node.type.name).toBe("field");
  });

  it("is taken out when rejected", () => {
    const editor = insert();
    expect(decide(editor, "rejected")).toBe(true);
    expect(fields(editor)).toEqual([]);
    expect(editor.getState().doc.textContent).toBe("Sign here: ");
  });

  it("stays, with nothing pending, when accepted", () => {
    const editor = insert();
    expect(decide(editor, "accepted")).toBe(true);
    expect(fields(editor)).toHaveLength(1);
    expect(pending(editor)).toEqual([]);
  });
});

describe("a field removed in suggesting mode", () => {
  const remove = () => {
    const editor = createEditor([{ type: "text", text: "Sign here: " }, signature]);
    const at = fieldPos(editor);
    editor.applyTransaction(editor.getState().tr.delete(at, at + 1));
    return editor;
  };

  it("stays in the document as a pending deletion", () => {
    const editor = remove();
    expect(fields(editor)).toHaveLength(1);
    expect(pending(editor)).toHaveLength(1);
    expect(pending(editor)[0]).toMatchObject({ type: "node-change", dataTracked: { operation: "delete", authorID: "alice" } });
  });

  it("comes back when rejected", () => {
    const editor = remove();
    expect(decide(editor, "rejected")).toBe(true);
    expect(fields(editor).map((field) => field.attrs["nodeId"])).toEqual(["sig"]);
    expect(pending(editor)).toEqual([]);
  });

  it("is gone when accepted", () => {
    const editor = remove();
    expect(decide(editor, "accepted")).toBe(true);
    expect(fields(editor)).toEqual([]);
  });
});

describe("a field's settings changed in suggesting mode", () => {
  const reassign = () => {
    const editor = createEditor([{ type: "text", text: "Sign here: " }, signature]);
    const at = fieldPos(editor);
    const field = editor.getState().doc.nodeAt(at)!;
    editor.applyTransaction(editor.getState().tr.setNodeMarkup(at, undefined, { ...field.attrs, role: "Witness", required: false }));
    return editor;
  };

  it("is a pending attribute change naming what it was", () => {
    const editor = reassign();
    expect(pending(editor)).toHaveLength(1);
    const [change] = pending(editor);
    expect(change).toMatchObject({ type: "node-attr-change", dataTracked: { operation: "set_attrs" } });
    expect(change!.type === "node-attr-change" && change!.oldAttrs).toMatchObject({ role: "Client", required: true });
    expect(change!.type === "node-attr-change" && change!.newAttrs).toMatchObject({ role: "Witness", required: false });
  });

  it("puts the old settings back when rejected", () => {
    const editor = reassign();
    expect(decide(editor, "rejected")).toBe(true);
    expect(fields(editor)[0]!.attrs).toMatchObject({ role: "Client", required: true });
    expect(pending(editor)).toEqual([]);
  });

  it("keeps the new settings when accepted", () => {
    const editor = reassign();
    expect(decide(editor, "accepted")).toBe(true);
    expect(fields(editor)[0]!.attrs).toMatchObject({ role: "Witness", required: false });
    expect(pending(editor)).toEqual([]);
  });

  it("tracks a dropdown's choices", () => {
    const choices = [{ id: "a", label: "Yes" }, { id: "b", label: "No" }];
    const editor = createEditor([{ type: "field", attrs: { nodeId: "pick", kind: "dropdown", fill: "signer", role: "Client", options: choices } }]);
    const at = fieldPos(editor);
    const field = editor.getState().doc.nodeAt(at)!;
    editor.applyTransaction(editor.getState().tr.setNodeMarkup(at, undefined, { ...field.attrs, options: [...choices, { id: "c", label: "Maybe" }] }));
    expect(pending(editor)).toHaveLength(1);
    expect(decide(editor, "rejected")).toBe(true);
    expect(fields(editor)[0]!.attrs["options"]).toEqual(choices);
  });
});

describe("a block field added in suggesting mode", () => {
  it("is taken off its content when rejected", () => {
    const editor = createEditor([{ type: "text", text: "Terms" }]);
    editor.commands.insertFieldBlock({ kind: "text", prompt: "Terms" });
    expect(editor.getState().doc.firstChild!.type.name).toBe("fieldBlock");
    expect(pending(editor).length).toBeGreaterThan(0);
    expect(decide(editor, "rejected")).toBe(true);
    expect(editor.getState().doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.getState().doc.textContent).toBe("Terms");
  });
});
