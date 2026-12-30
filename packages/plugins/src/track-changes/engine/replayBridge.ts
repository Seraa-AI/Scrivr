import { Mapping, StepMap, type Step, type Transaction } from "@scrivr/core/pm";

import type { ReplayedSelection } from "./carrySelectionThroughReplay";

/**
 * Entering an iteration the bridge maps `docs[i+1]` into the replayed document;
 * leaving it, `docs[i]`. Every step kind advances it. The first replay map
 * mirrors the source step's own, because trackers begin by inverting the source
 * step. A step the replay declined still happened in the source, so its map
 * stays in the chain.
 */
export function advanceBridge(
  step: Step,
  previous: Mapping,
  newTr: Transaction,
  replayStart: number,
) {
  const bridge = new Mapping([step.getMap()]);
  bridge.appendMapping(previous);
  if (newTr.mapping.maps.length > replayStart) {
    bridge.appendMap(newTr.mapping.maps[replayStart]!, 0);
    for (let j = replayStart + 1; j < newTr.mapping.maps.length; j++) {
      bridge.appendMap(newTr.mapping.maps[j]!);
    }
  }
  return bridge;
}

type Range = { from: number; to: number; newFrom: number; newTo: number };

/** The ranges a map replaces, each with where it lands. */
function rangesOf(map: StepMap): Range[] {
  const ranges: Range[] = [];
  map.forEach((from, to, newFrom, newTo) => ranges.push({ from, to, newFrom, newTo }));
  return ranges;
}

/**
 * Does map `writeBack` put back exactly what map `undo` took away, at the same
 * place? Only then are the two mirrors. A mirror carries a position inside what
 * the undo took away across to the write-back, so the write-back must start
 * where that was and insert as much of it; what the undo put back in its place,
 * such as text the key replaced, doesn't enter into it. `diffChangeSteps` can
 * trim or reopen a write-back after it was paired, and pairing a map with an
 * undo of another size moves positions near it: history would then group a
 * paste with the key typed after it, and undo both at once.
 */
export function mirrorsUndo(mapping: Mapping, writeBack: number, undo: number): boolean {
  const written = rangesOf(mapping.maps[writeBack]!);
  const undone = rangesOf(mapping.maps[undo]!);
  if (written.length !== 1 || undone.length !== 1) return false;
  const [w, u] = [written[0]!, undone[0]!];
  const at = mapping.slice(undo + 1, writeBack).map(u.newFrom, -1);
  const insertsOnly = w.to === w.from;
  return w.from === at && insertsOnly && w.newTo - w.newFrom === u.to - u.from;
}

/**
 * `Mapping.setMirror`, which `appendMap(map, mirrors)` calls. prosemirror-transform
 * leaves it out of its typings, and nothing public adds a mirror to a map a step
 * already wrote.
 */
type MirrorableMapping = Mapping & { setMirror(n: number, m: number): void };

const canSetMirror = (mapping: Mapping): mapping is MirrorableMapping =>
  "setMirror" in mapping && typeof mapping.setMirror === "function";

/**
 * Declares each write-back the mirror of the undo it follows, on the
 * transaction's own mapping. Mapped through the undo alone, typed text comes out
 * empty; with its mirror it comes out where it was written back. History maps
 * the range it groups keys by through this mapping, so without mirrors each
 * tracked key starts a new undo step.
 */
export function mirrorWriteBacks(tr: Transaction, restamps: ReadonlyMap<number, number>) {
  const mapping = tr.mapping;
  if (!canSetMirror(mapping)) return;
  for (const [writeBack, undo] of restamps) mapping.setMirror(writeBack, undo);
}

/** A map's ranges in the flat form `StepMap` is built from: `StepMap.ranges` is internal. */
const flatRanges = (map: StepMap) =>
  rangesOf(map).flatMap(({ from, to, newFrom, newTo }) => [from, to - from, newTo - newFrom]);

/** See `pointsBeforeLaterEdits`. */
class KeepBefore extends StepMap {
  override mapResult(pos: number) {
    return super.mapResult(pos, -1);
  }
  override map(pos: number) {
    return super.map(pos, -1);
  }
}

/**
 * Marks a map of a transaction later in the round than the one being replayed,
 * so `pointsBeforeLaterEdits` can keep points in front of it. It is found by
 * `instanceof`, so the bridge must pass the map itself along, as `slice` and
 * `appendMapping` do. Never built for an empty map: `StepMap`'s constructor
 * hands back its shared `StepMap.empty` for one.
 */
export class LaterEditMap extends StepMap {
  readonly keepingBefore: StepMap;
  constructor(map: StepMap) {
    const ranges = flatRanges(map);
    super(ranges);
    this.keepingBefore = new KeepBefore(ranges);
  }
}

/**
 * The bridge, but a point stays in front of what a later transaction of the
 * round inserted at it (assoc -1 through that transaction's maps). That edit
 * was made once the point's own text was in place, so it belongs after it:
 * TrailingNode's paragraph after a block pasted or moved to the end of the
 * document.
 */
export function pointsBeforeLaterEdits(bridge: Mapping): Mapping {
  if (!bridge.maps.some(map => map instanceof LaterEditMap)) return bridge;
  const out = new Mapping();
  bridge.maps.forEach((map, i) => {
    // `getMirror` answers from either half of a pair; add each pair once, from its later half.
    const mirror = bridge.getMirror(i);
    out.appendMap(map instanceof LaterEditMap ? map.keepingBefore : map, mirror !== undefined && mirror < i ? mirror : undefined);
  });
  return out;
}

/**
 * A transaction of the round as the replay walked it. Tracking fills both in
 * as it records the transaction; one it skips keeps its own maps and no undos.
 */
export type ReplayedTransaction = {
  /** Its steps' maps: its own, until tracking records it as split into pieces. */
  maps: readonly StepMap[];
  /** Per step, the index in the replay of the map that undid it, when one was written. */
  undos: (number | undefined)[];
};

/**
 * One round as the replay walks it: its transactions as dispatched and as
 * replayed, which of them tracking records, how the replay moved the
 * selection, and the steps whose text had no place to go back to yet.
 */
export type RoundReplay = {
  readonly dispatched: readonly Transaction[];
  /** The transactions tracking has recorded so far: what any other wrote was there to be struck. */
  readonly recorded: Set<Transaction>;
  readonly selection: ReplayedSelection;
  readonly replayed: readonly ReplayedTransaction[];
  readonly unplaced: { transaction: ReplayedTransaction; step: number; putBack: (bridge: Mapping) => void }[];
};

type EditAhead = { map: StepMap; later: boolean; undo: number | undefined };

/**
 * Maps a document of the round into the replay: through the edits made after
 * it, then the replay. An edit from a later transaction is marked as one, for
 * `pointsBeforeLaterEdits`. Each edit is mirrored with the undo the replay
 * wrote for it, and each write-back in the replay with the undo it answers,
 * so a position inside text that was taken out comes back where it stood.
 */
function throughEditsAhead(ahead: readonly EditAhead[], round: RoundReplay, replay: Transaction): Mapping {
  const kept = ahead.filter(({ map }) => map !== StepMap.empty);
  const bridge = new Mapping();
  kept.forEach(({ map, undo, later }) =>
    bridge.appendMap(later ? new LaterEditMap(map) : map, undo === undefined ? undefined : kept.length + undo));
  replay.mapping.maps.forEach((map, j) => {
    const undo = round.selection.restamps.get(j);
    bridge.appendMap(map, undo === undefined ? undefined : kept.length + undo);
  });
  return bridge;
}

/**
 * Where transaction `index` of the round landed in the replay. Its steps are
 * positions in the document it produced; the transactions after it in the
 * round moved that text, and the replay so far moved it again. Replayed
 * without this, a host's edit in front of the reader's shifts the reader's
 * edit onto text they never touched.
 */
export function landing(round: RoundReplay, index: number, replay: Transaction): Mapping {
  const ahead = round.replayed.slice(index + 1).flatMap(({ maps }) =>
    // Not replayed yet, so none has an undo to pair with.
    maps.map(map => ({ map, undo: undefined, later: true })));
  return throughEditsAhead(ahead, round, replay);
}

/**
 * Maps the document after `step` of `transaction` into the replay once the
 * whole round is replayed: through the transaction's later steps and the
 * round's later transactions, each paired with the undo the replay wrote for
 * it, so a block a later step took out can go back where it stood.
 */
export function bridgeAfterRound(round: RoundReplay, transaction: ReplayedTransaction, step: number, replay: Transaction): Mapping {
  const at = round.replayed.indexOf(transaction);
  const ahead = [
    ...transaction.maps.map((map, k) => ({ map, undo: transaction.undos[k], later: false })).slice(step + 1),
    ...round.replayed.slice(at + 1).flatMap(later =>
      later.maps.map((map, k) => ({ map, undo: later.undos[k], later: true }))),
  ];
  return throughEditsAhead(ahead, round, replay);
}
