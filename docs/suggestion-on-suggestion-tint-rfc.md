# Suggestion on Suggestion RFC — an addition made inside another author's suggestion shows in its own tint, in text and in table rows

Status: proposed, 2026-12-07; revised 2026-12-11 on `main` at `e26560b8`.
Issue #363.

**Answer:** when demo-user types inside Alice's suggested paragraph, or in a
table Alice added, their text is painted in Alice's tint today. The canvas
gives each letter the colour of the first record that covers it, and Alice's
paragraph or table record covers the whole block before demo-user's own
record is reached. In a row demo-user added to her table, demo-user's text is
not painted by its own record at all. The fix colours each letter by the
change the review popover already shows there: the innermost pending record's
change. Inside a row someone added, that change is the row, which its box
shows. The author colours also have to be told apart: today they are six
greens and teals, and the second author's colour is exactly the colour of a
move. Undo already takes back demo-user's own addition first and never
touches Alice's suggestions (decision 4).

**Terms.** A *record* is one entry in the change set: a *text record* covers
inserted text, and a *node record* covers an inserted paragraph, table, row,
cell or other block, including the text inside it. A *change* is what a
reviewer accepts or rejects in one decision: one or more records, shown by
one of them, its *primary* (`changeActs`). *demo-user* is the person typing;
*Alice* wrote the suggestion they type into.

## Question

The request: "When a suggestion is made on top of another user's suggestion,
let that adding appear in a different tint, and when an undo is done it should
start with the user's own addition. The change applies to table rows as well.
The task is to make user suggestions distinct."

In the playground (`?demo=track-changes`), in Suggesting mode as demo-user:
type inside Alice's proposed paragraph (section 11), or inside the table she
added (section 5). Can someone reading the document see which words are
whose, and does Ctrl+Z take back only what demo-user did?

## Current state

Line numbers are in `packages/plugins/src/track-changes/TrackChanges.ts` on
`main` at `e26560b8`.

- **One colour per letter, first record wins.** The overlay (`:382`) walks
  the change set in order and keeps "the first-author color per glyph
  position" (`:392`), so overlapping records don't stack their fills. The
  change set is ordered by position, and a node record starts before the text
  inside it, so Alice's paragraph or table record wins every letter in it.
- **Rows.** A row added or removed is drawn as a box in its author's colour
  (`:459`). The records of that change (the row's cells, paragraphs and text)
  are skipped (`recordsInsideRowChanges`, `:133`): its words "carry no marks
  of their own". Text demo-user types in a row they added joins that change,
  so it is skipped too. The only insertion left covering it is Alice's table,
  so the text inside demo-user's box is underlined in Alice's colour.
- **Six greens and teals.** Each author gets a slot in `INSERT_COLORS`
  (`:82`), in the order authors are first painted (`authorIndex`, `:183`).
  Measured with CIE76 ΔE, where around 2 is the smallest difference a person
  can notice:
  - the first two slots differ by 17.6;
  - the closest pair (`#059669` and `#10b981`) differs by 14.4;
  - the second slot, `#15803d`, is exactly `MOVE_COLOR` (`:95`), a difference
    of 0.

  In the playground Alice is painted first, so demo-user gets the second
  slot: their additions look like a move.

Measured on `main` at `e26560b8`, with a `ServerEditor` with StarterKit,
tables, and TrackChanges as demo-user. The document holds Alice's pending
paragraph and table, loaded as the playground loads them, and every key is
its own transaction.

| demo-user does | Records written | Colour of demo-user's text today |
|---|---|---|
| types ` details` at the end of Alice's paragraph | 1 text record, `dependsOn` Alice's paragraph | Alice's |
| types `+bob` in a cell of Alice's table | 1 text record, `dependsOn` Alice's table | Alice's |
| adds a row to Alice's table, then types `new` in it | a row record (`dependsOn` Alice's table) whose change holds its cells, paragraphs and `new` | box: demo-user's; `new`: Alice's |

| Then Ctrl+Z | What it took back |
|---|---|
| after typing in the paragraph, then the cell | first `+bob`, then ` details`. Alice's records stayed. |
| after adding the row and typing `new` | the row and `new` together, typed within one history group. Alice's records stayed. |

## Decisions

1. **Each added letter is coloured by the change the popover names for it
   among insertions.** `changeAtCaret` (`createChangePopover.ts:166`)
   already picks the innermost pending record at a position, leaving out
   held suggestions, and returns the primary of the change it belongs to.
   That rule moves into one helper, `changeCovering` in `changeCovering.ts`,
   which the popover calls. The overlay applies the same rule among
   insertions (`insertionTints`, read in tests through `tintAt`), since an
   underline only marks added text: a removal over an added letter strikes
   it in red and leaves its underline alone. Where only insertions cover a
   letter, its colour and its card name the same change. The rule's
   tie-break becomes total: on equal ranges the later `createdAt` wins, then
   the greater `id`. Equal ranges are rare: a
   node record's range is always wider than the text inside it, so a tie
   needs two records on the same text or the same node.
2. **What that gives, case by case.**
   - demo-user's text inside Alice's paragraph or cell: their text record is
     innermost, so it is underlined in demo-user's colour. Alice's text
     around it stays hers.
   - Text inside a row someone added or removed: its change is the row, so
     it gets no underline or strike of its own; the row's box, in the row's
     author's colour, shows it. This holds for demo-user's row in Alice's
     table, and for a row of Alice's that demo-user removes. A row the
     painter finds no box for on the page, such as one in a table nested in
     a cell, keeps the underline in its author's colour, as before.
   - An edit someone else made inside that row is its own change and shows
     as itself, as the popover already shows it.
   - Alice's rows keep their boxes. Fills are still drawn once per letter.
3. **Author colours can be told apart.** The palette changes so that:
   - any two author slots differ by at least ΔE 20;
   - no author slot is within ΔE 15 of `MOVE_COLOR`. A move is drawn as a
     pair of lines, an insertion as one underline, so the style tells them
     apart before the colour has to;
   - no author slot is within ΔE 40 of a deletion red or the formatting
     amber.

   A test holds all three. A candidate measured here: `#16a34a`, `#2563eb`,
   `#9333ea`, `#0891b2`, `#c026d3`, `#65a30d`. Its closest pair is 20.9, its
   nearest point to `MOVE_COLOR` is 17.6, and its nearest to a red or the
   amber is 62.1. It keeps green for the first author painted but gives up
   "every insertion is green" for later ones. Word and Google Docs both
   colour suggestions by author, so a reader expects it.
4. **Undo stays demo-user's own, and tests hold it.** As measured, Ctrl+Z
   already takes back demo-user's addition inside Alice's paragraph, cell
   and table, newest first, and leaves Alice's records alone: her
   suggestions came with the document, not through this history. How much
   one Ctrl+Z takes back is #298's (merged as #324), and this work changes
   nothing in it. Guard tests keep the order and Alice's records.

## Non-goals

- **Cards and the review panel.** A card already names its author. This RFC
  changes the canvas only.
- **Deletions and conflicts.** Deleting another author's insertion strikes it
  and marks both records as a conflict, in amber over each record's whole
  range (`:487`). If demo-user deletes a word of Alice's paragraph, the
  paragraph goes amber, demo-user's own text included. Narrowing the amber to
  the letters that overlap is separate work.
- **A stable colour per author.** Slots are handed out in the order authors
  are first painted, deletions and framed objects included, so two clients
  can colour the same author differently, and a seventh author shares the
  first author's colour. A colour that follows the author, and a host
  option to choose it, are separate work; the palette rule above is what any
  choice has to pass.
- **One author's two suggestions.** Colour follows the author, so an AI
  agent's suggestion nested inside its own earlier one looks the same. Its
  card still tells them apart.
- **Exported files.** PDF and DOCX exports draw no tracked-change colours, so
  nothing there changes.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Last record wins, rather than innermost | Change-set order is by position, not by time, so "last" picks a neighbouring record rather than the one written on top |
| A second innermost rule in the overlay | Two copies of one rule drift: the colour and the card would name different authors on a held suggestion or a tie |
| Draw every record's fill, stacked | Darkens overlaps into a solid block, the reason the painter dedupes (`:389`) |
| Keep the greens and make nested text lighter | A lighter colour says "nested", not "whose"; three authors in one block would still blur |
| A colour per author for deletions too, as Word and Google Docs do | Gives up red for removal, which every other part of Scrivr relies on. A deliberate break from both |

## Questions a reviewer will ask

- **Does the first author keep their colour?** The first author painted
  keeps `#16a34a`, as today. Which author that is depends on paint order (see
  Non-goals).
- **Why does undo need no fix?** Measured on `main`, it already starts with
  demo-user's own addition (decision 4).
- **Does this conflict with #297's fix (#328, #329, both merged)?** No. It
  changed how records merge and what a card reads, in other files. With it,
  a word typed inside a suggestion is one record, as measured above.

## Tests

Written first in phase 2, in
`packages/plugins/src/track-changes/__tests__/suggestionOnSuggestion.test.ts`,
on a `ServerEditor` with StarterKit, tables and TrackChanges. The tests read
which change colours each position through `tintAt`, and one test paints
the plugin's overlay into a context that records each glyph's fill, to tie
the canvas to `tintAt`: the plugins tests have no canvas. A colour is expected from the same
function the code uses, never as a hex value, since slots depend on the
order authors are first painted. A test named for a fix fails with its fix
reverted; a guard is named as one.

- "colours demo-user's text inside Alice's paragraph as demo-user's, and
  Alice's text as hers"
- "colours demo-user's text in a cell of Alice's table as demo-user's"
- "leaves text in a row demo-user added to Alice's table to the row's box"
- "colours what someone else typed inside that row as their own"
- guard: "text in a row of Alice's that demo-user removed is left to the
  row's box": today's painter already leaves it, as both records are rows'
- "fills each letter by tintAt after %s", run after typing in Alice's
  paragraph and cell and after adding a row
- "marks the words of an added row with no box on the page, as in a nested
  table, in the row author's colour": a row the painter can't box keeps
  the underline the old painter gave it
- "colours each letter by the change the popover names for it, where only
  insertions cover it"
- "breaks a tie on equal ranges by the later createdAt, whatever order the
  records come in", "then by the greater id, whatever order the records
  come in"
- "keeps any two authors ΔE 20 apart", "keeps every author ΔE 15 from a
  move, which is drawn with two lines rather than one"
- guards: nothing outside an insertion is coloured; every author stays ΔE
  40 from a deletion or formatting colour, which the old greens already met
- guards: Ctrl+Z takes back demo-user's own addition, newest first, and a
  row demo-user added with its text, and keeps Alice's records

A fill drawn twice on one letter can't be told from once in a recording
context, so that stays a property of the painter's per-position map rather
than a test.

The palette test reads `INSERT_COLORS`, `DELETE_COLORS`, `ATTR_CHANGE_COLOR`
and `MOVE_COLOR`, and the canvas test calls `trackedChangesOverlay` with
only the state and the page's blocks. All are exported from
`TrackChanges.ts` for the tests only, as `objectColor` is, and stay out of
`track-changes/index.ts`.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `suggestion-on-suggestion-tint-363-phase-1` | `main` | This RFC | `no-release` |
| 2 | `suggestion-on-suggestion-tint-363-phase-2` | phase-1 | Tests, then decisions 1–4 | `patch` (plugins) |

## Release

Patch for `@scrivr/plugins`, with no API change. The changeset says what a
host will see: authors after the first are drawn in new colours, and text
inside another author's suggestion is drawn in its own author's colour.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/changeCovering.ts` | New: `changeCovering`, the innermost-change rule with the full tie-break, and `insertionTints` / `tintAt`, the same rule among insertions |
| `packages/plugins/src/track-changes/createChangePopover.ts` | `changeAtCaret` calls `changeCovering` |
| `packages/plugins/src/track-changes/TrackChanges.ts` | The overlay, lifted into `trackedChangesOverlay`, colours each added letter from `insertionTints`, and still marks a row's words where it draws no box; the palette; the comments above `INSERT_COLORS` and at the glyph dedupe, which described the old rules |
| `packages/plugins/src/track-changes/__tests__/suggestionOnSuggestion.test.ts` | New: the tests |
| `.changeset/suggestion-on-suggestion-tint.md` | Phase 2 |

## What shipped

Nothing yet.
