# Block Styling Second Author RFC — a second author's styling change is their own

Status: proposed, 2026-12-14, on `main` at `840f526b`.
Issues #340 and #356 (the same bug, found from two sides).

**Answer:** while suggesting, a block's styling (alignment, indent, spacing,
a heading's level, the block's type) is recorded as one pending record per
block. When Bob changes a block Alice has already restyled, today his change
is folded into her record: it keeps her name, her card reads her old value to
his new one, and rejecting "hers" throws his away. The fix gives each writer
their own record on the block, each holding only the attributes it changed,
and decides them the way stacked formatting marks are already decided (#265):
rejecting Bob's gives back Alice's proposal, rejecting Alice's alone hands
her starting value to Bob's, and accepting Bob's displaces the part of
Alice's he overwrote.

**Terms.** A *styling record* is a pending `set_attrs` record on a block's
`dataTracked`. Its *old values* are the attributes it found; its *new values*
are what it proposes. A *writer* is an author and, when the host named one,
their suggestion (`operationId`), as `ownerOf` / `sameOwner` define it. A
record *holds* an earlier one when both changed the same attribute: the later
one's old value is the earlier one's proposal.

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
| align Left → Center | Bob sets indent 2 | 1, Alice's, old values from before both | Center, indent 2 |
| Paragraph → Heading 1 | Bob sets Heading 2 | 1, Alice's | Heading 2 |
| Left → Center | Bob sets Left again | 1, Alice's: a change from Left to Left | Left |
| Left → Center, Bob Right | Bob presses Ctrl+Z | 1, Alice's, exactly as before | Center |

Why: `processReplaceStep.ts:150-165` (`update-node-attrs`) looks for the
block's last pending `set_attrs` record whoever wrote it, keeps it, and only
moves its `updatedAt`. A record stores every attribute the block had
(`createNewUpdateAttrs`, `helpers.ts:124`), and rejecting one puts all of them
back (`applyChanges.ts:154-160`), so a record cannot be decided without
undoing everything recorded over it. Every reader of a styling change
compares the record's `oldAttrs` with the block as it is now
(`findChanges.ts:59-69`: `newAttrs` is the node's attrs): the popover card,
the Changes panel (`TrackChangesPanel.tsx:242`), `changeMeta`, the semantic
export (`semanticChanges.ts:122`).

Formatting marks already work this way and are not part of this issue: Alice
over Bob's pending colour keeps his suggestion held in hers (#265,
`docs/nested-format-suggestions-rfc.md`).

## Decisions

1. **One styling record per writer on a block.** A writer's later change
   folds into their own pending record on the block, as today. A change by
   another writer adds a new record after the existing ones; nothing is
   folded into another writer's record. The order of a block's records is
   the order they were made.
2. **A record stores only what it changed.** A new record's `oldAttrs` holds
   only the attributes whose value it changes, with the values it found, and
   `oldNodeTypeName` only when it changes the block's type. A folded record
   adds a key the first time its writer changes it, and keeps the first old
   value. A record from an older document stores every attribute: it is read
   the same way, since a key whose old value equals its new value is no
   change. When a second record is added on top of an older one, the older
   one is first trimmed to the keys it changed, so a later decision can't
   read an unchanged key as a change.
3. **Each record's new values come from the record above it.** For records
   r1 … rn on a block, in order, rn proposes what the block shows, and ri
   proposes what the block shows with every later record's old values put
   back. `findChanges` reports full `oldAttrs` and `newAttrs` for each record
   this way, so the card, the Changes panel, `changeMeta` and the semantic
   export read each writer's own change with no change on their side. Alice's
   card reads "Left → Center", Bob's "Center → Right".
4. **Deciding a record, per attribute it changed.** With Alice's record below
   and Bob's above, both changing alignment Left → Center → Right:

   | Decided | Block shows | Records left |
   |---|---|---|
   | Bob's rejected | Center | Alice's, Left → Center |
   | Bob's accepted | Right | none: Alice's alignment is displaced |
   | Alice's rejected | Right | Bob's, Left → Right |
   | Alice's accepted | Right | Bob's, Center → Right |
   | both rejected | Left | none |
   | both accepted | Right | none |

   Rejecting a record puts back each key it changed, unless a later record
   changed that key too: then the later record takes the rejected one's old
   value, and the block is unchanged. Accepting a record drops it, and takes
   each key it changed out of every earlier record that changed it too: both
   proposals can't apply, as accepting a holder discards what it holds for
   marks (#265 §3). An earlier record left with no keys is displaced. The
   review plan lists it as rejected, so a host previewing the decision sees
   every change it decides. Deciding any set of these records in one review
   gives the same block in any order, as the table's last two rows and the
   order of the others imply.
5. **A type change is held by any later record.** A later record's values
   are set on the block's new type (Bob's Heading 2 exists only because
   Alice made it a heading). So rejecting Alice's type change alone, with
   Bob's pending, hands the type change to Bob's record: it reads
   "Paragraph → Heading 2". The type is put back only when no later record
   is left.
6. **Different attributes don't touch.** Alice's alignment and Bob's indent
   are two records that hold nothing of each other; deciding either leaves
   the other as it is. Today rejecting Alice's would also undo Bob's indent.
7. **The popover offers the later change at the caret** (`changeCovering`
   breaks the tie on the later `createdAt`, #363), and the Changes panel
   lists both. Each is its own act: two writers' records are never one
   decision.

## Non-goals

- **Formatting marks.** Already kept per author (#265).
- **List type, wrapping and structure changes** (`list_change`,
  `wrap_with_node`, `structure`). They have their own records; #360 is
  where an agent proposes a list type.
- **A block someone inserted.** Restyling a pending inserted block records
  nothing today (`processReplaceStep.ts:177-183`): the insertion carries
  its attributes. Unchanged.
- **Word styling revisions.** The docx package neither reads nor writes
  `w:pPrChange` today.
- **Collaboration conflicts.** Two clients writing records on one block at
  once is resolved by the sync layer as any attribute edit is.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Keep one record, and credit the last writer | Alice's proposal vanishes undecided; the same loss in a different name |
| Refuse a second writer's styling over a pending one | Blocks normal review: a reviewer often adjusts a suggestion rather than deciding it |
| Store each record's new values instead of deriving them | Two copies of one fact: the block's attrs and the top record's new values would have to agree after every edit, undo and sync |
| Keep full snapshots in `oldAttrs` | Accepting a record in the middle would make every record below it read the accepted value as its own change |

## Questions a reviewer will ask

- **Does an existing document change?** No. A document holds at most one
  styling record per block today, and it is read as before (decision 2).
- **Why not `dependsOn`?** It makes a decision wait on the changes built
  on it (`existenceDependents`, `reviewPlan.ts:295`), as text typed in a
  suggested block waits on the block. Styling records never orphan each
  other: decision 4 says what each decision leaves, so none has to wait.
- **What about the same writer's two suggestions?** An agent's two
  suggestions (two `operationId`s) are two writers, so they are two records,
  as their text edits already are.
- **Undo?** Measured: Bob's Ctrl+Z restores the block and Alice's record
  exactly. Kept as a guard test.

## Tests

Written first in phase 2, in
`packages/plugins/src/track-changes/__tests__/blockStylingAuthors.test.ts`,
on a `ServerEditor` with StarterKit and TrackChanges, each author's edit made
in their own editor on the previous one's document. A test named for a fix
fails with its fix reverted; a guard is named as one.

- "records Bob's alignment over Alice's as his own change, and her card
  still reads Left → Center"
- each row of decision 4's table, and every pair of decisions in both orders
- "rejecting Alice's type change alone hands it to Bob's level change"
- "keeps Alice's alignment and Bob's indent apart: rejecting either leaves
  the other"
- "records an agent's styling over a reader's pending styling as the
  agent's", through `applyRichEdit` with an `operationId`
- "lists a displaced change as rejected in the review plan"
- "Bob setting Alice's old value back is his own change, Center → Left"
- guard: "folds a writer's second change into their own record"
- guard: "reads a styling record from an older document, which stores every
  attribute, as before"
- guard: "Ctrl+Z takes back Bob's change and keeps Alice's record"

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `styling-second-author-340-phase-1` | `main` | This RFC | `no-release` |
| 2 | `styling-second-author-340-phase-2` | phase-1 | Tests, then decisions 1–7 | `patch` (plugins) |

## Release

Patch for `@scrivr/plugins`, with no API change. The changeset says what a
host will see: a second author's styling change on a block is listed as
their own change, with its own card and decision.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/engine/processReplaceStep.ts` | `update-node-attrs` folds only into the writer's own record; a new record stores only the keys it changes, and trims an older full record first |
| `packages/plugins/src/track-changes/findChanges.ts` | `nodeAttrChange` derives each record's old and new values from the records above it |
| `packages/plugins/src/track-changes/applyChanges.ts` | Reject and accept per key, handing keys to the holder or out of earlier records (decision 4, 5) |
| `packages/plugins/src/track-changes/reviewPlan.ts` | A displaced styling record is listed as rejected |
| `packages/plugins/src/track-changes/__tests__/blockStylingAuthors.test.ts` | New: the tests |
| `.changeset/block-styling-second-author.md` | Phase 2 |
