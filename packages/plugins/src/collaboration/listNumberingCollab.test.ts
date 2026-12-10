import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Fragment, Slice, TextSelection } from "@scrivr/core/pm";
import { resolveListNumbering, ServerEditor, StarterKit } from "@scrivr/core";
import { DOC_ATTRS_MAP_NAME, YBinding, type DocAttrEnvelope } from "./YBinding";

/**
 * A list's numbering is replicated on every list of its sequence. Two peers
 * that change one sequence's look while apart converge on one look.
 */

function makePeer() {
  const editor = new ServerEditor({ extensions: [StarterKit], content: { type: "doc", content: [{ type: "paragraph" }] } });
  const ydoc = new Y.Doc();
  const binding = new YBinding(editor, ydoc, ydoc.getXmlFragment("prosemirror"), ydoc.getMap<DocAttrEnvelope>(DOC_ATTRS_MAP_NAME));
  binding.bind();
  binding.markSynced();
  return { editor, ydoc, binding };
}

const level = (format: string) => ({ levels: [{ format, text: "%1.", legal: false, start: 1 }] });
const list = (text: string) => ({
  type: "orderedList",
  attrs: { sequence: "s", numbering: level("decimal"), numberingLevel: 0 },
  content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }],
});

const markers = (editor: ServerEditor) => [...resolveListNumbering(editor.getState().doc).values()].map((item) => item.marker);

describe("two peers changing one sequence's look while apart", () => {
  it("converge on one look, drawn the same on both", () => {
    const a = makePeer();
    const b = makePeer();
    const exchange = () => {
      Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), "test-relay");
      Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc), "test-relay");
    };
    const state = a.editor.getState();
    const content = Fragment.fromJSON(state.schema, [list("x"), { type: "paragraph" }, list("y")]);
    a.editor.applyTransaction(state.tr.replace(0, state.doc.content.size, new Slice(content, 0, 0)));
    exchange();
    expect(markers(b.editor)).toEqual(["1.", "2."]);

    const looks: Array<[ReturnType<typeof makePeer>, string, string]> = [[a, "x", "upperRoman"], [b, "y", "upperLetter"]];
    for (const [peer, text, format] of looks) {
      const doc = peer.editor.getState().doc;
      let at = 0;
      doc.descendants((node, pos) => {
        if (!at && node.isTextblock && node.textContent === text) at = pos + 1;
        return !at;
      });
      peer.editor.applyTransaction(peer.editor.getState().tr.setSelection(TextSelection.create(doc, at)));
      expect(peer.editor.runCommand("setListNumbering", [level(format)])).toBe(true);
    }
    exchange();

    expect(a.editor.getState().doc.toJSON()).toEqual(b.editor.getState().doc.toJSON());
    expect(markers(a.editor)).toEqual(markers(b.editor));
    expect([["I.", "II."], ["A.", "B."]]).toContainEqual(markers(a.editor));

    a.binding.destroy();
    b.binding.destroy();
  });
});
