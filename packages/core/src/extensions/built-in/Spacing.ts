import type { Command, EditorState } from "prosemirror-state";
import { Extension } from "../Extension";
import type { IBaseEditor } from "../types";
import { lineSpacingOf, spaceOf, type LineSpacing } from "../../model/paragraphSpacing";
import { applyDocumentSpacing } from "../../layout/FontConfig";
import { collectLayoutItems, resolveItem } from "../../layout/layoutItems";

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

/**
 * The space the text block at `pos` shows above or below, as layout resolves
 * its style: its own, else the style it is laid out in (a list's for a list
 * item's paragraph) as the document spaces it.
 */
function shownSpace(pos: number, state: EditorState, editor: IBaseEditor, side: "before" | "after"): number {
  const item = collectLayoutItems(state.doc).find((candidate) => candidate.nodePos === pos);
  if (!item) return 0;
  // The box bounds only indents; the style it resolves does not depend on it.
  const { style } = resolveItem(item, { x: 0, width: Number.MAX_SAFE_INTEGER }, applyDocumentSpacing(editor.getBlockStyles(), state.doc));
  return side === "before" ? style.spaceBefore : style.spaceAfter;
}

/** Where the selection's first text block is, which Word's menu labels are read from. */
function firstTextblockPos(state: EditorState): number | null {
  let first: number | null = null;
  state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
    if (first !== null || !node.isTextblock) return first === null;
    first = pos;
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
    const pos = firstTextblockPos(state);
    if (pos === null) return false;
    const next = shownSpace(pos, state, editor(), side) > 0 ? 0 : ADDED_SPACE;
    return setOnTextblocks(side === "before" ? { spaceBefore: next } : { spaceAfter: next })(state, dispatch);
  };
}

const isPreset = (spacing: unknown, value: number): boolean => {
  const line = lineSpacingOf(spacing);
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
      setLineSpacing: (spacing: unknown) => setOnTextblocks({ lineSpacing: lineSpacingOf(spacing) }),
      setParagraphSpacing: (spacing: unknown) => {
        // A side left out keeps its space; one named null goes back to the document's.
        const named = (side: "before" | "after") => typeof spacing === "object" && spacing !== null && side in spacing;
        return setOnTextblocks({
          ...(named("before") ? { spaceBefore: spaceOf(Reflect.get(Object(spacing), "before")) } : {}),
          ...(named("after") ? { spaceAfter: spaceOf(Reflect.get(Object(spacing), "after")) } : {}),
        });
      },
      toggleSpaceBefore: () => toggleSpace(this.editor, "before"),
      toggleSpaceAfter: () => toggleSpace(this.editor, "after"),
    };
  },

  addToolbarItems() {
    return PRESETS.map((value) => {
      const label = value.toFixed(value === 1.15 ? 2 : 1);
      return {
        command: "setLineSpacing" as const,
        args: [{ rule: "auto", value }],
        label,
        title: `Line spacing ${label}`,
        group: "lineSpacing",
        isActive: (state: { blockAttrs: Record<string, unknown> }) => isPreset(state.blockAttrs["lineSpacing"], value),
      };
    });
  },
});

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    spacing: {
      /** Set the line spacing of every paragraph and heading in the selection; null takes it back to the document's. */
      setLineSpacing: (spacing: LineSpacing | null) => ReturnType;
      /** Set the space before and/or after, in px, of every paragraph and heading in the selection; null takes one back to the document's. */
      setParagraphSpacing: (spacing: { before?: number | null; after?: number | null }) => ReturnType;
      /** Word's "Add/Remove Space Before Paragraph": 12pt where the selection's first paragraph shows none, else none. */
      toggleSpaceBefore: () => ReturnType;
      /** Word's "Add/Remove Space After Paragraph": 12pt where the selection's first paragraph shows none, else none. */
      toggleSpaceAfter: () => ReturnType;
    };
  }
}
