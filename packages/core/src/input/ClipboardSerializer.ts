import { DOMSerializer } from "prosemirror-model";
import type { Node as PmNode, Schema } from "prosemirror-model";
import type { EditorState, Selection } from "prosemirror-state";
import type { CopiedRange, CopyHtmlTransform } from "../extensions/types";

/**
 * Records how deeply the copied slice was open at each end, so a paste back into
 * an editor can rebuild the exact slice instead of guessing from tag shape.
 * Without it, HTML alone cannot distinguish "half a paragraph" from "a whole
 * paragraph" — both serialize to the same markup.
 *
 * The `openStart openEnd context` triple is ProseMirror's own clipboard
 * convention, so slices also round-trip with other ProseMirror-based editors.
 * The context field is always empty here: the full open path is serialized
 * rather than unwrapped, so there is no stripped ancestry to describe.
 */
export const SLICE_DATA_ATTR = "data-pm-slice";

/**
 * ClipboardSerializer — converts the current PM selection to clipboard payloads.
 *
 * Both the HTML and text forms read `state.selection.content()`, so every
 * selection kind serializes through one path: a text range yields its doc slice,
 * a selection that writes its own forms (a cell selection writes a table) is
 * asked for them. HTML uses ProseMirror's
 * `DOMSerializer` (each node/mark's `toDOM`), so marks, headings, alignment,
 * etc. round-trip into Word / Google Docs / Notion automatically.
 *
 * The markup then passes through the extensions' copy transforms
 * (`editor.getCopyHtmlTransforms()`). Returns null when the selection is collapsed
 * (nothing to copy).
 */
export function serializeSelectionToHtml(
  state: EditorState,
  schema: Schema,
  copyHtmlTransforms: readonly CopyHtmlTransform[],
): string | null {
  const sel = state.selection;
  if (sel.empty) return null;

  const serializer = DOMSerializer.fromSchema(schema);
  const container = document.createElement("div");
  const ranges = sel.ranges.map(({ $from, $to }) => ({ from: $from.pos, to: $to.pos })).sort((a, b) => a.from - b.from);
  const whole = { from: 0, to: state.doc.content.size };
  const ownHtml = ownClipboardForms(sel)?.html(serializer);
  if (ownHtml !== undefined && ownHtml !== null) {
    container.innerHTML = ownHtml;
    // A selection's own form holds what its ranges share, and nothing around it.
    const copied: CopiedRange = { doc: state.doc, ranges, within: sharedSpan(state.doc, ranges) };
    for (const transform of copyHtmlTransforms) transform(container, copied);
    return container.innerHTML;
  }
  const slice = sel.content();
  container.setAttribute(
    SLICE_DATA_ATTR,
    `${slice.openStart} ${slice.openEnd} []`,
  );
  container.appendChild(serializer.serializeFragment(slice.content));
  for (const transform of copyHtmlTransforms) transform(container, { doc: state.doc, ranges, within: whole });
  return container.outerHTML;
}

/** The span of the node that every range lies inside. */
function sharedSpan(doc: PmNode, ranges: readonly { from: number; to: number }[]): { from: number; to: number } {
  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  if (!first || !last) return { from: 0, to: doc.content.size };
  const $from = doc.resolve(first.from);
  const depth = $from.sharedDepth(last.to);
  return { from: $from.start(depth), to: $from.end(depth) };
}

/**
 * A selection's own clipboard forms, when it writes them: a cell selection
 * writes a table. A form that is not text is null, and the document's own
 * form is used instead.
 */
function ownClipboardForms(sel: Selection): { html(serializer: DOMSerializer): string | null; text(): string | null } | null {
  if (!("clipboardHtml" in sel) || typeof sel.clipboardHtml !== "function") return null;
  if (!("clipboardText" in sel) || typeof sel.clipboardText !== "function") return null;
  const { clipboardHtml, clipboardText } = sel;
  const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    html: (serializer) => textOrNull(clipboardHtml.call(sel, serializer)),
    text: () => textOrNull(clipboardText.call(sel)),
  };
}

/**
 * Plain-text (`text/plain`) form of the current selection: its own, when it
 * writes one (a cell selection writes tab-separated columns), or the document
 * text with block breaks.
 */
export function serializeSelectionToText(state: EditorState): string | null {
  const sel = state.selection;
  if (sel.empty) return null;
  const ownText = ownClipboardForms(sel)?.text();
  if (ownText !== undefined && ownText !== null) return ownText;
  return state.doc.textBetween(sel.from, sel.to, "\n");
}
