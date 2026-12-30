/**
 * A room sealed by the published 1.0.28 still is what was sealed. The file
 * holds what that release wrote: the snapshot, its hash and the room.
 *
 * A failure here means a schema change alters the hash of documents already
 * sealed. Don't regenerate the file: a new document attribute takes
 * `omittedWhenUnset`, and a new node attribute needs the like in `contentOf`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { Field, ServerEditor, StarterKit, contentHashOf, snapshotDocument, verifySnapshot } from "@scrivr/core";
import { TrackChanges } from "../track-changes/index";
import { matchesSnapshot, resetToSnapshot, stampSeal } from "./index";
import { watchRevision } from "./watchRevision";

const sealed: { content: string; contentHash: string; room: string } = JSON.parse(
  readFileSync(new URL("./__fixtures__/sealed-by-1.0.28.json", import.meta.url), "utf8"),
);
const extensions = [StarterKit.configure({ table: true }), Field];

const room = () => {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, Buffer.from(sealed.room, "base64"));
  return ydoc;
};

describe.each([
  ["the extensions it was sealed with", extensions],
  ["track changes added since", [...extensions, TrackChanges]],
])("a room sealed by 1.0.28, opened with %s", (_, list) => {
  const { schema } = new ServerEditor({ extensions: list }).getState();

  it("matches its snapshot, as it is and once reset to it", async () => {
    const ydoc = room();
    expect(await verifySnapshot(sealed.content, sealed.contentHash)).toBe(true);
    expect(await matchesSnapshot(ydoc, schema, sealed.contentHash)).toBe(true);

    resetToSnapshot(ydoc, schema, sealed.content);

    expect(await matchesSnapshot(ydoc, schema, sealed.contentHash)).toBe(true);
  });

  it("is announced as sealed, not as edits the seal doesn't hold", async () => {
    const ydoc = room();
    const editor = new ServerEditor({ extensions: list, content: snapshotDocument(sealed.content) });
    stampSeal(ydoc, { revisionId: "r1", contentHash: sealed.contentHash, sealedAt: "2026-12-01T00:00:00Z" });
    const [onSealed, onStaleEdits] = [vi.fn(), vi.fn()];

    const watcher = watchRevision(ydoc, editor, { onSealed, onStaleEdits }, () => true);

    await vi.waitFor(() => expect(onSealed.mock.calls.length + onStaleEdits.mock.calls.length).toBe(1));
    expect(onStaleEdits).not.toHaveBeenCalled();
    watcher.dispose();
  });

  it("no longer matches once its page is changed", async () => {
    const doc = schema.nodeFromJSON(snapshotDocument(sealed.content));
    const LETTER = { pageWidth: 816, pageHeight: 1056, margins: { top: 96, right: 96, bottom: 96, left: 96 } };

    expect(await contentHashOf(doc)).toBe(sealed.contentHash);
    expect(await contentHashOf(doc.type.create({ ...doc.attrs, pageSettings: LETTER }, doc.content))).not.toBe(sealed.contentHash);
  });
});
