# SCR-11: the sale agreement as Word lays it out

Personal working notes. Not committed. Delete once SCR-11 is done.

## TL;DR

- **Goal:** the client's *SAMPLE SALE AGREEMENT-2.docx* (13 pages) imports exactly as Word lays it out, so it can be their signing template.
- **What already works:** the text imports intact: 268 paragraphs, the table, the cover logo, 4 links and all 30 `${…}` placeholders. **The layout does not.**
- **Six layout gaps, in fix order:**
  1. clause numbers
  2. paragraph indent
  3. footer page fields
  4. hidden paragraph marks
  5. paragraph spacing
  6. tab stops
- **Where we are:**
  - Gaps **1 and 4 are merged**, in PR #346 (`23519e8f`, 2026-12-07). All 96 visible markers in the agreement match Word.
  - Gap **2 is merged** (#349, `0f6de165`). The float-wrapping rule found along the way is **SCR-12**. Gap **3 is merged** (#350, `3e2de7c0`). Gap **5 (spacing) is designed**: RFC on SCR-11, Word measured (`packages/docx/src/import/spacingProbes/`), branch `feat/docx-paragraph-spacing`. Gap **6 has not started.** Found along the way: **SCR-13**, tracked insertions lost silently on import (not in the agreement).
- **Done when:** the agreement imports with Word's clause numbers, indents, live page fields, no phantom blank lines, Word's spacing and Word's tab stops. Each fix is pinned by a test on a minimal fixture.

## The mental model

### What "as Word lays it out" means here

A DOCX stores layout in three places, and the importer has to read all three:

1. **`numbering.xml`:** list definitions (abstractNum) and their instances (num).
2. **`styles.xml`:** paragraph and character styles, docDefaults and `basedOn` chains. These are resolved by `ctx.styles`.
3. **Direct formatting:** a paragraph's own `w:pPr` (`w:ind`, `w:spacing`, `w:tabs`, `w:numPr`, `rPr/w:vanish`) and a run's own `w:rPr`.

Each gap below is a place where one of these is not read, or is read but has no matching concept in Scrivr's model.

### The rules every fix follows

- **Measure Word, never guess.**
  - Build a minimal probe `.docx` (`make_probe*.py`).
  - Let Word lay it out, then read where Word put things. Use AppleScript for list strings and `pdftext.swift` for the PDF's positions.
  - Encode exactly that. The probes for gap 1 are in `packages/docx/src/import/numberingProbes/`.
- **Fix at the seam, never in a consumer.**
  - Give each fact one owner (as `resolveListNumbering` owns every number).
  - Have every output read that owner: canvas, PDF, DOCX export, markdown, copied HTML, semantic text.
- **Round-trip.** What import reads, export writes back. If something can't be kept, the import report says so. Importers never drop anything silently.
- **Every fix is pinned by a test on a minimal fixture,** and then checked against the real agreement.
- **One integrated PR per cohesive feature.** `scrivr-review` runs before the merge.

### How to check the agreement

```ts
importDocx(new ServerEditor({ extensions: [StarterKit.configure({ table: true }), HeaderFooter] }), bytes, { trackUnread: true })
```

`HeaderFooter` must be loaded, or the footer is dropped as `header-footer-unread`. Run with `trackUnread`, so the report lists every element nobody read. That list is how each gap below was found.

## The six gaps

### 1. Multi-level clause numbers: MERGED (#346)

- **Problem:** Word numbers clauses `1`, `1.1`, `1.1.1` (`w:lvlText` = `%1.%2.%3`, 70 items). We drew `1.`, `a.`, `i.`. Cross-references such as "clause 4.2.1" pointed at numbers nobody could see.
- **Model:** each list carries three things.
  - **Structure:** the list nodes themselves.
  - **Definition:** the `numbering` attr, which gives each level's format, text, start, restart, legal flag and indent.
  - **Sequence:** the `sequence` attr, plus `numberingLevel` and `restartAt`. It says which lists count together, which is what a Word abstractNum does.
- **One owner:** `resolveListNumbering(doc)` gives every item its marker, and every output reads it.
- **Word's rules, measured:**
  - an abstractNum is one counter;
  - a `startOverride` resets it at its num's first paragraph;
  - `lvlRestart` restarts a level after any shallower one;
  - a missing start counts as 0;
  - a level the numbering doesn't define draws nothing;
  - lists start over inside a table cell.
- **Editing:**
  - Lists that count separately never merge (`keepSequencesApart`).
  - `restartNumbering`, `continueNumbering` and `setListNumbering` match Word's Restart at 1, Continue numbering, and setting a list's look.
- **DOCX:** import maps each abstractNum to a sequence, including lists in cells and content controls. Export writes one abstractNum per sequence.

### 4. Hidden paragraph marks: MERGED (#346)

- **Problem:** 29 empty paragraphs have `<w:vanish/>` on their paragraph mark. Word doesn't show them; we showed them as blank lines. They exist only to push the sub-clause counter, so that "15.x" matches heading "15.".
- **Model:** the paragraph attr `hiddenMark`. `isHiddenParagraph` decides what is hidden, and `opensHidden(item)` decides what is a hidden counter.
- **Behaviour:**
  - A hidden counter counts but draws nothing and takes no space.
  - The caret skips it.
  - No key consumes it: Backspace and Delete join past it, never across a table cell.
  - Markdown leaves it out, and copied HTML hides it and numbers the items after it correctly.

### 2. Paragraph indent: PR #349 open (branch `feat/docx-paragraph-indent`, 28 commits, two review rounds fixed)

- **Problem:** none of the 82 direct `w:pPr/w:ind` is read, and neither is the `ListParagraph` style's `left=720`. 61 of the 82 are on numbered paragraphs, where Word's direct indent **replaces** the level's.
- **Model mismatch:** Scrivr's `indent` is a step count (0–8 × 24px), negative `textIndent` is ignored, there is no right indent, and a list paragraph's indent is *added* to the level's.
- **Word's rule (measured, `packages/docx/src/import/indentProbes/`):** each attribute resolves on its own, lowest to highest:
  1. docDefaults
  2. style chain, with the style's numbering level *under* the style's own `w:ind`
  3. the level from a direct `numPr` (`numId 0` = left 0 / first line 0)
  4. direct `w:ind`

  A direct 0 is a value; `hanging` beats `firstLine`; `start`/`end` alias `left`/`right`.
- **Decisions (user, 2026-12-07):**
  - New px attrs `indentLeft`, `indentRight`, signed `textIndent`.
  - Saved step indents keep their look: the legacy `indent` stays declared and the one reader `textblockIndent` folds in `indent × 24`; edits write px and clear the step.
  - A numbered item's override lives on the listItem: `indent: { left?, hanging? } | null`.
- **RFC:** Linear `a2892a3f`, on SCR-11; its "What shipped" section is filled in.
- **Agreement vs Word:** 174/183 paragraphs match Word's resolved indents. The 8 others follow a hidden counter, where Word's AppleScript reports the merged counter's format. The last is the 1.6px hang clamp.
- **No known limits.** The first build had three, which are now built from Word measurements (probes 3–6):
  - indents draw into the margin, as Word draws them;
  - a numbered paragraph's first line is where its number sits, and a number that reaches its text sends the text to the next default tab stop (`w:defaultTabStop` imported and exported);
  - bullet lists carry their Word numbering, so each level sits where Word puts it.
- **Changed behaviour:** a wide number's text now goes to the next default tab stop, where #240 started it where the number ended; Word measures the former.

### 3. Footer page fields: PR #350 open (branch `feat/docx-complex-fields`)

- **Problem:** the footer reads `Page {PAGE} of {NUMPAGES}`, written as complex fields (`w:fldChar` begin/separate/end around `w:instrText`). The parser maps only `<w:fldSimple>` (`parser.ts:408`). So the cached result is kept as fixed text, and "Page 2 of 13" appears on every page, with no warning.
- **What exists:** the `pageNumber` and `totalPages` nodes. `FIELD_TOKEN_NODES` in `plugins/src/header-footer/docxImport.ts` maps `fldSimple` instructions to them.
- **Seam:** the parser reads a complex field as one field (instruction plus cached result) and passes it through the same mapping as `fldSimple`. An instruction nothing maps keeps its cached text and goes in the report.

### 5. Paragraph spacing: NOT STARTED

- **Problem:** line spacing of 1.15 and `after=120/160` are lost. 219 `w:pPr/w:spacing` elements are unread.
- **What exists:** I haven't found a line-height or space-before/after model on paragraphs. There is a LineHeight extension plan in memory, but nothing built. Check what `ctx.styles` already resolves.
- **Needs:** a model decision before any import work. That probably means an RFC: spacing as paragraph attributes, resolved docDefaults → style → direct, and laid out by `BlockLayout`, PDF and export.

### 6. Custom tab stops: NOT STARTED

- **Problem:** 96 paragraphs set their own tab stops (`w:tabs`). The party and signature blocks align on them.
- **What exists:** no tab-stop model.
- **Needs:** an RFC. Tab stops on the paragraph (position, alignment, leader), and `LineBreaker` advancing a tab to the next stop. Measure in Word what happens past the last stop and with a hanging indent.

### Smaller losses (after the six)

- All caps (3 runs)
- Character styles `rStyle` (21)
- Superscript and subscript (2)
- Character spacing (26)
- Table cell widths `tcW`
- Bookmarks (46)

## Issues in the client's template (not import bugs; tell the client)

- The cover uses `${name_of_vendor}` and the body uses `${NAME_OF_VENDOR}`.
- Two placeholders are split across runs with different formatting: `$` + `{NAME_OF_VENDOR}`, and `${LAND_REFERENCE_NUMBER` + `}`. A merge that substitutes one text node at a time will miss them.
- Word numbers the definitions 1.1.1–1.1.3 and then restarts at 1.1.1–1.1.12, because the second half uses a different list (numId 7). We reproduce this faithfully. The client should fix it in the source.
- The 29 hidden paragraphs make the numbering fragile. Deleting or adding one renumbers every clause after it.

## Where we are

### PR #346: gaps 1 and 4

- **Branch:** `feat/docx-legal-numbering`. **PR** #346 is open against `main`.
- **Commits:** 28. The latest is `0ec997a2`: a copy that starts inside a counter's own line now draws no number for it.
- **Review history:**

| Round | Found | Fixed in |
|---|---|---|
| 1–3 | readers computing numbers themselves; table cells; undefined levels; restarts; Continue numbering; hidden paragraphs in markdown and HTML | `eb31624c` … `33b363e3` |
| 4 | nested list pairs merging; lines stuck behind a counter; markdown padding | `fb3f85cc` |
| 5 (first review of the PR) | Backspace lifting a counter; joins crossing a table cell; joins into a block that can't hold the line; a dead key; copied HTML numbering wrong after a counter; `UnitItem` not exported; changeset gaps | `efe92cf6` |
| 6 (review of `efe92cf6`) | a copied list that opens with a counter pasted one number too high; a deeper-level item in copied HTML got its sub-level number; changeset wording; test groups named after review rounds | `2113b623` |

- **Checks:**
  - Build and typecheck pass.
  - Tests pass: core 3536, plugins 1202, docx 450, pdf 336, ai 361, html 82, react 59, semantic 100, markdown 12.
  - The agreement's 96 markers match Word. That was measured before `efe92cf6`, whose layout change only swapped in the shared predicate.
- **Accepted limitations:**
  - Markdown writes Tab-indented items flush with their list.
  - `setListNumbering` with fewer levels leaves the deeper levels undefined.
  - A paste can leave two adjacent lists of the same sequence.
  - The indent of an undefined level hasn't been checked against Word.
  - Backspace at the start of a numbered item that has text before it joins the item onto that text. Word removes the number first.
  - Copied HTML can't show an item that was Tab-indented within its list, so that item carries no number of its own.
  - Copied lists are matched to `<ol>`s in markup order. That relies on List's copy transform running before Table's, which StarterKit guarantees.

### Linear

- **SCR-11:** In Progress; PR #346 is attached.
- **RFC:** `9c963e2b`. Its "What shipped" section gets updated after the merge.
- **Working notes:** `b6ad22a7`. Delete after the merge.

## Next

1. **Before you close the session:** delete the Linear working-notes doc `b6ad22a7`. My tools can't delete Linear docs.
2. **Gap 2, paragraph indent:** PR #349 — wait for CI, then merge with your OK.
3. **Gap 3, complex fields:** PR #350 — wait for CI, then merge with your OK.
4. **Gaps 5 and 6, spacing and tab stops:** an RFC for each model first, then import, layout, PDF and export.
5. Then the smaller losses. Re-check the whole agreement against Word after each gap.
6. **Follow-up from #346:** measure what Word numbers a partial-list paste as, then match the two paste gaps.
7. Send the client the template issues above.
