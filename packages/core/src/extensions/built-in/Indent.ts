import type { Command } from "prosemirror-state";
import { Extension } from "../Extension";
import { INDENT_STEP, textblockIndent } from "../../model/textblockIndent";

/**
 * Indent — per-paragraph block indent and first-line indent.
 *
 * Block indent (Mod-] / Mod-[) shifts the entire paragraph right/left.
 * First-line indent shifts only the first line (book/academic style).
 *
 * Both are lengths in px on paragraph/heading nodes, read through
 * `textblockIndent`: `indentLeft` (block indent, in 24px steps from these
 * commands, any length from an imported document) and `textIndent`
 * (first-line indent; negative hangs).
 */

const TEXT_INDENT_STEP = 24; // px per first-line indent step
const MAX_INDENT = 8;

function changeIndent(delta: number): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    let tr = state.tr;
    let changed = false;

    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock) return;
      if (!("indentLeft" in node.attrs)) return;
      const current = textblockIndent(node).left;
      // To the next step past it or the step before it, from any length.
      const steps = delta > 0 ? Math.floor(current / INDENT_STEP) + delta : Math.ceil(current / INDENT_STEP) + delta;
      // Never past where it is in the other direction: a negative indent from Word stays put going left.
      const next = Math.max(Math.min(0, current), Math.min(MAX_INDENT * INDENT_STEP, steps * INDENT_STEP));
      if (next === current) return;
      tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: 0, indentLeft: next });
      changed = true;
    });

    if (!changed) return false;
    if (dispatch) dispatch(tr);
    return true;
  };
}

function changeTextIndent(delta: number): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    let tr = state.tr;
    let changed = false;

    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock) return;
      if (!("textIndent" in node.attrs)) return;
      const current = textblockIndent(node).firstLine;
      // A hanging first line is set by length, not by these steps.
      const next = Math.max(Math.min(0, current), Math.min(MAX_INDENT * TEXT_INDENT_STEP, current + delta));
      if (next === current) return;
      tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, textIndent: next });
      changed = true;
    });

    if (!changed) return false;
    if (dispatch) dispatch(tr);
    return true;
  };
}

export { INDENT_STEP, TEXT_INDENT_STEP, MAX_INDENT };

export const Indent = Extension.create({
  name: "indent",

  addKeymap() {
    return {
      "Mod-]": changeIndent(1),
      "Mod-[": changeIndent(-1),
    };
  },

  addCommands() {
    return {
      increaseIndent: () => changeIndent(1),
      decreaseIndent: () => changeIndent(-1),
      increaseTextIndent: () => changeTextIndent(TEXT_INDENT_STEP),
      decreaseTextIndent: () => changeTextIndent(-TEXT_INDENT_STEP),
      setTextIndent: (value: unknown) => {
        const px = typeof value === "number" ? value : 0;
        return (state, dispatch) => {
          const { $from, $to } = state.selection;
          let tr = state.tr;
          let changed = false;

          state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
            if (!node.isTextblock) return;
            if (!("textIndent" in node.attrs)) return;
            tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, textIndent: px });
            changed = true;
          });

          if (!changed) return false;
          if (dispatch) dispatch(tr);
          return true;
        };
      },
    };
  },

  addToolbarItems() {
    return [
      {
        command: "increaseIndent",
        label: "→",
        title: "Increase indent (⌘])",
        group: "indent",
        isActive: () => false,
      },
      {
        command: "decreaseIndent",
        label: "←",
        title: "Decrease indent (⌘[)",
        group: "indent",
        isActive: () => false,
      },
    ];
  },
});

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    indent: {
      /** Increase block indent by one step. */
      increaseIndent: () => ReturnType;
      /** Decrease block indent by one step (no-op when already at 0). */
      decreaseIndent: () => ReturnType;
    };
  }
}
