import { Mapping, type Transaction } from "@scrivr/core/pm";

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
  /** Points where they deleted text outright, each with how much: a replacement's text is not counted. */
  readonly takenOut: readonly { readonly at: number; readonly size: number }[];
};

export const NO_ROUND_TEXT: RoundText = { written: [], takenOut: [] };

/**
 * The text of the round before transaction `i`: each map of a recorded earlier
 * transaction, carried forward through every later map of the round, recorded
 * or not.
 */
export function roundTextBefore(trs: readonly Transaction[], i: number, recorded: (tx: Transaction) => boolean): RoundText {
  const maps = trs.slice(0, i).flatMap(tx => tx.mapping.maps.map(map => ({ map, recorded: recorded(tx) })));
  const written: Span[] = [];
  const foreign: Span[] = [];
  const takenOut: { at: number; size: number }[] = [];
  maps.forEach(({ map, recorded }, m) => {
    const later = new Mapping(maps.slice(m + 1).map(entry => entry.map));
    map.forEach((from, to, start, end) => {
      if (end > start) {
        const span = { from: later.map(start, 1), to: later.map(end, -1) };
        if (span.to > span.from) (recorded ? written : foreign).push(span);
      } else if (to > from && recorded) {
        takenOut.push({ at: later.map(start, 1), size: to - from });
      }
    });
  });
  // A span carried through a later insertion inside it stretches over that
  // text; what an unrecorded transaction wrote there is not the round's.
  const own = written.flatMap(span => without(span, foreign));
  return own.length || takenOut.length ? { written: own, takenOut } : NO_ROUND_TEXT;
}

/** `span` with every one of `holes` cut out of it. */
function without(span: Span, holes: readonly Span[]): Span[] {
  return holes.reduce<Span[]>(
    (pieces, hole) => pieces.flatMap(piece =>
      hole.to <= piece.from || piece.to <= hole.from
        ? [piece]
        : [{ from: piece.from, to: hole.from }, { from: hole.to, to: piece.to }].filter(({ from, to }) => to > from)),
    [span],
  );
}

/** The round's text as positions in the document before step `k` of `tx`: carried through its earlier steps. */
export function roundTextAtStep(text: RoundText, tx: Transaction, k: number): RoundText {
  if (text === NO_ROUND_TEXT || k === 0) return text;
  const own = new Mapping(tx.mapping.maps.slice(0, k));
  return {
    written: text.written.map(({ from, to }) => ({ from: own.map(from, 1), to: own.map(to, -1) })).filter(({ from, to }) => to > from),
    takenOut: text.takenOut.map(({ at, size }) => ({ at: own.map(at, 1), size })),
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
