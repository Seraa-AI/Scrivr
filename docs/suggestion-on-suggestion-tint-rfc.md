# Suggestion on Suggestion RFC — an addition made inside another author's suggestion shows in its own tint, in text and in table rows

Status: proposed, 2026-12-07. Issue #363. Rebased on `main` 2026-12-11; the
code it cites is unchanged there.

**Answer:** when demo-user types inside Alice's suggested paragraph, or in a
table Alice added, their text is painted in Alice's tint today. The painter
gives each letter to the first record that covers it, and Alice's block or
table record covers the whole block before demo-user's own record is reached.
The fix gives each letter to the innermost record that covers it, so a
suggestion made on top of another one shows in its own author's tint. The
author tints also need to be told apart: the six are close greens today, and
the second author's insertion colour is exactly the colour of a move. Undo
already starts with the reader's own addition and never touches Alice's
suggestion (measured below). This RFC keeps that true with tests, including
for rows. How many keys one Ctrl+Z takes back is #298, merged as #324, and is
not reopened here.

## Question

The request: "When a suggestion is made on top of another user's suggestion,
let that adding appear in a different tint, and when an undo is done it should
start with the user's own addition. The change applies to table rows as well.
The task is to make user suggestions distinct."

In the playground (`?demo=track-changes`), in Suggesting mode as demo-user:
type inside Alice's proposed paragraph (section 11), or inside the table she
added (section 5). Can a reader see which words are whose, and does Ctrl+Z
take back only what demo-user did?

## Current state

Line numbers are `main` at `cbadac7c`.

- **One tint per letter, first record wins.** The overlay
  (`packages/plugins/src/track-changes/TrackChanges.ts:382`) walks the change
  set in order and keeps "the first-author color per glyph position" (`:392`).
  It does this so that overlapping records don't stack their fills. An
  inserted block, table or row is a node record whose range covers all the
  text inside it, and it comes before the text records inside it. So it wins
  every letter.
- **Six greens.** Each author gets a slot in `INSERT_COLORS` (`:82`), in the
  order they are first seen (`authorIndex`, `:183`). Measured with CIE76 ΔE,
  where around 2 is the smallest difference a person can notice:
  - the first two authors' greens differ by 17.6;
  - the closest pair in the palette (`#059669` and `#10b981`) differs by 14.4;
  - the second author's green, `#15803d`, is exactly `MOVE_COLOR` (`:95`),
    a difference of 0.
- **Rows.** A row added or removed is drawn as a row box in its author's tint
  (`:459`), and the records inside it are left to the row
  (`recordsInsideRowChanges`, `:133`). The table around the row is a node
  record too, and it paints the text inside the row as an insertion.

Measured on `main`. The setup is a `ServerEditor` with StarterKit (tables on)
and TrackChanges as demo-user. The document holds Alice's pending paragraph
and her pending table, seeded as the playground seeds them, and every key is
its own transaction.

| demo-user does | Records written | Tint of demo-user's text today |
|---|---|---|
| types ` details` at the end of Alice's paragraph | 8 insertions, each `dependsOn` Alice's paragraph | Alice's |
| types `+bob` in a cell of Alice's row | 4 insertions, each `dependsOn` Alice's table | Alice's |
| adds a row to Alice's table, then types `new` in it | a row of their own (its own creation, `dependsOn` Alice's table), and the text | row box: demo-user's; the text: Alice's |

| Then Ctrl+Z | What it took back |
|---|---|
| after typing in the paragraph and the cell | `b`, `o`, `b`, `+` from the cell, last key first; the paragraph's ` details` was next. Alice's 3 records stayed. |
| after the added row and `new` | first `new`, then the row. Alice's 3 records stayed. |

So undo already takes back the reader's own addition, newest first, and
nothing of Alice's: her suggestions were loaded with the document, not done in
this history. Each key was its own transaction here, measured before #324
merged; with it, keys typed as one word undo together. Phase 2's guard tests
measure this again on `main`.

## Decisions

1. **Each letter takes the tint of the innermost record that covers it.**
   Among the pending insertions over a letter, the one with the narrowest
   range wins. A text record is narrower than any node around it, and a row's
   record is narrower than its table's. On equal ranges, the later
   `createdAt` wins. The rule is applied when collecting glyphs and lines in
   the overlay. Fills are still drawn once per letter, so overlapping records
   still don't darken.
2. **The enclosing suggestion stays visible.** Alice's paragraph or table
   keeps its own marks where nobody else has written. Its rows keep their row
   boxes. A letter demo-user wrote inside it shows demo-user's tint.
3. **Rows follow the same rule.** A row's box is drawn in the tint of whoever
   added that row. Text inside the row takes the tint of its innermost record:
   the row's own when the row's author wrote it, or a later author's text
   record when someone else typed there.
4. **Author tints can be told apart.** The palette changes so that:
   - any two author slots differ by at least ΔE 20;
   - no author slot is within ΔE 15 of `MOVE_COLOR`;
   - every author slot is far from the deletion reds and the formatting amber.

   A test enforces these numbers on the palette itself. A candidate measured
   here: `#16a34a`, `#2563eb`, `#9333ea`, `#0891b2`, `#c026d3`, `#65a30d`. Its
   closest pair is 20.9, its nearest point to `MOVE_COLOR` is 17.6, and the
   nearest to a red or the amber is 62.1. This keeps green for the first
   author but gives up "every insertion is green" for later ones. Word and
   Google Docs both colour suggestions by author, so a reader expects it.
5. **Undo stays the reader's own, and tests hold it.** Guard tests pin what
   was measured: Ctrl+Z takes back the reader's addition inside another
   author's paragraph, cell and table, newest first, and leaves the other
   author's records untouched. Whole-word grouping is #298's, merged as
   #324; this work changes nothing in it.

## Non-goals

- **Cards and the review panel.** A card already names its author. This RFC
  changes the canvas only.
- **Deletions on top of deletions.** A deletion of another author's insertion
  removes it outright, and two deletions over one letter are already drawn
  once. Only insertions nest.
- **Choosing an author's colour**, as an option on `TrackChanges`. Possible
  later; the palette rule above is what any choice would have to pass.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Last record wins, rather than innermost | Change-set order is by position, not by time, so "last" would pick a neighbouring record rather than the one written on top |
| Draw every record's fill, stacked | Darkens overlaps into a solid block, the reason the painter dedupes (`:389`) |
| Keep the greens and make nested text lighter | A lighter tint says "nested", not "whose"; three authors in one block would still blur |
| A colour per author for deletions too, as Word does | Gives up red for removal, which every other part of Scrivr relies on |

## Questions a reviewer will ask

- **Does the first author keep their colour?** Yes. Slot 1 stays `#16a34a`, and
  slots are still assigned in the order authors are first seen.
- **Why does undo need no fix?** Measured, it already starts with the reader's
  own addition. How much one Ctrl+Z takes back is #298's, now on `main`.
- **Does this conflict with #297's fix (#328, #329, both merged)?** It changed
  how records merge and what a card reads, not the overlay, in other files.

## Tests

Written first in phase 2, in
`packages/plugins/src/track-changes/__tests__/suggestionOnSuggestion.test.ts`.
Each fails on `main` unless it is named a guard:

- demo-user's typing at the end of Alice's paragraph is painted in demo-user's
  tint, and Alice's text in hers;
- demo-user's typing in a cell of Alice's table is painted in demo-user's tint;
- text typed in a row demo-user added to Alice's table is painted in
  demo-user's tint, and the row box too;
- the palette: any two author slots differ by ΔE 20 or more, and none is
  within 15 of `MOVE_COLOR`;
- guard: overlapping records still fill each letter once;
- guard: undo takes back demo-user's addition in the paragraph, the cell and
  the added row, newest first, and Alice's records stay.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `suggestion-on-suggestion-tint-363-phase-1` | `main` | This RFC | `no-release` |
| 2 | `suggestion-on-suggestion-tint-363-phase-2` | phase-1 | Tests, then decisions 1–5 | `patch` (plugins) |

## Release

Patch for `@scrivr/plugins`: how suggestions are drawn, with no API change.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/TrackChanges.ts` | Innermost record wins a letter; the palette |
| `packages/plugins/src/track-changes/__tests__/suggestionOnSuggestion.test.ts` | New: the tests |
| `.changeset/suggestion-on-suggestion-tint.md` | Phase 2 |

## What shipped

Nothing yet.
