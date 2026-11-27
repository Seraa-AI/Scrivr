import { Mapping, type Step, type Transaction } from "@scrivr/core/pm";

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
