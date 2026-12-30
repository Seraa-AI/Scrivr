import { NORMALIZATION_META } from "@scrivr/core";
import { Mapping, type StepMap, type Transaction } from "@scrivr/core/pm";

/** A range of the document. */
type Span = { readonly from: number; readonly to: number };

/**
 * What the round's earlier recorded transactions did to the text, as positions
 * in the document the transaction being tracked starts from. Only transactions
 * tracking records count: text a collaborator, a review or a skipped host edit
 * wrote was there to be struck like any other.
 */
export type RoundText = {
  /** Text they wrote that is still there. It was never in the document the round started from. */
  readonly written: readonly Span[];
  /** Points where they took text out, each with how much: a replacement's at the end of what it wrote. */
  readonly takenOut: readonly { readonly at: number; readonly size: number }[];
};

export const NO_ROUND_TEXT: RoundText = { written: [], takenOut: [] };

/**
 * The text of the round before transaction `i`, carried map by map through
 * the rest of the round. Each span is carried piece by piece: what any later
 * map inserts inside it, recorded or not, is cut out of it, so text written
 * into the round's text by an edit tracking doesn't record still counts
 * as text that was there.
 */
export function roundTextBefore(trs: readonly Transaction[], i: number, recorded: ReadonlySet<Transaction>): RoundText {
  let written: Span[] = [];
  let takenOut: { at: number; size: number }[] = [];
  for (const tx of trs.slice(0, i)) {
    const own = recorded.has(tx);
    for (const map of tx.mapping.maps) {
      const inserted: Span[] = [];
      const removed: { at: number; size: number }[] = [];
      map.forEach((from, to, start, end) => {
        if (end > start) inserted.push({ from: start, to: end });
        // A replacement's struck text goes back after what it inserted.
        if (to > from) removed.push({ at: end, size: to - from });
      });
      written = carried(written, map, inserted);
      takenOut = takenOut.map(({ at, size }) => ({ at: pointThrough([map], at), size }));
      if (own) {
        written.push(...inserted);
        takenOut.push(...removed);
      }
    }
  }
  return written.length || takenOut.length ? { written, takenOut } : NO_ROUND_TEXT;
}

/**
 * What transactions of the round that tracking didn't record inserted and is
 * still there, as positions in the document the round ended in. Text written
 * over the reader's own, or by a repair such as a block's new id, is still the
 * reader's.
 */
export function untrackedWriting(trs: readonly Transaction[], recorded: ReadonlySet<Transaction>): readonly Span[] {
  let written: Span[] = [];
  for (const tx of trs) {
    const others = !recorded.has(tx) && !tx.getMeta(NORMALIZATION_META);
    for (const map of tx.mapping.maps) {
      const inserted: Span[] = [];
      const added: Span[] = [];
      map.forEach((from, to, start, end) => {
        if (end > start) inserted.push({ from: start, to: end });
        if (end > start && from === to && others) added.push({ from: start, to: end });
      });
      written = [...carried(written, map, inserted), ...added];
    }
  }
  return written;
}

/** `spans` after `map`, without what it `inserted` inside them. */
const carried = (spans: readonly Span[], map: StepMap, inserted: readonly Span[]): Span[] =>
  spans.flatMap(({ from, to }) => without({ from: map.map(from, 1), to: map.map(to, -1) }, inserted));

/** `span` with every one of `holes` cut out of it. */
function without(span: Span, holes: readonly Span[]): Span[] {
  return holes.reduce<Span[]>(
    (pieces, hole) => pieces.flatMap(piece =>
      hole.to <= piece.from || piece.to <= hole.from
        ? [piece]
        : [{ from: piece.from, to: hole.from }, { from: hole.to, to: piece.to }]),
    [span],
  ).filter(({ from, to }) => to > from);
}

/**
 * Where a point the round took text out at is after `maps`. It stays in front
 * of what is inserted at it, as the struck text does, so a deletion ending
 * there still meets it. A replacement around it strikes that text too, and
 * struck text goes after what replaces it.
 */
const pointThrough = (maps: readonly StepMap[], at: number): number =>
  maps.reduce((pos, map) => map.map(pos, map.mapResult(pos).deletedAcross ? 1 : -1), at);

/** The round's text as positions in the document before step `k` of `tx`: carried through its earlier steps. */
export function roundTextAtStep(text: RoundText, tx: Transaction, k: number): RoundText {
  if (text === NO_ROUND_TEXT || k === 0) return text;
  const own = new Mapping(tx.mapping.maps.slice(0, k));
  return {
    written: text.written.map(({ from, to }) => ({ from: own.map(from, 1), to: own.map(to, -1) })).filter(({ from, to }) => to > from),
    takenOut: text.takenOut.map(({ at, size }) => ({ at: pointThrough(own.maps, at), size })),
  };
}

/** The edges of the round's text and the points where it took text out. */
export const roundEdges = (text: RoundText): number[] =>
  [...text.written.flatMap(({ from, to }) => [from, to]), ...text.takenOut.map(({ at }) => at)];

/** Is all of `from`–`to` text the round wrote? */
export function isRoundText(text: RoundText, from: number, to: number): boolean {
  if (from >= to) return false;
  let reached = from;
  for (const span of [...text.written].sort((a, b) => a.from - b.from)) {
    if (span.from > reached) break;
    reached = Math.max(reached, span.to);
    if (reached >= to) return true;
  }
  return false;
}

/** Does `from`–`to` take out any of the round's text, or reach a point where it took text out? */
export const touchesRoundText = (text: RoundText, from: number, to: number): boolean =>
  text.written.some(span => span.from < to && from < span.to) || text.takenOut.some(({ at }) => from <= at && at <= to);

/** How much text the round took out at `pos`. */
export const takenOutAt = (text: RoundText, pos: number): number =>
  text.takenOut.reduce((size, out) => (out.at === pos ? size + out.size : size), 0);
