# Undo a Whole Word in Suggesting RFC — tracking declares its write-backs mirrors, so a typed word undoes as one step

Status: shipped, 2026-12-02, in two stacked phases (see Phases and *What
shipped*). Fixes #298, found in the #232 playground checks.

**Answer:** a ProseMirror `Mapping` can declare two of its maps *mirrors*: the
second puts back what the first took out, so a position mapped through both
lands where it was put back instead of at an edge. When tracking writes a typed
key back as a suggestion, it will declare that write-back the mirror of the undo
before it, on the transaction's own mapping. History maps the range it groups
keys by through that mapping, so the range survives and the next key joins the
same undo step. With Suggesting on, a word typed quickly then undoes in one
step, as it does with Suggesting off and in Word and Google Docs.

## Question

In Suggesting mode, type a word quickly and press Ctrl+Z. Only the last letter
goes, and each further Ctrl+Z removes one more (#298). The same happens when
typing inside a paragraph another author proposed, which is how it was found in
the playground's "A change something depends on" section.

## Current state

- **History's rule.** `prosemirror-history` puts a transaction in the open undo
  step when it comes within `newGroupDelay` (500 ms,
  `packages/core/src/extensions/built-in/History.ts`) and touches the range the
  last step touched. For a transaction another plugin appended, it carries that
  range forward with `mapRanges(prevRanges, tr.mapping)`, mapping the start with
  bias 1 and the end with bias -1, and drops a range whose ends cross
  (`from > to`).
- **What tracking appends.** For each key, tracking replays the user's
  transaction: it undoes the typed character and writes it back marked as an
  insertion (`packages/plugins/src/track-changes/step-trackers/trackReplaceStep.ts`).
  The code calls such a write-back a *restamp*. Mapped through the undo, the
  key's range `[a, a+1]` collapses to `a`. Mapped through the write-back, its
  start moves past the new character and its end doesn't, so the ends cross and
  history drops the range. The next key then looks unrelated and opens a new
  undo step.
- **The mirrors were already known.** `processChangeSteps` records a
  write-back against the index of the undo it follows
  (`ReplayedSelection.restamps`), whenever `trackReplaceStep` had named that
  undo, which it did when the step's content was the same size. That isn't
  always a mirror: `diffChangeSteps` can trim or open the write-back
  afterwards, and *What shipped* records what that cost. Only
  `fixAndSetSelectionAfterTracking` used them, by building a second `Mapping`
  with mirrors for the selection. The transaction's own mapping, which history
  reads, had none.

Measured on main (`undo-redo.test.ts`, keys 10 ms apart; text is the document's
paragraphs joined):

| Document | Typed | After one undo | Expected |
|---|---|---|---|
| `Hello` | ` world` at the end | `Hello worl` | `Hello` |
| `Hello`, then Alice's proposed paragraph `Her clause` | ` big` after `Her` | `HelloHer bi clause` | `HelloHer clause` |

## Decision

1. **Declare the mirrors on the transaction.** `mirrorWriteBacks`
   (`packages/plugins/src/track-changes/engine/replayBridge.ts`) calls
   `Mapping.setMirror(writeBack, undo)` for each restamp on `createdTr.mapping`.
   It runs once per round (one `appendTransaction` call, which can replay
   several transactions), after the round's records are merged, because only
   then are all the round's restamps known. A position inside the typed text,
   or at its edge leaning into it, now maps to where the text was written back,
   so history keeps the range.
2. **One mapping for the selection too.** `fixAndSetSelectionAfterTracking`
   maps the selection through `newTr.mapping` instead of rebuilding it with the
   same mirrors, so the fact is derived once.
3. **Reach `setMirror` through a type guard.** It is the method
   `appendMap(map, mirrors)` calls, but prosemirror-transform (1.12.7, the
   version the lockfile resolves) leaves it out of its typings, and nothing
   public adds a mirror to a map a step has already written. `canSetMirror`
   checks it is a function before use. What happens if it goes is under
   "Questions a reviewer will ask".

**Tests**, in `undo-redo.test.ts`, as planned; *What shipped* lists the two
review added. Both fail on main, which is what
demonstrates the cause above, and pass with the fix:

- "undoes keys typed within the group delay as one step, as Word and Google Docs do"
- "undoes a word typed inside another author's proposed paragraph as one step"

And one check that passes either way: "undoes keys typed further apart than
the group delay one at a time". Keys 600 ms apart still undo one at a
time, as they do with Suggesting off. The system clock moves with each key,
because history takes the previous key's time from the transaction tracking
appends, which is stamped from the clock. Keys 400 ms apart group and fail it.

With the fix, the plugins, react and ai suites pass, selection tests included,
and `@scrivr/plugins` typechecks.

## Non-goals

- **Backspace.** Measured: after three tracked backspaces, one undo restores
  one letter, with or without this fix. The likely cause is that the replay
  writes the deleted letter back, and no map in the appended transaction
  mirrors the user's own deletion. That is not yet demonstrated, so it gets its
  own issue rather than a claim here.
- **#297**, each key counting as its own dependent change inside another
  author's paragraph. That is how records merge, not how history groups.
- **Changing `newGroupDelay`** or how history groups edits with tracking off.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Mark typed text with an `AddMarkStep` instead of undoing and writing it back | A second path through the replay for one kind of step. Composition, ids and merging all assume the write-back |
| Merge the undo and write-back into one `ReplaceStep` | The steps are already in the transaction, and other steps follow them; rebuilding it would renumber every map the replay recorded |
| A history plugin of our own | Forks `prosemirror-history` to work around a mapping we can make correct |

## Questions a reviewer will ask

- **Does mirroring change anything else that maps through the transaction?**
  Positions inside written-back text, and positions at its edges that lean into
  it (the start with bias 1, the end with bias -1). Before, those were pushed
  past the typed character; now they stay where it was written back. History's
  range start is one of them. That is what the selection already got through
  its own mirrored mapping, and every selection test still passes.
- **Is calling an untyped method safe?** `setMirror` is internal: `appendMap`
  calls it in 1.12.7, but a refactor could rename it and leave `appendMap`
  working. The guard then keeps the call from throwing, and `mirrorWriteBacks`
  does nothing. That is worse than before this fix, because Decision 2 removed
  the selection's own mapping: each key would undo alone again, and a selection
  inside content just tracked (typed text, an inserted image, a dragged block)
  would no longer be kept. Measured by switching the
  guard off: the two undo tests above and 11 tests in `trackedGestures.test.ts`
  (selecting inserted text or an inserted image, and dragging blocks) fail, so
  an upgrade that drops it fails CI.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `undo-whole-word-in-suggesting-298-phase-1` | `main` | This RFC | `no-release` |
| 2 | `undo-whole-word-in-suggesting-298-phase-2` | phase-1 | The tests, then the fix, the selection refactor and the changeset; after review, `mirrorsUndo` and two more tests | `patch` (plugins) |

## Release

`@scrivr/plugins`: patch, in phase 2.

## Files

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/replayBridge.ts` | `mirrorWriteBacks`, `canSetMirror`, `mirrorsUndo` |
| `packages/plugins/src/track-changes/engine/processReplaceStep.ts` | Records a restamp only for a write-back that mirrors its undo |
| `packages/plugins/src/track-changes/engine/trackChangesPlugin.ts` | Calls `mirrorWriteBacks` once per round |
| `packages/plugins/src/track-changes/engine/fixAndSetSelectionAfterTracking.ts` | Maps the selection through the transaction's mapping |
| `packages/plugins/src/track-changes/__tests__/undo-redo.test.ts` | Four tests and a check that passes either way |
| `packages/plugins/src/track-changes/step-trackers/trackReplaceStep.ts`, `types.ts` | Every write-back names the undo it follows; `mirrorsUndo` decides the pair |
| `.changeset/undo-whole-word-in-suggesting.md` | Patch for `@scrivr/plugins` |

## What shipped

### Phase 2: a typed word undoes in one step (2026-12-02)

- `mirrorWriteBacks` declares each restamp a mirror on `createdTr.mapping`,
  once per round, as Decision 1 says. A comment at the call says the mirrors go
  before the selection is carried through them.
- **Found in review: a restamp that isn't a mirror.** A write-back was paired
  with its undo whenever the step's content was the same size, but
  `diffChangeSteps` can then trim or open it, so the pair covered ranges of
  different sizes (5 against 3, 10 against 8). Through those mirrors, history
  grouped a pasted paragraph with a key typed soon after in the next paragraph,
  and one undo took back both. `processChangeSteps` now pairs a write-back
  only when `mirrorsUndo` (`engine/replayBridge.ts`) finds it starts where
  the undo took text away and inserts as much as it took. What the undo put
  back in its place doesn't count: a mirror only carries positions inside the
  text the undo took. The first version of the check also required that, and
  so split a word retyped over the author's own suggestion into two undo
  steps. `trackReplaceStep` now names the undo for every write-back, and
  `mirrorsUndo` alone decides.
- **The selection** is still mapped only in a round with a write-back that
  mirrors its undo.
  Mapping it every round drops the marks stored for the next key, which typing
  after Enter in a list relies on; a comment there says so.
- **Tests** (`undo-redo.test.ts`). These fail on main: a word typed within the
  group delay undoes as one step, and so does one typed inside another
  author's proposed paragraph, and so does a word retyped over the author's
  own suggestion (which also failed with the first version of `mirrorsUndo`).
  This fails with `mirrorsUndo` left out: a key typed soon after a paste, in
  the next paragraph, undoes without the paste.
  Keys typed further apart than the group delay still undo one at a time, with
  or without the fix.
- **Older than this fix, and left for its own issue:** three quick tracked
  Backspaces still take three undos. And "a", Enter, "b" takes two undos in
  Suggesting mode, against one with it off: the Enter round records no
  restamp. Word also ends a typing step at Enter, so that may be fine. Typing
  over selected table cells and then on takes two undos, against one with
  Suggesting off: the first key's write-backs land in other places than their
  undos, so they aren't mirrors. Before `mirrorsUndo` it took one, through a
  mirror that was wrong.
- **The changeset** no longer says "again": the new tests also fail before
  #228, so this never worked.
