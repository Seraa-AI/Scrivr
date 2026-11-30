# Typing in a Suggestion RFC — a word typed inside a suggested block is one change, and the block's card shows only its own text

Status: proposed, 2026-11-30; ships in three stacked phases (see Phases).
Fixes #297, found in the #232 playground checks.

**Answer:** Each typed key is merged with the key before it as soon as it is
written, if it can be, but `dependsOn` and `creationId` are only stamped afterwards, when the
gesture is composed. Inside a block someone suggested, the earlier keys already
carry the stamp and the new key does not yet, so the merge is refused, and
nothing merges after the stamp. The fix merges again once the gesture is
composed. Separately, the suggested block's card reads every inserted letter
inside it, so other people's typing shows as part of its addition. The card
will show only what accepting it adds.

## Question

In the playground, in Suggesting mode as demo-user, type ` details` at the end
of Alice's suggested paragraph, then reject Alice's card (#297).

- The confirmation says "Reject this and 8 dependent changes", and lists
  `demo-user — Insertion` eight times, one for each key.
- Alice's card reads "Adding: …agreement details.", as though demo-user's
  typing were part of Alice's addition.

Expected: one dependent change, and Alice's card reads only Alice's text.

## Current state

- **Measured on main** (`TestEditor`, one transaction per key). Alice inserts a
  paragraph and Bob types ` details` at its end.
  - Bob ends up with 8 records, each with the same `dependsOn: [Alice's creation]`.
  - The same typing in an ordinary paragraph gives 1 record.
- **It is not only another author's typing.** The same split happens when the
  creation's author types in it:
  - Alice typing in her own pending paragraph gives 8 extra text records, each
    folded into the creation by `creationId`.
  - Once Bob's work has closed her creation, Alice's keys each depend on it
    instead, which gives 8 separate dependent changes.
- **Where the merge happens.** `engine/processReplaceStep.ts:58-119` calls
  `mergeTrackedMarks` after each step it records. The merge requires equal
  `creationId` and `dependsOn` (`shouldMergeTrackedAttributes`, `helpers.ts:231-260`).
- **Where the stamp happens.** `composeGestureRecords` (`engine/composition.ts:47`),
  called from `engine/trackChangesPlugin.ts:171`, stamps `creationId` or
  `dependsOn` on the records the gesture wrote. It decides where each record
  landed, and runs after every step has been recorded.
- **Why that splits a word.** The key before already carries the stamp from its
  own gesture, and the new key does not have it yet when the merge runs, so the
  merge is refused. Nothing merges after the stamp. In an ordinary paragraph
  neither key is stamped, so they merge.
- **The card.** A suggested block's preview (`blockPreviewText`,
  `createChangePopover.ts:196`) skips only struck text. Every inserted letter in
  the block is read as the block's own, including another act's.

## Decision

1. **Merge again once the gesture is composed.** `composeGestureRecords` merges
   each text record it stamps with its neighbours, through `mergeTrackedMarks`
   at both ends, as the author who wrote it. The merge rules are unchanged:
   - two authors' records still stay two;
   - records with different dependencies still stay two;
   - only the writer's own records are renamed, as `mergeTrackedMarks` already
     requires.

   This fixes all three cases above, because each is a key written before its
   stamp. Two records are left out of the merge, or kept from losing their
   names to it:
   - **The first piece of a paste.** A paste of several runs (a bold word,
     a link) is one act, named by its first piece, which its other pieces fold
     into. Merging that piece would rename it and leave the others pointing at
     nothing, so it is not merged.
   - **A cut's deletion.** A cut is remembered by the ids of the deletions it
     wrote, to record its paste as a move. The cut is read after composition,
     so it holds the names the merge left.
2. **A block's card shows what accepting it adds.** `blockPreviewText` skips
   inserted text that belongs to another act. That is a pending insertion whose
   record is neither the block's own creation nor folded into it by
   `creationId`, but carries one of those links. Alice's card then reads only
   Alice's text, and demo-user's ` details` has its own card. Alice's own later
   typing in the block folds into it, and shows, until someone else's work
   closes the block; after that her typing is a change of its own too. Text
   recorded before `creationId` existed carries neither link, and still shows.

## Tests

In phase 2 (`__tests__/typingInSuggestion.test.ts`), each typed one key per
transaction:

- "records a word typed in another author's suggested block as one change":
  Bob's ` details` is one record that depends on Alice's creation, and
  rejecting her creation blocks with one dependent change. It fails on main,
  with 8.
- "records a word the creator types in their own suggested block as one
  change": one text record, folded into the creation. It fails on main.
- "records a word the creator types after their block was closed as one
  change": one record that depends on the creation. It fails on main.
- Guard: "guards against merging two authors' typing in the same block": Bob
  types, then Carol types right after, and they stay two records.
- "keeps a cut a move when its deletion merges with the cutter's earlier one":
  Bob deletes a letter in Alice's block, cuts the text next to it, and pastes
  it; the paste is recorded as a move. It fails with the cut read before
  composition.
- "keeps a formatted paste into the creator's own block part of the block":
  Alice pastes `x`, bold `y`, `z` into her block, and rejecting the block is not
  blocked. It fails with the first piece merged.

In phase 3 (`__tests__/changePreview.test.ts`):

- "leaves another author's typing out of a suggested block's preview": Alice's
  card text has no ` details`. It fails on main.
- Guard: "guards against leaving the creator's own later typing out of the
  preview".
- "keeps text recorded before creationId in its block's preview": a block whose
  text carries no `creationId` or `dependsOn` still reads that text. It fails
  when every unlinked insertion counts as another act's.

Each test named for a fix must fail with its fix reverted. One named for a fix
that doesn't is renamed a guard.

## Non-goals

- **Undo grouping in Suggesting mode** (#298, its own stack). After this
  change a word is one record, but each key can still be its own undo step
  until #298 lands.
- **Typing inside another author's inline insertion, outside a suggested
  block.** That reads no node records, so it never had this split.
- **Changing what may merge.** `shouldMergeTrackedAttributes` keeps every
  field it compares.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Stamp `dependsOn` and `creationId` as each step is recorded | The stamp is decided by where a record lands once the whole gesture is in. Doing it per step would repeat composition's rule in a second place |
| Ignore `dependsOn` and `creationId` in the merge when one side is unstamped | It would fuse records with different dependencies whenever the unstamped one lands somewhere else |
| Merge in a separate pass over the whole document | It would rename records this gesture never touched |
| Fix the card only | The confirmation would still list eight changes |

## Questions a reviewer will ask

- **Does merging rename a record a review is holding?** It renames only the
  writer's own records next to what they just typed, as typing in an ordinary
  paragraph already does.
- **Does `closeDependentCreations` still see the dependency?** Yes. It runs
  after the merge, and the merged record keeps its `dependsOn`.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `typing-in-suggestion-297-phase-1` | `main` | This RFC | `no-release` |
| 2 | `typing-in-suggestion-297-phase-2` | phase-1 | Tests, then the merge after composition, and its changeset | `patch` (plugins) |
| 3 | `typing-in-suggestion-297-phase-3` | phase-2 | Tests, then the card preview, and its changeset | `patch` (plugins) |

## Release

`@scrivr/plugins`: patch, in phases 2 and 3.

## Files

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/composition.ts` | Merge each stamped record with its neighbours, except a paste's first piece |
| `packages/plugins/src/track-changes/engine/trackChangesPlugin.ts` | Remember a cut once composition is done |
| `packages/plugins/src/track-changes/__tests__/typingInSuggestion.test.ts` | Phase 2 tests |
| `packages/plugins/src/track-changes/createChangePopover.ts` | The preview skips another act's insertion |
| `packages/plugins/src/track-changes/__tests__/changePreview.test.ts` | Phase 3 tests |
| `.changeset/typing-in-suggestion-is-one-change.md` | Phase 2 patch |
| `.changeset/suggested-block-card-shows-its-own-text.md` | Phase 3 patch |
