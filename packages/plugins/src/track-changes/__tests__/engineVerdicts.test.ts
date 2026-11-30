/**
 * `lastReview` and `lastTracking` are the engine's verdicts: what it did with a
 * decision and with a gesture. A host reads them to know whether its work was
 * done, so only the engine may write them.
 */
import { describe, expect, it } from "vitest";
import { ServerEditor, StarterKit } from "@scrivr/core";
import { findChanges, setAction, TrackChanges, TrackChangesAction, TrackChangesStatus, trackChangesPluginKey } from "../index";

const editorFor = (canAcceptReject = true) =>
  new ServerEditor({
    extensions: [StarterKit, TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled, canAcceptReject })],
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "start" }] }] },
  });
const pluginState = (editor: ServerEditor) => trackChangesPluginKey.getState(editor.getState())!;

describe("the engine's verdicts", () => {
  it("can't be forged by a host writing the review message", () => {
    const editor = editorFor();
    const before = pluginState(editor).lastReview;

    editor.applyTransaction(editor.getState().tr.setMeta("track-changes-review-result", { status: "applied", accepted: ["forged"], rejected: [] }));

    expect(pluginState(editor).lastReview).toBe(before);
  });

  it("can't be forged by a host writing the tracking message", () => {
    const editor = editorFor();
    const before = pluginState(editor).lastTracking;

    editor.applyTransaction(editor.getState().tr.setMeta("track-changes-tracking-result", { status: "tracked", steps: 99, elapsedMs: 0 }));

    expect(pluginState(editor).lastTracking).toBe(before);
  });

  // A guard: a refused decision changes nothing in the document, and its
  // outcome must still be published.
  it("guards against losing the outcome of a decision the engine refuses", () => {
    const editor = editorFor(false);
    editor.applyTransaction(editor.getState().tr.insertText("x", 1));
    const ids = findChanges(editor.getState()).pending.map(change => change.id);
    const before = editor.getState().doc;

    editor.applyTransaction(setAction(editor.getState().tr, TrackChangesAction.setChangeStatuses, { accepted: ids, rejected: [] }));

    expect(editor.getState().doc).toBe(before);
    expect(pluginState(editor).lastReview).toMatchObject({ status: "blocked", reason: "not-permitted" });
  });
});
