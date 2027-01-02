/**
 * A field decides who signs what, so adding, removing or changing one in
 * suggesting mode is a change a reviewer decides, as text is.
 */
import { describe, expect, it } from "vitest";
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { TextSelection, type Node as PmNode } from "@scrivr/core/pm";
import { TrackChanges } from "../TrackChanges";
import { TrackChangesStatus, type TrackedChange } from "../types";
import { findChanges } from "../findChanges";
import { changeActs } from "../reviewPlan";
import { applyRichDiffAsSuggestion } from "../lib/applyRichDiffAsSuggestion";

const LABEL = "Sign here: ";
const signature = {
  type: "field",
  attrs: { nodeId: "sig", kind: "signature", fill: "signer", role: "Client", required: true },
};

function createEditor(content: unknown[] = [{ type: "text", text: LABEL }]) {
  return new ServerEditor({
    extensions: [
      StarterKit,
      Field,
      TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled, canAcceptReject: true }),
    ],
    content: { type: "doc", content: [{ type: "paragraph", attrs: { nodeId: "p" }, content }] },
  });
}

const pending = (editor: ServerEditor) => findChanges(editor.getState()).pending;

/** The one field in the document, and where it is. */
function onlyField(editor: ServerEditor): { node: PmNode; pos: number } | null {
  const found: Array<{ node: PmNode; pos: number }> = [];
  editor.getState().doc.descendants((node, pos) => {
    if (node.type.name === "field") found.push({ node, pos });
  });
  return found.length === 1 ? found[0]! : null;
}

function fieldRangeText(editor: ServerEditor): string {
  let text = "";
  editor.getState().doc.descendants((node) => {
    if (node.isText && node.marks.some((mark) => mark.type.name === "fieldRange")) text += node.text;
  });
  return text;
}

const nodeName = (change: TrackedChange | undefined) =>
  change?.type === "node-change" || change?.type === "node-attr-change" ? change.node.type.name : null;

const decide = (editor: ServerEditor, status: "accepted" | "rejected") =>
  editor.commands.setChangeStatuses(status, pending(editor).map((change) => change.id));

describe("a field added in suggesting mode", () => {
  const insert = () => {
    const editor = createEditor();
    const afterLabel = 1 + LABEL.length;
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, afterLabel)));
    editor.commands.insertField({ kind: "signature", fill: "signer", role: "Client", required: true });
    return editor;
  };

  it("is a pending insertion of the field, by its author", () => {
    const editor = insert();
    expect(pending(editor)).toHaveLength(1);
    expect(pending(editor)[0]).toMatchObject({ type: "node-change", dataTracked: { operation: "insert", authorID: "alice" } });
    expect(nodeName(pending(editor)[0])).toBe("field");
  });

  it("is taken out when rejected", () => {
    const editor = insert();
    expect(decide(editor, "rejected")).toBe(true);
    expect(onlyField(editor)).toBeNull();
    expect(editor.getState().doc.textContent).toBe(LABEL);
  });

  it("stays, with nothing pending, when accepted", () => {
    const editor = insert();
    expect(decide(editor, "accepted")).toBe(true);
    expect(onlyField(editor)).not.toBeNull();
    expect(pending(editor)).toEqual([]);
  });
});

describe("a field removed in suggesting mode", () => {
  const remove = () => {
    const editor = createEditor([{ type: "text", text: LABEL }, signature]);
    const { pos } = onlyField(editor)!;
    editor.applyTransaction(editor.getState().tr.delete(pos, pos + 1));
    return editor;
  };

  it("stays in the document as a pending deletion", () => {
    const editor = remove();
    expect(onlyField(editor)).not.toBeNull();
    expect(pending(editor)).toHaveLength(1);
    expect(pending(editor)[0]).toMatchObject({ type: "node-change", dataTracked: { operation: "delete", authorID: "alice" } });
  });

  it("comes back when rejected", () => {
    const editor = remove();
    expect(decide(editor, "rejected")).toBe(true);
    expect(onlyField(editor)?.node.attrs["nodeId"]).toBe("sig");
    expect(pending(editor)).toEqual([]);
  });

  it("is gone when accepted", () => {
    const editor = remove();
    expect(decide(editor, "accepted")).toBe(true);
    expect(onlyField(editor)).toBeNull();
  });
});

describe("a field's settings changed in suggesting mode", () => {
  const change = (content: unknown[], attrs: Record<string, unknown>) => {
    const editor = createEditor(content);
    const { node, pos } = onlyField(editor)!;
    editor.applyTransaction(editor.getState().tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
    return editor;
  };
  const reassign = () => change([{ type: "text", text: LABEL }, signature], { role: "Witness", required: false });

  it("is a pending attribute change naming what it was", () => {
    const editor = reassign();
    expect(pending(editor)).toHaveLength(1);
    expect(pending(editor)[0]).toMatchObject({
      type: "node-attr-change",
      dataTracked: { operation: "set_attrs" },
      oldAttrs: { role: "Client", required: true },
      newAttrs: { role: "Witness", required: false },
    });
    expect(nodeName(pending(editor)[0])).toBe("field");
  });

  it("puts the old settings back when rejected", () => {
    const editor = reassign();
    expect(decide(editor, "rejected")).toBe(true);
    expect(onlyField(editor)?.node.attrs).toMatchObject({ role: "Client", required: true });
    expect(pending(editor)).toEqual([]);
  });

  it("keeps the new settings when accepted", () => {
    const editor = reassign();
    expect(decide(editor, "accepted")).toBe(true);
    expect(onlyField(editor)?.node.attrs).toMatchObject({ role: "Witness", required: false });
    expect(pending(editor)).toEqual([]);
  });

  it("tracks a dropdown's choices", () => {
    const choices = [{ id: "a", label: "Yes" }, { id: "b", label: "No" }];
    const dropdown = { type: "field", attrs: { nodeId: "pick", kind: "dropdown", fill: "signer", role: "Client", options: choices } };
    const editor = change([dropdown], { options: [...choices, { id: "c", label: "Maybe" }] });
    expect(pending(editor)).toHaveLength(1);
    expect(decide(editor, "rejected")).toBe(true);
    expect(onlyField(editor)?.node.attrs["options"]).toEqual(choices);
  });
});

describe("a block field added in suggesting mode", () => {
  it("unwraps back to the paragraph when rejected", () => {
    const editor = createEditor([{ type: "text", text: "Terms" }]);
    editor.commands.insertFieldBlock({ kind: "text", prompt: "Terms" });
    expect(editor.getState().doc.firstChild!.type.name).toBe("fieldBlock");
    expect(pending(editor).length).toBeGreaterThan(0);
    expect(decide(editor, "rejected")).toBe(true);
    expect(editor.getState().doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.getState().doc.textContent).toBe("Terms");
  });
});

describe("an author's field an agent suggests", () => {
  const propose = () => {
    const editor = createEditor([{ type: "text", text: "Pay the sum." }]);
    const blank = { type: "fieldRange", attrs: { nodeId: "f1", kind: "text", prompt: "Client name", placeholder: true } };
    const result = applyRichDiffAsSuggestion(editor.getState(), (tr) => editor.applyTransaction(tr), {
      authorID: "ai:Assistant",
      edits: [{ nodeId: "p", spans: [{ text: "Pay ", marks: [] }, { text: "Client name", marks: [blank] }, { text: " the sum.", marks: [] }] }],
    });
    return { editor, result };
  };

  it("is suggested as new text that is the field", () => {
    const { editor, result } = propose();
    expect(result.applied).toBe(true);
    expect(fieldRangeText(editor)).toBe("Client name");
    expect(pending(editor).length).toBeGreaterThan(0);
  });

  it("is gone when rejected", () => {
    const { editor } = propose();
    expect(decide(editor, "rejected")).toBe(true);
    expect(editor.getState().doc.textContent).toBe("Pay the sum.");
  });
});

describe("an author's blank filled in suggesting mode", () => {
  it("is one replacement, decided on its own: the prompt again when rejected", () => {
    const blank = { type: "fieldRange", attrs: { nodeId: "f1", kind: "text", prompt: "Client name", placeholder: true } };
    const editor = createEditor([{ type: "text", text: "Pay " }, { type: "text", text: "Client name", marks: [blank] }]);
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, 5, 16)));
    editor.applyTransaction(editor.getState().tr.insertText("Acme"));
    expect(pending(editor).every((change) => change.type === "text-change")).toBe(true);
    expect(changeActs(pending(editor))).toHaveLength(1);
    expect(decide(editor, "rejected")).toBe(true);
    expect(editor.getState().doc.textContent).toBe("Pay Client name");
    expect(fieldRangeText(editor)).toBe("Client name");
  });
});

describe("an author's field emptied or taken away in suggesting mode", () => {
  const field = (text: string, placeholder: boolean) => ({
    type: "text",
    text,
    marks: [{ type: "fieldRange", attrs: { nodeId: "f1", kind: "text", prompt: "Client name", placeholder } }],
  });
  const afterDeleting = (text: string, placeholder: boolean) => {
    const editor = createEditor([{ type: "text", text: "Pay " }, field(text, placeholder)]);
    editor.applyTransaction(editor.getState().tr.delete(5, 5 + text.length));
    expect(pending(editor)).toHaveLength(1);
    return editor;
  };

  it("shows its prompt once the loss of its value is accepted, with nothing left to review", () => {
    const editor = afterDeleting("Acme", false);
    decide(editor, "accepted");
    expect(fieldRangeText(editor)).toBe("Client name");
    expect(pending(editor)).toEqual([]);
  });

  it("has its value back, and only that, when the loss of it is rejected", () => {
    const editor = afterDeleting("Acme", false);
    decide(editor, "rejected");
    expect(editor.getState().doc.textContent).toBe("Pay Acme");
    expect(pending(editor)).toEqual([]);
  });

  it("stays a suggestion when it was one, filled and emptied again", () => {
    const editor = createEditor([{ type: "text", text: "Pay " }]);
    const { doc, tr } = editor.getState();
    editor.applyTransaction(tr.setSelection(TextSelection.create(doc, 5)));
    editor.commands.insertFieldRange({ kind: "text", prompt: "Client name" });
    const { from, to } = editor.getState().selection;
    editor.applyTransaction(editor.getState().tr.insertText("A", from, to));
    const start = editor.getState().doc.textContent.indexOf("A") + 1;
    editor.applyTransaction(editor.getState().tr.delete(start, start + 1));
    expect(fieldRangeText(editor)).toBe("Client name");
    expect(pending(editor)).not.toEqual([]);
    decide(editor, "rejected");
    expect(editor.getState().doc.textContent).toBe("Pay ");
  });

  it("is gone once the removal of an empty one is accepted, and back when rejected", () => {
    const accepted = afterDeleting("Client name", true);
    decide(accepted, "accepted");
    expect(accepted.getState().doc.textContent).toBe("Pay ");

    const rejected = afterDeleting("Client name", true);
    decide(rejected, "rejected");
    expect(fieldRangeText(rejected)).toBe("Client name");
    expect(pending(rejected)).toEqual([]);
  });

  it("is unchanged by deleting its struck value again", () => {
    for (const decision of ["accepted", "rejected"] as const) {
      const editor = afterDeleting("Acme", false);
      editor.applyTransaction(editor.getState().tr.delete(5, 9));
      expect(editor.getState().doc.textContent).toBe("Pay Acme");
      decide(editor, decision);
      expect(editor.getState().doc.textContent).toBe(decision === "accepted" ? "Pay Client name" : "Pay Acme");
      expect(pending(editor)).toEqual([]);
    }
  });

  it("stays when the loss of its value is accepted and the new value rejected", () => {
    const editor = afterDeleting("Acme", false);
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, 9)));
    editor.applyTransaction(editor.getState().tr.insertText("Bob"));
    for (const [operation, decision] of [["delete", "accepted"], ["insert", "rejected"]] as const) {
      const ids = pending(editor).filter((change) => change.dataTracked.operation === operation).map((change) => change.id);
      editor.commands.setChangeStatuses(decision, ids);
    }
    expect(fieldRangeText(editor)).toBe("Client name");
  });

  it("gets no second prompt from a paste that repeats it", () => {
    const editor = createEditor([{ type: "text", text: "Pay " }, field("Acme", false), { type: "text", text: " now" }]);
    const { doc } = editor.getState();
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(doc, 1, 9)));
    const copied = doc.nodeAt(5)!;
    const pasted = copied.mark(copied.marks.map((mark) => mark.type.create({ ...mark.attrs, nodeId: null })));
    editor.applyTransaction(editor.getState().tr.replaceSelectionWith(pasted, false).setMeta("uiEvent", "paste"));
    expect(fieldRangeText(editor)).toBe("Acme");
    decide(editor, "rejected");
    expect(editor.getState().doc.textContent).toBe("Pay Acme now");
    expect(pending(editor)).toEqual([]);
  });

  it("is not joined to an empty one beside it when struck without an id", () => {
    const anonymous = field("Zo", false);
    const editor = createEditor([{ ...anonymous, marks: [{ type: "fieldRange", attrs: { ...anonymous.marks[0]!.attrs, nodeId: null } }] }, field("Client name", true)]);
    editor.applyTransaction(editor.getState().tr.delete(1, 3));
    decide(editor, "rejected");
    const ids = editor.getState().doc.firstChild!.children.map((child) => child.marks[0]?.attrs["nodeId"]);
    expect(new Set(ids).size).toBe(2);
  });

  it("is one field through a replacement, without an id of its own too", () => {
    for (const [text, placeholder] of [["Acme", false], ["Client name", true]] as const) {
      for (const decision of ["accepted", "rejected"] as const) {
        const { type, marks: [mark] } = field(text, placeholder);
        const anonymous = { type, text, marks: [{ ...mark, attrs: { ...mark!.attrs, nodeId: null } }] };
        const editor = createEditor([{ type: "text", text: "Pay " }, anonymous]);
        editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, 5, 5 + text.length)));
        editor.applyTransaction(editor.getState().tr.insertText("Bob"));
        decide(editor, decision);
        expect(fieldRangeText(editor)).toBe(decision === "accepted" ? "Bob" : text);
        expect(pending(editor)).toEqual([]);
      }
    }
  });
});

describe("a text field suggested and filled", () => {
  it("leaves at most its prompt when rejected, still a suggestion to reject", () => {
    const editor = createEditor([{ type: "text", text: "Pay " }]);
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, 5)));
    editor.commands.insertFieldRange({ kind: "text", prompt: "Client name" });
    const { from, to } = editor.getState().selection;
    editor.applyTransaction(editor.getState().tr.insertText("Bob", from, to));
    decide(editor, "rejected");
    expect(fieldRangeText(editor)).toBe("Client name");
    expect(pending(editor)).toHaveLength(1);
    decide(editor, "rejected");
    expect(editor.getState().doc.textContent).toBe("Pay ");
    expect(pending(editor)).toEqual([]);
  });
});
