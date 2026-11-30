# Undo a Whole Word in Suggesting RFC — tracking declares its write-backs mirrors, so a typed word undoes as one step

Status: decided, 2026-11-27; ships in two stacked phases (see Phases). Fixes
#298, found in the #232 playground checks.

**Answer:** when tracking writes a typed key back as a suggestion, it now tells
the transaction's mapping that the write-back mirrors the undo before it.
History maps its grouping range through that mapping, so the range survives and
the next key joins the same undo step. With Suggesting on, a word typed quickly
undoes in one Ctrl+Z, as it does with Suggesting off and in Word and Google
Docs.

## Question

In Suggesting mode, type a word quickly and press Ctrl+Z. Only the last letter
goes, and each further Ctrl+Z removes one more (#298). The same happens when
typing inside a paragraph another author proposed, which is how it was found in
the playground's "A change something depends on" section.

## Current state

- **History's rule.** `prosemirror-history` puts a transaction in the open undo
  step when it comes within `newGroupDelay` (500 ms, `core/extensions/built-in/History.ts`)
  and touches the range the last step touched. For a transaction another plugin
  appended, it carries that range forward with
  `mapRanges(prevRanges, tr.mapping)`, and drops a range that maps to nothing.
- **What tracking appends.** For each key, the replay undoes the typed
  character and writes it back marked as an insertion
  (`step-trackers/trackReplaceStep.ts`). Mapped through the undo, the key's
  range `[a, a+1]` collapses to `a`. Mapped through the write-back, its start
  moves past the new character and its end doesn't, so `from > to` and history
  drops it. The next key then looks unrelated and opens a new undo step.
- **The mirrors were already known.** `processChangeSteps` records each
  write-back of the same size against the undo it follows
  (`ReplayedSelection.restamps`). Only `fixAndSetSelectionAfterTracking` used
  them, by building a second `Mapping` with mirrors for the selection. The
  transaction's own mapping, which history reads, had none.

Measured on main (`undo-redo.test.ts`, keys 10 ms apart):

| Typing | After one undo |
|---|---|
| ` world` after `Hello` | `Hello worl` |
| ` big` inside Alice's proposed paragraph `Her clause` | `HelloHer bi clause` |

## Decision

1. **Declare the mirrors on the transaction.** `mirrorWriteBacks`
   (`engine/replayBridge.ts`) runs once per round, after composition, and calls
   `Mapping.setMirror(writeBack, undo)` for each restamp on `createdTr.mapping`.
   A position inside the typed text now maps back inside it, so history keeps
   the range.
2. **One mapping for the selection too.** `fixAndSetSelectionAfterTracking`
   maps the selection through `newTr.mapping` instead of rebuilding it with the
   same mirrors, so the fact is derived once.
3. **Reach `setMirror` through a type guard.** It is the method
   `appendMap(map, mirrors)` calls, but prosemirror-transform (1.12.6 and 1.12.7,
   both installed) leaves it out of its typings, and nothing public adds a
   mirror to a map a step has already written. `canSetMirror` checks it is a
   function before use. If a later version removed it, undo would group as it
   does today and the tests below would fail.

**Tests**, in `undo-redo.test.ts`. Both were run against main and failed there,
which is what demonstrates the cause above; both pass with the fix:

- "undoes keys typed within the group delay as one step, as Word and Google Docs do"
- "undoes a word typed inside another author's proposed paragraph as one step"

And one guard, which passes either way: "guards against grouping keys typed
further apart than the group delay". Keys 600 ms apart still undo one at a
time, as they do with Suggesting off.

The plugins (1203), react (59) and ai (361) suites pass, selection tests
included, and `@scrivr/plugins` typechecks.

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
  Only positions inside written-back text, which now land inside it instead of
  at its edges. That is what the selection already did through its own mirrored
  mapping, and every selection test still passes.
- **Is calling an untyped method safe?** In both installed versions (1.12.6,
  1.12.7) `appendMap(map, mirrors)` calls it to record the mirror it is given,
  so it can't be removed without changing what `appendMap` does. The guard
  keeps a removal from throwing, and the two tests above would fail.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `undo-whole-word-in-suggesting-298-phase-1` | `main` | This RFC | `no-release` |
| 2 | `undo-whole-word-in-suggesting-298-phase-2` | phase-1 | The two tests, then the fix | `patch` (plugins) |

## Release

`@scrivr/plugins`: patch, in phase 2.

## Files

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/replayBridge.ts` | `mirrorWriteBacks`, `canSetMirror` |
| `packages/plugins/src/track-changes/engine/trackChangesPlugin.ts` | Calls `mirrorWriteBacks` once per round |
| `packages/plugins/src/track-changes/engine/fixAndSetSelectionAfterTracking.ts` | Maps the selection through the transaction's mapping |
| `packages/plugins/src/track-changes/__tests__/undo-redo.test.ts` | Two tests and a guard |
| `.changeset/undo-whole-word-in-suggesting.md` | Patch for `@scrivr/plugins` |
