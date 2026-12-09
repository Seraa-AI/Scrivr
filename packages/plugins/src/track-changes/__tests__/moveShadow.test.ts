/**
 * A block can be struck two ways: proposed for deletion, or left behind as a
 * move's shadow, the old place of a block that now lives somewhere else. The
 * first is still the block, so it can be moved and reviewed. The second holds
 * nothing to move: moving it would make a third copy, and review could no longer
 * tell which copy is the block. So that gesture is refused when it is made.
 */
import { describe, expect, it } from "vitest";
import { ServerEditor, StarterKit } from "@scrivr/core";
import { Fragment, ReplaceAroundStep, Slice } from "@scrivr/core/pm";
import { findChanges, reviewChanges, suggestionBlocked, TrackChanges, TrackChangesStatus, type TrackingRefusal } from "../index";

const paragraph = (nodeId: string, text: string) => ({ type: "paragraph", attrs: { nodeId }, content: [{ type: "text", text }] });
const START = [paragraph("a", "alpha"), paragraph("b", "beta"), paragraph("c", "gamma")];

const editorFor = (refused: TrackingRefusal[] = [], content: unknown = START, userID = "alice") =>
  new ServerEditor({
    extensions: [StarterKit, TrackChanges.configure({
      userID, initialStatus: TrackChangesStatus.enabled, canAcceptReject: true, onRefused: refusal => refused.push(refusal),
    })],
    content: { type: "doc", content },
  });

const texts = (editor: ServerEditor) => {
  const found: string[] = [];
  editor.getState().doc.forEach(block => found.push(block.textContent));
  return found;
};
const startOf = (editor: ServerEditor, index: number) => {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += editor.getState().doc.child(i).nodeSize;
  return pos;
};
/** Cut `count` top-level blocks from `index` and insert them at the top, in one transaction, as a drag does. */
const moveToTopTr = (editor: ServerEditor, index: number, count = 1) => {
  const from = startOf(editor, index);
  const to = startOf(editor, index + count);
  const blocks = editor.getState().doc.slice(from, to).content;
  return editor.getState().tr.delete(from, to).insert(0, blocks);
};
const moveToTop = (editor: ServerEditor, index: number, count = 1) => editor.applyTransaction(moveToTopTr(editor, index, count));
const pendingIds = (editor: ServerEditor) => findChanges(editor.getState()).pending.map(change => change.id);
const decideAll = (editor: ServerEditor, decision: "accepted" | "rejected") =>
  reviewChanges(editor, decision === "accepted" ? { accepted: pendingIds(editor), rejected: [] } : { accepted: [], rejected: pendingIds(editor) });

/** "gamma" moved to the top, so its old place is the last block: gamma, alpha, beta, gamma. */
const movedOnce = (refused: TrackingRefusal[] = []) => {
  const editor = editorFor(refused);
  moveToTop(editor, 2);
  return editor;
};

describe("moving a move's shadow", () => {
  it("is refused, and the document is left as it was", () => {
    const refused: TrackingRefusal[] = [];
    const editor = movedOnce(refused);
    const before = editor.getState().doc;

    moveToTop(editor, 3);

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  it("is refused when the shadow is not the first block moved", () => {
    const refused: TrackingRefusal[] = [];
    const editor = movedOnce(refused);
    const before = editor.getState().doc;

    moveToTop(editor, 2, 2);

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  it("is refused when the shadow is written back with its attributes changed, as a drag across pages does", () => {
    const refused: TrackingRefusal[] = [];
    const editor = movedOnce(refused);
    const before = editor.getState().doc;
    const from = startOf(editor, 3);
    const shadow = editor.getState().doc.child(3);
    const restyled = shadow.type.create({ ...shadow.attrs, align: "center" }, shadow.content, shadow.marks);

    editor.applyTransaction(editor.getState().tr.delete(from, from + shadow.nodeSize).insert(0, restyled));

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  it("is refused when one step both removes the shadow and writes the moved blocks back", () => {
    const refused: TrackingRefusal[] = [];
    const editor = editorFor(refused, [...START, paragraph("d", "delta")]);
    moveToTop(editor, 2);
    const before = editor.getState().doc;
    const blocks = [before.child(3), before.child(0), before.child(1), before.child(2)];

    editor.applyTransaction(editor.getState().tr.replaceWith(0, startOf(editor, 4), blocks));

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  describe("when a move left more than one shadow", () => {
    const same = [paragraph("a", "aaaaa"), paragraph("b", "bbbbb"), paragraph("c", "ccccc"), paragraph("d", "ddddd")];
    /** b and c moved to the top in one transaction: b, c, a, b', c', d. */
    const movedTwo = (refused: TrackingRefusal[]) => {
      const editor = editorFor(refused, same);
      moveToTop(editor, 1, 2);
      return editor;
    };

    it("is refused when one step swaps the shadows", () => {
      const refused: TrackingRefusal[] = [];
      const editor = movedTwo(refused);
      const before = editor.getState().doc;

      editor.applyTransaction(editor.getState().tr.replaceWith(startOf(editor, 3), startOf(editor, 5), [before.child(4), before.child(3)]));

      expect(editor.getState().doc).toBe(before);
      expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
    });

    it("is refused when one step moves the first shadow in front of another block", () => {
      const refused: TrackingRefusal[] = [];
      const editor = movedTwo(refused);
      const before = editor.getState().doc;

      editor.applyTransaction(editor.getState().tr.replaceWith(startOf(editor, 2), startOf(editor, 5), [before.child(3), before.child(2), before.child(4)]));

      expect(editor.getState().doc).toBe(before);
      expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
    });

    it("lets one shadow be restyled while another is deleted", () => {
      const refused: TrackingRefusal[] = [];
      const editor = movedTwo(refused);
      const shadow = editor.getState().doc.child(4);
      const tr = editor.getState().tr.setNodeMarkup(startOf(editor, 4), undefined, { ...shadow.attrs, align: "center" });
      tr.delete(startOf(editor, 3), startOf(editor, 4));

      editor.applyTransaction(tr);

      expect(refused).toEqual([]);
      const aligned: string[] = [];
      editor.getState().doc.forEach(block => { if (block.attrs.align === "center") aligned.push(block.textContent); });
      expect(aligned).toEqual(["ccccc"]);
    });
  });

  it("is refused when a step keeps the next block and writes the shadow after it", () => {
    const refused: TrackingRefusal[] = [];
    const editor = editorFor(refused, [...START, paragraph("d", "delta")]);
    moveToTop(editor, 2);
    const before = editor.getState().doc;
    const step = new ReplaceAroundStep(
      startOf(editor, 3), startOf(editor, 5), startOf(editor, 4), startOf(editor, 5),
      new Slice(Fragment.from(before.child(3)), 0, 0), 0,
    );

    editor.applyTransaction(editor.getState().tr.step(step));

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  it("is refused when a text range that holds the whole shadow is moved", () => {
    const refused: TrackingRefusal[] = [];
    const editor = editorFor(refused, [...START, paragraph("d", "delta"), paragraph("e", "omega")]);
    moveToTop(editor, 2);
    const before = editor.getState().doc;
    // From inside "beta" to inside "delta", so the slice is open at both ends.
    const from = startOf(editor, 2) + 3;
    const to = startOf(editor, 4) + 3;
    const range = before.slice(from, to);
    const at = startOf(editor, 5) + 3;

    editor.applyTransaction(editor.getState().tr.replace(at, at, range).delete(from, to));

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  it("is refused when the shadow is dragged out of a list it is alone in", () => {
    const refused: TrackingRefusal[] = [];
    const item = (text: string) => ({ type: "listItem", attrs: { nodeId: `li-${text}` }, content: [paragraph(`p-${text}`, text)] });
    const editor = editorFor(refused, [
      { type: "bulletList", content: [item("alpha"), item("beta")] },
      { type: "bulletList", content: [item("gamma")] },
    ]);
    const doc = () => editor.getState().doc;
    const endOfSecondList = () => doc().child(0).nodeSize + doc().child(1).nodeSize - 1;
    const dragIntoSecondList = (index: number) => {
      const list = doc().child(0);
      let from = 1;
      for (let i = 0; i < index; i++) from += list.child(i).nodeSize;
      const moved = list.child(index);
      editor.applyTransaction(editor.getState().tr.insert(endOfSecondList(), moved).delete(from, from + moved.nodeSize));
    };
    // Move beta, then accept a deletion of alpha, so beta's shadow is all its list holds.
    dragIntoSecondList(1);
    const known = new Set(pendingIds(editor));
    editor.applyTransaction(editor.getState().tr.delete(1, 1 + doc().child(0).child(0).nodeSize));
    reviewChanges(editor, { accepted: pendingIds(editor).filter(id => !known.has(id)), rejected: [] });
    const before = doc();

    // Removing the list's only item makes ProseMirror write an empty one in its place.
    dragIntoSecondList(0);

    expect(doc()).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  it("is refused when a floating image is dragged out of the shadow it is alone in", () => {
    const refused: TrackingRefusal[] = [];
    const image = { type: "image", attrs: { nodeId: "img", src: "https://example.com/a.png", width: 20, height: 20, wrapMode: "square" } };
    const editor = editorFor(refused, [paragraph("a", "alpha"), paragraph("b", "beta"), { type: "paragraph", attrs: { nodeId: "p" }, content: [image] }, paragraph("d", "delta")]);
    // As Editor.moveNode drags an image alone in its paragraph: the paragraph goes, the image lands.
    const dragImageOut = (paragraphIndex: number, target: number) => {
      const from = startOf(editor, paragraphIndex);
      const holder = editor.getState().doc.child(paragraphIndex);
      const tr = editor.getState().tr.delete(from, from + holder.nodeSize);
      editor.applyTransaction(tr.insert(tr.mapping.map(target, -1), holder.firstChild!));
    };
    dragImageOut(2, 1);
    const before = editor.getState().doc;

    dragImageOut(2, startOf(editor, 3) + 2);

    expect(editor.getState().doc).toBe(before);
    expect(refused).toEqual([{ reason: "moved-move-shadow" }]);
  });

  // A guard: deleting a shadow leaves no third copy, so moving its block in the
  // same transaction is an ordinary move.
  it("guards against refusing a shadow deleted while its block moves", () => {
    const refused: TrackingRefusal[] = [];
    const editor = movedOnce(refused);
    const live = editor.getState().doc.child(0);
    const tr = editor.getState().tr.delete(startOf(editor, 3), startOf(editor, 4));
    tr.insert(tr.doc.content.size, live).delete(0, live.nodeSize);

    editor.applyTransaction(tr);

    expect(refused).toEqual([]);
  });

  // A guard: restyling a shadow where it is makes no third copy.
  it("guards against refusing a block command that restyles a shadow where it is", () => {
    const refused: TrackingRefusal[] = [];
    const editor = movedOnce(refused);
    const shadow = editor.getState().doc.child(3);
    editor.applyTransaction(editor.getState().tr.setNodeMarkup(startOf(editor, 3), undefined, { ...shadow.attrs, align: "center" }));

    expect(refused).toEqual([]);
    expect(editor.getState().doc.child(3).attrs.align).toBe("center");
  });

  // A guard: a leaf shadow written back where it was makes no third copy.
  it("guards against refusing a leaf shadow rewritten where it is", () => {
    const refused: TrackingRefusal[] = [];
    const rule = { type: "horizontalRule", attrs: { nodeId: "r" } };
    const editor = editorFor(refused, [paragraph("a", "alpha"), rule]);
    moveToTop(editor, 1);
    const before = editor.getState().doc;
    const shadow = before.child(2);
    // A leaf has no content to keep, so this is one replace writing it back at the same place.
    editor.applyTransaction(editor.getState().tr.setNodeMarkup(startOf(editor, 2), undefined, { ...shadow.attrs }));

    expect(refused).toEqual([]);
    expect(editor.getState().doc).not.toBe(before);
  });

  it("is reported before it is dispatched, so a writer can ask first", () => {
    const editor = movedOnce();
    expect(suggestionBlocked(editor.getState(), moveToTopTr(editor, 3))).toEqual({ reason: "moved-move-shadow" });
  });

  // A guard: the refusal goes no further than the shadow.
  it("guards against refusing a move of the moved block itself", () => {
    const refused: TrackingRefusal[] = [];
    const editor = movedOnce(refused);
    const end = editor.getState().doc.content.size;
    const block = editor.getState().doc.child(0);
    editor.applyTransaction(editor.getState().tr.insert(end, block).delete(0, block.nodeSize));

    expect(refused).toEqual([]);
    expect(editor.getState().doc.lastChild?.textContent).toBe("gamma");
  });
});

describe("struck blocks that stay movable", () => {
  // A guard: a proposed deletion is still the block, so it stays movable.
  it.each(["accepted", "rejected"] as const)("guards against losing a proposed deletion moved, then the move %s", decision => {
    const editor = editorFor();
    editor.applyTransaction(editor.getState().tr.delete(startOf(editor, 1), startOf(editor, 2)));
    expect(texts(editor)).toEqual(["alpha", "beta", "gamma"]);

    moveToTop(editor, 1);
    const move = findChanges(editor.getState()).pending.filter(change => change.dataTracked.moveNodeId).map(change => change.id);
    const outcome = reviewChanges(editor, decision === "accepted" ? { accepted: move, rejected: [] } : { accepted: [], rejected: move });

    expect(outcome.status).toBe("applied");
    expect(texts(editor)).toEqual(decision === "accepted" ? ["beta", "alpha", "gamma"] : ["alpha", "beta", "gamma"]);
    expect(findChanges(editor.getState()).pending.some(change => change.dataTracked.operation === "delete")).toBe(true);
  });

  // A guard: deleting a shadow, rather than moving it, leaves no third copy.
  it.each(["accepted", "rejected"] as const)("guards against losing a move whose shadow was deleted, then everything %s", decision => {
    const editor = movedOnce();
    editor.applyTransaction(editor.getState().tr.delete(startOf(editor, 3), startOf(editor, 4)));

    expect(decideAll(editor, decision).status).toBe("applied");
    expect(texts(editor)).toEqual(decision === "accepted" ? ["gamma", "alpha", "beta"] : ["alpha", "beta", "gamma"]);
  });

  // A guard: a cut and a paste are two transactions, which the gesture check
  // can't see as one move. Accept all is not pinned: it keeps the pasted copy as
  // a third block, an older gap not fixed here: #333.
  it("guards against losing a shadow cut and pasted, then everything rejected", () => {
    const editor = movedOnce();
    const from = startOf(editor, 3);
    const to = startOf(editor, 4);
    const copied = editor.getState().doc.slice(from, to);
    editor.applyTransaction(editor.getState().tr.delete(from, to).setMeta("uiEvent", "cut"));
    editor.applyTransaction(editor.getState().tr.replace(startOf(editor, 1), startOf(editor, 1), new Slice(copied.content, 0, 0)).setMeta("uiEvent", "paste"));

    expect(decideAll(editor, "rejected").status).toBe("applied");
    expect(texts(editor)).toEqual(["alpha", "beta", "gamma"]);
    expect(findChanges(editor.getState()).pending).toEqual([]);
  });
});
