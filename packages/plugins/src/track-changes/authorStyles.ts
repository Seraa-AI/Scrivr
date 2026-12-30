import { NORMALIZATION_META } from "@scrivr/core";
import { Plugin, type Node, type Transaction } from "@scrivr/core/pm";

import { OWN_UNDO_META } from "../collaboration/syncMeta";
import { createdAtOf } from "./changeCovering";
import { fromCollaborator } from "./engine/trackChanges";
import { trackChangesPluginKey } from "./engine/trackChangesPlugin";
import type { TrackedChange } from "./types";

/**
 * One colour per author, for everything they add or remove; moves and
 * formatting keep their own colours. Measured (CIE76 ΔE):
 * any two at least 20 apart, so authors tell apart; at least 15 from a move,
 * which is also told by its two lines; at least 40 from the formatting and
 * conflict ambers; at least 8 from every default `Color` swatch, so an
 * insertion never reads as coloured text; and at least 3:1 against white and
 * against its own wash, as a line must be. Exported for the painter and the
 * palette test, and kept out of the package's index.
 */
export const AUTHOR_COLORS: readonly [string, ...string[]] = [
  "#155e75", "#1d4ed8", "#0891b2", "#78350f", "#991b1b", "#6d28d9", "#0d9488", "#3d9900", "#44403c",
  "#4d7c0f", "#065f46", "#0369a1", "#c026d3", "#e11d48", "#86198f", "#db2777", "#9d174d",
];

/** Line styles that tell apart authors past the palette: solid for the first round of colours, then dashed, then dotted. */
const AUTHOR_DASHES: readonly [readonly number[], ...(readonly number[])[]] = [[], [4, 2], [1.5, 2]];

/** How an author's changes are drawn: their colour, and the line style of their underlines, strikes and frames. */
export interface AuthorStyle {
  color: string;
  dash: readonly number[];
}

/** The author of a record with none. */
export const UNKNOWN_AUTHOR = "unknown";

const authorOf = (change: TrackedChange) => change.dataTracked.authorID ?? UNKNOWN_AUTHOR;

/**
 * The palette index an author prefers: a 32-bit FNV-1a hash of their id, the
 * same on every client. A hash rather than their place in the order, so an
 * author tends to keep one colour from document to document.
 */
function preferredSlot(authorID: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < authorID.length; i++) hash = Math.imul(hash ^ authorID.charCodeAt(i), 0x01000193) >>> 0;
  return hash % AUTHOR_COLORS.length;
}

/**
 * The document attribute that holds the order authors were given their colours
 * in: a list of their ids, or null while the pending changes alone still tell it.
 */
export const AUTHOR_ORDER_ATTR = "suggestionAuthors";

/** The order the document holds; a synced one may hold anything. */
function storedOrder(doc: Node): string[] {
  const stored: unknown = doc.attrs[AUTHOR_ORDER_ATTR];
  return Array.isArray(stored) ? stored.filter((author) => typeof author === "string") : [];
}

/**
 * The document's authors in the order they are given their colours: those the
 * document lists, then the others by the earliest `createdAt` among their
 * records in `changes`, then by id.
 */
export function authorOrder(doc: Node, changes: readonly TrackedChange[]): string[] {
  const arrivals = new Map<string, number>();
  for (const change of changes) {
    const author = authorOf(change);
    arrivals.set(author, Math.min(arrivals.get(author) ?? Infinity, createdAtOf(change)));
  }
  const arrived = [...arrivals].sort(([a, at], [b, bt]) => at - bt || (a < b ? -1 : a > b ? 1 : 0)).map(([author]) => author);
  return [...new Set([...storedOrder(doc), ...arrived])];
}

/**
 * Each author's style, given the authors in order: each takes its preferred
 * colour, or the next free one, solid while any is free, then dashed, then
 * dotted. An author later in the order never moves one before them. When every
 * style is taken, styles repeat.
 */
export function authorStyles(authors: readonly string[]): ReadonlyMap<string, AuthorStyle> {
  const colors = AUTHOR_COLORS.length;
  const slots = colors * AUTHOR_DASHES.length;
  const taken = new Set<number>();
  const styles = new Map<string, AuthorStyle>();
  for (const author of authors) {
    if (taken.size === slots) taken.clear();
    const preferred = preferredSlot(author);
    // The probe walks every colour of one line style before the next style.
    const slotOf = (probe: number) => Math.floor(probe / colors) * colors + (preferred + probe) % colors;
    let probe = 0;
    while (taken.has(slotOf(probe))) probe++;
    const slot = slotOf(probe);
    taken.add(slot);
    styles.set(author, {
      color: AUTHOR_COLORS[slot % colors] ?? AUTHOR_COLORS[0],
      dash: AUTHOR_DASHES[Math.floor(slot / colors)] ?? AUTHOR_DASHES[0],
    });
  }
  return styles;
}

/** An edit this editor made: a collaborator's editor writes the order for its own. */
const isOwnEdit = (tr: Transaction) => {
  const root = dispatched(tr);
  return !fromCollaborator(root) || root.getMeta(OWN_UNDO_META) === true;
};

/** The transaction that was dispatched: `tr`, or the one it was appended to. */
function dispatched(tr: Transaction): Transaction {
  const root: Transaction | undefined = tr.getMeta("appendedTransaction");
  return root ?? tr;
}

/**
 * Keeps each author's colour while they have changes in the document. Where
 * two authors prefer one colour, who came first decides who has it, so the
 * order is written down by the edit that brings them together, an undo or redo
 * in a shared document included: from then on nobody's undo or decision can
 * move the other's. An editor clears it with the last change it decides. Two
 * deciding the last ones apart leave it behind, which no seal reads
 * (`bookkeeping`).
 */
export const authorOrderPlugin = () =>
  new Plugin({
    appendTransaction(trs, oldState, newState) {
      if (!trs.some((tr) => tr.docChanged && isOwnEdit(tr))) return null;
      const before = trackChangesPluginKey.getState(oldState)?.changeSet.changes;
      const after = trackChangesPluginKey.getState(newState)?.changeSet.changes;
      if (!before || !after) return null;
      const write = (order: string[] | null) =>
        newState.tr.setDocAttribute(AUTHOR_ORDER_ATTR, order).setMeta(NORMALIZATION_META, true);

      if (after.length === 0) return newState.doc.attrs[AUTHOR_ORDER_ATTR] === null ? null : write(null);

      const listed = storedOrder(newState.doc);
      // A document opened over another takes nothing of the one it replaces.
      const opened = trs.some((tr) => dispatched(tr).getMeta("initialContent") === true);
      const were = opened ? [] : authorOrder(oldState.doc, before);
      const order = [...new Set([...listed, ...were, ...authorOrder(newState.doc, after)])];
      const styles = authorStyles(order);
      const displaced = order.some((author) => {
        const style = styles.get(author);
        const alone = authorStyles([author]).get(author);
        return style?.color !== alone?.color || style?.dash !== alone?.dash;
      });
      return displaced && order.length > listed.length ? write(order) : null;
    },
  });
