# Block-Level Suggestion Previews RFC — a suggestion carries the block styling it proposes, and shows it before anything changes

Status: phases 2 and 3 built, 2026-12-05. Part 2 of #252. Part 1 (suggestion lanes record
through the engine) shipped with #276; part 3 (structural previews on revision
projection) waits on that RFC's open questions.

**Answer:** `computeAiSuggestion` takes `proposedAttrs` on a block (heading
level, alignment, indent, first-line indent), checked by the same rule
`applyRichEdit` uses. The suggestion keeps the attributes that would change,
with their values now. The overlay draws the change bar TrackChanges draws for
an attribute change, and from phase 3 the block's card reads the line
TrackChanges' card will read once it is applied: "Alignment: Left → Center ·
Heading level: Paragraph → Heading 2". Nothing in the document changes until Accept, which
writes the attributes as a tracked change, as it writes the words.

## Question

An agent can propose new wording as a preview: the overlay shows it, and the
reader accepts or dismisses it before the document changes. An agent that
wants a paragraph to become a heading, or a block centred, has no preview. Its
only route writes the change at once. How does a suggestion carry block
styling, so it is shown first and applied on Accept, like its words?

## Current state

Line numbers are `main` at `cbadac7c`, before this work.

- **No way to propose styling.** `ComputeAiSuggestionOptions`
  (`packages/ai/src/ai-suggestion/computeAiSuggestion.ts:21`) takes
  `proposedText` or `proposedSpans` per block, nothing about the block itself.
  A block with no proposal is skipped (`:161`), and so is one whose words and
  formatting are unchanged (`:218`). Measured on main: a block given its own
  text back returns `null`.
- **The immediate route.** `applyRichEdit` takes `attrs` on a `richText` edit
  and writes them through `applyRichDiffAsSuggestion`
  (`packages/plugins/src/track-changes/lib/applyRichDiffAsSuggestion.ts`). The
  rule for what an agent may set is private there:
  - `align` (left, center, right, justify), `indent` and `textIndent` (finite,
    not negative), through `ALLOWED_ATTRS`, `isValidAttr` and the exported
    `pickAgentAttrs` (`:93-110`, `:245`);
  - `level`, where 1–6 makes a paragraph or heading a heading and 0 makes it a
    paragraph, through `typeForLevel` and `typeAt` (`:211`, `:238`), only where
    the parent allows the new type;
  - an edit is taken whole or not at all (`attrsApplicable`, `:204`).
- **How a tracked attribute change looks.** Measured on main, an agent's
  `{ level: 2, align: "center" }` on a paragraph records one `set_attrs`
  change with the old type kept, and the TrackChanges card reads "Alignment:
  Left → Center · Heading level: Paragraph → Heading 2" (`describeAttrChanges`,
  `packages/plugins/src/track-changes/attrChanges.ts:53`). On the canvas,
  TrackChanges draws a 3px amber (`#d97706`, `TrackChanges.ts:93`) bar, 4px
  left of each line of the block (`renderTrackedAttrChange`,
  `packages/core/src/renderer/OverlayRenderer.ts:219-238`).
- **The suggestion overlay** draws an indigo stripe at `margins.left - 5`
  beside every suggested block (`packages/ai/src/ai-suggestion/AiSuggestion.ts:102-110`),
  then each op's decoration.
- **Staleness** compares each block's accepted text with the text its ops were
  computed against (`drift.ts:42`). Nothing records a block's attributes.
- **Applying** writes formatting on kept runs, then the words, in one
  transaction (`applyProposal`, `showHideApply.ts:284`). A `groupId` scopes it
  to one group; a `range` to the groups a span of text covers (`applyRange`,
  `:160`). Settling a group rebuilds the rest of the block's proposal through
  `computeAiSuggestion` (`rebaseAfterSettle`, `rebase.ts:140-173`).
- **The card** shows the block's ops as an inline diff
  (`packages/react/src/components/AiSuggestionCards.tsx:281`).

## Decision

1. **One rule for what an agent may set.** The private checks in
   `applyRichDiffAsSuggestion.ts` move into `agentBlockMarkup` in
   `@scrivr/plugins` (`lib/agentBlockMarkup.ts`). Given a block and an agent's
   attrs, it answers with the type and attrs the block would have, "no change",
   or "refused". `applyRichDiffAsSuggestion`, `computeAiSuggestion` and the AI
   apply all call it, so a preview can't promise what an apply would refuse.
   `applyRichEdit`'s behaviour doesn't change; its heading-level tests hold it.
2. **`proposedAttrs` on a computed block.** `ComputeAiSuggestionOptions.blocks[]`
   gains `proposedAttrs`, an open record as `richText`'s `attrs` is, so
   `parseSemanticEdits` output feeds straight in. It may come alone: a block
   with only styling to propose is a suggestion. Refused attrs leave the block
   out with an `onWarn`, as a block named twice is, rather than proposing its
   words without them.
3. **What the suggestion keeps.** `AiSuggestionBlock` gains `attrsChange`:
   `{ groupId, accepted, proposed }`, holding only the attributes that would
   change. Restating a value the block has is not a proposal, as for formatting.
   Both sides are in the node's own terms, as a tracked change records them: a
   paragraph's `level` is `null`. The group is the block's styling, addressed
   like any other group.
4. **Staleness covers it.** `driftedBlocks` also marks a block whose live
   values for those attributes differ from `accepted`. A reader who changes the
   heading since sees the card go stale, and Accept is refused, as for text.
5. **The overlay draws the change bar.** For a block with `attrsChange`, the
   overlay calls `renderTrackedAttrChange` with TrackChanges' colour. The
   colour moves to `@scrivr/core` beside the painter
   (`TRACKED_ATTR_CHANGE_COLOR`), so both read one value. The bar is drawn
   after the stripe, so the block shows the bar it will show once applied.
6. **The card reads the tracked change's line.** The block's card shows
   `describeAttrChanges(accepted, proposed)` above its inline diff: the same
   function and the same values TrackChanges' card uses after Accept.
7. **Applying writes it with the words.** `applyProposal` sets the block's
   markup through `agentBlockMarkup` before the text: `setNodeMarkup` keeps the
   node's size, so the text maps still hold. It is one transaction, so one undo
   step. Tracked mode records a `set_attrs` change; direct mode writes it
   plainly. Scope:
   - the whole suggestion, or one block: styling and words;
   - the styling group's `groupId`: the styling only;
   - another group's `groupId`, or a `range`: no styling. A span of text says
     nothing about its block's styling.
8. **Settling keeps the rest.** The rebase passes the block's remaining
   `proposed` back to `computeAiSuggestion`. After the styling is accepted it
   equals the block's values and drops out; after it is rejected it isn't
   passed. Settling styling changes no text, so the rebase's text check holds.
   `rejectAiSuggestion` with the styling group drops it the same way.

## Non-goals

- **List type.** #252 lists it, but `applyRichEdit` doesn't validate it: a list
  type belongs to the list around the block, not to the block, and is recorded
  as a `list_change`. It needs its own vocabulary and its own issue.
- **The inline popover** (`createSuggestionPopover`) stays per text group at
  the caret. Styling shows on the bar and the block's card.
- **A rendered preview of the new look** (the heading's size, the centred
  lines). That is a layout of a document that doesn't exist yet, which is part
  3's projection substrate.
- **Image attributes**, which an image unit sets through its own path, and
  fonts, which an agent can't set.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Keep styling on the immediate route only (`applyRichEdit`) | Every collaborator sees it at once and it enters undo history before anyone agreed to it; a suggestion is meant to change nothing until Accept |
| A separate suggestion kind for styling | Two lists, two cards, two apply paths for one agent's one proposal about one block |
| Lay out the block with its proposed styling | Needs geometry for a document that doesn't exist: part 3's substrate |
| Copy the attribute rule into `@scrivr/ai` | Two rules drift; a preview could then offer what an apply refuses |

## Questions a reviewer will ask

- **Do the bar and the stripe collide?** On an unindented line they overlap:
  the stripe sits at `margins.left - 5`, the bar from 7px to 4px left of the
  line. The bar is drawn last, so the block shows amber there, which is what it
  will show once applied. On an indented line both are visible. Checked against
  the drawing code, not by eye: the playground's agent does not send
  `proposedAttrs` yet, so no suggestion there proposes styling.
- **Does a saved suggestion from before still load?** Yes. `attrsChange` is
  optional, and a block without it behaves as now.
- **What if another author already has a pending styling change on the
  block?** `accepted` holds the live values, as `acceptedText` reads pending
  text as accepted. Applying then records over that change, as `applyRichEdit`
  does today, and that is wrong today: measured on `main`, a second author's
  attribute change over a pending one is folded into the first author's
  record. Alice's "Alignment: Left → Center" becomes "Left → Right" under her
  name, and the second author gets no record. A person editing by hand gets
  the same result, so it is a track-changes bug, not one this work adds. It
  needs its own issue; no test here pins the wrong behaviour.
- **Does `applyRichEdit` change?** Only where its rule lives. Its tests, the
  heading-level ones included, run unchanged.

## Tests

Phase 2 and 3 tests are written before the code they test, and each fails
without it, except those named as guards:

- `computeAiSuggestion`: a styling-only proposal returns a block with
  `attrsChange`; restated values return `null`; a refused key leaves the block
  out and warns.
- Staleness: a block whose level changed since is stale, and Accept is refused.
- Apply, tracked: one pending `set_attrs` change, the block a heading, and its
  card reading the line the suggestion's card read. Scoped by the styling
  group: styling only. Scoped by a text group or a range: no styling.
- Settling: accepting a text group keeps the styling pending; rejecting the
  styling keeps the text. Rejecting the words of a block whose styling the
  reader changed since leaves it unwritable.
- Overlay: a styling-only block draws the change bar.
- Card: a styling-only block is a formatting card labelled with the change.
  Phase 3: the styling line above the diff, and none on a card for words alone.
- Guard: `applyRichEdit`'s existing heading-level tests pass unchanged.

## Phases

| Phase | Branch | Into | Work | Release |
|---|---|---|---|---|
| 1 | `block-level-suggestion-previews-252-phase-1` | `main` | This RFC | `no-release` |
| 2 | `block-level-suggestion-previews-252-phase-2` | phase-1 | Tests, then `agentBlockMarkup`, `proposedAttrs` through compute, staleness, overlay, apply and settle | `patch` (core, plugins, ai) |
| 3 | `block-level-suggestion-previews-252-phase-3` | phase-2 | Test, then the card line | `patch` (react) |

## What shipped

Phase 2, as decided above. The tests in
`packages/ai/src/ai-suggestion/__tests__/blockStyling.test.ts` were written
first and failed without the code, except the two named as guards, which pass
on `main` too. Beyond the plan:

- `styling.ts` turns a stored proposal back into the agent's terms (a
  paragraph's `level` is `null` in the node, 0 for the agent), which rebase
  needs to propose the styling again.
- Settling a group checks the styling still holds, as it checks the words. A
  reader's styling change since would otherwise become the new starting point,
  and Accept would overwrite it.
- The card of a block proposing only styling is a formatting card, labelled
  with the change. It read as a removal of the block's text.

ai 376 tests, plugins 1200, core's renderer 241, all passing.

Phase 3, as decided above: an open card shows `describeAttrChanges(accepted,
proposed)` above its inline diff, as a `data-change-kind="styling"`
description line. The ai layer works the line out once, as the card's
`stylingDescription`, and React renders that field. Calling
`describeAttrChanges` in React would have made `@scrivr/react/ai` load
`@scrivr/plugins` at runtime, which its install docs don't ask for, and would
have left every other host to repeat the call. The tests in
`packages/react/src/components/AiSuggestionCards.test.tsx` and the
`stylingDescription` ones in `blockStyling.test.ts` were written first; those
named as guards pass without the code. react 62 tests, ai 379, all passing.

## Release

Patch for `@scrivr/core` (the shared colour), `@scrivr/plugins`
(`agentBlockMarkup`), `@scrivr/ai` (`proposedAttrs`, `attrsChange`) in phase 2,
and `@scrivr/react` (the card) in phase 3. All are additions; nothing existing
changes shape.

## Files to create / modify

| File | Change |
|---|---|
| `packages/plugins/src/track-changes/lib/agentBlockMarkup.ts` | New: the agent attribute rule |
| `packages/plugins/src/track-changes/lib/applyRichDiffAsSuggestion.ts` | Calls `agentBlockMarkup` |
| `packages/plugins/src/track-changes/index.ts` | Exports it |
| `packages/core/src/renderer/OverlayRenderer.ts`, `index.ts` | `TRACKED_ATTR_CHANGE_COLOR` |
| `packages/plugins/src/track-changes/TrackChanges.ts` | Reads the shared colour |
| `packages/ai/src/ai-suggestion/types.ts` | `attrsChange` on a block |
| `packages/ai/src/ai-suggestion/computeAiSuggestion.ts` | `proposedAttrs` |
| `packages/ai/src/ai-suggestion/drift.ts` | Styling staleness |
| `packages/ai/src/ai-suggestion/AiSuggestion.ts` | The change bar |
| `packages/ai/src/ai-suggestion/showHideApply.ts`, `rebase.ts` | Apply, scope, settle |
| `packages/ai/src/ai-suggestion/styling.ts` | New: proposed styling back in the agent's terms |
| `packages/ai/src/ai-suggestion/subscribeToAiSuggestions.ts` | A styling-only card is a formatting card; `stylingDescription` (phase 3) |
| `packages/ai/src/ai-suggestion/index.ts` | Exports `AiAttrsChange` |
| `packages/ai/src/ai-suggestion/__tests__/blockStyling.test.ts` | New: the tests |
| `packages/react/src/components/AiSuggestionCards.tsx` | The card line (phase 3) |
| `packages/react/src/components/AiSuggestionCards.test.tsx` | New: the card tests (phase 3) |
| `.changeset/block-level-suggestion-previews.md` | Phases 2 and 3 |
