# Same-Round Edits RFC — each transaction of a round is recorded where it landed

Status: built in phase 2, 2026-12-09; decisions 5–7 added 2026-12-17 (proposed 2026-12-05). Fixes #331 and #357.

**Answer:** when a plugin ordered before TrackChanges appends an edit in the
same round as the reader's, tracking replays the reader's edit at positions
from the reader's own document, but writes into the document the whole round
produced. A host edit in front of the reader's shifts that text, so the replay
lands on text the reader never touched. The fix replays each transaction
through a map from its own document to the one being written: the
transactions after it in the round, then what the replay has written so far.
That map alone fixes every case #331 reports, but it carries a point the
reader's step recorded past whatever a later transaction inserted at that
point. TrailingNode's paragraph after a block pasted or moved to the end is
the case the suite catches. So a point stays in front of a later
transaction's insertion, while a range still maps inward. And text written and
taken out within the one round, such as a character a plugin strips as it is
typed, was never in the document, so nothing records it.

## Question

A round is one dispatch plus what plugins append to it. TrackChanges sees the
whole round at once. How does it record each transaction at the place that
transaction's text now sits?

## Current state

Line numbers are `main` at `e26560b8`, after #325 and #326.

- `appendTransaction` (`packages/plugins/src/track-changes/engine/trackChangesPlugin.ts`)
  starts the replay from the round's last document (`createdTr = newState.tr`,
  `:90`) and replays each transaction in order (`:96`). Each one is judged from
  where it started (`startState`, `:141`). The round's outcomes collect in one
  `verdicts` (`:92`).
- A replay places each step through a bridge, a mapping from the document
  before the step to the replay (`advanceBridge`, `engine/replayBridge.ts:10`).
  The bridge starts empty (`engine/trackChanges.ts:124`). That is right only for
  the round's last transaction, whose document is the one being written.
- Moves between lists skip the step replay and write at positions from the
  transaction's own document (`engine/trackChanges.ts:110`). They have the same
  flaw.
- Every step tracker reads positions through the bridge
  (`step-trackers/*.ts`), so the bridge is the one place to fix.
- Once the round is replayed, `mirrorWriteBacks` pairs each write-back with the
  undo it follows, and `carrySelectionThroughReplay` carries the selection
  through them (`:167-168`). Both read the replay's own mapping, which this
  change leaves as it is.

Measured on `main`, doc `start`, a host plugin before TrackChanges answering
the reader's edit with its own (`+` is a tracked insertion, `-` a tracked
deletion):

| Reader | Host | Expected | `main` |
|---|---|---|---|
| types `x` at 3 | inserts `Z` at 1 | `Zstxart`: `Z+` `st` `x+` `art` | `Zsxxart`: the `t` is lost, unrecorded |
| deletes `a` (3–4) | inserts `Z` at 1 | `Zstart`: `Z+` `st` `a-` `rt` | `Zsatrt`: letters reordered |
| types `x` at 3 | deletes `s` (1–2) | `stxart`: `s-` `t` `x+` `art` | `stxxrt`: the `a` is lost |
| types `x` at 3 | inserts `Z` at 3, in front of `x` | `stZxart`: `st` `Zx+` `art`, one author's insertions as one run | `stZxart`, but `x` untracked |
| types `x` at 3 | inserts `Z` at 4, after `x` | `stxZart`, both tracked | right |
| types `x` at 3 | inserts `Z` at the end | `stxartZ`, both tracked | right |

With the host after TrackChanges, its edit comes in a round of its own and is
recorded right.

## Decision

1. **Each transaction is replayed through where it landed.** For transaction
   `i` of a round, the bridge starts as the mapping of transactions `i+1…n`,
   followed by the replay's own mapping so far. The last transaction gets the
   replay's mapping alone, which is what it gets today when the replay is empty.
2. **List moves are placed the same way.** Their positions go through the same
   map before they are written.
3. **A point a replace step records stays in front of what a later
   transaction of the round inserted at it.** A point is where a deletion's
   undo puts the text back, and every position the step records once its undo is in the replay: where
   its blocks or text go, a caret. The later transaction was made with the
   point's text already in place, so its insertion belongs after it.
   - **Ranges.** The ends of a range the step takes out still map inward,
     through the bridge as it is. A later insertion at either edge stays out of
     the range.
   - **Later steps of the same transaction.** Their work keeps today's rule:
     a point goes past it.
   - **How.** The maps of later transactions are marked when the landing map is
     built (`LaterEditMap`), and `pointsBeforeLaterEdits` reads only those with
     `assoc` -1. Mirrors are kept, so a position inside what the step deleted
     still jumps straight to its undo.
   - **Other trackers.** Mark, attribute and replace-around steps map ranges,
     or the position of a node, with `assoc` 1. A later insertion in front of
     a node leaves that position on the node, so they need no change.
4. **Text written and taken out within one round is never recorded.** It was
   not in the document the round started from, so there is nothing to strike
   and nothing to propose.
   - **What the step wrote is gone.** When a later transaction took out all of
     a step's insertion, the step records nothing.
   - **Later work inside it is kept.** When the landed range no longer holds
     what the step wrote, the replay writes back what is there now, as it
     already does for a later step of the same transaction.
   - **A later transaction finds that text.** In a later transaction's landing
     map, each earlier write-back mirrors the undo it follows, so a position
     inside the earlier text comes out where it is.
   - **A step over it is split.** A later step that takes out that text along
     with text that was there before is split at the text's edges
     (`splitAtInsertionEdges`). The piece over this round's text alone is
     skipped; the rest is recorded as usual.
5. **A host deletion across the reader's keeps the letters' order (#357).**
   The reader deletes `a` from `start`; the host deletes `tr` around it.
   - **Split where the reader took text out.** A step is split at the points
     where an earlier transaction of the round took text out inside it, as it
     already is at the edges of text the round wrote. The points are sorted
     and each is cut once, whatever order the earlier steps ran in.
   - **Each piece goes back among the struck text as it stood.** Everything
     the round took out there is struck at one point. A piece goes past what
     was taken out at its own start and in front of what was taken out at its
     end; the pieces before it are already back. So with the reader's `c` and
     `e` out of `abcdefg` and the host deleting `b`–`f`, `bcdef` is struck
     in order.
   - **Only where struck text stands.** The piece is placed so only when the
     struck text is where the bridge puts its point. Otherwise it is placed as
     before.
   - **Its record stays on it.** The recorded range is the undo itself, at the
     offset it was taken from. Mapped through the bridge, its end reached past
     the struck text after it and struck that a second time.
   - **One mark per letter.** A deletion that joins a struck neighbour of the
     same author stretches over it, and now takes the neighbour's own mark off
     first. Marks don't exclude each other, so two copies a millisecond apart
     in `updatedAt` stayed stacked.
6. **A block id given in the round is not later work.** Decision 4 writes back
   what landed when it differs from what the step wrote. `UniqueId` re-keys a
   pasted block whose cut copy still holds its id, and the step's own id is
   what makes the paste the cut's move. So a landed slice that differs only in
   block ids keeps the step's slice.
7. **A block taken out where a later transaction took out what stood around
   it goes back once the round is replayed.** The reader deletes the middle
   paragraph of three; the host deletes from the end of the first to the
   start of the third. The reader's paragraph would go back into the middle of
   the joined text, which can't hold it, so it was lost.
   - **Put back last.** A deletion whose undo finds no place is queued, and
     put back after the round's other transactions.
   - **Through the later transactions' undos.** Its bridge then runs through
     the later transactions' steps, each paired with the undo the replay wrote
     for it, so a position inside what they took out comes back where it
     stood: between the first paragraph and the third.

### What was measured

| Approach | Reported cases | Edge: host at the start | Existing tests |
|---|---|---|---|
| Decision 1 + 2 alone | fixed | right (`stZxart`, both tracked) | 3 fail: the two pastes, and seed 203 of `reviewProperty.test.ts` |
| Later edits always keep an edge before them | fixed | **worse**: `stxZxart`, `x` written twice | all pass |
| Decision 1 + 2, and the step's recorded end mapped past its write without the bridge's mirror | — | — | 8 fail (single-transaction gestures across blocks and table cells) |
| **Decision 1–3** | fixed | right | all pass |

- **Row 2.** It passes the suite but corrupts text at the start edge, so it
  can't ship: a range's start was kept outside the host's insertion and took
  it in.
- **Row 3.** The step's undo and its mirror can't be split apart for one
  position without breaking ordinary gestures.
- **Row 1.** All three failures are the same point, carried past TrailingNode's
  paragraph.
  - "Cut a rule, paste lower" and "cut a table, paste it back" write the pasted
    block after the empty paragraph TrailingNode added.
  - Seed 203 moves the last paragraph to the top. Its left-behind copy lands
    after TrailingNode's paragraph and records that paragraph as part of the
    move, so the later move of the copy is never refused.
- **Row 4** (decisions 1–3) passes the plugins suite and the review property
  test at 600 seeds, but review found a host edit inside or over the reader's
  text still wrong. Measured, doc `start`:

  | Reader | Host | Decisions 1–3 | `main` | Decisions 1–4 |
  |---|---|---|---|---|
  | inserts `xy` at 3 | inserts `Z` at 4 | `stxyZxyart`: `xy` written twice | `stxZyart`, `y` untracked | `xZy+` |
  | inserts `xyz` at 3 | deletes `y` | `xyz+` `y-`: a `y` that never was | the `a` is lost | `xz+` |
  | types `*` at 3 | deletes it | `*+` `*-` | Accept all right | nothing recorded |
  | types `h` at 3 | replaces `sth` with `the` | `sth-` struck, `h` included | Reject all wrong | `the+` `st-` |

  The first row was right on `main` apart from the tracking, so decisions 1–3
  alone would have shipped a regression. With decision 4 the plugins suite
  passes, and so does the property test at 600 seeds.

### The deletions across the reader's (#357)

First filed as a known limit. Measured, the reader deleting at one or more
places in the same transaction:

| Doc | Reader deletes | Host deletes | Decisions 1–4 | Decisions 1–7 |
|---|---|---|---|---|
| `start` | `a` | `tr` around it | `atr-`: Reject all gives `satrt` | `tar-` |
| `start` | `a` | `t` before it | `at-`: Reject all gives `satrt` | `ta-` |
| `start` | `a` | `r` after it | `ar-` | `ar-` |
| `abcdefg` | `e`, then `c` | `b`–`f` | `cebdfg-`: `g` written twice | `bcdef-` |
| `abcdefg` | `e`, then `c` | `d` between | `dce-` | `cde-` |
| `ab` `cd` `ef` | the `cd` paragraph | `b`–`e` | the `cd` paragraph lost | kept between |

The reader typing in two places and the host deleting across both threw a
`RangeError` from the split before the cut points were sorted.

## Non-goals

- **A host replacement across the reader's deletion.** The reader deletes `a`
  from `start`; the host replaces `tr` around it with `Q`. Reject all gives
  `satrt`, as on `main`. A replacement's struck text and its insertion are
  one paired record (`replacementPairing`), and the reader's struck `a`
  would have to sit inside that pair. Where it goes is the pairing's call,
  not the replay's, so it is filed separately.

- **An Accept in the same round as a host edit (#337).** That is the review
  path, which plans against `oldState` and runs on `newState`. It needs its own
  fix.
- **Which StarterKit plugins hit this.** The issue names table normalization,
  `SourcedBlock` and `fieldRange` as plugins that append edits before
  TrackChanges. Whether any of them shifts text in front of an edit is not
  measured here.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Later edits always keep an edge before them | Measured: writes the reader's character twice when a host inserts at the start of it |
| Track each transaction against its own document, then rebase the recorded steps through the later ones | Not tried. A later transaction that replaces a node, as UniqueId does to stamp an id, would drop the steps recorded on it |
| Refuse a round that mixes the reader's edit with a host edit in front of it | Stops the host's edit too, which is the host's business |

## Questions a reviewer will ask

- **Why not order TrackChanges first?** A host decides the plugin order. In the
  usual setup, `[StarterKit, TrackChanges]`, StarterKit's appending plugins come first.
- **Does a one-transaction round change?** No. Its map is the replay's mapping,
  which is empty when the replay starts: the same bridge as today. It has no
  later transaction, so decision 3 reads nothing differently.
- **Why does a point go in front, not behind?** A later transaction was made
  against a document that already held the reader's edit. When it inserts at
  the point where the reader's edit sits, it adds next to that edit. It does
  not reach back in front of it. TrailingNode appends after the last block;
  a host typing at a deletion's place types after the struck text.

## Tests

Written before the fix, in
`packages/plugins/src/track-changes/__tests__/sameRoundEdits.test.ts`; each
fails without it except the guards:

- The reader's typing, with a host insertion in front: recorded where typed.
- The reader's deletion, with a host insertion in front: the deleted letter is
  struck.
- The reader's typing, with a host deletion in front: recorded where typed.
- The reader's typing, with a host insertion at its start edge: both tracked,
  in that order, and Accept all and Reject all give the right text.
- The reader's deletion, with a host insertion at its place: the struck letter
  stays in front of the host's. It fails with decisions 1 and 2 alone, so it
  is decision 3's test too.
- A host insertion inside the reader's pasted text: written once, all tracked.
- A host deletion inside the reader's pasted text: the letter is gone, not
  struck.
- A host deletion of exactly what the reader typed: nothing recorded.
- A host replacement over the reader's typing and older text (autocorrect):
  only the older text is struck.
- A list move with a host edit in front: the moved block carries the record.
  Without decision 2 the record lands on the list item around it.
- Guards: a host insertion at the end of the reader's typing, and a host edit
  behind the reader's, are recorded right with or without the fix.

Decision 3 is also proved by tests that already exist. "Cut a rule, paste
lower" and "cut a table, paste it back" in `trackedGestures.test.ts`, and seed
203 in `reviewProperty.test.ts`, fail with decisions 1 and 2 alone and pass with
all three. Decision 4's four tests fail with decisions 1–3 alone.

Decisions 5–7, each failing without its fix:

- A host deletion around the reader's (#357): `tar` struck in order, Reject
  all gives `start`.
- A host deletion right before the reader's: `ta` struck in order.
- A host deletion over several places the reader deleted, and one between
  two of them, in `abcdefg` and `start`: struck in order.
- The reader typing in two places, the host deleting across both: nothing of
  the typing recorded, and no `RangeError`.
- On a clock that moves between records, a host deletion joining the reader's
  leaves each letter one mark. In `deleteTwice.test.ts`, a deletion joining
  struck runs on both sides strikes each letter once.
- Decision 6: "a tracked cut and paste of a whole block" / "is recorded as a
  move, so the pasted block keeps its id" in `uniqueIds.test.ts`, which now
  imports the plugin from source so it can't pass on a stale build.
- Decision 7: a paragraph the reader deleted is kept, between the other two,
  when the host's deletion runs across its place.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `same-round-host-edit-331-phase-1` | `main` | This RFC | `no-release` |
| 2 | `same-round-host-edit-331-phase-2` | phase-1 | Tests, then decisions 1–7 | `patch` (plugins) |

## Release

Patch for `@scrivr/plugins`: a fix, with no change to any public signature.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/trackChangesPlugin.ts` | The map for each transaction of the round |
| `packages/plugins/src/track-changes/engine/trackChanges.ts` | Takes the map: it seeds the bridge and places list moves. Splits a step over this round's text |
| `packages/plugins/src/track-changes/engine/composeGesture.ts` | `splitAtInsertionEdges` takes any edges, in any order |
| `packages/plugins/src/track-changes/types.ts` | `roundStart`, and decision 7's round, on the tracking context |
| `packages/plugins/src/track-changes/engine/replayBridge.ts` | `LaterEditMap` and `pointsBeforeLaterEdits`. Decision 7: `RoundReplay` and `bridgeAfterRound` |
| `packages/plugins/src/track-changes/engine/trackTransaction.ts` | Decision 7: each step's undo noted, an unplaced step queued |
| `packages/plugins/src/track-changes/step-trackers/trackReplaceStep.ts` | Decision 3: the undo's point and the recorded positions. Decision 4: the landed write-back, and the steps skipped. Decision 5: where the undo goes among the round's struck text, and its recorded range. Decision 6: block ids. Decision 7: an undo with no place is reported |
| `packages/plugins/src/track-changes/lib/deleteOrStrikeText.ts` | Decision 5: the joined neighbour's mark comes off |
| `packages/plugins/src/track-changes/__tests__/sameRoundEdits.test.ts` | New: the tests |
| `.changeset/same-round-host-edits.md` | Phase 2 |

## What shipped

Phase 2, `same-round-host-edit-331-phase-2`, as designed above, with decision 4
added after review:

- Decisions 1–3 as written. Seed 203 of `reviewProperty.test.ts` joined the two
  pastes as a test decision 3 needed.
- Decision 4, from the stack's own review. Without it, a host insertion inside
  the reader's pasted text wrote the paste twice, which `main` did not.
- `landing` skips empty step maps. `StepMap`'s constructor hands back the
  shared `StepMap.empty` for one, and marking it would change it for every
  editor.
- `pointsBeforeLaterEdits` returns the bridge as it is when no later
  transaction is in it, so a one-transaction round costs what it did.
- Decisions 5–7, from review of #358 and the stack's own review
  (2026-12-17). Decision 6 fixed a failure an out-of-date build hid: the PR's
  first test count was read off stale `dist` output. Every count since is
  taken on fresh builds of core, docx and plugins; the PR states them.
