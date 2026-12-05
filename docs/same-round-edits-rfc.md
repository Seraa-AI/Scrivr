# Same-Round Edits RFC — each transaction of a round is recorded where it landed

Status: proposed, 2026-12-05. Fixes #331.

**Answer:** when a plugin ordered before TrackChanges appends an edit in the
same round as the reader's, tracking replays the reader's edit at positions
from the reader's own document, but writes into the document the whole round
produced. A host edit in front of the reader's shifts that text, so the replay
lands on text the reader never touched. The fix replays each transaction
through a map from its own document to the one being written: the
transactions after it in the round, then what the replay has written so far.
Measured, that map alone fixes every case #331 reports and both edge cases. It
breaks two existing gestures, where a block is pasted at the end of the
document and TrailingNode adds a paragraph right after it. A rule for that
boundary is not yet demonstrated. Phase 2 finds it, with those two gestures as
its tests.

## Question

A round is one dispatch plus what plugins append to it. TrackChanges sees the
whole round at once. How does it record each transaction at the place that
transaction's text now sits?

## Current state

Line numbers are `main` at `cbadac7c`.

- `appendTransaction` (`packages/plugins/src/track-changes/engine/trackChangesPlugin.ts`)
  starts the replay from the round's last document (`createdTr = newState.tr`,
  `:88`) and replays each transaction in order (`:140`). Each one is judged from
  where it started (`startState`, `:139`).
- A replay places each step through a bridge, a mapping from the document
  after the step to the replay (`engine/replayBridge.ts:10`). The bridge starts
  empty (`engine/trackChanges.ts:120`). That is right only for the round's last
  transaction, whose document is the one being written.
- Moves between lists skip the step replay and write at positions from the
  transaction's own document (`engine/trackChanges.ts:106`). They have the same
  flaw.
- Every step tracker reads positions through the bridge
  (`step-trackers/*.ts`), so the bridge is the one place to fix.

Measured on `main`, doc `start`, a host plugin before TrackChanges answering
the reader's edit with its own (`+` is a tracked insertion, `-` a tracked
deletion):

| Reader | Host | Expected | `main` |
|---|---|---|---|
| types `x` at 3 | inserts `Z` at 1 | `Zstxart`: `Z+` `st` `x+` `art` | `Zsxxart`: the `t` is lost, unrecorded |
| deletes `a` (3–4) | inserts `Z` at 1 | `Zstart`: `Z+` `st` `a-` `rt` | `Zsatrt`: letters reordered |
| types `x` at 3 | deletes `s` (1–2) | `stxart`: `s-` `t` `x+` `art` | `stxxrt`: the `a` is lost |
| types `x` at 3 | inserts `Z` at 3, in front of `x` | `stZxart`: `st` `Z+` `x+` `art` | `stZxart`, but `x` untracked |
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
3. **What a step records at its end stays on its side of a later edit at that
   edge.** Without this, decision 1 breaks "cut a rule, paste lower" and "cut a
   table, paste it back" in `trackedGestures.test.ts`. The paste ends where
   TrailingNode inserts its paragraph, and a recorded position at the paste's
   end is carried past that paragraph, so the rule lands after it. The two
   attempts below each failed, so the rule is not yet demonstrated. Phase 2
   finds it, and those two gestures are its tests.

### What was measured

| Approach | Reported cases | Edge: host at the start | Existing tests |
|---|---|---|---|
| Decision 1 + 2 alone | fixed | right (`stZxart`, both tracked) | 2 fail (the pastes above) |
| Later edits always keep an edge before them | fixed | **worse**: `stxZxart`, `x` written twice | all pass |
| Decision 1 + 2, and the step's recorded end mapped past its write without the bridge's mirror | — | — | 8 fail (single-transaction gestures across blocks and table cells) |

The second row passes the suite but corrupts text at the start edge, so it
can't ship. The third shows the step's undo and its mirror can't be split
apart for one position without breaking ordinary gestures.

## Non-goals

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
  which is empty when the replay starts: the same bridge as today.
- **Is the conflict with the open #232, #297 and #298 PRs a problem?** They
  edit `trackChangesPlugin.ts` too. Whichever lands second carries the other's
  change. The change here is one argument at the `trackChanges` call and the
  map it passes.

## Tests

Written before the fix, in
`packages/plugins/src/track-changes/__tests__/sameRoundEdits.test.ts`; each
fails without it except the guard:

- The reader's typing, with a host insertion in front: recorded where typed.
- The reader's deletion, with a host insertion in front: the deleted letter is
  struck.
- The reader's typing, with a host deletion in front: recorded where typed.
- The reader's typing, with a host insertion at its start edge: both tracked,
  in that order.
- A list move with a host edit in front: the moved block carries the record.
- Guard: a host edit behind the reader's is recorded right, before and after.
- The two pasting gestures in `trackedGestures.test.ts` pass, unchanged.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `same-round-host-edit-331-phase-1` | `main` | This RFC | `no-release` |
| 2 | `same-round-host-edit-331-phase-2` | phase-1 | Tests, then decisions 1–3 | `patch` (plugins) |

## Release

Patch for `@scrivr/plugins`: a fix, with no change to any public signature.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/trackChangesPlugin.ts` | The map for each transaction of the round |
| `packages/plugins/src/track-changes/engine/trackChanges.ts` | Takes the map: it seeds the bridge and places list moves |
| `packages/plugins/src/track-changes/engine/replayBridge.ts`, `step-trackers/trackReplaceStep.ts` | Decision 3, once demonstrated |
| `packages/plugins/src/track-changes/__tests__/sameRoundEdits.test.ts` | New: the tests |
| `.changeset/same-round-host-edits.md` | Phase 2 |
