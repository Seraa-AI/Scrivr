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

/**
 * Where a step from `current` lands: between 0 and `cap`, but never moved the
 * other way. A negative length from Word stays put going down, and one past
 * the cap going up.
 */
const stepWithin = (current: number, next: number, cap: number): number =>
  Math.max(Math.min(0, current), Math.min(Math.max(current, cap), next));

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
      const next = stepWithin(current, steps * INDENT_STEP, MAX_INDENT * INDENT_STEP);
      if (next === current) return;
      // The legacy step folds into the length.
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
      const next = stepWithin(current, current + delta, MAX_INDENT * TEXT_INDENT_STEP);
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
      /** Move the block indent to the next 24px step, up to eight. */
      increaseIndent: () => ReturnType;
      /** Move the block indent to the previous 24px step; never below 0, and a negative indent stays put. */
      decreaseIndent: () => ReturnType;
    };
  }
}
