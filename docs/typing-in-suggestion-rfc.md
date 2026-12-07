# Typing in a Suggestion RFC — a word typed inside a suggested block is one change, and the block's card shows only its own text

Status: shipped, 2026-12-02, in three stacked phases (see Phases and *What
shipped*).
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
   stamp.

   Merging renames the records it fuses, so **the merge composition adds never
   renames a record something still names**, in this gesture or a later one:
   - **A multi-piece insertion's first piece.** A paste of formatted runs, AI
     rich text or text with a hard break is one act, named by its first piece,
     which the other pieces name as their `creationId`.
   - **The first piece of a split change**, which the later pieces name as
     their `continuesId`.
   - **A pending cut's deletions.** A cut is remembered by their ids, outside
     the document, to record its paste as a move. They are passed in. In the
     cut's own round, the cut is read after composition, so it holds the names
     the merge left.

   The merges typing makes as each step is recorded are not covered: they run
   before composition, and in an ordinary paragraph they can still rename a
   pending cut's deletion or a split change's first piece. That is older than
   this RFC and is left for its own issue.
2. **A block's card shows what accepting it adds.** The preview reads the
   block's act as review does (`changeActs`), and shows only inserted text
   whose records belong to that act. Review follows `creationId` links all the
   way, so a formatted paste's later pieces, which name its first piece, count
   as the block's too, and the card and review can't disagree. Alice's card
   then reads only Alice's text, and demo-user's ` details` has its own card.
   Alice's own later typing in the block folds into it, and shows, until
   someone else's work closes the block; after that her typing is a change of
   its own too. Text recorded before `creationId` existed carries no link, and
   review reads it as an act of its own; it still shows, so such a card isn't
   empty.

## Tests

This is the plan written first. *What shipped* lists every test as it landed,
including those review added.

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
  paragraph already does, and never one something still names.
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
| `packages/plugins/src/track-changes/engine/composition.ts` | Merge each stamped record with its neighbours, except a record something still names |
| `packages/plugins/src/track-changes/engine/trackChangesPlugin.ts` | Pass the pending cut's deletions to composition, and remember a cut once composition is done |
| `packages/plugins/src/track-changes/helpers.ts` | `ownerOf`, moved beside `Owner` |
| `packages/plugins/src/track-changes/lib/applyDiffAsSuggestion.ts`, `lib/applyRichDiffAsSuggestion.ts`, `engine/trackChanges.ts` | Use `ownerOf` from `helpers.ts` |
| `packages/plugins/src/track-changes/__tests__/typingInSuggestion.test.ts` | Phase 2 tests |
| `packages/plugins/src/track-changes/createChangePopover.ts` | The preview skips another act's insertion |
| `packages/plugins/src/track-changes/__tests__/changePreview.test.ts` | Phase 3 tests |
| `.changeset/typing-in-suggestion-is-one-change.md` | Phase 2 patch |
| `.changeset/suggested-block-card-shows-its-own-text.md` | Phase 3 patch |

## What shipped

### Phase 2: a typed word is one change (2026-12-02)

- `composeGestureRecords` (`engine/composition.ts`) merges each text record
  it stamps with its neighbours, at both ends, as Decision 1 says. A merge is
  skipped where either side is a record something still names: another
  record's `creationId` or `continuesId`, or a pending cut's deletion, which
  `trackChangesPlugin` passes in from `lastCutKey`. A `deletionId` names a
  block's record, which this merge never renames, so it isn't read.
- **The cut** is remembered once composition is done, so a merge in its own
  round can't rename it.
- **`ownerOf`** moved to `helpers.ts`, beside `Owner`; composition and
  `trackChanges` use it.
- **Tests** (`__tests__/typingInSuggestion.test.ts`). These fail on main:
  another author's word, the creator's word, and the creator's word after the
  block was closed, each as one change. These fail with their fix reverted:
  - a cut stays a move when its deletion merges with the cutter's earlier one,
    and when the cutter deletes next to it before pasting;
  - a formatted paste into the creator's block stays part of it, and still does
    after she types next to it;
  - a word typed backwards is one change, which needs the merge at a stamped
    record's end;
  - a split change's first piece keeps its name when its author types next to
    it.
- **Guard:** two authors' typing in one block stays two records.
- **Found in review:** the first rule left a paste's first piece unmerged only
  in its own round, so a later key renamed it; and the cut was protected only
  in its own round. Both became the "still named" rule.
- **Not done here:**
  - The merges typing makes as each step is recorded don't apply the rule, so
    in an ordinary paragraph a cut followed by a backspace next to it still
    loses its move. That is older than this RFC.
  - Deleting a paste's first piece, rather than merging it, still leaves the
    other pieces naming a record that is gone. That is older too.
  - Moving the first test onto `ServerEditor` and `StarterKit`, which review
    offered as optional.

### Phase 3: a block's card shows what accepting it adds (2026-12-02)

- `changePreviewText` (`createChangePopover.ts`) finds the block's act with
  `changeActs`, the grouping review uses, and leaves out inserted text none of
  whose records is in it. Struck text is left out as before. One predicate,
  `leftOut`, now says what a card leaves out, for an added, removed or moved
  block alike.
- **A partial list:** a host that passes `pending` without the block, or
  without the act's other pieces, still gets the block's own text: the block is
  added to the grouping, and text naming one of the act's ids as its creation
  counts. The doc comment and changeset say to pass every pending change.
- **Older text:** text recorded before `creationId` carries no link and is
  kept, as Decision 2 says. Review reads it as its own act, so reading the act
  alone would have left that card empty.
- **Tests** (`__tests__/changePreview.test.ts`). These fail with their fix
  reverted: another author's typing is left out of the card; every piece of a
  formatted paste into the creator's own block shows; a block's own text shows
  when the host passes only that block; text recorded before `creationId`
  shows.
- **Guard:** the creator's own later typing stays on the card.
- `typeKeys`, `aliceSuggestsParagraph`, `suggestedBlock` and `pasteFormatted`
  are shared test helpers now.
- **Found in review:** the first version matched records one link deep, so a
  formatted paste's later pieces, which name its first piece, were left off
  the card although rejecting the block removes them.
