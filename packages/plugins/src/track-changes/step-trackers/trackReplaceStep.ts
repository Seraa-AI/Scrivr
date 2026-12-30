import { Fragment, Mark, Slice, type Node as PMNode } from "@scrivr/core/pm";
import { EditorState, Mapping, Transaction } from "@scrivr/core/pm";
import { ReplaceStep } from "@scrivr/core/pm";
import { blockIdOf, planDuplicateIdAssignments, stableStringify } from "@scrivr/core";

import { ChangeStep, TrTrackingContext } from "../types";
import { getAction, TrackChangesAction } from "../actions";
import {
  createNewInsertAttrs,
  createNewMoveAttrs,
  NewEmptyAttrs,
} from "../helpers";
import { isSplitStep } from "./qualifiers";
import {
  isStructuralChange,
  joinStructureChanges,
} from "../lib/structuralChange";
import { deleteAndMergeSplitNodes } from "../lib/deleteAndMergeSplitNodes";
import { cutRanges } from "../lib/cutAndPaste";
import {
  setFragmentAsInserted,
  setInlineFragmentAsInserted,
  setFragmentAsMoveChange,
  setFragmentAsNodeSplit,
  withoutTakenIds,
} from "../lib/fragments";
import { mapChangeSteps } from "../engine/changeStep";
import { advanceBridge, pointsBeforeLaterEdits } from "../engine/replayBridge";
import { isRoundText, roundTextAtStep, takenOutAt, type RoundText } from "../engine/roundText";

export function trackReplaceStep(
  i: number,
  step: ReplaceStep,
  oldState: EditorState,
  newTr: Transaction,
  attrsTemplate: NewEmptyAttrs,
  tr: Transaction,
  trContext: TrTrackingContext,
): [ChangeStep[], number | undefined] | "unplaced" {
  const { replayBridge } = trContext;
  const moveID = trContext.stepsByGroupIDMap.get(step);
  const textMove = trContext.textMoves.get(step) ?? trContext.pastedMove?.id;

  const invertedStep = step.invert(tr.docs[i]!);
  const roundText = roundTextAtStep(trContext.roundText, tr, i);
  // Text the round wrote was never in the document the round started from, so
  // there is nothing to strike: the replay already lacks it.
  if (step.slice.size === 0 && isRoundText(roundText, step.from, step.to)) return [[], undefined];

  // A deletion's undo is a point. It stays on the far side of work a later
  // step of this transaction put there, but in front of what a later
  // transaction of the round inserted. A real range must not swallow either.
  const isPoint = invertedStep.from === invertedStep.to;
  const bridge = isPoint ? pointsBeforeLaterEdits(replayBridge) : replayBridge;
  const amongStruck = isPoint ? amongRoundStruckText(step, roundText, bridge, newTr.doc) : undefined;
  const from = amongStruck ?? bridge.map(invertedStep.from);
  let newStep = new ReplaceStep(from, isPoint ? from : bridge.map(invertedStep.to, -1), invertedStep.slice);
  // Later work inside this insertion is already in the replay, records and
  // all: a later step's, or a later transaction's in the round. Writing back
  // the step's own slice would erase it. A block id given in the round is not
  // such work: `UniqueId` re-keys a pasted block whose cut copy still holds its
  // id, and the step's own id is what makes the paste the cut's move.
  const landed = newTr.doc.slice(newStep.from, newStep.to);
  const slice = trContext.composition.composed.has(step) || !sameButForBlockIds(landed.content, step.slice.content)
    ? landed
    : step.slice;
  // A later transaction of the round took out everything this step wrote, so
  // there is nothing of it left to record, unless the step took text out too:
  // that is put back, struck, where the written text was.
  if (!isPoint && newStep.from >= newStep.to) {
    if (invertedStep.slice.size === 0) return [[], undefined];
    // Taken out by an edit reaching past it on both sides, its ends cross in
    // the replay: a range from one to the other would write what is between twice.
    newStep = new ReplaceStep(newStep.to, newStep.to, newStep.slice);
  }
  const replayStart = newTr.mapping.maps.length;
  let stepResult = newTr.maybeStep(newStep);
  // Put back once the round is replayed, a block can still find no gap where it
  // stood: an edit tracking doesn't record joined the text around it. It goes
  // after the block its place fell in, so it is still there to accept or reject.
  const gap = stepResult.failed && isPoint && trContext.deferred ? blockGapAfter(newTr.doc, newStep.from) : undefined;
  if (gap !== undefined) {
    newStep = new ReplaceStep(gap, gap, newStep.slice);
    stepResult = newTr.maybeStep(newStep);
  }

  let selectionPos: number | undefined;
  const changeSteps: ChangeStep[] = [];
  if (stepResult.failed) {
    // A later transaction of the round took out what stood around it, such as
    // the break after a block this step wrote, or before one it took out.
    return trContext.deferred ? [changeSteps, undefined] : "unplaced";
  }

  const attrs = { ...attrsTemplate };

  if (moveID) {
    attrs.moveNodeId = moveID;
  }
  if (textMove) attrs.moveId = textMove;

  step
    .getMap()
    .forEach((fromA: number, toA: number, fromB: number, _toB: number) => {
      const {
        sliceWasSplit,
        newSliceContent,
        steps: deleteSteps,
      } = deleteAndMergeSplitNodes(
        fromA,
        toA,
        undefined,
        tr.docs[i]!,
        oldState.schema,
        attrs,
        slice,
      );
      changeSteps.push(...deleteSteps);
      const backSpacedText = sameThingBackSpaced(changeSteps, newSliceContent);

      if (backSpacedText) {
        changeSteps.splice(changeSteps.indexOf(backSpacedText));
      }

      if (!backSpacedText && newSliceContent.size > 0) {
        const stepDoc = tr.docs[i];
        const inline = newSliceContent.firstChild?.isInline ?? false;
        // Text a later transaction of the round wrote over the whole break is typing, not a break.
        const splits = !inline && !!stepDoc && !isStructuralChange(tr) && isSplitStep(step, stepDoc, tr.getMeta("uiEvent"));
        // Which half of a split keeps the ids is core's rule: the half holding
        // the block's first words. Enter at a block's start leaves them to the
        // half written here, and the half already in place is the new one.
        const writtenHalfKeepsIds = !!stepDoc && splits && splitKeepsSecondHalf(step, stepDoc, tr.docs[i + 1] ?? tr.doc);
        let fragment = (inline ? setInlineFragmentAsInserted : setFragmentAsInserted)(
          newSliceContent,
          createNewInsertAttrs(attrs),
          oldState.schema,
        );

        if (isStructuralChange(tr)) {
          fragment = joinStructureChanges(
            attrs,
            newSliceContent,
            fragment,
            tr,
            newTr,
          );
        } else if (splits) {
          // Pass newSliceContent (not fragment) so that text carried into the
          // new paragraph ("lo" from splitting "hel|lo") is NOT marked as a
          // new trackedInsert. Only the structural node_split/reference marks
          // are added; the carried text stays untracked, matching Google Docs.
          // A list item breaks with its paragraph: the item is the block split.
          const depth = step.slice.openStart;
          const $at = tr.docs[i]?.resolve(step.from);
          const splitBlock = $at?.node($at.depth - depth + 1);
          fragment = setFragmentAsNodeSplit(
            newTr.doc.resolve(newStep.from),
            depth,
            newTr,
            newSliceContent,
            attrs,
            splitBlock ? blockIdOf(splitBlock) : null,
          );
        } else if (moveID) {
          const indentationType = getAction(
            tr,
            TrackChangesAction.indentationAction,
          )?.action;

          fragment = setFragmentAsMoveChange(
            newSliceContent,
            createNewMoveAttrs(attrs, indentationType),
          );
        }
        // Only moved content keeps the id of the block it came from — its
        // left-behind copy shares it by design. A cut pasted elsewhere is a
        // move too, as Word tracks it, but keeps only an id the cut's own
        // deletion holds: a block the cut left live is still that block.
        // Anything else the step wrote under an id the document already has
        // is a new block.
        if (writtenHalfKeepsIds) {
          clearIdsAbove(newTr, newStep.from, step.slice.openStart);
        } else if (!moveID && !isStructuralChange(tr)) {
          const movedFrom = trContext.pastedMove ? cutRanges(newTr.doc, trContext.pastedMove.cut) : [];
          fragment = withoutTakenIds(fragment, newTr.doc, movedFrom);
        }
        const openStart =
          slice.openStart !== slice.openEnd ? 0 : slice.openStart;
        const openEnd = slice.openStart !== slice.openEnd ? 0 : slice.openEnd;
        const textWasDeleted = !!changeSteps.length && !(fromA === fromB);
        const isBlock = !!fragment.firstChild?.isBlock;
        // Blocks go after what was deleted, unless that ends inside a block's
        // text: then only the block's opening was replaced, and they go before it.
        const blocksAt = tr.docs[i]!.resolve(toA).parent.inlineContent ? fromA : toA;
        const at = textWasDeleted ? fromB : isBlock ? blocksAt : fromA;
        const caretAt = isBlock && blocksAt !== toA ? { caretAt: toA } : {};

        changeSteps.push({
          type: "insert-slice",
          from: at,
          to: at,
          sliceWasSplit,
          slice: new Slice(fragment, openStart, openEnd),
          undoMapIndex: replayStart,
          ...caretAt,
        });
      } else {
        const uiEventMeta: string | undefined = tr.getMeta("uiEvent");
        const isDeleteEvent = uiEventMeta === "Delete";
        const isDeleteContentForward = uiEventMeta === "deleteContentForward";
        selectionPos = isDeleteEvent || isDeleteContentForward ? toA : fromA;
      }
    });

  // Positions above are in the document before this step. A pure insertion's
  // undo moves nothing, so its position stands. Text put back among what the
  // round struck keeps its offset: through the bridge its end would reach past
  // the struck text after it and strike that again. A text point stays in front
  // of what a later transaction of the round inserted at it; a block's
  // position names the block, so it follows the block past such an insertion.
  const throughBridge = advanceBridge(step, replayBridge, newTr, replayStart);
  const restoredBy = (advanced: { map(pos: number): number }) => step.from === step.to
    ? { map: () => newStep.from }
    : amongStruck !== undefined || gap !== undefined
      ? { map: (pos: number) => (pos >= step.from && pos <= step.to ? newStep.from + pos - step.from : advanced.map(pos)) }
      : advanced;
  const restored = restoredBy(pointsBeforeLaterEdits(throughBridge));
  const restoredBlocks = restoredBy(throughBridge);
  if (selectionPos !== undefined) selectionPos = restored.map(selectionPos);
  const doneSteps = changeSteps.flatMap((changeStep) => {
    if (changeStep.type === "join-node") {
      const pos = blockAround(newTr.doc, newStep.from, tr.docs[i]!.resolve(changeStep.pos).depth);
      if (pos !== undefined) return [{ ...changeStep, pos }];
    }
    return mapChangeSteps([changeStep], changeStep.type === "delete-node" || changeStep.type === "join-node" ? restoredBlocks : restored);
  });

  return [doneSteps, selectionPos];
}

/**
 * Where a deletion's text goes back when the round struck text at either end
 * of it earlier. All of that struck text now sits at one point. The
 * deletion's text stood after what was struck at its start and before what
 * was struck at its end, so it goes back between the two. Undefined when
 * nothing was struck at its ends, or the replay has no struck text of that
 * length where its start maps.
 */
function amongRoundStruckText(
  step: ReplaceStep,
  roundText: RoundText,
  bridge: Mapping,
  replay: PMNode,
): number | undefined {
  const atStart = takenOutAt(roundText, step.from);
  const atEnd = takenOutAt(roundText, step.to);
  if (atStart === 0 && atEnd === 0) return undefined;
  const front = bridge.map(step.from, -1);
  return struck(replay, front, front + atStart) ? front + atStart : undefined;
}

/**
 * The block around `pos` that sits in `depth` others: the one whose break a
 * deletion starting at `pos` takes out. The block it was in the round may be
 * gone, split off and deleted before anyone saw it.
 */
function blockAround(doc: PMNode, pos: number, depth: number): number | undefined {
  const $pos = doc.resolve(pos);
  return $pos.depth > depth ? $pos.before(depth + 1) : undefined;
}

/** The position after the textblock `pos` falls in, or undefined when it falls between blocks. */
function blockGapAfter(doc: PMNode, pos: number): number | undefined {
  const $pos = doc.resolve(pos);
  return $pos.parent.inlineContent && $pos.depth > 0 ? $pos.after() : undefined;
}

function struck(doc: PMNode, from: number, to: number): boolean {
  if (to > doc.content.size) return false;
  // A round's own text counts toward `to` though it is never struck, so `to` can fall outside the paragraph.
  if (doc.resolve(from).parent.inlineContent !== doc.resolve(to).parent.inlineContent) return false;
  let all = true;
  doc.nodesBetween(from, to, node => {
    if (node.isText && !node.marks.some(m => m.type === doc.type.schema.marks.trackedDelete)) all = false;
  });
  return all;
}

/**
 * `a` and `b` hold the same nodes, marks and attrs, whatever block ids they
 * carry. Unlike `nodeContentEquals`, tracking records count: a later
 * transaction's records inside the landed text are the work this looks for.
 */
function sameButForBlockIds(a: Fragment, b: Fragment): boolean {
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    const [x, y] = [a.child(i), b.child(i)];
    if (x.isText || y.isText) {
      if (!x.eq(y)) return false;
      continue;
    }
    const { nodeId: _x, ...xAttrs } = x.attrs;
    const { nodeId: _y, ...yAttrs } = y.attrs;
    if (x.type !== y.type || !Mark.sameSet(x.marks, y.marks) || stableStringify(xAttrs) !== stableStringify(yAttrs)) return false;
    if (!sameButForBlockIds(x.content, y.content)) return false;
  }
  return true;
}

function sameThingBackSpaced(
  changeSteps: ChangeStep[],
  newSliceContent: Fragment,
) {
  if (changeSteps.length == 2 && newSliceContent.size > 0) {
    const correspondingDeletion = changeSteps.find(
      step =>
        step.type === "delete-text" &&
        step.node.text === newSliceContent.content[0]!.text,
    );
    return correspondingDeletion;
  }
  return undefined;
}

/** Does core's id rule give a split's ids to its second half, the one a step writes? */
function splitKeepsSecondHalf(step: ReplaceStep, before: PMNode, after: PMNode): boolean {
  return planDuplicateIdAssignments(before, after, step.getMap()).some(({ pos }) => pos < step.from);
}

/** Clears the ids of the `depth` blocks around `pos`, outermost first, for UniqueId to give fresh ones. */
function clearIdsAbove(tr: Transaction, pos: number, depth: number) {
  const $pos = tr.doc.resolve(pos);
  for (let level = $pos.depth - depth + 1; level <= $pos.depth; level++) {
    const node = $pos.node(level);
    if (blockIdOf(node) !== null) tr.setNodeMarkup($pos.before(level), undefined, { ...node.attrs, nodeId: null }, node.marks);
  }
}
