# Block Styling Second Author RFC — a second author's styling change is their own

Status: proposed, 2026-12-14, on `main` at `840f526b`.
Issues #340 and #356 (the same bug, found from two sides).

**Answer:** while suggesting, a block's styling (alignment, indent, spacing,
a heading's level, the block's type) is recorded as one pending record per
block. When Bob changes a block Alice has already restyled, today his change
is folded into her record: it keeps her name, her card reads her old value to
his new one, and rejecting "hers" throws his away. The fix gives each writer's
change its own record on the block, each holding only the attributes it
changed, and decides them the way stacked formatting marks are already decided
(#265): rejecting Bob's gives back Alice's proposal, rejecting Alice's alone
hands her starting value to Bob's, and accepting Bob's displaces the part of
Alice's he overwrote.

**Terms.**

- A *styling record* is a pending `set_attrs` record on a block's
  `dataTracked`. Its *old values* are the attributes it found; its *new
  values* are what it proposes.
- A *writer* is an author and, when the host named one, their suggestion
  (`operationId`), as `ownerOf` / `sameOwner` define it.
- A block's records are in the order they were made: *earlier* and *later*
  always mean that order.
- A later record *holds* an earlier one on a key when both changed that key:
  the later one's old value there is the earlier one's proposal.
- A record is *displaced* when a decision leaves it no key to propose: it is
  decided with that decision, as rejected.
- An *act* is one decision as review groups records (`changeActs`).

## Question

#340: "Alice sets a paragraph's alignment from left to center. Bob, on the
same document, sets it to right." Today one pending change remains, by Alice,
reading "Alignment: Left → Right". #356 states what should happen instead:
"Bob's change is his own pending change, as a second author's text edit over a
pending insertion is. Each can be accepted or rejected on its own, and
rejecting Bob's leaves Alice's 'Left → Center'." The same applies when the
second change comes from an agent (`applyRichEdit`, or an AI suggestion that
proposes block styling, #252).

## Current state

Measured on `main` at `840f526b` with `setNodeMarkup` on a `ServerEditor`,
Alice's document handed to Bob as JSON. One row per case:

| Alice | then | Pending records after | Block shows |
|---|---|---|---|
| Left → Center | Bob sets Right | 1, Alice's, old value Left | Right |
| Left → Center, Bob Right | Carol rejects Alice's | none | Left: Bob's Right is gone |
| Left → Center, Bob Right | Carol accepts Alice's | none | Right, credited to Alice |
| Left → Center | Alice sets Right | 1, Alice's, old value Left | Right |
| Left → Center | Bob sets indent 2 | 1, Alice's, old values from before both | Center, indent 2 |
| Paragraph → Heading 1 | Bob sets Heading 2 | 1, Alice's | Heading 2 |
| Left → Center | Bob sets Left again | 1, Alice's: a change from Left to Left | Left |
| Left → Center, Bob Right | Bob presses Ctrl+Z | 1, Alice's, exactly as before | Center |

Why:

- `processReplaceStep.ts:149-190` (`update-node-attrs`) takes the block's
  last pending `set_attrs` record whoever wrote it, keeps it, and only moves
  its `updatedAt`. It finds that record with `oldDataTracked.reverse()`
  (`:151`), which reverses the block's own `dataTracked` array in place
  (`getBlockInlineTrackedData` returns it, not a copy).
- A record stores every attribute the block had (`createNewUpdateAttrs`,
  `helpers.ts:117`), and rejecting one puts all of them back
  (`applyChanges.ts:154-160`), so a record cannot be decided without undoing
  everything recorded over it.
- Readers compare a record's `oldAttrs` with the block as it is now. The
  popover card, the Changes panel (`TrackChangesPanel.tsx:242`) and
  `changeMeta` read `findChanges`, whose `newAttrs` is the node's attrs
  (`findChanges.ts:59-69`). The semantic export reads the record itself
  (`semanticChanges.ts:122-126`, `formerAttrs`).

Formatting marks already work this way and are not part of this issue: Alice
over Bob's pending colour keeps his suggestion held in hers (#265,
`docs/nested-format-suggestions-rfc.md`).

## Decisions

1. **A change by another writer is its own record.** A writer's change folds
   into the block's latest styling record when that record is theirs, as
   today. Otherwise it adds a new record after the existing ones, even when
   the writer has an earlier record on the block: Alice restyling again after
   Bob is a third record, so Bob is never credited with her value. Records
   keep the order they were made; finding the latest record no longer
   reverses the block's array.
2. **A record stores only what it changed.** A new record's `oldAttrs` holds
   only the keys whose value it changes, with the values it found; a key
   present on one side only, such as `level` when a heading becomes a
   paragraph, counts as changed. `oldNodeTypeName` is set only when it changes
   the block's type. A folded record adds a key the first time its writer
   changes it and keeps the first old value. A full record from an older
   document stores every attribute and is read the same way, since a key
   whose old value equals its new value is no change. When a second record is
   added on top of a full record from an older document, the full record is
   first trimmed to the keys it changed, so a later decision can't read an
   unchanged key as a change.
3. **A record proposes what the block shows with every later record's old
   values put back.** For each key, a record's new value is the old value of
   the nearest later record that changed the key, or the block's value when
   none did. Its new type is the nearest later record's `oldNodeTypeName`, or
   the block's type. One helper derives this, and both `findChanges` and the
   semantic export use it, so the card, the Changes panel, `changeMeta` and
   the semantic export read each writer's own change: Alice's card reads
   "Left → Center", Bob's "Center → Right".
4. **Deciding records, per key each changed.** With Alice's record earlier
   and Bob's later, both changing alignment Left → Center → Right:

   | Decided | Block shows | Records left |
   |---|---|---|
   | Bob's rejected | Center | Alice's, Left → Center |
   | Bob's accepted | Right | none: Alice's alignment is displaced |
   | Alice's rejected | Right | Bob's, Left → Right |
   | Alice's accepted | Right | Bob's, Center → Right |
   | both rejected | Left | none |
   | both accepted | Right | none |

   - **Reject:** each key the record changed goes back on the block, unless a
     later record changed it too. Then the nearest such record takes the
     rejected one's old value, and the block is unchanged.
   - **Accept:** the record is dropped and the block is unchanged. Each key it
     changed is taken out of every earlier record that changed it too: both
     proposals can't apply, as accepting a holder discards what it holds for
     marks (#265 §3).
   - **A record left proposing nothing is removed.** That covers a record left
     with no keys, which is displaced, and a record whose old values now equal
     its new values, such as Bob's Center → Left after Alice's Left → Center is
     rejected. The same rule drops a writer's record when a fold sets every key
     back to its old value.
   - **The review plan lists a displaced record as rejected**, so a host
     previewing the decision sees every change it decides. `displacedBy` in
     `reviewChanges.ts` already finds displaced mark suggestions; it is
     extended to styling records, so one function owns displacement.
   - **A decision reads the block as it is when it applies**, its live
     `dataTracked` and attrs at `tr.doc.nodeAt(from)`, never the
     `oldAttrs` / `newAttrs` that `findChanges` derived for display before
     the review. Records decided in one review are settled once from every
     decision, as marks are (#265 §2), so the result is the same in any
     order.
5. **A type change is handed on only when a later record needs the new
   type.** Bob's Heading 2 sets `level`, which exists only because Alice made
   the paragraph a heading. Rejecting Alice's type change alone, with Bob's
   pending, hands it to Bob's record, which then reads "Paragraph →
   Heading 2". That applies when a later record changed the type or set a key
   the old type lacks, the same fit test `formerType` makes
   (`semanticChanges.ts:114-118`). A later record on a key both types share,
   such as alignment, doesn't hold the type: rejecting Alice's puts the
   paragraph back and keeps Bob's alignment.
6. **Different keys don't touch.** Alice's alignment and Bob's indent are two
   records that hold nothing of each other; deciding either leaves the other
   as it is. Today rejecting Alice's would also undo Bob's indent.
7. **The popover offers the later change at the caret**, and the Changes
   panel lists both. Each record is its own act: two writers' records are
   never one decision. On `main`, `changeAtCaret`
   (`createChangePopover.ts:166-179`) keeps the first of two records of equal
   width, which is Alice's. #363 phase 2 (PR #368) breaks that tie on the
   later `createdAt` (`changeCovering`). If this lands first, phase 2 makes
   the same tie-break in `changeAtCaret`.

## Non-goals

- **Formatting marks.** Already kept per author (#265).
- **List type, wrapping and structure changes** (`list_change`,
  `wrap_with_node`, `structure`). They have their own records; #360 is
  where an agent proposes a list type.
- **A block someone inserted.** Restyling a pending inserted or wrapped block
  records nothing today (`processReplaceStep.ts:178-190`): the insertion
  carries its attributes. That falls short of #356's "as a second author's
  text edit over a pending insertion is": accepting Alice's inserted block
  also takes Bob's styling of it, unreviewed. It is a separate change to how
  insertions record edits, left for its own issue.
- **Word styling revisions.** The docx package neither reads nor writes
  `w:pPrChange` today. PR B of `docs/tracked-changes-agents-docx-rfc.md`
  (approved, not built) will write a styling record as one `w:pPrChange`
  holding the complete former paragraph properties (its lines 163 and
  233), built as `create(oldAttrs, content)` (lines 584-591), which assumes
  a full `oldAttrs`.
  Two changes to that plan follow from this RFC, for PR B to make:
  - The former properties are the block with every record's old values put
    back, the shared helper's output (decision 3), not `oldAttrs` alone.
  - A paragraph carries one `w:pPrChange`, so a block's records collapse into
    one revision on export. Which writer it names, and what Word does when a
    second author restyles a paragraph with a pending restyle, PR B checks
    against Word before it writes the file.
- **Collaboration conflicts.** `dataTracked` is one attribute, so two clients
  restyling one block at the same moment resolve last-writer-wins on the
  whole record list: a record can be lost, and a block can show a value no
  remaining record proposes. That is data loss today, with one record, and
  stays out of scope here.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Keep one record, and credit the last writer | Alice's proposal vanishes undecided; the same loss in a different name |
| Refuse a second writer's styling over a pending one | Blocks normal review: a reviewer often adjusts a suggestion rather than deciding it |
| Store each record's new values instead of deriving them | Two copies of one fact: the block's attrs and the latest record's new values would have to agree after every edit, undo and sync |
| Keep full snapshots in `oldAttrs` | Accepting a record in the middle would make every earlier record read the accepted value as its own change |
| Fold a writer's change into their earlier record wherever it is | The latest record would then propose the folded value, crediting it to the wrong writer |

## Questions a reviewer will ask

- **Does an existing document change?** No. A document holds at most one
  styling record per block today, and it is read as before (decision 2).
- **What about an older client on the same document?** A trimmed record
  rejected by a client still on the old code puts back only the keys it
  holds, and every other attribute falls to its default. The trim happens
  only when a second writer's record is added, but every client editing a
  document should run the new version. The release notes say so.
- **Why not `dependsOn`?** It makes a decision wait on the changes built on
  it (`existenceDependents`, `reviewPlan.ts:295`), as text typed in a
  suggested block waits on the block. Styling records never orphan each
  other: decision 4 says what each decision leaves, so none has to wait.
- **What about the same writer's two suggestions?** An agent's two
  suggestions (two `operationId`s) are two writers, so they are two records,
  as their text edits already are.
- **What happens when the block is deleted?** Its styling records should go
  with it as one record does: accepting the deletion removes the block, and
  rejecting it keeps the records pending. Phase 2 tests this.
- **Undo?** Measured on `main`: Bob's Ctrl+Z restores the block and Alice's
  record exactly. Phase 2 keeps that as a guard test, with records in the
  order they were made (decision 1).

## Tests

Written first in phase 2, in
`packages/plugins/src/track-changes/__tests__/blockStylingAuthors.test.ts`,
on a `ServerEditor` with StarterKit and TrackChanges, each author's edit made
in their own editor on the previous one's document. A test named for a fix
fails with its fix reverted; a guard is named as one.

- "records Bob's alignment over Alice's as his own change, and her card
  still reads Left → Center"
- `it.each` over decision 4's table: "leaves the block %s and records %s
  after %s", each pair decided one after the other in both orders and in one
  `setChangeStatuses` call
- "Alice restyling again after Bob is a third record, and Bob's card is
  unchanged"
- "keeps a block's records in the order they were made when a third writer
  restyles it"
- "rejecting Alice's type change alone hands it to Bob's level change"
- "rejecting Alice's type change puts the paragraph back and keeps Bob's
  alignment"
- "keeps Alice's alignment and Bob's indent apart: rejecting either leaves
  the other"
- "records an agent's styling over a reader's pending styling as the
  agent's", through `applyRichEdit` with an `operationId`
- "lists a displaced change as rejected in the review plan"
- "Bob setting Alice's old value back is his own change, Center → Left"
- "removes Bob's record when rejecting Alice's leaves it Left → Left"
- "a writer setting their own change back leaves no record"
- "exports each writer's styling change with its own old values"
- "a type change on a centred paragraph exports no alignment change"
- "the popover offers Bob's change over Alice's on the same block"
- guard: "folds a writer's second change into their own latest record"
- guard: "reads a full styling record from an older document as before"
- guard: "Ctrl+Z takes back Bob's change and keeps Alice's record"
- "accepting the block's deletion removes it with both records, and
  rejecting it keeps both"

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `styling-second-author-340-phase-1` | `main` | This RFC | `no-release` |
| 2 | `styling-second-author-340-phase-2` | phase-1 | Tests, then decisions 1–7 | `patch` (plugins) |

## Release

Patch for `@scrivr/plugins`. The exported types don't change, but what they
carry does, and the changeset says so: a block can carry one styling record
per writer's change; a styling record's `oldAttrs` holds only the attributes
it changed; `findChanges` and the semantic export report one change per
record; every client editing a document should run this version. For a
host, a second author's styling change on a block is listed as their own
change, with its own card and decision.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/processReplaceStep.ts` | `update-node-attrs` folds only into the block's latest record when it is the writer's, finds it without reversing the array in place, compares per key, stores only changed keys, trims a full record from an older document first, and drops a record a fold sets back |
| `packages/plugins/src/track-changes/types.ts` | Doc comment on `UpdateAttrs.oldAttrs`: only the keys the record changed, or every key in a record from an older document |
| `packages/plugins/src/track-changes/findChanges.ts` | `nodeAttrChange` takes the block's other records and uses the shared helper for old and new values and the new type |
| `packages/plugins/src/track-changes/semanticChanges.ts` | `formerAttrs` uses the shared helper, so each record exports its own old values |
| `packages/plugins/src/track-changes/applyChanges.ts` | Accept and reject per key from the live block, settled once for one review (decisions 4, 5) |
| `packages/plugins/src/track-changes/engine/updateAttributes.ts` | A rejected styling record merges its keys over the block's attrs, and records are matched by id, not by operation |
| `packages/plugins/src/track-changes/reviewChanges.ts` | `displacedBy` also finds displaced styling records |
| `packages/plugins/src/track-changes/createChangePopover.ts` | Only if #368 hasn't merged: `changeAtCaret` breaks a width tie on the later `createdAt` |
| `packages/plugins/src/track-changes/__tests__/blockStylingAuthors.test.ts` | New: the tests |
| `.changeset/block-styling-second-author.md` | Phase 2 |
