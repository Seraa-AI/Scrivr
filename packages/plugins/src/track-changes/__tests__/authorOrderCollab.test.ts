/** Authors' colours in a room: two editors bound to Y.Docs that sync when told to. */
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BUILT_IN_FIELD_KINDS, ServerEditor, StarterKit, contentHashOf, createSnapshot } from "@scrivr/core";
import { YBinding, DOC_ATTRS_MAP_NAME, type DocAttrEnvelope } from "../../collaboration/YBinding";
import { setAction, TrackChangesAction } from "../actions";
import { AUTHOR_ORDER_ATTR, authorOrder, authorStyles } from "../authorStyles";
import { TrackChanges, TrackChangesStatus, findChanges } from "../index";

function peer(userID: string) {
  const editor = new ServerEditor({
    extensions: [StarterKit, TrackChanges.configure({ userID, initialStatus: TrackChangesStatus.enabled, canAcceptReject: true })],
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
  const ydoc = new Y.Doc();
  const binding = new YBinding(editor, ydoc, ydoc.getXmlFragment("prosemirror"), ydoc.getMap<DocAttrEnvelope>(DOC_ATTRS_MAP_NAME));
  binding.bind();
  return { editor, ydoc, binding };
}
type Peer = ReturnType<typeof peer>;

function sync(a: Peer, b: Peer): void {
  const [fromA, fromB] = [Y.encodeStateAsUpdate(a.ydoc), Y.encodeStateAsUpdate(b.ydoc)];
  Y.applyUpdate(b.ydoc, fromA, "remote");
  Y.applyUpdate(a.ydoc, fromB, "remote");
}

/** Carol and Frank, who prefer one colour, in a room that holds "base text". */
function room(): { carol: Peer; frank: Peer } {
  const carol = peer("carol");
  carol.binding.markSynced();
  type(carol, "base text", 1, true);
  const frank = peer("frank");
  sync(carol, frank);
  frank.binding.markSynced();
  carol.binding.undoManager.clear();
  return { carol, frank };
}

function type({ editor }: Peer, text: string, at: number, untracked = false): void {
  const tr = editor.getState().tr.insertText(text, at);
  editor.applyTransaction(untracked ? tr.setMeta("initialContent", true) : tr);
}

const changes = ({ editor }: Peer) => findChanges(editor.getState()).changes;
const colourOf = (at: Peer, author: string) => authorStyles(authorOrder(at.editor.getState().doc, changes(at))).get(author)?.color;
const stored = ({ editor }: Peer) => editor.getState().doc.attrs[AUTHOR_ORDER_ATTR];
const accept = ({ editor }: Peer, ids: string[]) =>
  editor.applyTransaction(setAction(editor.getState().tr, TrackChangesAction.setChangeStatuses, { accepted: ids, rejected: [] }));

describe("authors in a room", () => {
  it("keep their colour when the one who came first undoes their suggestion", () => {
    const { carol, frank } = room();
    type(carol, "CC", 1);
    sync(carol, frank);
    type(frank, "FF", 6);
    sync(carol, frank);
    const before = colourOf(frank, "frank");
    expect(before).not.toBe(colourOf(frank, "carol"));

    carol.binding.undoManager.undo();
    sync(carol, frank);

    expect(changes(frank)).toHaveLength(1);
    expect([colourOf(carol, "frank"), colourOf(frank, "frank")]).toEqual([before, before]);
  });

  it("keep it when both suggested before either saw the other, whoever undoes", () => {
    const { carol, frank } = room();
    type(carol, "CC", 1);
    type(frank, "FF", 4);
    sync(carol, frank);
    const before = colourOf(frank, "frank");
    expect(before).not.toBe(colourOf(frank, "carol"));

    carol.binding.undoManager.undo();
    sync(carol, frank);

    expect(changes(frank)).toHaveLength(1);
    expect([colourOf(carol, "frank"), colourOf(frank, "frank")]).toEqual([before, before]);
  });

  it("keep it when the edit that wrote the order down is undone, then the other's", () => {
    const { carol, frank } = room();
    type(carol, "CC", 1);
    type(frank, "FF", 4);
    sync(carol, frank);
    const before = colourOf(frank, "frank");
    frank.binding.undoManager.stopCapturing();
    type(frank, "GG", 1);
    sync(carol, frank);

    frank.binding.undoManager.undo();
    sync(carol, frank);
    carol.binding.undoManager.undo();
    sync(carol, frank);

    expect([colourOf(carol, "frank"), colourOf(frank, "frank")]).toEqual([before, before]);
  });

  it("keep it when an earlier suggestion comes back by redo, which still redoes the rest", () => {
    const { carol, frank } = room();
    type(carol, "CC", 1);
    carol.binding.undoManager.stopCapturing();
    type(carol, "DD", 1);
    carol.binding.undoManager.undo();
    carol.binding.undoManager.undo();
    sync(carol, frank);
    type(frank, "FF", 4);
    sync(carol, frank);
    const before = colourOf(carol, "frank");

    carol.binding.undoManager.redo();
    expect(carol.binding.undoManager.canRedo()).toBe(true);
    carol.binding.undoManager.redo();
    sync(carol, frank);

    expect(carol.editor.getState().doc.textContent).toContain("DD");
    expect([colourOf(carol, "frank"), colourOf(frank, "frank")]).toEqual([before, before]);
    expect(colourOf(frank, "carol")).toBe(colourOf(carol, "carol"));
  });

  it("who decide the last changes apart leave nothing a seal holds", async () => {
    const { carol, frank } = room();
    type(carol, "CC", 1);
    sync(carol, frank);
    type(frank, "FF", 6);
    sync(carol, frank);
    const [first, second] = changes(carol).map(({ id }) => id);

    accept(carol, [first!]);
    accept(frank, [second!]);
    sync(carol, frank);

    expect(changes(carol)).toHaveLength(0);
    expect(stored(carol)).toEqual(["carol", "frank"]);
    const doc = carol.editor.getState().doc;
    const seal = await createSnapshot(doc, { kinds: BUILT_IN_FIELD_KINDS, assignedRoles: [] });
    expect(seal.ok && seal.snapshot.content).not.toContain("frank");
    expect(seal.ok && seal.snapshot.contentHash).toBe(await contentHashOf(doc.type.create({ ...doc.attrs, [AUTHOR_ORDER_ATTR]: null }, doc.content)));
  });
});
