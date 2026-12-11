import { Node, Slice } from "@scrivr/core/pm";
import { Transaction } from "@scrivr/core/pm";
import { isHistoryTransaction } from "@scrivr/core/pm";
import {
  AddMarkStep,
  AddNodeMarkStep,
  AttrStep,
  DocAttrStep,
  RemoveMarkStep,
  RemoveNodeMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  Step,
} from "@scrivr/core/pm";

import { isIndentationAction, TrackChangesAction } from "../actions";
import { genId, pendingMoveShadowOf, type Owner } from "../helpers";
import { canCancelInsertion, inlineNodesIn } from "../lib/deletionPolicy";
import {
  TrackingRefusal,
  TrackingResult,
  TrTrackingContext,
} from "../types";

/**
 * Bookkeeping attrs that are excluded when comparing nodes for move detection.
 * These fields change independently of user content (timestamps, tracking IDs)
 * and must not cause a false mismatch between the deleted and inserted node.
 */
const BOOKKEEPING_ATTRS = new Set(["dataTracked", "nodeId"]);

/**
 * Deep-equals two ProseMirror nodes by semantic content, stripping bookkeeping
 * attrs so that a moved node carrying dataTracked still matches its original.
 */
function nodeContentEquals(a: Node, b: Node): boolean {
  if (a.type !== b.type) return false;
  if (a.isText) return a.text === b.text;
  const stripBookkeeping = (attrs: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(attrs).filter(([k]) => !BOOKKEEPING_ATTRS.has(k)));
  if (JSON.stringify(stripBookkeeping(a.attrs)) !== JSON.stringify(stripBookkeeping(b.attrs))) return false;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!nodeContentEquals(a.child(i), b.child(i))) return false;
  }
  return true;
}

/** Content taken or written whole; a slice cut open is part of something else. */
const whole = (slice: Slice) => slice.openStart === 0 && slice.openEnd === 0;

/**
 * A moved node keeps its id, so a deleted block with one is only moved by a copy
 * carrying the same id — not by a new block, or another, that only reads the same.
 */
const sameIdentity = (inserted: Node, deleted: Node) =>
  !deleted.attrs["nodeId"] || inserted.attrs["nodeId"] === deleted.attrs["nodeId"];

/**
 * Is `inserted` what `deleted` took away? A floating object alone in its
 * paragraph may leave with the paragraph — a host's move can take both, and
 * records already in documents do — so that still pairs as the object's move.
 */
function movedContent(inserted: Node, deleted: Node): boolean {
  return (sameIdentity(inserted, deleted) && nodeContentEquals(inserted, deleted)) ||
    (deleted.isTextblock && deleted.childCount === 1 && !!deleted.firstChild && !deleted.firstChild.isText &&
      sameIdentity(inserted, deleted.firstChild) && nodeContentEquals(inserted, deleted.firstChild));
}

export function passThroughMeta(oldTr: Transaction, newTr: Transaction) {
  oldTr.getMeta("inputType") &&
    newTr.setMeta("inputType", oldTr.getMeta("inputType"));
  oldTr.getMeta("uiEvent") &&
    newTr.setMeta("uiEvent", oldTr.getMeta("uiEvent"));
  return newTr;
}

/** Records an indentation's steps as one move, by grouping them under one id. */
export function groupIndentationSteps(
  tr: Transaction,
  trContext: TrTrackingContext,
) {
  if (isIndentationAction(trContext.action)) {
    const moveId = genId();
    for (let i = 0; i < tr.steps.length; i++) {
      const step = tr.steps[i];
      if (step instanceof ReplaceStep) {
        trContext.stepsByGroupIDMap.set(step, moveId);
      }
    }
  }
}

export const excludeFromTracking = (node: Node) => {
  if (node.isText) {
    return false;
  }
  return node && !node.type.spec.attrs?.dataTracked;
};

/** Step kinds the replay knows how to re-apply as tracked content. */
function isTrackableStep(step: Step) {
  return (
    step instanceof ReplaceStep ||
    step instanceof ReplaceAroundStep ||
    step instanceof AttrStep ||
    step instanceof AddMarkStep ||
    step instanceof RemoveMarkStep ||
    step instanceof AddNodeMarkStep ||
    step instanceof RemoveNodeMarkStep
  );
}

/**
 * Not content, so no record can be attached to it and none is missing by its
 * absence. Doc attributes carry page and section settings, written through
 * `tr.setDocAttribute`; refusing a gesture for containing one would call a
 * normal operation untrackable.
 */
function isNonContentStep(step: Step) {
  return step instanceof DocAttrStep;
}

/**
 * The span a step says it affects, in the document it applied to. Mark and
 * attribute steps carry an empty StepMap, so a position map cannot describe
 * what they touched — only the step can.
 */
export function stepRange(step: Step): { from: number; to: number } | null {
  if (
    step instanceof ReplaceStep ||
    step instanceof ReplaceAroundStep ||
    step instanceof AddMarkStep ||
    step instanceof RemoveMarkStep
  ) {
    return { from: step.from, to: step.to };
  }
  if (
    step instanceof AttrStep ||
    step instanceof AddNodeMarkStep ||
    step instanceof RemoveNodeMarkStep
  ) {
    return { from: step.pos, to: step.pos };
  }
  return null;
}

function refusalFor(step: Step): TrackingRefusal | null {
  if (!(step instanceof ReplaceStep) && step.constructor.name === "ReplaceStep") {
    // Two copies of prosemirror-transform make every instanceof silently false.
    return { reason: "duplicate-transform-package" };
  }
  if (isNonContentStep(step) || isTrackableStep(step)) return null;
  // Anything else would fall straight through the replay and land untracked, so
  // the gesture is refused whole instead of recorded in part.
  return { reason: "unsupported-step", stepType: step.constructor.name };
}

/**
 * Which outcome speaks for a dispatch. One dispatch can carry several
 * transactions, and a refusal is the one a host must act on — so the last
 * transaction must not be allowed to report success on behalf of all of them.
 */
export function reportedTracking(
  reported: TrackingResult | undefined,
  next: TrackingResult,
): TrackingResult {
  return reported?.status === "refused" ? reported : next;
}

/** Steps that carry authored content, and so count toward what was tracked. */
export const contentSteps = (steps: readonly Step[]) =>
  steps.filter(step => !isNonContentStep(step));

/**
 * Decided before the replay touches anything, so a gesture is refused whole
 * rather than recorded in part. Size is deliberately not consulted: what
 * matters is whether every step can be represented, not how many there are.
 *
 * The question here is only about step kinds; whether the steps fit together is
 * `composeGesture`'s to answer.
 */
export function trackingRefusal(steps: readonly Step[]) {
  for (const step of steps) {
    const refusal = refusalFor(step);
    if (refusal) return refusal;
  }
  return null;
}

/** A step that replaces a range with a slice. */
type ContentStep = ReplaceStep | ReplaceAroundStep;

const contentStep = (step: Step | undefined): ContentStep | undefined =>
  step instanceof ReplaceStep || step instanceof ReplaceAroundStep ? step : undefined;

/**
 * Whether deleting `from`–`to` only withdraws the author's own pending inline
 * insertion. Nothing is left behind, so it is no move's source. A block keeps
 * its identity when moved, so moving one the author created stays a move.
 */
const withdrawsOwnInsertion = (doc: Node, from: number, to: number, owner: Owner): boolean =>
  inlineNodesIn(doc, from, to)?.every(node => canCancelInsertion(node, owner)) ?? false;

/** Records which steps belong to one move, by grouping them under one id. */
export const groupMoveSteps = (
  tr: Transaction,
  context: TrTrackingContext,
  owner: Owner,
): void => {
  const movingAssoc = context.stepsByGroupIDMap;

  if (tr.steps.length < 2) return;

  if (tr.getMeta(TrackChangesAction.structuralChangeAction)) {
    const commonID = genId();
    for (const step of tr.steps.slice(0, 2)) {
      if (step instanceof ReplaceStep) movingAssoc.set(step, commonID);
    }
    return;
  }

  const matched: number[] = [];
  // Text has no node to carry, so its move is the deletion and insertion
  // linked; a node is carried, keeping its identity.
  const pair = (a: ContentStep, b: ContentStep, moved: Node) => {
    const moves = moved.isText ? context.textMoves : movingAssoc;
    const id = genId();
    if (a instanceof ReplaceStep) moves.set(a, id);
    if (b instanceof ReplaceStep) moves.set(b, id);
  };

  for (let i = 0; i < tr.steps.length; i++) {
    if (matched.includes(i)) {
      continue;
    }
    const step = contentStep(tr.steps[i]);
    const doc = tr.docs[i];

    if (!step) {
      continue;
    }
    const stepDeletesContent = step.from !== step.to && step.slice.size === 0 &&
      !withdrawsOwnInsertion(doc!, step.from, step.to, owner);
    const stepInsertsContent =
      step.slice.size && step.slice.content.firstChild ? true : false;

    for (let g = 0; g < tr.steps.length; g++) {
      if (g === i || matched.includes(g)) {
        continue;
      }
      const peerStep = contentStep(tr.steps[g]);

      if (!peerStep) {
        continue;
      }
      const peerStepInsertsContent =
        peerStep.slice.size && peerStep.slice.content.firstChild;
      const peerStepDeletesContent =
        peerStep.from !== peerStep.to && peerStep.slice.size === 0 &&
        !withdrawsOwnInsertion(tr.docs[g]!, peerStep.from, peerStep.to, owner);

      if (stepDeletesContent) {
        const deletedContent = doc!.slice(step.from, step.to);

        if (
          peerStepInsertsContent &&
          whole(peerStep.slice) &&
          whole(deletedContent) &&
          deletedContent.content.firstChild &&
          movedContent(
            peerStep.slice.content.firstChild,
            deletedContent.content.firstChild,
          )
        ) {
          pair(peerStep, step, deletedContent.content.firstChild);
          matched.push(i, g);
          break;
        }
        continue;
      }

      if (stepInsertsContent && peerStepDeletesContent) {
        const insertedContent = step.slice;
        const deletedPeerContent = tr.docs[g]!.slice(
          peerStep.from,
          peerStep.to,
        );
        if (
          whole(insertedContent) &&
          whole(deletedPeerContent) &&
          insertedContent.content.firstChild &&
          deletedPeerContent.content.firstChild &&
          movedContent(
            insertedContent.content.firstChild,
            deletedPeerContent.content.firstChild,
          )
        ) {
          pair(peerStep, step, insertedContent.content.firstChild);
          matched.push(i, g);
          break;
        }
      }
    }
  }
};

/**
 * The node's own shadow record and, as `movedContent` pairs them, that of a
 * floating object alone in it: a move that took the paragraph with the object
 * left its shadow on the object.
 */
function shadowRecordsOf(node: Node): string[] {
  const only = node.isTextblock && node.childCount === 1 && !node.firstChild?.isText ? node.firstChild : null;
  return [node, only].flatMap(held => (held && pendingMoveShadowOf(held)?.id) || []);
}

/**
 * The pending move shadows among the whole blocks a slice carries, keyed by
 * each shadow's own record and where `place` puts its offset, valued by that
 * record. A block cut open at either end of the slice is partial, so it is not
 * read; the blocks between are.
 */
function shadowsIn(slice: Slice, place: (offset: number) => string): Map<string, string> {
  const shadows = new Map<string, string>();
  const last = slice.content.childCount - 1;
  slice.content.forEach((node, offset, index) => {
    if ((index === 0 && slice.openStart > 0) || (index === last && slice.openEnd > 0)) return;
    for (const recordId of shadowRecordsOf(node)) shadows.set(`${recordId}@${place(offset)}`, recordId);
  });
  return shadows;
}

/**
 * The shadows a step writes and removes. A replace places each by its offset
 * from the step's start; a step that keeps a range places each by the side of
 * that range it is on.
 */
function shadowsAcross(step: ContentStep, doc: Node) {
  if (step instanceof ReplaceAroundStep) {
    return {
      written: shadowsIn(step.slice, offset => offset < step.insert ? `before:${offset}` : `after:${offset - step.insert}`),
      removed: new Map([
        ...shadowsIn(doc.slice(step.from, step.gapFrom), offset => `before:${offset}`),
        ...shadowsIn(doc.slice(step.gapTo, step.to), offset => `after:${offset}`),
      ]),
    };
  }
  return {
    written: shadowsIn(step.slice, String),
    removed: shadowsIn(doc.slice(step.from, step.to), String),
  };
}

/**
 * Does `tr` take a move's shadow away and write it back somewhere? The block
 * already lives at the move's destination, so this would make a third copy, and
 * the move's review could no longer tell which copy is the block.
 *
 * A shadow is known by its own record, not its content, since a drag across
 * pages writes it back with new placement. Each step is read on both sides,
 * since ProseMirror can remove a shadow and write filler in its place in one
 * step. A shadow written back at the same place is rewritten in place, not moved.
 */
export function movesMoveShadow(tr: Transaction): boolean {
  const takenFrom = new Set<string>();
  const writtenTo = new Set<string>();
  tr.steps.forEach((step, i) => {
    const replace = contentStep(step);
    const doc = tr.docs[i];
    if (!replace || !doc) return;
    const { written, removed } = shadowsAcross(replace, doc);
    written.forEach((recordId, key) => { if (!removed.has(key)) writtenTo.add(recordId); });
    removed.forEach((recordId, key) => { if (!written.has(key)) takenFrom.add(recordId); });
  });
  return [...takenFrom].some(recordId => writtenTo.has(recordId));
}

export const trFromHistory = (tr: Transaction): boolean => isHistoryTransaction(tr);
