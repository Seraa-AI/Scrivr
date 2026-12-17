import { COLLAB_SYNC_META, NORMALIZATION_META } from "@scrivr/core";
import { EditorState, Mapping, PluginKey, ReplaceStep, Transaction } from "@scrivr/core/pm";

import { getAction, TrackChangesAction } from "../actions";
import {
  contentSteps,
  groupIndentationSteps,
  groupMoveSteps,
  movesMoveShadow,
  passThroughMeta,
  trackingRefusal,
  trFromHistory,
} from "./transactionProcessing";
import { createNewPendingAttrs, ownerOf } from "../helpers";
import { listMovesOnly, recordListChange } from "../lib/listChange";
import { composeGesture, splitAtInsertionEdges } from "./composeGesture";
import type { ReplayedSelection } from "./carrySelectionThroughReplay";
import type { ReplayedTransaction, RoundReplay } from "./replayBridge";
import type { PastedMove } from "../lib/cutAndPaste";
import { TrackingRefusal, TrackingResult, TrTrackingContext } from "../types";
import { trackTransaction } from "./trackTransaction";

export type TrackingOutcome =
  | { kind: "skipped" }
  | { kind: "tracked"; tr: Transaction; result: Extract<TrackingResult, { status: "tracked" }> }
  | { kind: "refused"; result: Extract<TrackingResult, { status: "refused" }> };

/** An edit a collaborator made, arriving through sync. */
export const fromCollaborator = (tx: Transaction) =>
  !!tx.getMeta(COLLAB_SYNC_META) ||
  tx.getMeta("y-sync$") !== undefined ||
  tx.getMeta("isRemote") !== undefined ||
  tx.getMeta("pointer") !== undefined;

/** Edits nobody authored, or that are someone else's to record. */
export function untracked(tx: Transaction, skipTrsWithMetas: (PluginKey | string)[]) {
  const wasAppended: Transaction | undefined = tx.getMeta("appendedTransaction");
  return (
    !tx.docChanged ||
    skipTrsWithMetas.some(meta => tx.getMeta(meta) || wasAppended?.getMeta(meta)) ||
    !!getAction(tx, TrackChangesAction.skipTrack) ||
    !!(wasAppended && getAction(wasAppended, TrackChangesAction.skipTrack)) ||
    trFromHistory(tx) ||
    fromCollaborator(tx) ||
    // Initial load
    tx.getMeta("initialContent") === true ||
    wasAppended?.getMeta("initialContent") === true ||
    !!tx.getMeta(NORMALIZATION_META) ||
    // Pagination
    tx.getMeta("inserting") !== undefined ||
    tx.getMeta("deleting") !== undefined ||
    !!(wasAppended && tx.getMeta("origin") === "paragraphs")
  );
}

/**
 * The gesture as it is recorded: a step straddling an insertion's edge is split
 * there and the gesture composed again, at most once per step.
 */
function recordableGesture(tx: Transaction, oldState: EditorState) {
  let gesture = tx;
  let composition = composeGesture(gesture);
  for (let splits = 0; composition.straddle && splits < tx.steps.length; splits++) {
    const split = splitAtInsertionEdges(gesture, composition.straddle, oldState);
    if (!split) break;
    gesture = split;
    composition = composeGesture(gesture);
  }
  return { gesture, composition };
}

/**
 * The edges, in the document before step `k`, of text the round's earlier
 * transactions wrote, and the points where they took text out.
 */
function edgesOfThisRound(tx: Transaction, k: number, earlier: Mapping): number[] {
  const own = new Mapping(tx.mapping.maps.slice(0, k));
  const edges: number[] = [];
  earlier.maps.forEach((map, j) => {
    const rest = new Mapping(earlier.maps.slice(j + 1));
    map.forEach((from, to, start, end) => {
      if (end > start) edges.push(own.map(rest.map(start, 1), 1), own.map(rest.map(end, -1), -1));
      else if (to > from) edges.push(own.map(rest.map(start, 1), 1));
    });
  });
  return edges;
}

/**
 * The transaction with each step that takes out text the round's earlier
 * transactions wrote, together with text that was there before, split at that
 * text's edges. Only the part that was there before is struck; the rest was
 * never in the document. A step is split, too, where an earlier transaction
 * took text out inside it: each piece is struck on its own side of that text.
 */
function splitAtTextOfThisRound(tx: Transaction, earlier: Mapping, oldState: EditorState): Transaction {
  if (earlier.maps.length === 0) return tx;
  let split = tx;
  for (let k = 0; k < split.steps.length; k++) {
    const step = split.steps[k];
    if (!(step instanceof ReplaceStep) || step.from >= step.to) continue;
    const edges = edgesOfThisRound(split, k, earlier).filter(edge => step.from < edge && edge < step.to);
    if (!edges.length) continue;
    const cut = splitAtInsertionEdges(split, { step: k, edges }, oldState);
    // A step that can't be cut, such as one across blocks, is recorded whole,
    // and so is the rest: the pieces' positions would no longer line up.
    if (!cut) return split;
    // Past the pieces just made: each is already cut at every edge inside it.
    k += cut.steps.length - split.steps.length;
    split = cut;
  }
  return split;
}

const OVERLAPPING_STEPS: TrackingRefusal = { reason: "overlapping-steps" };
const MOVED_MOVE_SHADOW: TrackingRefusal = { reason: "moved-move-shadow" };

const refusalOf = ({ gesture, composition }: ReturnType<typeof recordableGesture>): TrackingRefusal | null =>
  trackingRefusal(gesture.steps) ??
  (composition.straddle ? OVERLAPPING_STEPS : null) ??
  (movesMoveShadow(gesture) ? MOVED_MOVE_SHADOW : null);

/**
 * Why tracking could not record this edit, or null when it can or need not.
 * Asked before the edit is applied, so an edit that would land unrecorded can
 * be stopped instead.
 */
export function gestureRefusal(
  tx: Transaction,
  oldState: EditorState,
  skipTrsWithMetas: (PluginKey | string)[],
): TrackingRefusal | null {
  if (untracked(tx, skipTrsWithMetas)) return null;
  const refusal = refusalOf(recordableGesture(tx, oldState));
  return refusal && !listMovesOnly(tx) ? refusal : null;
}

export function trackChanges(
  tx: Transaction,
  createdTr: Transaction,
  oldState: EditorState,
  userID: string,
  skipTrsWithMetas: (PluginKey | string)[],
  replayedSelection: ReplayedSelection,
  landing: Mapping,
  earlierInRound: Mapping,
  round: RoundReplay,
  replayed: ReplayedTransaction,
  pastedMove?: PastedMove,
  operationId?: string,
): TrackingOutcome {
  if (untracked(tx, skipTrsWithMetas)) return { kind: "skipped" };

  // Moving blocks between lists changes where they sit, not what they say, so
  // it is recorded on the blocks rather than replayed step by step.
  const listMoves = listMovesOnly(tx);
  if (listMoves) {
    const landed = listMoves.map(move => ({ ...move, pos: landing.map(move.pos) }));
    recordListChange(landed, createdTr, createNewPendingAttrs(tx.time, userID, operationId));
    return {
      kind: "tracked",
      tr: passThroughMeta(tx, createdTr),
      result: { status: "tracked", steps: contentSteps(tx.steps).length, elapsedMs: 0 },
    };
  }

  const { gesture, composition } = recordableGesture(splitAtTextOfThisRound(tx, earlierInRound, oldState), oldState);
  const trContext: TrTrackingContext = {
    action: getAction(tx, TrackChangesAction.indentationAction)?.action,
    stepsByGroupIDMap: new Map(),
    textMoves: new Map(),
    ...(pastedMove ? { pastedMove } : {}),
    replayBridge: landing,
    roundStart: earlierInRound.invert(),
    round,
    replayed,
    composition,
    replayedSelection,
  };

  groupMoveSteps(gesture, trContext, ownerOf(userID, operationId));
  groupIndentationSteps(gesture, trContext);

  const steps = contentSteps(tx.steps).length;
  // The plugin stops these before they apply; this keeps tracking from ever
  // writing a gesture it cannot record.
  const refusal = refusalOf({ gesture, composition });
  if (refusal) return { kind: "refused", result: { status: "refused", ...refusal, steps } };

  replayed.maps = gesture.mapping.maps;
  const startedAt = Date.now();
  const tr = trackTransaction(gesture, oldState, createdTr, userID, trContext, operationId);
  return {
    kind: "tracked",
    tr,
    result: { status: "tracked", steps, elapsedMs: Date.now() - startedAt },
  };
}
