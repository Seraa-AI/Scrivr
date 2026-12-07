import type { Command, EditorState } from "prosemirror-state";
import type { Node as PmNode } from "prosemirror-model";
import { Extension } from "../Extension";
import type { IBaseEditor } from "../types";
import { paragraphSpacing, type LineSpacing } from "../../model/paragraphSpacing";
import { applyDocumentSpacing, blockStyleOf } from "../../layout/FontConfig";

/** Word's "Add Space Before/After Paragraph": 12pt. */
const ADDED_SPACE = 16;

/** Word's and Google Docs' line spacing presets, each a multiple of a single line. */
const PRESETS = [1, 1.15, 1.5, 2];

type SpacingAttr = "spaceBefore" | "spaceAfter" | "lineSpacing";

/** Set `attrs` on every text block in the selection that has them. */
function setOnTextblocks(attrs: Partial<Record<SpacingAttr, unknown>>): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    let tr = state.tr;
    let changed = false;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return;
      const own = Object.fromEntries(Object.entries(attrs).filter(([name]) => name in node.attrs));
      if (Object.keys(own).length === 0) return;
      tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...own });
      changed = true;
    });
    if (!changed) return false;
    if (dispatch) dispatch(tr);
    return true;
  };
}

/** The space a text block shows above or below: its own, else its style's as the document spaces it. */
function shownSpace(node: PmNode, state: EditorState, editor: IBaseEditor, side: "before" | "after"): number {
  const own = paragraphSpacing(node)[side];
  if (own !== null) return own;
  const style = blockStyleOf(node, applyDocumentSpacing(editor.getBlockStyles(), state.doc));
  return side === "before" ? style.spaceBefore : style.spaceAfter;
}

/** The selection's first text block, which Word's menu labels are read from. */
function firstTextblock(state: EditorState): PmNode | null {
  let first: PmNode | null = null;
  state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
    if (first || !node.isTextblock) return !first;
    first = node;
    return false;
  });
  return first;
}

/**
 * Word's add/remove toggle: the selection's first block decides, as the
 * menu's label does — some space shown removes it, none adds 12pt.
 */
function toggleSpace(editor: () => IBaseEditor, side: "before" | "after"): Command {
  return (state, dispatch) => {
    const block = firstTextblock(state);
    if (!block) return false;
    const next = shownSpace(block, state, editor(), side) > 0 ? 0 : ADDED_SPACE;
    return setOnTextblocks(side === "before" ? { spaceBefore: next } : { spaceAfter: next })(state, dispatch);
  };
}

const isPreset = (spacing: unknown, value: number): boolean => {
  const line = paragraphSpacing({ attrs: { lineSpacing: spacing } }).line;
  return line?.rule === "auto" && Math.abs(line.value - value) < 1e-9;
};

/**
 * Spacing — line and paragraph spacing commands and the toolbar's
 * presets. The attrs are the paragraph's and heading's own, read through
 * `paragraphSpacing`.
 */
export const Spacing = Extension.create({
  name: "spacing",

  addCommands() {
    return {
      setLineSpacing: (spacing: unknown) => setOnTextblocks({ lineSpacing: paragraphSpacing({ attrs: { lineSpacing: spacing } }).line }),
      setParagraphSpacing: (spacing: unknown) => {
        // Each side only where it is named: a side left out keeps its space.
        const side = (name: "before" | "after") =>
          typeof spacing === "object" && spacing !== null && name in spacing ? { value: Reflect.get(spacing, name) } : null;
        const space = (value: unknown) => paragraphSpacing({ attrs: { spaceBefore: value } }).before;
        const before = side("before");
        const after = side("after");
        return setOnTextblocks({
          ...(before ? { spaceBefore: space(before.value) } : {}),
          ...(after ? { spaceAfter: space(after.value) } : {}),
        });
      },
      toggleSpaceBefore: () => toggleSpace(this.editor, "before"),
      toggleSpaceAfter: () => toggleSpace(this.editor, "after"),
    };
  },

  addToolbarItems() {
    return PRESETS.map((value) => ({
      command: "setLineSpacing" as const,
      args: [{ rule: "auto", value }],
      label: value.toFixed(value === 1.15 ? 2 : 1),
      title: `Line spacing ${value.toFixed(value === 1.15 ? 2 : 1)}`,
      group: "lineSpacing",
      isActive: (state: { blockAttrs: Record<string, unknown> }) => isPreset(state.blockAttrs["lineSpacing"], value),
    }));
  },
});

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    spacing: {
      /** Set the line spacing of every paragraph and heading in the selection; null takes it back to the document's. */
      setLineSpacing: (spacing: LineSpacing | null) => ReturnType;
      /** Set the space before and/or after, in px, of every paragraph and heading in the selection; null takes one back to the document's. */
      setParagraphSpacing: (spacing: { before?: number | null; after?: number | null }) => ReturnType;
      /** Word's "Add/Remove Space Before Paragraph": 12pt where the caret's paragraph shows none, else none. */
      toggleSpaceBefore: () => ReturnType;
      /** Word's "Add/Remove Space After Paragraph". */
      toggleSpaceAfter: () => ReturnType;
    };
  }
}
