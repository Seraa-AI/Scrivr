import { COLLAB_SYNC_META, NORMALIZATION_META } from "@scrivr/core";
import { EditorState, PluginKey, ReplaceStep, Selection, Slice, Transaction } from "@scrivr/core/pm";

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
import { composeGesture, splitAtEdges } from "./composeGesture";
import { landing, type RoundReplay } from "./replayBridge";
import { roundEdges, roundTextAtStep, roundTextBefore, touchesRoundText, type RoundText } from "./roundText";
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
    const split = splitAtEdges(gesture, composition.straddle, oldState);
    if (!split) break;
    gesture = split;
    composition = composeGesture(gesture);
  }
  return { gesture, composition };
}

/**
 * The transaction with step `k`, a replacement of inline text within one
 * block, written as its deletion and then its insertion. Null when it is not
 * such a step, or `tr` does not start from `state`.
 */
function deletionThenInsertion(tr: Transaction, k: number, state: EditorState): Transaction | null {
  const step = tr.steps[k];
  if (!(step instanceof ReplaceStep) || step.from >= step.to || step.slice.size === 0 || !state.doc.eq(tr.docs[0]!)) return null;
  const doc = tr.docs[k]!;
  const inlineInOneBlock = step.slice.openStart === 0 && step.slice.openEnd === 0 &&
    !!step.slice.content.firstChild?.isInline && doc.resolve(step.from).sameParent(doc.resolve(step.to));
  if (!inlineInOneBlock) return null;
  const split = state.tr.setTime(tr.time);
  for (let i = 0; i < tr.steps.length; i++) {
    const pieces = i === k ? [new ReplaceStep(step.from, step.to, Slice.empty), new ReplaceStep(step.from, step.from, step.slice)] : [tr.steps[i]!];
    for (const piece of pieces) if (split.maybeStep(piece).failed) return null;
  }
  if (tr.selectionSet) split.setSelection(Selection.fromJSON(split.doc, tr.selection.toJSON()));
  for (const action of Object.values(TrackChangesAction)) {
    if (tr.getMeta(action) !== undefined) split.setMeta(action, tr.getMeta(action));
  }
  return passThroughMeta(tr, split);
}

/**
 * The transaction cut where it meets the round's text, so that what the round
 * wrote is never struck and what was there before is struck in its place:
 *
 * - A replacement that takes out any of the round's text, or reaches a point
 *   where the round took text out, is
 *   written as its deletion then its insertion. Its deletion is then recorded
 *   as any deletion is: nothing for the round's own text, and text that was
 *   there before struck in the order the letters stood. Its insertion is
 *   recorded where it landed.
 * - A deletion is split at the round's edges inside it, and where the round
 *   took text out inside it: each piece is struck, or not, on its own.
 *
 * A step that can't be cut so, such as one across blocks, is recorded whole.
 * The steps after it still line up, so they are still cut.
 */
function splitAtTextOfThisRound(tx: Transaction, text: RoundText, oldState: EditorState): Transaction {
  if (roundEdges(text).length === 0) return tx;
  let split = tx;
  for (let k = 0; k < split.steps.length; k++) {
    const step = split.steps[k];
    if (!(step instanceof ReplaceStep) || step.from >= step.to) continue;
    const atStep = roundTextAtStep(text, split, k);
    if (step.slice.size > 0) {
      if (!touchesRoundText(atStep, step.from, step.to)) continue;
      const cut = deletionThenInsertion(split, k, oldState);
      // The deletion, now step k, is cut at the round's edges next.
      if (cut) { split = cut; k--; }
      continue;
    }
    const inside = roundEdges(atStep).filter(edge => step.from < edge && edge < step.to);
    if (!inside.length) continue;
    const cut = splitAtEdges(split, { step: k, edges: inside }, oldState);
    if (!cut) continue;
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

/** Records transaction `index` of the round into `createdTr`, where it landed. */
export function trackChanges(
  round: RoundReplay,
  index: number,
  createdTr: Transaction,
  oldState: EditorState,
  userID: string,
  skipTrsWithMetas: (PluginKey | string)[],
  pastedMove?: PastedMove,
  operationId?: string,
): TrackingOutcome {
  const tx = round.trs[index]!;
  if (untracked(tx, skipTrsWithMetas)) return { kind: "skipped" };
  const replayBridge = landing(round, index, createdTr);
  const replayed = round.transactions[index]!;

  // Moving blocks between lists changes where they sit, not what they say, so
  // it is recorded on the blocks rather than replayed step by step.
  const listMoves = listMovesOnly(tx);
  if (listMoves) {
    const landed = listMoves.map(move => ({ ...move, pos: replayBridge.map(move.pos) }));
    recordListChange(landed, createdTr, createNewPendingAttrs(tx.time, userID, operationId));
    return {
      kind: "tracked",
      tr: passThroughMeta(tx, createdTr),
      result: { status: "tracked", steps: contentSteps(tx.steps).length, elapsedMs: 0 },
    };
  }

  const roundText = roundTextBefore(round.trs, index, round.recorded);
  const { gesture, composition } = recordableGesture(splitAtTextOfThisRound(tx, roundText, oldState), oldState);
  const trContext: TrTrackingContext = {
    action: getAction(tx, TrackChangesAction.indentationAction)?.action,
    stepsByGroupIDMap: new Map(),
    textMoves: new Map(),
    ...(pastedMove ? { pastedMove } : {}),
    replayBridge,
    roundText,
    round,
    replayed,
    composition,
    replayedSelection: round.selection,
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
