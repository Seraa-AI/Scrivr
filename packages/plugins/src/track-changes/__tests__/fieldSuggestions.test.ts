import { describe, expect, it } from "vitest";
import { Field, ServerEditor, StarterKit } from "@scrivr/core";
import { TrackChanges } from "../TrackChanges";
import { TrackChangesStatus } from "../types";
import { trackChangesPluginKey } from "../engine/trackChangesPlugin";
import { applyRichDiffAsSuggestion } from "../lib/applyRichDiffAsSuggestion";

const createEditor = () =>
  new ServerEditor({
    extensions: [StarterKit, Field, TrackChanges.configure({ userID: "u1", initialStatus: TrackChangesStatus.enabled, canAcceptReject: true })],
    content: { type: "doc", content: [{ type: "paragraph", attrs: { nodeId: "p" }, content: [{ type: "text", text: "Pay the sum." }] }] },
  });

const pending = (editor: ServerEditor) => trackChangesPluginKey.getState(editor.getState())!.changeSet.pending;

describe("an agent's author field", () => {
  const propose = () => {
    const editor = createEditor();
    const prompt = { type: "fieldRange", attrs: { nodeId: "f1", kind: "text", prompt: "Client name", placeholder: true } };
    const result = applyRichDiffAsSuggestion(editor.getState(), (tr) => editor.applyTransaction(tr), {
      authorID: "ai:Assistant",
      edits: [{ nodeId: "p", spans: [{ text: "Pay ", marks: [] }, { text: "Client name", marks: [prompt] }, { text: " the sum.", marks: [] }] }],
    });
    return { editor, result };
  };

  it("is suggested as new text that is the field", () => {
    const { editor, result } = propose();
    expect(result.applied).toBe(true);
    let marked = "";
    editor.getState().doc.descendants((node) => {
      if (node.isText && node.marks.some((m) => m.type.name === "fieldRange")) marked += node.text;
    });
    expect(marked).toBe("Client name");
    expect(pending(editor).length).toBeGreaterThan(0);
  });

  it("is gone when rejected", () => {
    const { editor } = propose();
    editor.commands.setChangeStatuses("rejected", pending(editor).map((c) => c.id));
    expect(editor.getState().doc.textContent).toBe("Pay the sum.");
  });
});
