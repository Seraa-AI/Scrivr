# @scrivr/plugins

## 1.0.29

### Patch Changes

- d79f5f5: Turning a paragraph into a heading while suggesting reads as the heading change alone again. A paragraph's `hiddenMark`, which a heading doesn't have, was listed as a second change ("hiddenMark: No → default") on the review card, and an AI suggestion that proposed a heading level could not be accepted. An attribute only one of the two types has now counts as changed only when it held something. A host calling `changedAttrKeys` or `describeAttrChanges` directly no longer gets that key or its "default" line.
- d79f5f5: An AI suggestion can propose a block's styling: its heading level, alignment, left and right indent or first-line indent. Pass `proposedAttrs` on a block to `computeAiSuggestion`, with any of `level` (1–6 a heading, 0 a paragraph), `align`, `indentLeft`, `indentRight` and `textIndent`. The suggestion block carries `attrsChange` (type `AiAttrsChange`), holding the values that would change and what they are now. A block proposing only styling has a formatting card, labelled with the change. The overlay draws the bar a tracked styling change draws, and Accept writes the styling as its own tracked change, which can be accepted or rejected apart from the words. A proposal an agent may not make is left out with a warning, as `applyRichEdit` refuses it.

  `@scrivr/plugins` exports `agentBlockMarkup` (returning `AgentBlockMarkup`), the rule both use for what an agent may set on a block, and `AGENT_BLOCK_ATTRS`, the styling keys it takes besides `level`. `attrChanges` gives the attributes an edit changes with their values before and after (type `AttrChanges`), a saved step `indent` read as the `indentLeft` it draws at, so a card can show what a reviewer will see. `@scrivr/core` exports `TRACKED_ATTR_CHANGE_COLOR`, the colour of that bar, and `WORD_INDENT_RANGE`, how far an indent can reach.

  `applyRichEdit` now goes through the same rule, so a rich edit whose `attrs` set styling the block's type lacks (`align` on a code block) or an indent past `WORD_INDENT_RANGE` is refused whole, its words included, and reported in `rejected`. It used to write the words and drop the key, or write the indent. A structural edit's attrs (`pickAgentAttrs`) drop an indent past that range too.

  A suggestion handed to `showAiSuggestion` (`AI_SUGGESTION_SET`) is now checked when it loads. One with no block left loads as no suggestion, and a block whose kept and deleted text doesn't spell its `acceptedText`, or that is otherwise malformed, is left out with its words; an optional field stored as `null` reads as absent. A stored styling proposal that would change nothing is stale, so no card offers an Accept that writes nothing. Accept also checks each block itself, so it never writes over text or styling the reader has changed, even when a host has cleared the block's stale mark (`AI_SUGGESTION_SET_STALE`).

  Each card from `subscribeToAiSuggestions` carries an optional `stylingDescription`: the styling change as TrackChanges' card reads it once applied ("Alignment: Left → Center · Heading level: Paragraph → Heading 2"), whole where `label` may be cut short, and absent when no styling is proposed. In `@scrivr/react/ai`, an open card in `AiSuggestionCardsPanel` shows it above its diff, as a description line with `data-change-kind="styling"`, styled by `descriptionClassName`.

- af91fcb: A document carries its own page. `doc.attrs.pageSettings` holds its size, margins and page-number start, stored on the document as its headers and footers are: it travels with the document, reaches every collaborator, undoes like any edit, and wins over the page the editor is configured with. `editor.commands.setPageSettings(patch)` changes it, keeping any field or margin the patch leaves out, as one undo step (`pageNumberStart: null` counts from 1 again; a change that changes nothing writes nothing); `editor.commands.resetPageSettings()` returns the document to its editor's page. A new document takes its editor's page when it is created, and a shared document the page of the editor that creates its room. A loaded document that sets none stays as it is, and a pageless editor gives a new document none. A page with negative margins, no room between its margins, or a side longer than Word's 22" is not used.

  `editor.pageConfig` — on `ServerEditor` too, and on `IBaseEditor` — is the page the document is laid out on: the editor's, with the document's size and margins over it. A pageless editor keeps its own height. It stays one object while the page is unchanged in value. A fit zoom fits again, and the pages on screen move, when the document changes its page. `isPageSettings`, `pageSettingsOf`, `shownPageNumber` and the `PageSettings`, `PageSettingsPatch` and `DocxSectionPage` types are new exports.

  Headers and footers sit in the margins as Word places them: the body starts below the top margin, or below the header when it reaches further, and ends above the bottom margin, or above the footer. A footer keeps its distance from the bottom edge wherever the body ends. A page without a header or footer keeps its margin, as does a document with no header or footer at all, where an empty band was reserved; a footer used to add to the bottom margin whenever the first page had none. A band that sets no distance from the edge sits at Word's 0.5in, where it sat at the page margin, so opening an empty header moves nothing. No gap is added between a band's content and the body unless the band sets its own `margin`: layout reserves no room for the editing ribbon, which is drawn over the page beside the band, as Word's tab is, so the page no longer moves for it and a printed PDF carries no gap for it. `HeaderFooterOptions.activeEditingGap` is ignored; it, `DEFAULT_ACTIVE_EDITING_GAP` and `isHeaderFooterOptions` are deprecated.

  Page numbers start at the document's `pageNumberStart`. A header or footer's page number shows it, on screen and in PDF, and its width is reserved for the numbers the pages show. Odd and even pages follow it, as in Word, both for what a page shows and for which band opens on a double-click. `SlotContext` gains `shownPageNumber`, and `bandContentOnPage(layout, page, kind)` says where a band's content sits, for UI drawn beside it; the editing ribbon now uses it, sitting on the body's side of the band's content, never over the band. A click in the bottom margin above a short footer reaches the footer, as one in the top margin reaches the header.

  An editor keeps one version of each extension. A configured or extended copy that keeps its name (`Extension.isVersionOf`) replaces the other where it first stood, and the one the caller lists wins over the one a kit holds, in either order: `[Pagination.configure(x), StarterKit]` and `[StarterKit, Pagination.configure(x)]` both use the caller's. `StarterKit.configure({ pagination })` registers a Pagination holding that page. Unrelated extensions that share a name still clash.

  DOCX import reads the last section's page size, margins and `w:pgNumType w:start`, lengths with a unit (`2.54cm`) included, with Word's defaults for what it leaves out or cannot read; a landscape page's size is taken as given. It reports a length it cannot read, a gutter, a fixed top or bottom margin (kept as a minimum), page numbers in another format, the page of any earlier section, and a page it cannot use. Imported headers and footers keep the section's distance from the edge. Export writes the document's page — its editor's for a document that sets none — its page-number start, and the bands' distance from the edge, the page margin for a band that sets none; Word keeps one distance a section, so bands at different distances are reported.

  **Breaking:**

  - `LayoutCoordinatorOptions.pageConfig` is now `pageConfigFor(doc)`.
  - `IBaseEditor` requires `pageConfig`; `DocxContext` requires `section` (`setPage`, and `page`, Word's default page until one is set), and `DocxImportContext.section` requires `page`. Code that builds one of these by hand must add them.
  - `ResolvedHeaderFooter` requires `shownPageNumber` and no longer has `defaultMarginTop`/`defaultMarginBottom`; `SlotLayout` requires `gap`.
  - `ChromeContribution.replacesTopMargin` and `replacesBottomMargin` are now `inTopMargin` and `inBottomMargin`: a band in the margin, measured from the page edge. The body starts at the larger of the band and the margin, and a page the band reports 0 for keeps its margin.
  - `editor.pageConfig` is no longer fixed at construction: it follows the document's page, so read it when you need it rather than keeping it.
  - A copy of an extension listed beside a kit that holds it replaces the kit's, instead of both registering and warning.
  - A header or footer that sets no distance from the edge sits 0.5in from it, where it sat at the page margin; on export, `w:header`/`w:footer` are written the same way.
  - A header or footer that sets no `margin` leaves no gap before the body, where it reserved `activeEditingGap` (28px by default); the option is ignored. `resolveChrome` no longer takes it.
  - DOCX export writes the document's page, or its editor's page (A4 by default), where it always wrote US Letter.

- 8173e69: Moving the old place a pending move left behind is refused while suggesting, like any edit that can't be recorded. That struck block only marks where the moved content came from, so moving it made a third copy, and rejecting the changes then failed with `invalid-result`. It is refused however one gesture moves that struck block; an item inside a struck list is not checked yet (#354). Restyling it where it stands, such as aligning or indenting it, is not a move and still applies. The gesture now never lands: the host is told through `onRefused` with the new reason `moved-move-shadow`, `suggestionBlocked` returns it before dispatch, and `describeSuggestionRefusal` from `@scrivr/react/track-changes` has words for it. A block proposed for deletion can still be moved, and the moved content can still be moved again from its new place.

  **Breaking:** `TrackingRefusal` has a new reason, `moved-move-shadow`. A host that maps every reason exhaustively, as `describeSuggestionRefusal` does, needs a case for it.

- 1665e55: The review planners are named for what they take, and the engine's verdicts can no longer be forged. `planReview` takes an editor and is unchanged. `planReviewOfState` takes an `EditorState`, and `planReviewOfChangeSet` takes a `ChangeSet` and is the narrower check: it doesn't ask about permission or the formatting suggestions a decision displaces. `lastReview` and `lastTracking` in plugin state now come only from the engine: it hands them over on the transaction it appends, where no host can write them. Reading them is unchanged.

  **Breaking:**

  - `planReviewIn` is renamed `planReviewOfState`, and `planChangeReview` is renamed `planReviewOfChangeSet`.
  - `TrackChangesAction.reviewResult` and `TrackChangesAction.trackingResult` are removed, and so are their entries in `TrackChangesActionParams`, which `getAction` and `setAction` take. `hasAction` no longer counts them. Read `lastReview` and `lastTracking` from `trackChangesPluginKey.getState(state)` instead.
  - The engine no longer sets the `track-changes-review-result` and `track-changes-tracking-result` metas at all. A host that read them with `tr.getMeta` gets no compile error, only `undefined`.

- e177e79: Track changes records an edit where it landed when a plugin ordered before TrackChanges edits the document in the same dispatch. Before, a host edit in front of the reader's shifted the reader's edit onto text they never touched: typing `x` into `start` while a plugin inserted `Z` at the front gave `Zsxxart`, with the `t` lost and nothing recorded. Now each transaction of a dispatch is replayed at the place the rest of the dispatch moved it to, list moves included. A host insertion where the reader deleted text goes after the struck text. A host deletion around, next to or between the reader's deletions is struck in the order the letters stood: the reader deletes `a` from `start`, a plugin deletes `tr` around it, and Reject all gives `start` again. A paragraph the reader deleted is kept when a plugin's deletion runs across where it stood. When a plugin takes out or replaces text the reader wrote in the same dispatch, within one paragraph, such as a character it strips as it is typed, a quote it curls or a word it autocorrects, the reader's text is not recorded as struck, and what was there before is struck in its place, so Reject all gives back the original. Edits from collaborators, reviews and skipped transactions in the same dispatch count as text that was already there, and what they add inside the reader's new text is not recorded as the reader's: it stays on Reject all, or stays its own author's suggestion. When several plugins each take out text around the reader's edit, all of it is kept to review. A paragraph the reader adds is still taken back on Reject all when a plugin joins it to the next in the same dispatch (Accept all still leaves the two apart), and a plugin deleting or typing over a break the reader just made no longer throws.
- f060609: Text typed inside another author's suggestion is drawn in its own author's colour, in a paragraph, a table cell, and a row someone else added. Before, it took the colour of the suggestion around it, so a reviewer couldn't see who wrote it.

  Each author has one colour for everything they add or remove, as in Word, so deletions are no longer red: a deletion is told by its strike and an addition by its underline. The colours are a palette of 17 that stay clearly apart from each other, from moves, and from the formatting and conflict ambers. Past 17 authors, lines are dashed, then dotted.

  An author's colour is the same on every client and after a reload, and stays while they have changes in the document, whoever edits later and whatever is accepted, rejected, undone or redone, in a shared document too. Suggestions made offline can still change a colour once, when they are first synced. To keep it, the document gains an attribute, `suggestionAuthors`: the authors in the order they were given their colours. It is written once two authors would otherwise have the same colour, and cleared by the edit that decides the last pending change. A seal leaves it out of the content and its hash.

  A conflict is marked in amber only where one author's insertion and another's deletion overlap.

- Updated dependencies [d79f5f5]
- Updated dependencies [24b2eeb]
- Updated dependencies [5c08230]
- Updated dependencies [840f526]
- Updated dependencies [d24e0e3]
- Updated dependencies [62f1e3c]
- Updated dependencies [af91fcb]
- Updated dependencies [104847d]
- Updated dependencies [f060609]
  - @scrivr/core@1.0.29

## 1.0.28

### Patch Changes

- 208c060: A field added, removed or changed in suggesting mode is a pending change, as text is: `field` and `fieldBlock` carry `dataTracked`, so accept and reject decide them; an author's field was already tracked as the text it is. A field's change reads by name on its card: "Signer: Client → Witness · Required: Yes → No". Any attribute change that is yes or no now reads "Yes"/"No" rather than "true"/"false", and a choice reads as its label.
- Updated dependencies [208c060]
  - @scrivr/core@1.0.28

## 1.0.27

### Patch Changes

- 511a952: A suggested block's card, and `changePreviewText`, show only what accepting the block adds. Typing inside the block that is a change of its own, with its own card, used to read as part of the block's addition. The block's author's own typing still shows until someone else's work closes the block. Pass `changePreviewText` every pending change, as the panel and popover do: a formatted paste's later pieces are recognised through the act review groups, which needs them all.
- f2b102b: A word typed one key at a time inside a suggested block is one change, as it is in any other paragraph. Each key used to be its own change, so rejecting the block listed every key as a separate dependent change, and the block's own author got the same split. Keys already recorded one by one are not merged after the fact.
- 55b74a9: In Suggesting mode, a word typed quickly undoes in one step, as it does with Suggesting off and in Word and Google Docs. It used to undo one letter at a time, including inside a paragraph another author proposed. Keys typed further apart than the editor's group delay (500 ms by default) still undo one at a time.
- 3e2de7c: DOCX import reads Word's complex fields, the runs from a `w:fldChar` `begin` to its `end` with the instruction in `w:instrText`, as one field, the same as a `w:fldSimple`. A footer's `Page {PAGE} of {NUMPAGES}` now imports as live page numbers instead of the numbers Word last showed, frozen on every page.

  A field nothing builds shows the result Word last showed (a cross-reference's "4.2.1", a table of contents' entries), in that result's own formatting, as Word shows it until the field is updated, and the report lists it as changed: `"REF" field kept as its last result`. Before, a complex field's result came through as plain text with no report entry, and a simple field's was dropped. A HYPERLINK field's result is linked to the target it names, as a `w:hyperlink` is. A field nested in another's instruction gives that instruction the text it shows. A field that runs on past its paragraph keeps its text and is reported. Anything in a field's instruction that is not its instruction, which Word does not show either, is reported dropped.

  What changes for documents already in use:

  - An unknown field no longer fails an import under `unsupported: "throw"`: a field with a result keeps it, and one with nothing to show is reported dropped. The `unsupported-docx-field` diagnostic is gone.
  - A simple field's inner runs, its last result, are kept where nothing builds the field; they used to be dropped.

  New public API: `DocxFieldInline.result`; `fieldArguments(instr)` and `fieldKeyword(instr)`, which read a field instruction as Word does, for field handlers; and a `target` attr on the import model's `hyperlink` mark, for a link that names its URL itself.

- 0f6de16: Paragraph indents are lengths, as Word sets them, and lay out as Word lays them out. Paragraphs and headings carry `indentLeft` and `indentRight` in px, and a negative `textIndent` hangs the first line; any of them may take the text into the margin, as in Word. A list item's `ownIndent` (`{ left?, hanging? }`) replaces its level's indent, each length on its own, as a direct indent on a numbered paragraph does in Word; a negative `hanging` sets the number in past the text. `textblockIndent(node)` and `itemIndent(item)` read them.

  Lists place their numbers and bullets as Word does, measured against Word:

  - A number that reaches its text sends the text on to the next default tab stop, counted from the content edge. The document's default tab stop is the `defaultTabStop` doc attr (Word's half inch when unset), read with `defaultTabStop(doc)`.
  - A numbered paragraph's own first-line indent moves its number, as in Word.
  - A bullet list carries its Word numbering, so each level sits where Word puts it. A level the numbering leaves undefined draws no bullet, as Word draws no number.

  DOCX import resolves each paragraph's indent the way Word does: document defaults, then the style chain, then the numbering level, then the paragraph's own `w:ind`, each length on its own. It also reads `w:defaultTabStop`, and a bullet level's indent, glyph and glyph font. Export writes all of it back. Copy and paste and `importHtml` keep indents exactly, no longer rounded to 24px steps.

  What changes for documents already in use:

  - A saved document's step `indent` (0–8) still draws where it did: it is read as 24px a step. Increase Indent and Decrease Indent now set `indentLeft`, to the next or previous 24px step from any length, and clear the step.
  - A number wider than its hang now sends its text to the next default tab stop, where it used to start the text where the number ended.
  - A first-line indent on a list item's first paragraph now moves the number with the text, where it used to move only the text.
  - DOCX export writes the indents it used to report as not written.
  - Track changes names a left or right indent change, and reads a step indent as the length it draws at.
  - Tab, Shift-Tab and Backspace that change a list item's level clear the item's own indent and its first paragraph's left and first-line indents, as Word's list level change does, so the item moves to its new level's place. Its right indent stays.
  - Paste keeps a paragraph's left and right margins as its indent, from Scrivr, Word and Google Docs alike; only top and bottom margins are dropped.
  - Every indent stays within Word's range, 22 inches either way, however it was set.

  New public API:

  - Readers: `textblockIndent`, `TextblockIndent`, `itemIndent`, `ItemIndent`, `defaultTabStop`, `WORD_DEFAULT_TAB_STOP`.
  - Node attrs: `indentLeft` and `indentRight` on paragraph and heading; `listItem`'s `ownIndent`; `bulletList`'s `numbering`; the Document extension's `defaultTabStop` doc attr, read with `defaultTabStop(doc)`. The node attrs are declared in `NodeAttributes`, whose list entries now use the real node names (`bulletList`, `orderedList`, `listItem`) instead of `bullet_list` / `ordered_list`.
  - DOCX: `DocxIndent` (also from `@scrivr/docx`, with `DocxListItem`), `DocxParagraphAttrs.indent`, `DocxListItem.ownIndent`, `DocxNumberingLevel.font`.
  - Two new required members, for anyone who builds a DOCX context by hand: `DocxImportContext.settings` and `DocxContext.settings.setDefaultTabStop`.
  - Agents read and set `indentLeft`, `indentRight` and a signed `textIndent`: the semantic view shows a saved step `indent` as the `indentLeft` it draws at, and `applyRichDiffAsSuggestion` / `pickAgentAttrs` no longer accept the step.

- Updated dependencies [74015db]
- Updated dependencies [f3d4186]
- Updated dependencies [ddbd203]
- Updated dependencies [18478ed]
- Updated dependencies [cbadac7]
- Updated dependencies [424e813]
- Updated dependencies [dea14d6]
- Updated dependencies [867d7e2]
- Updated dependencies [cbadac7]
- Updated dependencies [54b21ca]
- Updated dependencies [3e2de7c]
- Updated dependencies [23519e8]
- Updated dependencies [0f6de16]
- Updated dependencies [43a9be2]
  - @scrivr/core@1.0.27

## 1.0.26

### Patch Changes

- ad87403: A small AI edit in a long paragraph is that edit, its new words keep the text's formatting, and a call that names a paragraph twice no longer garbles it.

  - **`diffText` sets the words shared at each end aside first** (#254). The comparison and its size guard then see only the part that changed. Before, past 20,000 comparison cells a paragraph was deleted and written out again, even for a one-word fix, and its formatting was lost. When the changed part itself is past the guard, it alone becomes one deletion and one insertion.
  - **New words in a plain-text proposal take formatting as typing does in Word, and kept text proposes none.**
    - A replaced word takes the formatting of the text it replaces.
    - An insertion takes the formatting of the text before it, or after it at the start of a paragraph or a line.
    - A mark that does not grow at its edge, such as a link, carries only into the inside of a run that has it.
    - This applies to `applyDiffAsSuggestion`, `applyMultiBlockDiff`, `computeAiSuggestion`'s `proposedText`, and an `AiToolkit` rich edit given as text without `spans`, which before proposed removing every mark on the kept text.
    - Proposals given as formatted runs are unchanged.
    - Exported for hosts that diff on their own: `plainProposalMarks`, `plainTextSpans` and `acceptedMarksAt`, the one reader of each accepted character's formatting.
  - **Formatting is read the same way everywhere a proposal is compared.** It counts a line break and leaves out a mark another author proposed removing. Before, a proposal over a paragraph with a line break, or beside a pending unformat, showed formatting changes nobody had proposed. Rebasing a partly applied suggestion was off by one after a line break.
  - **A paragraph named more than once in one call is left alone and reported** (#282).
    - `applyMultiBlockDiff` returns it in a new `rejected` list (`MultiBlockDiffResult`), and `applyRichDiffAsSuggestion` in its existing one.
    - `computeAiSuggestion` leaves it out and tells a new `onWarn` option.
    - An id no block has is not counted as repeated: `applyRichDiffAsSuggestion` reports it in `notFound`, and `applyMultiBlockDiff` and `computeAiSuggestion` skip it.
    - The rest of the call still applies. `namedMoreThanOnce` is exported.
  - **Suggesting mode no longer crashes on an insertion of exactly two runs mid-paragraph**, such as a bold word followed by plain text. It was misread as a paragraph break.

- 8321786: A tracked change whose record lacks its timestamps (`createdAt`, `updatedAt`) is pending from the moment it is loaded, and decided like any other. Before, such a record, from a document a host stored or converted, changed the proposed text, but:

  - the change set did not count it until the next edit repaired it;
  - the original view did not undo it, so the two views disagreed about the same change;
  - `reviewChanges` could not decide it.

  `ChangeSet.isValidDataTracked` now requires a record's identity (id, author, operation, status). The new `ChangeSet.isCompleteDataTracked` also requires the timestamps. The next edit still fills them in, keeping the record's id.

  Repairing such records on the next edit now touches only the record it repairs:

  - A block record that says no operation is dropped alone. Before, it cleared every other change recorded on the block.
  - Two formatting records on one mark are each stamped under their own id, and only on the text each covers. Before, there were two problems:
    - one record overwrote the other, because both matched on the shared missing `createdAt`;
    - the mark from the change's first character was written over its whole range, which erased another author's record on part of it.
  - A conflict between a pending insertion and deletion is worked out afresh on every read. A conflict flag a record was stored with is ignored, whichever writer stored it: repair, cut and paste, or a structural change. Before, such a flag kept a resolved conflict flagged, in documents saved before this fix too.
  - A paragraph split's reference record gets its timestamps. Before, it stayed unstamped, and the repair ran again on every edit.

- a04c9c1: A word typed over a selection in suggesting mode is now one change, as Google Docs shows it. The deleted words and the typed words share a `groupId`, so the popover shows one card and deciding either half decides both.

  New: the reader picks how a replacement is reviewed. `TrackChanges.configure({ replacementView })` sets the initial view and the `setReplacementView(view)` command switches it. `"paired"` (the default) is one card for the replacement. `"split"` shows the deletion and the insertion as two cards, each decided on its own, as Word does. The pairing is recorded either way, so switching never rewrites the document. `changeActs` and `planChangeReview` take the view, the change popover and `useTrackChangesPanel` (`@scrivr/react/track-changes`) follow it, and the plugin state carries `replacementView`.

  - Text the same writer types right beside the replacement's typed words, or retypes inside them, joins it. The same writer means the same author and, when a host names one, the same suggestion (`operationId`).
  - Any other edit beside it, earlier or later, stays its own change, and so does another replacement, even side by side.
  - Typing over text already struck, or over the writer's own pending insertion, starts no replacement: there is no new deletion to pair.
  - Pasting paragraphs over a selection, or typing over one that spans paragraphs, is not paired: it also splits or joins paragraphs.
  - Moved text is not paired; a move already pairs its two halves.

- 6b66310: `@scrivr/plugins` and `@scrivr/react` import without the packages they list as optional. Before, both loaded `yjs`, `y-prosemirror` and `@hocuspocus/provider`, and `@scrivr/react` also loaded `@scrivr/plugins` and `@scrivr/ai`. So an app without collaboration, track changes or AI crashed on import unless it installed them all.

  - **Each plugin has its own entry:** `@scrivr/plugins/collaboration`, `/track-changes`, `/header-footer`, `/citation-highlight` and `/sealed-viewer`. Within each of ESM and CommonJS, entries share one copy of each module, so a plugin key from the root and from its own entry are the same key.
  - **Breaking:** collaboration is no longer exported from the root. Import `Collaboration`, `CollaborationCursor`, the revision and sealing helpers (`stampSeal`, `snapshotFromYDoc`, `watchRevision` and the rest) and their types from `@scrivr/plugins/collaboration`. The root still exports every other plugin.
  - **Breaking:** `@scrivr/react` no longer re-exports `Collaboration` and `CollaborationCursor`. Import them from `@scrivr/plugins/collaboration`.
  - **Breaking:** `@scrivr/react`'s root needs only `@scrivr/core`. Its components built on the optional packages have their own entries:

    - `@scrivr/react/track-changes`, which needs `@scrivr/plugins`: `TrackChangesPopover`, `TrackChangesPanel`, `useTrackChangesPopover`, `useTrackChangesPanel`, `useReviewAction`, `ReviewRefusalNotice`, `describeSuggestionRefusal` and their types;
    - `@scrivr/react/header-footer`, which needs `@scrivr/plugins`: `HeaderFooterRibbon`, `useHeaderFooterRibbon` and their types;
    - `@scrivr/react/ai`, which needs `@scrivr/ai`: `AiSuggestionCardsPanel`, `useAiSuggestionCards`, `AiSuggestionPopover`, `useAiSuggestionPopover`, `useBlockMarkerOverlay` and their types.

    Import them from there instead of `@scrivr/react`.

  - `Collaboration`'s and `CollaborationCursor`'s option types are exported, as `CollaborationOptions` and `CollaborationCursorOptions`.

- 92a41b7: A semantic unit with pending review changes keeps its `markdown`, which reads as the proposal would. Before, it was dropped, so an agent read a line with a pending change without its bold, italics or links.

  - The markdown is rendered from the document with every pending change accepted. Track Changes supplies that document through a new `semantic` contribution hook, `proposedDocument`, using the engine's own Accept on a copy, as the original view uses its Reject.
  - `text`, `spans` and `changes` are unchanged, so the changes still say what is proposed and where.
  - A unit gets this markdown only where the accepted document holds its blocks reading as the unit does, with the same text and inline objects, rendered through its own node handler. None of its blocks may be proposed for deletion. So it never carries another unit's words or images. It has none in these cases:
    - a block proposed for deletion;
    - a move's old place;
    - a block a pending deletion joins to the next;
    - a block with no stored id;
    - a table with merged cells, as before.
  - Without a contribution that supplies the accepted document, or if supplying it fails, a unit with changes has no markdown, rather than redlines. The export never fails because of it.
  - The unit hash does not cover `markdown`, so pinned hashes stay valid.

- a8694d5: Every suggestion lane is now recorded by the track-changes engine. `applyDiffAsSuggestion`, `applyMultiBlockDiff`, `applyRichDiffAsSuggestion`, the AI suggestion's tracked apply and `insertAsSuggestion` write plain edits under `trackAsSuggestion`, as a person typing in suggesting mode would, so a suggestion from any of them is recorded and reviewed the same way.

  **`@scrivr/plugins`**

  **Breaking:** `buildAcceptedTextMap` and `acceptedTextMapFor` now read a line break as `"\n"`, as the semantic export shows it. For a block with a break, `acceptedText`, `decoratedText` and the offsets in `map` change. A host that builds `proposedText` from a view without breaks would now propose deleting every break, so it should build it from `acceptedText`.

  - A lane can now propose a line break, or its removal, from a `"\n"` in the proposed text.
  - A replacement shows its new words before the words it strikes, as typing over a selection does. The lanes used to show the struck words first.
  - A deletion takes only the text the lane read. An image, or another author's struck text, inside a deleted range is left as it is, and the words around it stay one replacement.
  - An insertion is one change, whatever formatting or breaks it holds, so reviewing any part of it decides all of it. This holds for anyone: a formatted paste typed in suggesting mode is one change too.
  - A lane writes nothing that would not be recorded: without the TrackChanges extension, while snapshots are viewed, when tracking refuses the edit, or when the transaction carries a meta tracking skips. It reports `applied: false`, or `false` from `insertAsSuggestion`.
  - `applyRichDiffAsSuggestion` no longer lists `rejected` bottom to top. It lists blocks the call named more than once first, then blocks it could not edit (held only by text proposed for deletion, or not a text block), then edits it could not apply, each in the order given. An id no block has is in `notFound`.
  - `insertAsSuggestion` over a range spanning two blocks proposes joining them, as typing over that selection does; it used to strike and insert.
  - New: `suggestionBlocked(state, tr)` says why a suggestion would not be recorded, as a `SuggestionBlock` (`no-tracking`, `viewing-snapshots`, `untracked`, or a tracking refusal); `writeProposal` writes a block's diff as plain edits. The plugin state carries the host's `skipTrsWithMetas`.
  - Moving words you inserted yourself, still pending, along their paragraph in one edit (a drag) is now your insertion in its new place, not a move: nothing was there before to move from. The same keeps a lane that restates its proposal from recording its line breaks as moved.
  - `clearAuthorPendingMarks` also withdraws the writer's own pending deletion of a break or image. Withdrawing one's own review records on a node records no change, as taking off one's review mark records none; rewriting another writer's records is undone. The writer is the author, and the suggestion when an `operationId` names one.

  **`@scrivr/ai`**

  - `applyAiSuggestion` writes its formatting and its words in one transaction, so an apply is one undo step, recorded by the engine in tracked mode.
  - A phrase whose new words carry different formatting is one change, its new words before the struck ones.
  - An apply that would not be recorded writes nothing, returns `false`, and leaves the suggestion pending.

- 03281da: A host can name the suggestion a tracked change came from. Pass an `operationId`, such as a review row's id, when writing a suggestion. It is stored on every change that suggestion writes (`dataTracked.operationId`) and shown on each change in the semantic export (`SemanticChange.operationId`). So the document itself can say which suggestion a change belongs to, even when a host's own record of it is lost.

  - **Where it's accepted:**
    - `trackAsSuggestion(tr, authorID, { operationId })`;
    - `applyAiSuggestion`;
    - `applyDiffAsSuggestion`, `applyMultiBlockDiff` and `applyRichDiffAsSuggestion`;
    - the `insertAsSuggestion` command, as its fifth argument;
    - `AiToolkit.applyRichEdit` and `applySemanticEdits` (new `AgentEditOptions` type), covering text, structural and image-layout changes.
  - **Own work is the same author and the same suggestion.** One agent's two suggestions never touch each other's changes. A later suggestion:

    - never fuses with an earlier one's change, and never joins its replacement or act;
    - never folds into a block the earlier one created;
    - never takes back its insertion or split;
    - never replaces its formatting;
    - never withdraws its changes when a lane rewrites the block.

    So deciding one suggestion never decides another, and each keeps exactly the changes it wrote. Two suggestions that oppose each other are a conflict, as between two authors. So rejecting one is refused while the other's change sits on it, until both are decided. Re-applying the same suggestion still replaces its own changes. Changes written with no operation id keep the author-only rule.

  - **Breaking:** `clearAuthorPendingMarks` takes the writer, not an author id string, as its fourth argument: replace `clearAuthorPendingMarks(tr, from, to, "alice", schema)` with `clearAuthorPendingMarks(tr, from, to, { authorID: "alice" }, schema)`. The `Owner` type (`{ authorID, operationId? }`) is exported.
  - **Types:** `SuggestionIntent` (`{ authorID, operationId? }`) is exported; `trackAsSuggestion`'s options take its `operationId`.
  - **While pending:** a change keeps its operation id until it is decided, including when other changes from the same suggestion are decided first.

- Updated dependencies [7c8da5f]
- Updated dependencies [ff75a67]
- Updated dependencies [7c8da5f]
- Updated dependencies [f7a8c9e]
- Updated dependencies [7c8da5f]
- Updated dependencies [de92dc4]
- Updated dependencies [92a41b7]
- Updated dependencies [03281da]
  - @scrivr/core@1.0.26

## 1.0.25

### Patch Changes

- 29af9a4: A colour, size, font or link set over another author's pending suggestion no longer drops it. The new change holds it: rejecting the new change gives theirs back, still theirs, and accepting it discards theirs. Removing another author's suggestion adds a removal beside it instead. Either can be decided alone, and rejecting everything returns the agreed value in one review.

  What a host sees:

  - `findChanges().pending` lists a held suggestion as its own mark change, with `within` naming the changes that hold it. Show it under its holder, as the popover's new `heldChanges` does, rather than as a card of its own on the text.
  - `planReview` and `reviewChanges` may list in `rejected` changes the caller did not name: suggestions a decision leaves no place for, such as those held by a change being accepted. The plan names them before the review runs.
  - `getRichBlocks` lists a held suggestion with `newAttrs`, the value it proposes, since the text shows its holder's. `SemanticChange` gains that field.
  - Merging neighbouring tracked formatting no longer fuses another author's records, which renamed their ids.

- 29af9a4: Formatting is tracked again on current ProseMirror. From prosemirror-transform 1.12.3, bold, colour or any other added mark landed untracked: recording it threw, and the error was only logged.

  A colour, size, font or link set over another now remembers the agreed one it replaced. Rejecting it puts that back, where before the text was left with none. The change popover offers it as `replacedMarks`, and `getRichBlocks` lists it in the change's `oldAttrs`. Text that had different values becomes one change per value.

  Setting a value the text already shows changes nothing; setting the agreed value back proposes nothing. Saving a link with its own address, or with a new one through `setLinkHref`, no longer proposes removing the link. Taking off your own pending suggestion withdraws it and proposes removing the agreed value under it. Marks set and taken off within one transaction are recorded against what the text had before it. An agent's edits through `applyRichDiffAsSuggestion` follow the same rules. Text whose formatting a review settled joins its neighbours again.

- Updated dependencies [29af9a4]
- Updated dependencies [29af9a4]
- Updated dependencies [a6b92e1]
  - @scrivr/core@1.0.25

## 1.0.24

### Patch Changes

- 0b97d54: Zoom the document without changing it.

  - `editor.setZoom(1.5 | "fit-width" | "fit-page")`, or `zoom` in `EditorOptions` / `useScrivrEditor`: a factor from `MIN_ZOOM` (10%) to `MAX_ZOOM` (500%), or a fit to the scroll container that follows it as it resizes. A fit keeps its factor while the view is hidden; a factor past the range is asked for as the range's end.
  - `editor.zoom` is the factor in effect (also on `IEditor`), `editor.zoomRequest` what was asked. `"zoom"` fires when either changes, with `{ zoom, previous, request }`; `"viewport"` fires when the factor does.
  - Layout never changes. Clicks, hover, selection and drags read through the same scale; `getViewportRect` and its siblings — so every menu and popover — follow it. A page-unit offset from `getPageScreenPosition` is `offset × zoom` screen pixels. The `gap` between pages is in page units and scales too.
  - The line at the top of the view stays put. Ctrl/Cmd + wheel and a trackpad pinch zoom about the pointer, over the editor or the scroll container's gutter beside it; with two editors in one scroll container, only the one under the pointer (`TileManagerOptions.zoomGestures`, `<Scrivr zoomGestures>`, default on).
  - Pages are painted at the zoom's resolution, capped at what a browser will paint (iOS Safari's 16.7M pixels per canvas); past it the page is stretched, soft but never blank. `setupCanvas` takes `scale`, and its result's `dpr` — like the `dpr` handed to paints — is device pixels per page unit: the display's ratio times the zoom, capped.
  - Overlay handlers draw in page units on a context scaled by that `dpr`. `screenPixels(n)` sizes something that keeps its screen size; `clearOverlay` takes the zoom. The caret, resize handles, drag feedback, collaborators' cursors and the AI caret keep their size on screen; `renderLabelledCaret` draws a named caret, and the AI caret's label matches a collaborator's (11px).
  - `resolveZoom(request, viewport, pageConfig)` is exported, returning `null` for a fit with nothing to measure.
  - React: `useZoom(editor)` (the factor) and `useZoomRequest(editor)` (what was asked); the header/footer ribbon follows the zoom.

- fd2b37d: The executed document: with `Field.configure({ values })`, a PDF export prints each completed value in its field's box. A drawn signature keeps its proportions, a typed value prints as text, and an uncompleted field prints as the empty field. The values never enter the document. `PdfImageOp` gains `fit: "contain"`. `FieldValue` is exported from `@scrivr/core` and `@scrivr/plugins`.
- fd2b37d: Fields now go through DOCX, Markdown and semantic export:

  - **DOCX:** each field is a Word content control whose tag carries its id, kind, who fills it, and its role, so it comes back as the same field. A signature is Word's own signature line, which Word can sign. A checkbox is Word's checkbox, and text, initials and date fields are Word text and date controls.
  - **Import:** inline content controls are now parsed rather than silently dropped. Their text is kept even when no extension claims them; Word's prompt in an unfilled one is not, since it is not the document's text. A line break keeps the marks of its run, so a break inside a field or a link stays inside it.
  - **Markdown:** a field is written as its caption, where before `getMarkdown()` threw on a document containing fields.
  - **Semantic export:** a block field is its own `fieldBlock` unit.

  Every field control is named on its Word tab — a checkbox as "Checkbox · client". Every story part's root — the body, each header and footer — declares the same namespaces (`WORD_PART_NAMESPACES`) and marks Word 2010's checkbox as ignorable, as Word does, so an older Word can read past it.

- fd2b37d: Fields are easier to read and to complete.

  - **Who signs where:** a field is drawn in quiet ink, a dotted rule in its party's colour (`fieldRoleColor`, the same for a role everywhere) with an icon and its label standing on it. The PDF prints the same blank as a solid line. An author's text field still showing its prompt is drawn the same way, on a rule in the neutral colour of a field the author fills. A field that holds text fills its line as a word does, above the baseline and below (`text-bottom`), so its line keeps its height and its label and rule sit inside its own box, as a Word content control does; drawn fields — signatures, initials — keep their size on the baseline, as an inline image does.
  - **While authoring:** an arrow pointer over a field, and a tag saying who fills a selected one. Backspace or Delete beside a field selects it first and the next press removes it; typing over a selected field is refused, and undo still puts back what it replaced. Extensions can set the pointer with `editor.addPointerCursor` — a member `IEditor` now requires, which a custom implementation must provide — and `KeymapPriority.inlineObject` outranks every other binding.
  - **While signing:** `FieldCompletion` draws the viewer's own empty fields solid in their colour with what to do on a badge ("Sign", "Date"), fades everyone else's, and tags them on hover. A hand pointer and a wash show what opens. Tab and Shift+Tab move between the viewer's fields and Enter opens one. A completed field reopens with its value (`onFieldRequest(field, current)`), and a completed value is plain text in the document's font, with no rule. `requestField` and `moveFieldFocus` let a host open a field from its own list or a "Next field" button. `accentColor` is optional and defaults to the party's colour; kinds and party colours are the ones given to `Field`.
  - **No caret** in a read-only or sealed document; selecting still works.
  - **Values live in `Field`:** `Field.configure({ values })` opens an editor with them, `setFieldValue(editor, id, value)` gives one (and replaces `FieldCompletion`'s option `values` and the plugins' `setFieldValue`), and `fieldValues(state)` reads them. They are held beside the document, never in it, so a sealed document takes them and its hash holds. `FieldCompletion` gives the values it captures to `Field`.
  - **Fields fit what they hold:** a dropdown is as wide as its widest choice, and a field holding a value is as wide as that value, so the line closes up around it — on screen while signing and in the executed PDF alike, which is laid out exactly as the signers saw it. A typed value is set in the size of the text around it; a typed signature is set as text. A field takes the formatting of its run, so a bold field prints its value bold. `editor.invalidateLayout({ remeasure: true })` measures every block again when something a strategy measures from changes outside the document.
  - **Host seal checks:** `createSnapshot` (and `snapshotFromYDoc`) take `checks: { before, after }`, the host's own `SealCheck`s (an approved template, a signing order), which refuse with `{ reason: "host", code, message }`.
  - **Inline objects know their line:** `InlineStrategy.render` receives the line it stands in (`InlineLine`: its `baselineY`, and the run's `font`), `measure` may return the `verticalAlign` of the node it measured, the strategy's own `verticalAlign` default is now honoured (it was documented but ignored), object rects carry their `baseline`, and a PDF inline atom's context carries `baselineY`.
  - **The host's own look:** `Field.configure({ roleColors, paint, print })` and `FieldCompletion.configure({ paint })`. `roleColors` sets a party's colour everywhere it is drawn, the signing view included. `paint` (screen) and `print` (PDF) draw a field the host's way, handed a `FieldDrawing` (`box`, `baselineY`, `kind`, `control`, `label`, `role`, `color`, `theme`, `value`), or a `SigningFieldDrawing` with `own`, `active`, `focused`, `pending`, `answered` and `datedWhenSigned` while signing; returning `false` falls back to Scrivr's look. `fieldDrawingAt(editor, pos, at)` builds the same `FieldDrawing`, and `fieldRoleColor(role, overrides)` resolves a colour the same way. An empty field in the PDF names its party beside its label, since a printed page may have no colour.
  - A field's icon is set like a capital letter, standing on the baseline as tall as its label's capitals, so it lines up with the text.
  - **A dropdown's answer is its choice's id:** `FieldValue` gains `{ kind: "choice", id }`. `Field` sets the label a person reads, so a label renamed in a later template still answers the same choice, and a choice since withdrawn, like blank text, answers nothing and leaves the field empty. A choice made in Word comes back as the id of the choice its text names.
  - **Date signed:** the built-in kind `dateSigned` (a date or text kind declares it with `datedWhenSigned`) shows when its party signed. It is never a value and never asked for: a signature value carries `signedAt` — an ISO timestamp with `Z` or the signer's offset (or an ISO day), naming a day that exists, from the host's own record of the signing; `parseSignedAt` reads one the same in every engine, `signedAtOf(value)` reads a value's, and anything else is no moment. The date shows the day the latest of the party's answered signatures names, in its own offset — the signer's day, on every machine — through `Field.configure({ formatSignedDate })`, which is handed that signature's own `signedAt` (`defaultSignedDate`, "14 November 2026", otherwise). A format that throws or gives nothing shows no date. `FieldCompletion` refuses, through `onFieldRequestError`, a signature with no usable `signedAt` when its party has a date signed. A signer cannot press a date signed or Tab to it, and an import never takes a date typed into its Word control. A signature stored before this change without `signedAt`, or with a time that has no zone, dates no one.
  - **Text the author filled, under the pointer:** `Field` reports it as a `fieldRange` hover target, and the signing view frames it faintly with its prompt on a tag, as Word frames a content control, so a reader can tell the words filled in for this document from the template's own.
  - **A native checkbox:** `paintCheckbox` draws a rounded box in the field's colour, filled with a white tick once checked, in the editor and the signing view alike; it replaces `paintCheckboxTick`. Keyboard focus in the signing view is a soft rounded ring clear of the field.
  - **A signature comes last:** until the viewer's other required fields are answered, going to sign moves focus to the first of them — never answering it for them — and `FieldCompletion`'s `onSignatureBlocked(signature, missing)` says which. `unansweredBeforeSigning(fields, values, role, kinds)` in `@scrivr/core` is the same rule for a server to check, over the whole role, when it records a signature.
  - **Answered means printed:** `isFieldAnswered(field, value, kinds)` counts only what a field can show — a ticked box, words that are not blank, a choice still offered, and on a signature or initials a drawing given as an inline PNG or JPEG — each on a control that shows it; a checkbox holding words, or a signature given as a link or an SVG, answers nothing. `Field` lays out, draws and prints by the same rule, and gives values to signer fields only: what an author sealed is never laid over. A drawing must open as the PNG or JPEG it names and be no larger than `MAX_DRAWING_BYTES`; `safeDrawingUrl` checks one, giving it a canonical prefix, before a host hands it over. `valuesOnRecord(fields, values, kinds, formatSignedDate)` gives the values as a record shows them, each date signed derived from its party's signature, and `Field` shows values by it on screen and in print, however they arrived. A text kind declares `drawn` to take a drawing, as the built-in initials do, and `verb` for its badge; `isDrawnKind` reads the first (a signature line is always drawn, a date, dropdown or checkbox never), and `FieldDrawing.verb` carries the second. A host's kind under a built-in name refines the built-in rather than replacing it; one that changes the control drops `drawn`, `verb` and `datedWhenSigned`. `valuesOnRecordOf(editor)` gives the record an editor's `Field` shows and prints, as `FieldValues`.
  - **Signing rules live on the kind:** `fieldKindsOf(editor)` gives an editor's kinds; `isSigningKind` (a `signatureLine` control) and `isDatedWhenSigned` read what a kind declares, so a host's own signature kind is held back and dates its party's fields as the built-in one does. `createSnapshot` (and `snapshotFromYDoc`) require `kinds`, and refuse a party whose required date signed has no required signature (`dates-without-signature`). The built-in checkbox is labelled "Checkbox", its name in Word and in a host's drawing.
  - **The executed PDF in one call:** `exportExecutedPdf(snapshot, values, { editorOptions })` in `@scrivr/export-pdf` verifies the snapshot against its hash, prints the values as `Field` shows them (`valuesOnRecordOf`, in its own `formatSignedDate`) into the sealed document laid out as the signers saw it, refuses while a required field would print blank (`{ ok: false, refusal: { reason: "snapshot-altered" | "unanswered-fields" } }`), counts a drawing only once it embeds as the PDF will embed it, throws when `Field` is not among `editorOptions.extensions` or a plugin refuses a value, and returns the PDF with `artifactHash`, the hash of exactly those bytes.

- fd2b37d: Add `replaceFieldValues` to replace a complete field record atomically without changing the document. Executed PDF export uses this boundary so configured initial values cannot fill missing answers or replace unprintable signatures. Field completion reports editor refusals through `onFieldRequestError`, preserves the previous answer, and allows retry.
- fd2b37d: - `createSnapshot` checks every part of the document, not only its body. A prompt still showing or a suggestion still pending in a header or footer refuses the seal, and a signer field there refuses it with `fields-outside-body`, since the signing view completes fields in the body only.
  - `createSnapshot` rejects, rather than refuses, when a host check throws or a header or footer holds content the editor's schema cannot read.
  - `importDocx` returns `fieldValues`: what signers entered into fields' controls in Word, by field id, kept out of the document. A value takes the type its field's kind declares, and only a ticked box counts as an answer. A drawing in a signature control raises `field-drawing-not-imported` instead of vanishing.
  - `FieldCompletion` takes `onFieldRequestError`, called when the host's request fails. Tab and Shift+Tab no longer cycle forever: past either end, focus goes on to the page's next control, and pressing elsewhere on the page lets focus go.
- fd2b37d: New functions for a host to enforce a seal from its own collaboration server. Scrivr does not ship a server extension.

  - `stampSeal` and `stampEditable` write a revision stamp into the room, so every client sees the seal on its next sync. `readRevisionStamp` and `isSealed` read it.
  - `snapshotFromYDoc` seals the document a room holds.
  - `matchesSnapshot` and `resetToSnapshot` catch a room whose cached state drifted from its seal, and put it back.
  - `docFromYDoc` reads a room's document together with its attributes.
  - Core's new `contentHashOf(doc)` gives the hash a snapshot would carry.

- fd2b37d: Sealed fields work at any zoom. `editor.getNodeRects(docPos)` (also on `IEditor`) gives a node's painted fragments in page units, each with its page — what to test a `PagePoint` against — and `FieldCompletion` uses it, so a press on a field opens it at 50% or 200% as at 100%. `"pagesInView"` reports the pages on screen at any zoom.
- fd2b37d: A read-only editor now refuses every edit made on this client, not just commands and typing: `applyTransaction` and header/footer surfaces are gated too. A collaborator's edits still reach a read-only viewer, including header and footer changes. New `editor.seal()` makes the document refuse every change from anyone; selection still moves. `applyTransaction`, `EditorSurface.dispatch`, `moveNode` and `ServerEditor.setContent` return `false` on a refusal (and `applyTransaction` also when a plugin's `filterTransaction` turns the transaction away), and the editor emits `"mutationDenied"` with the reason and origin. A caret move or a selection is never refused: when a plugin answers one with an edit the lock refuses (TrailingNode adding a paragraph), the move lands without it. `IBaseEditor` gains `sealed` and `seal()`, which a custom implementation must provide.
- fd2b37d: New `createSnapshot(doc, { assignedRoles, kinds })`, which freezes a document into canonical JSON plus a SHA-256 `contentHash` and lists its signer fields. It refuses while tracked changes are pending, while a required role is unassigned, or when an assigned role has no field. `verifySnapshot` checks stored content against its hash, and `hashArtifact` hashes exported bytes such as the executed PDF. It also refuses a signer field with no id or role, or another field's id. `FieldCompletion` takes the snapshot's fields and paints each value inside its field's box, wherever the field is laid out.
- fd2b37d: A sealed viewer for signing. `new Editor({ sealed: true })` (and `ServerEditor`) loads the content, then refuses every change. The editor emits `pagesInView` (the pages on screen, the page count, and whether layout is complete) and `press` (every primary press as a page point, read-only and sealed included). New `ReadingProgress` turns the pages on screen into reading evidence: pages entered and left, furthest page, and whether the reader reached the end. New `FieldCompletion` paints a sealed field manifest over the page. When the viewer presses a field they may complete, it asks the host for the value through `onFieldRequest`. Values never enter the document; `setFieldValue` shows one completed elsewhere.
- fd2b37d: `FieldCompletion` paints values in the theme's text colour, so they read on a dark page; a ticked checkbox keeps its box; a completed field's outline no longer shows at its edges. `useScrivrEditor` accepts `sealed`. The screen and the executed PDF set a typed value at one size, shrunk to fit a long one into its box, and draw one tick: `fieldValueSizePx` and `checkboxTick` in `@scrivr/core`. If the host's `onFieldRequest` throws, the field stays open rather than stuck. `ReadingProgress` records reaching the end only once the whole document is laid out, and measures pages from below the scroll container's padding.
- 3da6dba: A signature that has to wait says so, and pressing it takes the signer where they need to go. `SigningFieldDrawing.fieldsBeforeSigning` counts the viewer's fields that must be answered before a signature can be signed — the rule pressing it applies — and the default painter shows `waitingLabel` ("After N fields", worded with `FieldCompletion.configure({ waitingLabel })`, asked only for a signature that waits; empty on any other) in place of "Sign". Pressing a waiting signature opens the first field owed, scrolled into view. A checkbox is still never ticked on the signer's behalf; it gets focus only.
- fd2b37d: `Collaboration` follows the room's revision stamp. When the room is sealed, the editor seals at once, and from then on neither applies a collaborator's change nor writes its own copy back over the room. A client opening a sealed room receives its attributes with its content, before the seal takes hold. `onSealed` reports that the client holds exactly what was sealed. `onStaleEdits` hands over work the server never received, as a document the host can keep. `onRevision` reports that the room was unsealed into a new revision. `watchRevision` exposes the same behaviour for a custom provider. A new guide, "Sealing a revision", shows how to wire the server functions into HocusPocus hooks.
- Updated dependencies [3da6dba]
- Updated dependencies [3da6dba]
- Updated dependencies [0b97d54]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
- Updated dependencies [fd2b37d]
  - @scrivr/core@1.0.24

## 1.0.23

### Patch Changes

- 31a013e: Agents can read the document as originally agreed, and structural edits know
  when what they name has changed.

  - **The original view.** `toSemanticUnits(editor, { view: "original" })` and
    `ai.getRichBlocks({ view: "original" })` read the document as it was before
    every pending proposal — what rejecting all of them would leave, computed by
    TrackChanges' own Reject on a copy. Its units say `view: "original"` and carry
    no `changes`. `SemanticTextView` is now `"proposed" | "original"`, and
    `SemanticHandlers` gains `documentIn(doc, view)`.
  - **Only the proposed view is editable.** `applyRichEdit` reports a unit read in
    another view under the new `wrongView` list and writes nothing for it. A unit
    hash covers its view when it is not the proposed one; proposed hashes are
    unchanged.
  - **Structural ops carry hashes.** `expectedContentHash` on an op's own block
    and `anchorContentHash` on its anchor; a mismatch is reported in `stale` and
    nothing is written. `applySemanticEdits` returns `SemanticEditResult`, which
    adds `alreadyProposed` (a delete whose block another author already proposed
    for deletion) and `anchorProposedForDeletion` (an anchor that disappears on
    Accept). Both were refused before, inside `rejected`. Hashes are judged
    against the units `getRichBlocks` hands out; an id the document does not hold
    is `notFound`, not `stale`.
  - `@scrivr/export-semantic` exports `resolveNodeId`, the id rule units are
    keyed by; `@scrivr/plugins` exports `originalDocument(doc)`, the original
    document with the mapping into it.

- 4657757: Agents read pending tracked changes and can review them.

  - `SemanticChange` gains `at`, `length`, `moveId`, `oldAttrs` and `image`.
    Each change is placed by offset into the text it belongs to: `unit.text`,
    `part.text` or `cell.text`. Its `id` is the act's id, the one to pass to
    `reviewChanges`, shared by every piece of the act.
  - `SemanticPart` gains `changes`. `UnitRichInput.changes` and
    `SemanticPartRichInput.changes` carry them into the rich hashes.
  - `SemanticUnit` and `SemanticPart` gain `proposedForDeletion: true` when the
    block itself — not only its text — is proposed for deletion. Such a unit
    cannot be edited (`applyRichEdit` rejects it) or placed after.
  - `@scrivr/export-semantic` re-exports `SemanticImage` and `SemanticPart`.
  - `SemanticHandlers` gains `nodeChanges`, which runs for every node, text
    included: it reports records on a block's own attrs and on a text node's
    formatting marks, returning `SemanticNodeChange[]` (exported from
    `@scrivr/core` and `@scrivr/export-semantic`). It also gains
    `isMarkRemoved`, so a formatting mark proposed for removal is left off the
    proposed spans.
  - `UnitCtx` gains `doc`, the document being read. **It is required:** code
    that builds a `UnitCtx` itself, such as a mock in a handler test, must now
    supply it.
  - `semanticImage(node)` is exported from `@scrivr/core`; `moveShadowRanges(doc)`
    from `@scrivr/plugins`.
  - TrackChanges reports pending insertions, deletions (including line breaks),
    block insertions and deletions, paragraph joins and splits, heading, list and
    formatting changes, wrapped and structurally moved nodes, table rows and
    moves. An act reads as one change per type: a replacement or a move is its
    two halves under one id, a formatting change over text with different
    prior marks is one change per run, and each image an act adds or removes is
    a change of its own — all under the act's id. An insertion reads what
    remains of it in the proposed text. Text whose deletion is already decided
    stays in the proposed text, as `proposedForDeletion` reads it.
  - A tracked record naming an operation the engine does not know — including
    one like `"toString"` from a synced document — is read as an unknown
    operation instead of breaking `findChanges`.
  - `ai.reviewChanges(decisions)` accepts or rejects changes by the ids an agent
    read, returning the `ReviewOutcome` type from `@scrivr/plugins`. It is a
    pass-through to `reviewChanges`, so the host's `canAcceptReject` still
    decides whether an agent may review.

  **`SemanticChange.type` gains two members**, `suggestedInsert` and
  `suggestedAttrs`. An exhaustive `switch` on it, or code that assumed every
  change is a deletion, must handle both.

  One-time changes to watch for:

  - **Hashes change once for any unit with a pending change.** `unitRichHash` and
    `semanticPartRichHash` now cover `changes` when there are any. A unit with
    none hashes exactly as before. An `expectedContentHash` pinned before the
    upgrade on a unit with any pending change reads `stale` once.
  - **Change ids stored before the upgrade can change.** `SemanticChange.id` is
    now the act's id: both halves of a replacement or a move, and every piece of
    a block act, report one id.
  - **A block proposed for deletion now appears in `getRichBlocks`,** reading
    `text: ""` with its deletion in `changes`. Only the copy a pending move
    leaves behind stays out.
  - **A deleted hard break, and a formatting mark proposed for removal, leave the
    proposed view,** where they used to read as present.
  - **`markdown` is omitted on units with any pending change,** not only those
    with pending deletions.
  - **Block ids are now unique after a split.** `UniqueId` gives the block an
    edit creates — a split's new half, a list Enter's new item, a pasted copy
    (rules and page breaks included) — a fresh id when another block already
    carries its id. The copy holding the block's first words keeps it: Enter at
    the start of a paragraph or a list item makes the empty one before it the
    new block. Only the
    author's client assigns it; a change arriving through sync is never
    re-keyed, and undo and redo never rename. A pending move's two copies still
    share their id. A tracked cut pasted elsewhere is a move, as Word tracks it,
    so a pasted block the cut took whole keeps its id (approved by the user,
    2026-11-09). A pasted copy of a block that is still in place is not that
    cut, even when it reads the same.
    Documents saved with duplicates keep them; edits never repair them.
  - **An id two live blocks carry is refused.**
    `findLiveNodeById` returns `null` for an id two live blocks carry, so every
    write that resolves an id through it — the agent's edits and structural ops,
    ghost text, suggestions, image layout — refuses that id rather than acting
    on the first copy. That can happen in a document saved with duplicates, or
    after concurrent cut-and-paste of one block in collaboration.
  - `blockIdOf(node)` is exported from `@scrivr/core` (approved by the user,
    2026-11-09): the one answer to which nodes carry a block id. An empty
    `nodeId` counts as none, so `UniqueId` now stamps it as it stamps `null`.
  - `ReferenceAttrs` gains `originalNodeId`, the id the block had when a tracked
    split was made. Rejecting the split gives the rejoined block that id back.
  - **Track changes marks its own recording transaction `NORMALIZATION_META`,**
    as bookkeeping nobody authored.
  - **A tracked Enter in a list item is recorded as a split** of the item and
    its paragraph, as Enter in a paragraph is, no longer as an inserted item.
    Rejecting it joins both levels back under the ids they had (user decision,
    2026-11-09). Which half of a split keeps its ids is core's rule in either
    order of registering `UniqueId` and `TrackChanges`: `planDuplicateIdAssignments`
    is exported from `@scrivr/core` for it (approved by the user, 2026-11-09).
  - Deleting the moved copy of a pending move proposes its deletion and drops
    its move record. Before, the move record was stripped from whatever block
    then sat at the copy's old place: the block after it lost its id, level and
    records, or, with nothing after it, the deletion threw.
  - An agent's reply is diffed against the proposed view it read: another
    author's pending formatting removal stays theirs, and a pending deleted line
    break no longer turns a small edit into a rewrite of the block.
  - An inserted, deleted or moved empty line — a new empty list item or
    paragraph — is marked on the canvas again. The caret's zero-width glyph on
    the line counted as text, so it was left unmarked.
  - Review cards and the change popover name a block added or removed by what
    it is — "List item added", "Paragraph added", "Image removed" — instead of
    "Block added", and leave out the preview line of a block with no words.
    `ChangePopoverInfo.nodeTypeName` (new) says which block a node change is on,
    so a host can name it too (asked for by the user, 2026-11-09).
  - An attribute change reads its values in words on cards and in the popover:
    an object value is spelled out (`x 0, y 48`), never `[object Object]`, and an
    equal value written anew is not listed. `describeAttrChanges` and
    `changedAttrKeys` (new, `@scrivr/plugins`) are that one description, shared
    by the popover and the panel. An image whose older `floatOffset` changed
    with its `yOffset` reads as moved: `IMAGE_PLACEMENT_ATTRS` includes
    `floatOffset`.
  - Deleting what you added yourself takes it back out, as Word does: Backspace
    on a list item you added with Enter, or Delete from the item above it, joins
    it back and leaves no change, as it already did for a paragraph. The caret
    stays in the line it was in. An image or horizontal line you added and then
    delete leaves no change either.
  - `editor.getMarkdown()` no longer throws on a document with formatting
    Markdown cannot write: a colour or a font size is dropped and its words
    kept. With TrackChanges installed, a pending change is written as
    CriticMarkup.

- 288119e: An agent edits like a person: it moves blocks, list items, headings and images,
  its rewrites land as the phrases a person would change, and every edit is a
  tracked suggestion a reviewer decides in one click.

  **Agents — what they can do**

  - `moveBlock` and `moveListItem` join `StructuralSemanticEditSchema`: an agent
    reorders a document by naming a node and an anchor. `moveListItem` takes an
    item id or a leaf inside it, and refuses a cross-list move before writing any
    steps. The engine pairs the delete-at-old and insert-at-new into one
    `CHANGE_OPERATION.move`, accepted or rejected as one decision.
  - A heading's level is set with `richText` `attrs.level`: 1–6 on a heading
    changes its level and on a paragraph makes it a heading; 0 makes a heading a
    paragraph. It is tracked with the old type, so rejecting it restores the block.
  - Images go through the protocol an agent already has. A paragraph holding one
    image is an `image` unit carrying `image` (`src`, `alt`, `width`, `height`,
    `wrap`, `align`); `insertBlock` adds one with `block.type: "image"` (`src`
    must pass `safeImageUrl`); `richText` `attrs`, or the unit handed back with its
    `image` edited, change `wrap`, `align`, size or `alt`; `deleteBlock` removes
    it. Only the fields that change are checked, so an image placed by drag
    (`align: "custom"`) can be handed back untouched. A new `src`, paragraph
    styling on an image unit, and invalid values are rejected. Setting `wrap` or
    `align` on an image laid out by the legacy `wrappingMode` takes effect.
  - Every edit an agent makes is its suggestion: with TrackChanges installed,
    `applySemanticEdits` tracks text, image and structural edits as `authorID`'s
    (default "AI Assistant") whether or not the person is suggesting.
  - The result says what happened. An edit that changes nothing — the level a
    heading already has, attrs an agent may not set, an image layout it already
    has, a move to where the block already is — is `rejected`, never `changed`
    and never silently dropped. An edit is taken whole or not at all: attrs it
    cannot apply refuse its text too. Restating the original to withdraw the
    agent's own earlier suggestion is a change.
  - A batch touches content once. A move or delete overlapping content the batch
    already moved or added to, or adding an item or row inside content it moved,
    is refused; so is a list or table op named by a node holding several of what
    it acts on, such as a nested list.
  - `getRichBlocks(from, to)` keeps image units inside the range.

  **Rewrites read as a person's edit**

  - `applyDiffAsSuggestion` and `applyRichDiffAsSuggestion`, for any caller, turn
    a rewrite into phrase replacements: each run of changes is one deletion and
    one insertion, a short unchanged gap inside a replacement is taken in, and no
    change is made inside a word. A gap holding a line break, a newline, an
    inline image, formatting or another author's suggestion is never taken in,
    and words added near each other stay additions.
  - A replacement is decided as one. Its two halves share a `groupId` nothing
    else carries, from this diff or any other, and accepting or rejecting either
    half — through a card,
    `setChangeStatuses`, `reviewChanges` or accept-at-caret — decides both.
  - The AI suggestion overlay groups the same way, so a proposal reads the same
    before it is applied as after. `phraseReplacements` and `bridgeable` are
    exported from `@scrivr/plugins` for hosts that build their own diffs;
    `pairReplacements` stays for word-pair grouping.

  **Resolving ids in a tracked document**

  - A pending move leaves a deleted shadow and a live copy with the same `nodeId`.
    `findLiveNodeById` in `@scrivr/plugins` decides which is live, and every
    consumer uses it — rich and structural edits, drift detection, suggestion
    overlays and popovers, ghost text, streamed insertion, block markers and
    citation reveal. Writing into a shadow used to succeed and then vanish when
    the deletion was accepted. `@scrivr/ai` re-exports it beside `findNodeById`.
  - `findNodeById` in `@scrivr/core` takes an optional `accept` predicate and
    returns the first match that satisfies it. It used to return the last match.
  - `shadowRanges`, `isShadowNode` and `ShadowRange` are exported for a host
    resolving ids itself. The ranges are memoised per document.
  - **Hosts:** a helper that takes the first node with a `nodeId`
    reads the shadow of a block moved down. Switch it to `findLiveNodeById`.

  **Tracking**

  - A deletion pairs with an insertion as a move only when they match, by content
    and by id. Two blocks that only read the same — two empty paragraphs, a
    `deleteBlock` beside an `insertBlock` of the same text — are a deletion and an
    insertion.
  - Rejecting a block added after a list or table, together with a later move, no
    longer deletes the list's text; deleting a paragraph while typing its words
    elsewhere in one transaction no longer errors.

  **Review surfaces**

  - Moves read as moves: double-underlined where the content went and
    double-struck where it was, in one move colour (`renderTrackedMove`).
  - A table row added or removed is washed and framed as a row, dashed when
    removed (`renderTrackedRow`). With the caret anywhere in it, the popover
    offers the row: "Accept row", "Reject row", previewed as "Adding row:
    Headset · On request · Yes".
  - `changePreviewText(doc, change, pending)` previews a block change as it will
    read, and a move once, by where it went; the popover and the panel both use
    it. A move's card reads "Moving".

  **Semantic view**

  - A semantic contribution can name what the proposed view leaves out
    (`isRemoved`). Track changes supplies `proposedForDeletion`, exported, so an
    image proposed for deletion is not read as present, and a paragraph whose
    other text is proposed for deletion reads as its image. **Breaking** for a
    hand-built `UnitCtx`: `isRemoved` is a required member.
  - An image unit's rich hash covers its `image`, so an edited image is seen as
    changed. Other units' hashes are unchanged.
  - Core names the image values: `ImageWrap`, `ImageAlign`, `IMAGE_WRAPS`,
    `IMAGE_ALIGNS` and `IMAGE_NODE_ATTRS`, with `SemanticImage`;
    `SemanticImageAttrsSchema` in `@scrivr/ai` is built from them.

  **Markdown**

  - `getMarkdown()` writes pending changes as CriticMarkup — `{++added++}`,
    `{--removed--}` — instead of throwing.
  - Pasting a markdown table, or loading markdown that holds one, makes a table,
    with the header row as header cells.

- 189b6fa: Marks change the font only through the font modifiers their extensions
  declare (`addFontModifiers`), and plain-text paste builds the schema's default
  block. Bold, italic, font size and font family look, measure and report as
  before.

  - A mark from any extension that declares a font modifier is measured, asked
    for before layout, and reported by `getActiveFontFamily` and
    `getActiveFontSize` in the font it declares.
  - `collectFontRequests` and `prepareDocumentFonts` take the editor's
    `fontModifiers` and `fontConfig`, so a heading's text and a marked run are
    installed before first paint in the face they are drawn in.
    `IBaseEditor.getFontModifiers()` and `getBlockStyles()` are new;
    `applyPageFont` is exported.
  - A `fontSize` mark that is not a finite size of at least 1px, or a
    `fontFamily` mark with an empty family, leaves the run in its block's font.
  - A heading `level` stored as text ("2") is styled and drawn as that level.
  - Headers and footers are styled by the editor's block styles, with a
    paragraph's spacing dropped as before, so any block an extension styles
    looks the same in a header as in the body.
  - Plain-text paste and pasted-block merging use the schema's default
    textblock, `paragraph` in every built-in schema.

  **Breaking:**

  - `resolveFont` no longer has a built-in fallback for `bold`, `italic`,
    `fontSize` and `fontFamily`: pass the editor's font modifiers.
  - `defaultFontConfig` holds only `paragraph`; heading styles come from
    `Heading.addBlockStyles()`.
  - `prepareDocumentFonts(doc, provider, constraints?)` is now
    `prepareDocumentFonts(doc, provider, { fontModifiers?, fontConfig?, constraints? })`.
  - `chromeFontConfig` (plugins, internal) is replaced by `chromeFontConfigOf`,
    and `ResolvedHeaderFooter` carries the band's `fontConfig`.
  - `IBaseEditor.getFontModifiers()` and `getBlockStyles()` are required: an
    editor double must provide them.

- 544d74e: Lists follow Word's levels and numbering.

  - **Tab takes an item deeper, as in Word, and only that item.** Each Tab
    goes one level further, past the item above, up to level 9 (Tab there is
    consumed without a change); the items after it, and any list nested in it,
    keep their levels. Shift-Tab
    brings it back a level, then lifts it out as before, and so does Backspace
    at the start of an item below the top level, which no longer joins it into
    the item above. Backspace at the start of a line just below a list joins it
    onto the list's last text, as Word does, instead of wrapping it into the list
    as an item. In Suggesting mode a Tab is one change on that item ("List
    indent: 0 → 1"), which rejecting takes back; moving a list item you added is
    part of that proposal and records no change of its own.
  - `listItem` gains `levelOffset` (default 0): how many levels deeper the item
    sits than its list. Layout, markers, PDF and DOCX `ilvl` all read it, and an
    ordered list numbers by level, as Word counts: an item follows the last item
    at its level, and a shallower item restarts the deeper ones.
  - **DOCX import keeps an item that skips a level** at its level, with
    `levelOffset`, instead of hanging it under an empty item that drew a stray
    bullet. `DocxListItem` gains `levelOffset` and `DocxBlock`'s list gains
    `start` (both optional).
  - **Each list restarts in Word.** DOCX export gives every top-level list its
    own numbering (`numId`) over one shared definition, with level 0's
    `startOverride` set to its `order`, so separate lists no longer continue
    each other and a list starting at 3 starts at 3. `DocxContext.numbering.getOrCreate`
    gains `instance` and `start` (both optional).
  - **DOCX import reads where a list starts** (`w:start`, `startOverride`) into
    `order`, and reads `numId` 0, Word's "no numbering", as a plain paragraph.

- 3d45744: A node declares that it breaks the page or the line. Page breaks and line
  breaks work exactly as before, now from `PageBreak` and `HardBreak` instead of
  by name in the engine. (Which blocks are bookmarked in a PDF is declared by
  `outlineLevel` on the node spec; see the outline-level note.)

  - **`NodeLayout` gains `{ kind: "break", breaks: "page" | "line" }`** (`BreakKind`).
    A block that breaks the page starts the next block on a new page; an inline
    node that breaks the line ends its line. A break its context cannot honour
    lays out as a plain leaf; a node that holds content ignores it. A page
    break's flow `blockType` is its node's name. `breakOf(type)` reads it, and
    the semantic exporter, the agent's rich diff and the header/footer surfaces
    honour declared breaks as they do the built-in ones.
  - **Pasted markdown goes through the tokens extensions declare.**
    `Strikethrough` declares `~~text~~`, so it pastes struck through. Markdown
    holding a construct no extension declares (a pipe table without `Table`)
    pastes as plain text, one paragraph per line. Inline code, links,
    blockquotes and images that no extension declares paste as their markdown
    text; inline code was dropped before.

  **Breaking:**

  - Removed the `addMarkdownRules()` extension hook, `MarkdownBlockRule`,
    `ExtensionManager.buildMarkdownRules()` and `ResolvedExtension.markdownRules`.
    Declare markdown tokens with `addMarkdownParserTokens()` instead.
  - `PasteTransformer`'s constructor drops its `extraMarkdownRules` argument:
    `new PasteTransformer(schema, markdownParserTokens, options)`.

- 01cc927: A node ends a section by declaring `sectionBoundary: true` on its spec, so the
  sections model and layout no longer find section breaks by name. `Sections`
  declares it; documents lay out exactly as before.

  - A section boundary is a leaf with a `settings` attr between the document's
    own blocks: one nested in a wrapper ends no section and no longer starts a
    page, as the sections model already read it. Headers and footers refuse
    section boundaries.

- 31a013e: Three asks from hosts building their own review UI on suggestions.

  - **Turn off the change colours.** `TrackChanges.configure({ renderMode: "none" })`
    paints no tracked changes on the canvas; they are still recorded, reviewed
    and exported. `AiToolkit.configure({ aiSuggestion: { renderMode: "none" } })`
    passes the suggestion overlay's options through; `aiSuggestion: false` still
    leaves it out.
  - **A suggestion keeps its author.** `computeAiSuggestion` puts the `authorID`
    it is given on the suggestion, and applying it records text and formatting
    changes by that author. Before, every applied suggestion was by
    `"ai:assistant"` whatever author it was computed for.
  - **Hard breaks survive an agent's rich edit.** A `"\n"` an agent writes in a
    rich edit is the block's line break, as the semantic export reads one:
    `spansToFragment` builds the schema's line-break node (a newline in a code
    block, a space where the schema has none), and `applyRichDiffAsSuggestion`
    records it like any insert. One insertion is one change, breaks included, and
    restating the original withdraws it. Before, an added break became a space.
    The plain-text lanes (`applyDiffAsSuggestion`, `insertAsSuggestion`, AI
    suggestion apply) read a block without its breaks, so they still write
    `"\n"` as a space.
  - **Formatting survives a paste in suggestion mode.** Adjacent runs with
    different formatting no longer merge under the first run's marks
    (`equalMarks` compared a node with itself).

- a395c98: Track changes keeps its boundaries: editing content that already holds
  suggestions no longer destroys authorship, selection, or unrelated decisions.

  **Core**

  - `editor.commands.*` and `runCommand` return whether the command ran, instead
    of `void`. A read-only editor returns `false`. **Breaking** for an
    `IBaseEditor` double: its `runCommand` must return a boolean.
  - A node's `marks` restriction now limits formatting only. Review marks are
    admitted wherever track changes is installed, so edits inside a code block
    are tracked like any other text.
  - `NORMALIZATION_META` marks an edit that keeps the document well-formed rather
    than changing it. `UniqueId`, `TrailingNode` and the table normalizer set it,
    so ids, trailing paragraphs and table repairs are never recorded as anyone's
    suggestion.
  - `TrailingNode` takes away the empty paragraph it added once the document ends
    in a paragraph again, unless someone typed in it or put the caret in it.
  - Cut and paste mark their transactions `uiEvent: "cut"` and `uiEvent: "paste"`,
    so a plugin can tell them from deleting and typing.
  - `renderTrackedObject` frames an image, rule or other object a change covers;
    `renderTrackedFormatting` washes text whose formatting changed.
    `TrailingNode`, `Typography` and `IMAGE_PLACEMENT_ATTRS` are exported.
  - The overlay repaints after every content repaint, so overlay marks drawn over
    a freshly painted tile no longer go missing.

  **Track changes**

  - Deleting pending work cancels it only when it is entirely your own. Deleting
    someone else's insertion keeps it and records your deletion beside it, for
    text and whole nodes alike.
  - An edit is linked to the act it belongs to, decided where its record lands.
    Your edits inside your own pending insertion fold into it (`creationId`).
    Another author's depend on it (`dependsOn`, closed by `foldingClosed`). A
    deletion recorded on a node and on the text inside is one change
    (`deletionId`), and so is a record split by later typing or a paragraph break
    (`continuesId`, with a unique id per span).
  - `changeActs` is the one answer to what a decision covers: it groups records
    into acts, each with a `primary` to show and name. Deciding any record of an
    act decides all of it, so a whole-paragraph change can be decided from its
    node or its text, and a paragraph break from either of its halves.
  - Later steps inside what the same gesture inserted are now part of that
    insertion, so inserting a block and typing in it no longer loses the typing. A
    step that writes both inside and outside an insertion is split at its edge
    where it can be (otherwise it is refused): inside, it takes back your own
    text; outside, it proposes deleting what was there.
  - Every tracker writes through the replay, so a gesture mixing formatting or
    attribute changes with a position-shifting step records them on the right text.
  - Formatting across someone else's insertion no longer spreads that insertion
    over the text beside it, which made rejecting it delete real words.
  - A decision is its own undo step. Undoing an accept brings the change back to
    pending instead of also removing the edit.
  - Rejecting a move takes the content back with the edits made since. Work done
    on the moved-from shadow keeps its own record and must be explicitly reviewed
    before either accepting or rejecting the move consumes that shadow.
  - Review is planned before it runs. `planChangeReview`, `planReviewIn` and
    `planReview` preview a decision; `reviewChanges` carries it out and returns
    what happened. A decision is `ReviewDecisions` — `{ accepted, rejected }` —
    so resolving a conflict is a single decision. Dependent work is never decided
    silently. A refusal names its reason: `dependent-changes`, `missing-changes`,
    `contradictory-decisions`, `not-permitted`, `read-only` or `invalid-result`.
  - Before publishing, review validates the content it rewrote and checks that
    selected identities were settled and unselected pending identities survived.
    Unrelated invalid content does not block the decision.
  - **Changed:** the low-level `setChangeStatuses` action payload is now
    `ReviewDecisions` instead of `{ status, ids }`.
  - **Changed:** the `setChangeStatuses` command keeps its signature, but returns
    `false` and decides nothing when the plan is blocked, including when other work
    depends on the change. A host ignoring the result sees a click that does
    nothing; use `reviewChanges` to learn why.
  - An edit tracking cannot represent is stopped before it applies, so someone
    suggesting never changes the text directly. `onRefused` on
    `TrackChanges.configure` receives the reason (`overlapping-steps`,
    `unsupported-step`, `duplicate-transform-package`) so the host can say why.
    Gestures of more than 20 steps used to be partly untracked and are now
    tracked in full. `lastReview` reports the last decision.
  - Nothing can be edited while viewing a snapshot of the changes.
  - Deleting a paragraph break is a change of its own, `node_join`: the
    paragraphs stay apart until it is accepted. Deleting a break you added
    yourself takes it back instead.
  - Moving paragraphs into, out of or between lists is a change to each
    paragraph's place, `list_change`, kept as `oldList`; rejecting it rebuilds the
    lists around it.
  - Moved content is one change: a drag of text, or a cut pasted back by the same
    author while the cut is still pending, links its deletion and insertion with
    `moveId`, and deciding either decides both. Dragging a block, several blocks
    at once, or a floating image alone in its paragraph is one move too. Undoing
    the paste and pasting again is still the move.
  - Pasted paragraphs are recorded as inserted, not as a paragraph break, so
    rejecting a paste removes it. Enter at the end of a paragraph records the new
    paragraph as inserted.
  - Reviewing a formatting change keeps the mark's value, so colour, size and
    link changes can be accepted and rejected. Neighbouring pieces of one
    formatting change by the same author are one card, decided together.
  - Changed objects are framed. Formatting changes are washed and barred in the
    margin, as Word marks them, instead of looking like an insertion or a deletion.
  - A collaborator's edit arriving through Scrivr's own sync is never recorded as
    the local author's suggestion.
  - Accepting a deleted break between list items names any change recorded on the
    item it joins as dependent work, instead of failing; `joinsAt` on the change
    says where the joined block starts.
  - Selection survives tracking: a range stays a range in its direction, and the
    caret lands where the gesture left it, through every step of a multi-step
    gesture.
  - `TrackChangesState`, `TrackingResult` and `TrackingRefusal` name what a host
    reads from `trackChangesPluginKey`.
  - `CHANGE_OPERATION` gains `node_join` and `list_change`, with `ListLevel` naming
    an entry of a list change's `oldList`. A host that switches on the operation
    should name them.

  **React**

  - Every Accept and Reject in the panel and popovers goes through
    `useReviewAction`. A click either completes, or `ReviewRefusalNotice` says
    what stopped it on the surface that was clicked. Dependent work is listed and
    needs a second confirmation that replans first.
  - Conflict resolution ("Keep insertion" / "Keep deletion") is one decision and
    one undo step.
  - `useTrackChangesPanel` gives each act one card, in `items`, with its records in
    `pieces`; its `review` is the card's `useReviewAction`, and `accept`, `reject`,
    `acceptAll` and `rejectAll` return the outcome. The panel's badge counts cards.
    It takes any `IBaseEditor`, and `TrackChangesDisplayItem` names an item's type.
  - Changes are named from one table, in the panel and the popover alike:
    "Paragraph break added" and "removed", "List changed", "Moved", and "Image
    moved" for an image dragged on its page. `ChangePopoverInfo.moveId` marks
    either half of a move.
  - `describeSuggestionRefusal` gives the message and remedy, as
    `SuggestionRefusalText`, for a refusal passed to `onRefused`.

- ba07451: Lists lay out, print and export like Word's.

  - **Nested lists and multi-block items are drawn.** Layout used to lay out
    only each list item's first paragraph, so an item nested with Tab, a second
    paragraph in an item (which Backspace at the start of an item makes), and any
    text in them vanished from the canvas and the PDF while staying in the
    document. Every block of an item is now laid out, with the number on its
    first block — as in Word, even when that paragraph holds only a floating
    image, which then keeps one line for its number. A heading or code block in
    an item keeps its own style and painter; a table in an item is indented with
    it.
  - **Word's geometry.** Each level's text sits half an inch further in than
    the level above (the first level half an inch from the margin, where it was a
    quarter inch), and the marker hangs a quarter inch before the text,
    left-aligned. The text is never drawn over the number. Existing lists move a
    quarter inch to the right.
  - **Lists inside table cells are drawn.** A list in a cell (pasting one
    there makes one) used to lay out as one empty line, its text never painted
    on canvas or in PDF. A cell now lays out its blocks as the page body does:
    numbered, nested, indented and spaced, the number and the first word kept
    inside even a narrow cell, and a table nested in a cell shows its rows and
    its bottom border.
    A block that holds other blocks but is not a list or a table — a custom
    container, say — lays out the blocks it holds instead of one empty line
    (and still takes a line when it holds none), unless its node spec declares
    `layout: { kind: "block" }`, which keeps its own box and the painter it
    registered.
  - **No block is indented past an inch from the right margin.** Any block's
    indent — a deeply nested list, or a paragraph's own `indent` — leaves at
    least an inch of the line for its text.
  - **Markers by depth.** Bullets cycle •, ◦, ▪; ordered levels number
    1. / a. / i., each nested list counting from its own start. Lists nested
       past nine levels stay at the ninth. A list's start is kept within
       0–32767 on the page, in copied HTML and in markdown.
  - **Numbers stay right while editing.** A renumbered item is laid out
    afresh, so Tab, Shift-Tab and joining items never leave an old number on
    screen.
  - **Bullets are drawn as shapes**, on the canvas and in the PDF alike, so a
    second- or third-level bullet no longer prints as `?` with a standard PDF
    font. Numbers are drawn in the face and size of the item's first text, past
    any image that opens the line, on the canvas and in the PDF. Lists in
    headers and footers draw their numbers again. In the PDF a block's number
    is drawn once, after its handler, so a custom PDF handler that never calls
    `draw.lines` keeps it.
  - **DOCX levels match the screen.** Numbering has nine levels with the same
    formats, glyphs and indents the editor draws; an item's further blocks
    export as Word's unnumbered continuation paragraphs, a table in an item with
    `w:tblInd` and a width that fits the rest of the column, and a sourced block
    indented with them; list properties are written in schema order.

  **API changes**

  - `@scrivr/core` exports `isListType`, moved here from track changes and
    now what the list extension, Clear formatting, the semantic exporter and
    track changes ask.
  - `ListItemStrategy` is removed, and blocks are no longer relabelled
    `blockType: "list_item"`. Core draws a block's list marker itself, over
    whatever painter draws the block, through the new `paintBlock` export —
    use it in any loop that paints laid-out blocks. **Migration:** a painter
    registered under `list_item` is never called now; register it under the
    node type (`paragraph`, …) instead.
  - `isListType` holds only for a node whose content allows list items and
    nothing else.
  - `nodeLayout` now defaults an undeclared node whose content is blocks to
    `{ kind: "transparent" }`: its blocks lay out in its place.
    `DEFAULT_NODE_LAYOUT` (`{ kind: "block" }`) is the default for undeclared
    nodes that hold inline content or nothing. **Migration:** a container node
    that holds blocks must declare `layout: { kind: "block" }` to keep its
    registered painter; left undeclared, its painter is never called.
  - `AvailableSegment.indentFrom` (new) records where a first line started
    before its indent moved it.
  - `LineBreaker.breakIntoLines` takes `firstLineMayStayEmpty` (new: a first
    word that fits only the next line leaves the first line empty, as a list
    number's push does) and `firstLineIndent` (new: how far the provider's first
    line is indented, for a line a float starts some way in, so a float's
    narrowing is told apart from the indent's).
  - Up and Down step over a line that holds no text: a number left alone on
    its line, and the gap a full-width image leaves in any paragraph, on the
    same page or across one.
  - `DocxContext.textWidthTwips` (new, required): the width of the exported
    section's text column. Code that builds a `DocxContext` by hand must now
    set it; contexts from `@scrivr/docx` have it.
  - `DocxNumberingLevel.format` accepts `"lowerLetter"` and `"lowerRoman"`, and
    takes optional `left` / `hanging` indents in twips.

- Updated dependencies [31a013e]
- Updated dependencies [4657757]
- Updated dependencies [288119e]
- Updated dependencies [e40e3d9]
- Updated dependencies [a9e05e0]
- Updated dependencies [5603fff]
- Updated dependencies [aec0e05]
- Updated dependencies [189b6fa]
- Updated dependencies [6330e0a]
- Updated dependencies [f72a5b3]
- Updated dependencies [5287a8d]
- Updated dependencies [544d74e]
- Updated dependencies [fb180bb]
- Updated dependencies [3d45744]
- Updated dependencies [07b6e41]
- Updated dependencies [f72a5b3]
- Updated dependencies [01cc927]
- Updated dependencies [31a013e]
- Updated dependencies [7aca935]
- Updated dependencies [a395c98]
- Updated dependencies [ba07451]
- Updated dependencies [22fb8f1]
  - @scrivr/core@1.0.23

## 1.0.22

### Patch Changes

- 27a85a2: `acceptedTextMapFor` — the accepted-text map, memoised on the block node.

  Building it walks every inline child of a block, and the AI suggestion overlay
  asked for one per suggested block, per page, on every paint frame. At the
  default `renderMode: "active-only"` that is one block, which is why this never
  bit; at `renderMode: "all"` on a long document it is a full inline walk per
  block at the frame rate.

  A ProseMirror node is immutable, so the node reference is the invalidation
  signal — an edit produces a different node and misses the cache on its own,
  with no staleness flag to keep in step. The node's position is compared too,
  because the map holds absolute document positions: a block nobody touched that
  text was inserted in front of needs a fresh one.

  The suggestion overlay, the suggestion popover and the drift pass read through
  it. `buildAcceptedTextMap` is unchanged and still exported — it is the pure
  function the memo wraps, and what the tests compare against.

- 44e6423: Two things the AI review surface could not express.

  **A marker that proposes no edit.** A finding can be a Pass, or a decision a
  person has to make. `computeAiSuggestion` drops a block whose proposed text
  matches what is already there, which is correct — a diff overlay is not where a
  finding with no change belongs — and there was no other layer, so such a
  finding existed in the panel and nowhere the reader was looking.

  `BlockMarkers` is that layer. `setBlockMarkers(editor, source, markers)` hangs
  `{ nodeId, kind, summary }` on a block, `getBlockMarkers` reads them,
  `activeBlockMarkers` answers the ones on the innermost marked block holding the
  cursor, and `createBlockMarkerOverlay` — with `useBlockMarkerOverlay` in
  `@scrivr/react` — gives them the show / move / hide lifecycle the suggestion
  popover has.

  Every call names its writer, which is what makes the layer additive: several
  bridges write to the same surface and none owns it, so a writer replaces and
  clears its own markers without erasing what the others say. Nothing is written
  to the document and nothing enters history. A marker whose block has left the
  document is dropped on read, and markers resolve in one pass over the document
  rather than one walk each. `BLOCK_MARKERS_SET` is public, so a payload whose
  markers are not markers is refused whole rather than half-applied.

  **Accepting a span rather than a block.** `accept(blockId)` applied every op the
  block carried, so a finding scoped to one sentence rewrote the clause around it.
  `applyAiSuggestion` now takes `range`, and `actions.acceptRange(blockId, range,
mode?)` exposes it. It returns whether it wrote, so a refusal is visible instead
  of silent — including through `AiToolkit.apply`.

  `range` carries the accepted text its offsets were measured against, and is
  refused unless the block still holds that text. This is the part that makes a
  scoped accept safe: settling rewrites a block's `acceptedText`, so comparing the
  document against it proves nothing, and a caller still holding offsets from
  before an earlier accept would edit whichever words now sit at those numbers.
  Also refused: a span that is inverted, collapsed, or reaches outside the block.

  Only groups the span covers are applied; one it merely clips is left pending. A
  pure insertion is zero-width, so it belongs to the single span that starts at or
  before its point and ends strictly after — otherwise both neighbouring sentences
  claimed it. Every covered group is applied in one pass and settled as one set:
  `rebaseAfterSettle` now takes the set of settled groups, because told one at a
  time it read the pass's own writes as reader drift and discarded the groups the
  span deliberately left pending.

  **`docRangeToAcceptedRange`** (`@scrivr/plugins`) converts a document range to
  the accepted-text offsets `range` wants. Only the forward direction existed, and
  accepted text omits runs pending deletion, so arithmetic on document positions
  was wrong in exactly the tracked-changes documents this serves — and wrong
  silently.

  **Drift has one owner, and it is no longer silent.** `staleBlockIds` had two
  production readers — the card's `isStale` and the canvas overlay, which dims a
  stale block — and no writer at all, so both read false for every block forever.
  The plugin now computes it whenever the answer can change: a new suggestion (a
  host can hand over one that was already out of date), a settled one (the rebase
  refreshes each surviving block against the document the settlement left), or an
  edit. Identical answers return the previous state unchanged, so the card
  subscription's identity skip still holds.

  Every accept path reads it and refuses a block the reader has edited since the
  proposal was computed — the unscoped block accept, a group accept, and accept-all
  as well as the new span accept. Previously only the span accept checked, so one
  card had a button that refused and a button that wrote the model's words into
  text that had moved: `"The quick fox"` edited to `"!The quick fox"` and then
  accepted produced `"!Theslowk fox"`. Accept-all still applies the blocks that do
  match and leaves the drifted ones pending, because an edit in one block says
  nothing about the rest.

  `AiSuggestionCardActions` gains a required `acceptRange`, so a hand-written
  implementation of that interface needs the new member. `applyAiSuggestion` and
  `AiToolkit.apply` returning `boolean` instead of `void` is a widening and breaks
  no caller.

- d4fc43d: Header and footer tokens now reserve the space they actually paint.

  Chrome was measured without an inline registry, so an inline atom in a header
  fell back to whatever width its node spec declared. `pageNumber` declared 7px:
  a header read "428" but was laid out as though it read "1", overlapping
  whatever sat beside it and mispositioning every right-aligned or centred band.
  The date token was worse — a fixed 60px for a string whose width depends on
  the locale.

  `MiniPipelineOptions` and `PageChromeMeasureInput` now carry `inlineRegistry`,
  and `runPipeline` populates it, so a chrome contributor measures its atoms with
  the same strategies that will paint them. `InlineRegistry` is exported from
  `@scrivr/core` so an extension can build one.

  Two further fixes to the width itself:

  - Digits were counted with `ceil(log10(n))`, which is one short at every exact
    power of ten. A ten-page document reserved a single digit and painted two.
  - The token strategies read the page count from a module context that painting
    also writes, per page, as it draws. `resolveChrome` now seeds it from the
    flow layout, so a measurement answers from the document rather than from
    whichever page was painted last, and reports `stable: false` until it has
    this run's count — a count remembered from the previous run predates the
    edit being laid out, and during a streamed load belongs to a partial layout.

  To keep that verification cheap, the chrome aggregator no longer re-paginates
  when the computed page geometry is unchanged, including header and footer
  band positions. If measuring tokens wraps a band and changes pagination, the
  contributors see the new flow before the loop accepts convergence.

  Streamed layout now resumes from a replayable snapshot of both the paginated
  cursor and continuous-flow cursor. A pass owns its growing page buffers, so
  retries cannot duplicate body blocks. When chrome changes the saved geometry,
  layout replays the consumed prefix while preserving the chunk's progress — and
  publishes a new layout version when it does, since pages already painted have
  moved and their tiles must repaint before the caret is drawn against them. A
  partial layout's cached tail is never reused: it has a cutoff rather than a
  tail, and copying from it would truncate the document at the last chunk.

  Chrome painting now receives the editor's font modifiers through the page
  renderer. Live header/footer measurement uses the same modifiers as stored
  measurement, preserving custom token typography and line geometry on entry
  to editing.

  A band is measured once and painted on every page, so a page number's box used
  to hold the longest number in the document — page 2 of 1040 read "Page 2"
  followed by three digits of nothing, where Word lays each page's header out
  separately and closes the gap. A token is sized as widest-digit times digit
  count, so the only thing that changes between pages is how many digits the
  number has; the band is now arranged once per width (four times for a
  thousand-page document) and painting looks the arrangement up. Canvas and PDF
  read the same one. The band reserves the maximum height across all measured
  arrangements: a narrower token can distribute tall inline objects over more
  lines and need more height than the widest-number arrangement.

  Each band measurement scopes both its page number and document total. A total
  pages token therefore measures against the document being laid out, even if
  another document was painted most recently. Nested measurements and exceptions
  restore the enclosing measurement context without changing paint state.

  Inline atoms are also painted in the font **and fill** their own marks resolve
  to. An atom carries no text for a decorator to colour, so its marks never
  reached the renderer: canvas painted it in whatever fill the previous span left
  — the body's colour in a footer holding only a page number, and the page
  background on a page whose body painted nothing — while PDF chose a colour of
  its own. Object spans now carry their marks, both surfaces resolve through the
  same cascade, and an atom with no colour of its own takes the theme's text
  colour rather than a leftover.

  New surface for this: `PdfNodeContext` carries `color` — the fill an atom's
  marks resolved to, in the layout's 0-255 channels — so a PDF node handler
  passes it through instead of choosing one. `PdfTextOp.color` is now optional
  and defaults to the document's text colour, which is the rule canvas already
  applies, so no handler has to name a colour to draw text. Inline atom spans
  carry their `marks`.

  The font half of the same defect:
  A token carries no marks of its own, so it is measured in the band's base font
  while the text beside it is often marked smaller; the strategies draw with
  whatever font the context holds, so a 14px box was being filled with 10px
  digits.

  **Breaking (schema):** `pageNumber`, `totalPages` and `date` no longer declare
  `width`/`height` attrs — their `InlineStrategy` measures them. Persisted
  documents are unaffected, since ProseMirror ignores attrs a spec does not
  declare. But `inlineRegistry` is now **required** to lay these tokens out, not
  merely available: a measurement path that omits it drops them entirely and
  warns, where it previously reserved a wrong-but-visible box. All in-repo paths
  pass it; direct callers of `runMiniPipeline` must.

- cc42506: A diff op now says where in the proposal it came from, and the ops reconstruct
  the proposal they were built from.

  `pairReplacements` emits deletes first so a consumer clears a whole deleted
  range before writing its replacement — that is what keeps document-side offsets
  correct, and it stays. What follows consumes the proposal, and is now emitted in
  the proposal's own order. Absorbing a keep that sits inside a replacement turns
  it into a re-insert, and that re-insert can belong _before_ a boundary keep:
  rewriting "alpha beta gamma delta" to "beta delta epsilon" moved "beta" behind
  "delta" and applied as " deltabeta epsilon". The ops described something the
  proposal never said.

  Each op that consumes the proposal carries `proposedOffset`, stamped where the
  order still is the proposal's own. A consumer counting as it walks cannot
  recover it, because the order it walks is the document's — which is how an
  agent's bold landed on a word it never named.

  Text that did not change is one keep, however long. The quadratic guard answered
  "delete everything, insert everything" for two identical strings, so a
  formatting proposal on a paragraph over ~450 characters — ordinary in a
  contract — rewrote every character to change none of them, taking comment
  anchors and existing tracked marks with it.

  Generated group ids carry their block. They were an index into one block's ops,
  so two paragraphs with a change at the same position shared an id, and settling
  one settled the other.

  Settling one group re-expresses what is left of the proposal against the
  document that group left behind — but only when that document is the one the
  settlement produced. If it moved for any other reason, the reader typed or a
  collaborator edited, the remaining ops describe text that is no longer there and
  rebuilding from them proposes putting it back: the reader's own edit returns as
  a suggested deletion, wearing a refreshed `acceptedText` that makes it look
  current. Nothing can map an intent through an edit it never saw, so the proposal
  is spent and the block is dropped. The reader asks again. A suggestion's ops are offsets into the block's
  text as it was when the suggestion was computed, so accepting or rejecting one
  group invalidated every remaining op: the next accept landed on the wrong
  characters, or past the end of the old text, where it silently did nothing —
  accept a rewrite, then accept the formatting alongside it, and the formatting
  never arrived.

  Marking a group settled and stepping over it does not fix that, because the
  offsets are still the old ones. So there is no settled-group bookkeeping at all
  now: the outcome is known where the group is settled, the remaining proposal is
  rebuilt there, and a settled group simply no longer exists. A block with nothing
  left to propose is removed, and a suggestion with no blocks left is cleared —
  an empty proposal used to be reported as a deletion of the whole paragraph.

  Settling dispatches `AI_SUGGESTION_RESOLVE` rather than replacing the
  suggestion, which used to clear the active block and blank the rest of the
  overlay until the caret moved.

  `AiSuggestionCardData.kind` gains `"format"`. Additive for a consumer that
  switches with a default, but a consumer narrowing exhaustively against `never`
  will stop compiling until it handles the new member — which is the point of
  writing it that way.

  A card can say `kind: "format"`; a formatting proposal was reported as a
  deletion labelled with the paragraph's own text. The popover describes it
  through `formattedText` instead of rendering an empty replaced→inserted pair.
  `FormatRenderInstruction` is exported, so a consumer can name the arm it
  narrows to. The underline groups glyphs by `lineY`, so a run of mixed sizes
  draws one straight rule rather than disjoint stubs.

- f6ff4a2: `isDocAttrEnvelope` and `DocAttrEnvelope` reach the package surface.

  The doc-attrs release notes said both were exported. Only `DOC_ATTRS_MAP_NAME`
  was: the guard was exported from its own module and never re-exported from the
  barrel, so it appeared in `dist/index.d.ts` exactly once, inside a comment.

  `seedDocAttrs`/`readDocAttrs` remain the answer for moving attrs across a
  storage boundary — a caller should not have to know the values are wrapped. The
  guard is for a host that reads the map directly and has to agree with the live
  sync about which envelopes are real. The type ships with it: a predicate that
  narrows to a name the caller cannot import vouches for a value it cannot
  annotate.

- 0332bcc: Per-editor state belongs to the editor, not to a configured extension.

  Six extensions kept per-editor state in a map keyed by their own options object.
  Options identify a _configured extension_, and one of those can serve several
  editors — configure once, mount twice is the ordinary split-view shape. So the
  second editor overwrote the first's entry, a seeding hook reset it on every
  construction, and teardown nulled it for everyone.

  `Collaboration` stored its Y binding that way, read by undo, redo and three
  keymap handlers: undo in one pane drove the other pane's history, building a
  second pane left the first with no binding at all, and closing either pane
  disarmed its sibling. The binding moves into `collaborationRegistry`, which was
  already keyed by the editor and already documented as such.

  `PdfExport`, `DocxExport`, `DocxImport` and `SemanticExport` each stored _the
  editor itself_ the same way — so `exportPdf` in one pane saved the other pane's
  document, and `importDocxFromFile` **wrote** into it. All four now read
  `this.editor()`, which resolves per editor, so the map, the `InstanceState`
  type, the seeding plugin and the registration hook all delete. `PdfExport` needs an
  editor with a layout pipeline, which is now a runtime check on what the export
  actually calls — so any `IEditor` qualifies, not only the concrete browser
  `Editor` the old view-only hook required.

  `Image` held the same map with nothing reading it — its `onViewReady` already
  returned the cleanup it needed. Removed.

  `CollabState` gains a required `binding`, which a host names as
  `CollabState["binding"]`. Teardown now deletes the editor's registry entry
  instead of mutating a shared one.

  Two behaviour changes worth knowing. These commands reach their editor through
  `this.editor()`, which throws when an `ExtensionManager` was built without one,
  where the old lookup returned `undefined` and the command returned `false` — no
  production path builds an editorless manager, so this is latent rather than
  something that happens today. And `exportPdf` now warns on the path it refuses,
  the way `exportDocx` and `exportSemantic` already did, instead of returning
  `false` silently.

- 297dba9: Agent-proposed formatting is held to the document's own rules.

  `resolveInlineMark` is the one place that decides what an agent's mark may be,
  and it now refuses review marks and strips `dataTracked` from the ones it
  allows. Proposed formatting said how text should read; it could also say who
  reviewed it and when, which let agent output sign a change as another author.

  Marks are also resolved against the textblock that will hold them. A bold run
  proposed for a code block — which allows no marks — used to survive until
  dispatch and then throw, taking the whole batch with it; the words land
  unstyled instead, which is what the proposal meant.

  Formatting comparison runs on one canonical description (`describeInlineMark`),
  so bookkeeping a document carries and a proposal does not can no longer read as
  a difference. Restating a block's existing formatting is not a suggestion.

  Tracked formatting is applied with explicit suggestion intent rather than by
  relying on the engine's ambient status. `mode: "tracked"` on an editor whose
  tracking is switched off — the default — wrote formatting permanently, with no
  review record to reject.

  Table row inserts derive width from the grid and the row's spans rather than
  counting physical cells, so a row anchored to a merged cell no longer drops the
  content past the first column. Deleting the last child of a list or table
  removes the container instead of leaving an empty one behind.

- 8098340: Three capabilities a consuming application could not build on its own.

  **Doc attrs across a storage boundary.** `seedDocAttrs` and `readDocAttrs` move a
  document's own attributes between a plain `attrs` object and a `Y.Doc`. The live
  binding already syncs them between peers through a map beside the content
  fragment, which is the whole answer for a host that persists the `Y.Doc` — but a
  host that persists a ProseMirror-JSON projection had no route in or out, because
  both conversions walk the fragment's children and `doc.attrs` has no
  representation in a `Y.XmlFragment` at all. A `.docx` imported with a header lost
  it the first time the document was opened, and the save after wrote the schema's
  nulls over the import.

  Seed before the room is live or after it has synced, never in between: the
  "leave what the room holds alone" check reads the local `Y.Doc`, which knows
  nothing of a server value still in flight, and Yjs settles two concurrent sets by
  client id rather than by which is newer. Seeding carries only attrs the reader's
  extensions declare — which means the editor supplying those names must carry the
  extensions that own them —
  skips null values — every document offers one for every declared key, and writing
  those syncs an absence over a real policy — and leaves keys the room already
  holds alone, since the room may have been restored from cache before the
  projection was consulted. `DOC_ATTRS_MAP_NAME` and `isDocAttrEnvelope` are both exported and both now have
  one owner: the map was named in three places, and the shape had a second, looser
  check that accepted envelopes the live sync refuses — so a value the editors
  ignored was being persisted as real state and resurrected on every load.

  **`getActiveFontSize()`.** The counterpart to `getActiveFontFamily`, resolving
  inline mark then block style the way the family resolves through mark, attr and
  page config. Styled from the textblock the cursor is in rather than its top-level
  ancestor, so a heading inside a table cell reports a heading's size — the
  ancestor is the table, which has no style of its own.

  Returns `null` when the selection spans more than one size. Answering from the
  first run would name a size the rest of the selection is not drawn at, and a
  reader confirming it resizes everything else — so the control goes blank, which
  is what Word and Google Docs do. The playground reads this instead of
  re-deriving the rule with a hardcoded default, and blanks its box accordingly. A size control previously had to read the `fontSize` mark itself and
  got `undefined` for every run without one — which is most runs, since a run with
  no mark still renders at the block style's size — so the control showed "unset"
  over text the document plainly draws at a size. Always returns a number, because
  a control needs a value to show.

  **`inlineRegistry` on `BaseEditor`.** Layout reaches an inline node's strategy
  through a registry the caller supplies, and the registry lived on `Editor` only —
  so a `ServerEditor` had nothing to pass. `measure()` never ran, the span carried
  no resolved face, and a PDF node handler that draws its own text was given no
  font to draw it in. An atom that sizes itself from a font was exactly the case
  that could not work headlessly. `InlineStrategy.render` still takes a canvas
  context and stays browser-only: the box is layout, the paint is a surface.

- Updated dependencies [aa8529f]
- Updated dependencies [297dba9]
- Updated dependencies [24eccf9]
- Updated dependencies [d4fc43d]
- Updated dependencies [80b90e0]
- Updated dependencies [0332bcc]
- Updated dependencies [654c043]
- Updated dependencies [24abe2c]
- Updated dependencies [297dba9]
- Updated dependencies [490abaf]
- Updated dependencies [8098340]
- Updated dependencies [bb357f6]
  - @scrivr/core@1.0.22

## 1.0.21

### Patch Changes

- b356735: Inline atoms carry the face they were measured in, and a shortfall names a face

  An inline atom — a page-number token, a date — is sized against a font, and the
  span recorded none. So a PDF handler painting one had to name a family: header
  and footer tokens were drawn in `10px sans-serif` while the canvas drew them in
  the surrounding run's resolved face at the run's size, and the box around them
  was reserved against a third. An object span now carries its face and
  resolution as a text span does, and the atom's context hands the handler a
  `PdfFontHandle` carrying it. This was the last path choosing a face by name.

  **Breaking: `FontShortfall.resolved` is a `FontKey`, not a family name.**
  An inventory holding one weight of a family answers a request for bold with its
  regular, and Scrivr does not synthesize the difference — a browser's synthetic
  bold widens each glyph's advance while a PDF's stroked equivalent does not, so
  faking it would put canvas and PDF back into disagreement about where every
  following character sits. Reporting the family alone could not distinguish "a
  different typeface" from "bold was lost"; `resolved.weight` and
  `resolved.style` now can. `shortfall.resolved` becomes `shortfall.resolved.family`.

  DOCX import diagnostics name the face rather than the family, so a substituted
  bold reads "Inter Bold" rather than "Inter".

- b356735: A header being edited is measured with the page's own resolver

  The live header and footer path re-lays its content out as you type, and it was
  handed no font resolver — so it measured against the family the document names
  rather than the face that draws it. The stored path, which runs the moment the
  caret leaves the band, does use the resolver. The two therefore disagreed about
  line breaks, and once missing weights began being synthesized they disagreed
  about weight too: a bold header went flat while you edited it and thickened
  when you clicked away.

  `Editor.fontResolver` exposes what the page was measured with, and the chrome
  paint context carries it so a contributor laying out its own content uses the
  same one.

- b356735: Font reporting names the typeface, and a resource is identified by its id

  `Editor.fontSubstitutions` reported the private family name the measurement
  backend installs owned bytes under, so a substitution notice read
  "Arial → ScrivrFace0" while the font control beside it read "Arial → Inter".
  A resolution now keeps the real family in `resolved.family` and carries the
  backend's name separately, where only the code building the measurement string
  reads it.

  `FontResource` is identified by its `id`, as its name always implied. The
  editor keyed its install caches on object identity instead, so a provider that
  built its answer fresh per call — which the interface permits — installed a new
  face on every layout and never used any of them.

  An answer that never had a resource is no longer downgraded to `generic`. A
  `systemCandidates` family renders correctly, and reporting it as degraded fired
  substitution notices for fonts that were drawn exactly as asked.

  Both PDF export paths now embed through one function, so a licence-denied or
  unparseable face is treated the same whether the caller used `exportToPdf` or
  `buildPdf`. `editor.commands.exportPdf()` forwards every export option, which
  `onFontShortfall` previously could not reach through.

  Empty paragraphs resolve their font like any other text, so a blank line is the
  same height as the text around it. Substitutions are read from the document
  rather than the resolver's cumulative table, so a family applied and undone
  stops being reported. `@scrivr/plugins` header and footer slots are measured
  with the editor's resolved faces and font modifiers.

- b356735: Fit a run to its measured width only when the same face measured it

  Character spacing was applied to every text span, including the path where no
  `FontProvider` is supplied. There the layout was measured in whatever the
  browser made of a family name and is painted in a standard face, so the width
  difference is a different typeface rather than two engines disagreeing —
  closing it letterspaced the text by up to 15% of the em. Only the path that
  reuses the screen's layout, where the same bytes measured and paint, may fit a
  run; and the adjustment is refused outright past a couple of percent, since a
  gap that wide means the premise is false.

  The export asked for every face the _session_ had resolved rather than the ones
  the document uses. A family applied and then removed was still fetched,
  embedded into the file, reported to `onFontShortfall`, and could force the whole
  document to be typeset again. Both the export and `Editor.fontSubstitutions`
  now read one walk of the laid-out spans.

  Two resource-less answers no longer count as agreement: neither side named a
  face, so the screen measured a host font and the file would paint a standard
  one. That case lays out again, as it did before.

  An inline image no longer interns a font resolution — it has fixed dimensions
  and is not set in a face, so resolving one reported a substitution for a
  typeface nothing was drawn in. Atoms sized from a font, such as page-number
  tokens, still carry theirs.

  Also: the font path refuses a partial layout, as the other path already did;
  `TextMeasureContext`, `TextMeasurerOptions`, `FontKey`, `FontSynthesis` and
  `FontResolutionId` are exported from the barrels that already expose types
  built on them; and the op-log gate records pushed text state, which is why the
  letterspacing above changed every baseline's rendering without moving a
  snapshot.

- bc7987e: The PDF exporter ships no node handlers of its own.

  `paragraph`, `heading`, `bulletList`, `orderedList`, `listItem`, `codeBlock`,
  `horizontalRule` and `image` were drawn by code inside `@scrivr/export-pdf`,
  so the package that knows nothing about a node decided what it looks like.
  Each now lives on the extension that defines it, and the exporter's defaults
  are gone — it owns traversal, placement, page order and asset embedding, and
  nothing else.

  This is what makes a kit honest. An editor built without `Image` no longer
  gets an image drawn by a default the exporter kept for itself; the node warns
  by name and is skipped, the same answer every other lane gives.

  `PdfNodeContext` and `PdfNodeHandler` now live in `@scrivr/core`, beside the
  `PdfMarkHandler` that was already there. An extension can type everything it
  contributes to a PDF without depending on the exporter, which is what the two
  structural `PdfContextLike` copies in core and plugins existed to work around —
  both are deleted, along with the runtime guards that re-checked their shape by
  hand. Each handler now asks for exactly what it dereferences: a table row takes
  `draw` and `blocks`, a header band takes `layout` and `blocks`, a token takes
  `draw` and `font`.

  **If you wrote your own PDF node handler**, note that it is now handed
  `PdfNodeContext` rather than `PdfContext`: `doc`, `page`, `fonts` and `images`
  are no longer on the type. Paint through `ctx.draw.*` and render children
  through `ctx.blocks()`. Raw pdf-lib access remains available to lifecycle hooks
  (`onBeforeExport` / `onAfterExport`), which still receive the full
  `PdfContext`, as do chrome handlers — the chrome lane has not moved yet.

  One caveat on that guarantee: the contribution registry itself is still
  untyped inside core and plugins, because `FormatHandlers` is empty there. The
  handler _bodies_ are checked where they are written; wiring one into the wrong
  lane is not caught until the conformance fixture in Phase 5.

  No handler changed what it draws, so the op-log baselines are untouched.

- 76de760: Importing a DOCX into a document with track changes on no longer rewrites it as one giant edit.

  A load is not an authored edit, but nothing said so. Track changes saw the
  whole outgoing document deleted and the whole incoming one inserted, marked
  both, and produced content a `doc` node cannot hold. `applyImportedDocument`
  now marks the transaction as a load, on both the generic `initialContent` key
  and Track Changes' own skip action.

  Track changes also reads that marker off a transaction a plugin appended in
  response to the load — pagination and collaboration bookkeeping both append
  one. It was looking for ProseMirror's original under `appendTransaction`;
  the key is `appendedTransaction`, so it had never found one, and four
  conditions that consult it had never fired.

- 3aa2340: **Breaking for what a DOCX import produces:** the formatting a document states
  in its styles is now imported, not just what its runs repeat.

  Word records most formatting once, in a style, and says nothing on the runs
  that use it. The importer read only `<w:rPr>`, so everything an author set
  through a style was lost. In the agreement this was built against, the
  document's own typeface — Aptos at 10.5pt — is declared solely in the `Normal`
  style and not one of its 596 runs repeats it.

  `ctx.styles` on the import context resolves a style through `docDefaults` and
  its whole `basedOn` ancestry; direct run properties layer over the result, so a
  run that states something still wins. It fills the slot the context's own
  documentation had reserved for it.

  `ctx.styles.raw(styleId)` hands back the style element for properties no
  generic reader can interpret — a table style's `<w:tblStylePr w:type="band1Horz">`
  means nothing without knowing which rows band — so the extension that owns the
  node reads them itself, the same division `walkBlocks` already uses for content.

  Also: a page-number field now carries the run's marks. It was created without
  them, so it stood in the editor's default face beside footer text that did not.

- e2caf29: Every block in a PDF is drawn by the extension that defines it.

  Five paths reached paint without asking who owned the node: the body loop,
  header and footer bands, table cell children, inline atoms, and anchored
  objects. Each did its own thing — chrome and table cells drew text directly, so
  any block type that is not text rendered on the canvas and vanished from the
  file (a horizontal rule in a header, for one); inline spans branched on the name
  `"image"` to redraw what the image handler already knew how to draw; and every
  anchored object was assumed to be an image, so anything else anchored painted a
  grey placeholder rather than whatever its own handler draws.

  They now share one dispatch, `ctx.blocks(blocks)`. The pipeline still owns
  traversal, placement and ordering; the extension owns what its node looks like.
  A node type with no PDF handler is also reported the same way wherever it
  appears — an inline atom used to be dropped in silence while the same node
  warned as a block.

  `PdfContext` gains a required `blocks` member. By the versioning policy in
  docs/export-extensibility.md a mandatory field is a breaking change to the
  handler API; it ships as a patch while these packages are in beta. Anyone who
  declares their own structural `PdfContext` shape has to add it.

  No handler moved, so the op-log is unchanged — which is the point: this is
  routing, and the baselines prove it changed nothing that was already working.

- ddedb24: A PDF handler draws in layout pixels, without pdf-lib.

  `ctx.draw` gains `text`, `line` and `rect` beside `lines`. A rect can carry a
  `border`, so a handler no longer reaches for pdf-lib to outline one; a rect
  asking for neither a fill nor a border draws nothing, where pdf-lib would have
  filled it black. Every coordinate is
  layout pixels from the page's top-left and every colour is `Rgb`; the surface
  converts to points and flips the axis, so a handler does neither. Out-of-range
  channels and opacities are clamped rather than failing the export, and text is
  reduced to what the resolved font can encode — a handler cannot do that itself,
  since a font handle names a family rather than what the format made of it.

  The built-in handlers, the table row renderer, the anchored-object painter and
  the header/footer tokens all draw through it now; none of them reference pdf-lib or carry their own copy of
  the conversion. Drawn output is unchanged, except that two greys are now
  exactly `#9ca3af` instead of hand-transcribed approximations of it.

  **Breaking for a handler that draws.** `ctx.draw.image(image, rect)` becomes
  `ctx.draw.image({ x, y, width, height, image: { src } })`, taking a `src` the
  document embedded rather than a pdf-lib object. `ctx.draw.imagePlaceholder(box,
theme)` loses its second argument — the placeholder is painted from the
  export's own palette now, so an anchored image and a block image on a page no
  longer disagree about grey.

  The spans, list markers and link annotations inside `draw.lines` still convert
  inline; they hold resolved pdf-lib fonts and colours that the surface's
  vocabulary deliberately cannot express.

- ddedb24: Apply drawing-surface opacity to both fill and stroke for rectangles and
  missing-image placeholders. An operation with zero opacity no longer leaves
  a visible border when it draws a rectangle or an image cannot be resolved.
- b356735: Canvas synthesis reaches the text that is actually painted

  The stand-in for a missing weight or slant was wired into `drawBlock`, which
  `renderPage` only reaches when no block strategy is registered. Every text
  block type registers one — paragraphs, headings, list items and code blocks all
  paint through `TextBlockStrategy`, which drew with a plain `fillText`. So bold
  text with no owned bold face changed nothing on screen while the exported PDF
  was genuinely bold: the screen-versus-file disagreement the feature exists to
  remove, pointing the other way. Table cells did synthesize, so one page could
  show a thickened cell above an unthickened paragraph.

  Header and footer chrome had the same split in a second place: the PDF lane
  read the resolution table and the canvas lane was never given it.
  `PageChromePaintContext` carries it now.

  `Editor.fontFamilies` decides `portable` under the conditions an export
  actually imposes. It asked only for portability, so a face whose licence
  forbids embedding was offered as though it would survive, and the exporter then
  resolved past it. A family is also portable if any of its faces is, rather than
  whichever the provider happened to list first.

  The playground's font control describes each combination rather than testing
  bold and italic separately — a family holding a bold and an italic but no bold
  italic was being called complete. Synthetic strokes use a round join in both
  lanes, so a sharp apex cannot spike at heading sizes.

- Updated dependencies [b356735]
- Updated dependencies [434a6b3]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [b356735]
- Updated dependencies [ca32553]
- Updated dependencies [d04f392]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [7e40b87]
- Updated dependencies [b15c7ea]
- Updated dependencies [bc7987e]
- Updated dependencies [b356735]
- Updated dependencies [3aa2340]
- Updated dependencies [e2caf29]
- Updated dependencies [ddedb24]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [ace9a88]
- Updated dependencies [ddedb24]
- Updated dependencies [94eef45]
- Updated dependencies [ff3ce5c]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [b356735]
- Updated dependencies [a6e9938]
- Updated dependencies [f2d7bbe]
  - @scrivr/core@1.0.21

## 1.0.20

### Patch Changes

- Updated dependencies [58c97b9]
- Updated dependencies [5d962d5]
- Updated dependencies [6ae5713]
- Updated dependencies [0136058]
- Updated dependencies [5d962d5]
- Updated dependencies [32ad7e7]
  - @scrivr/core@1.0.20

## 1.0.19

### Patch Changes

- 15dbf0c: **`@scrivr/core/pm` — one ProseMirror instance for the whole stack**

  `@scrivr/core` now publishes a `./pm` subpath that re-exports the ProseMirror surface Scrivr is
  built on: `prosemirror-model`, `-state`, `-transform`, `-commands`, `-keymap`, `-history`,
  `-inputrules`, `-schema-list`, `-markdown`.

  Extensions and downstream packages import from `@scrivr/core/pm` instead of the `prosemirror-*`
  packages directly, so they run against the same instance as the engine — the `instanceof` checks
  on `Node`, `Slice`, `Selection` and `Plugin` that the engine relies on can no longer be broken by
  a duplicate copy of `prosemirror-model` in the dependency tree. `prosemirror-view` is
  deliberately absent: there is no `EditorView` in Scrivr, so view-only hooks never run.

  - **`@scrivr/core`** — new `./pm` entry point (ESM + CJS + types). No change to the main barrel.
  - **`@scrivr/ai`, `@scrivr/docx`, `@scrivr/export-pdf`, `@scrivr/export-semantic`,
    `@scrivr/plugins`** — source imports moved to `@scrivr/core/pm`; direct `prosemirror-*`
    dependencies and peer ranges dropped. `@scrivr/ai` no longer declares any peer dependencies;
    `@scrivr/plugins` keeps `prosemirror-model`/`-state` peers only because `y-prosemirror` requires
    them, not for its own code.
  - **`@scrivr/export-markdown`** — dropped an unused `prosemirror-markdown` dependency.
  - **`@scrivr/export`, `@scrivr/react`** — version alignment only.

- fc33e99: **Hyperlinks survive DOCX export**

  A document exported to Word lost every hyperlink. The text came through, the
  link did not, and the export logged an `unsupported-mark` warning that no UI
  surfaces — so the first sign of it was a Word file where nothing was clickable.

  - **`@scrivr/core`** — new `DocxRunWrapper` contribution kind, and
    `DocxHandlers.markWrappers`. `DocxMarkHandler` contributes run _properties_,
    which is all bold or colour need; OOXML expresses a hyperlink as a
    `<w:hyperlink>` element wrapping the runs and carrying a relationship id, so
    no run property can produce one. That is why `Link` had no export handler at
    all rather than a broken one.
  - **`@scrivr/core`** — `Link` now contributes both halves: the wrapper that
    registers the relationship through the existing `ctx.rels.addHyperlink()`,
    and Word's built-in Hyperlink character style so the link looks like one. A
    link with no usable href stays styled text rather than emitting a `r:id` for
    a relationship that was never registered, which produces a file Word refuses
    to open.
  - **`@scrivr/docx`** — the walker applies wrapping marks around the run it just
    built, in the order the marks appear on the text, so two wrapping marks nest
    predictably.

- 87198ec: **Sourced Blocks**

  A new end-to-end system for embedding, tracking, and updating content blocks (such as clauses or definitions) that originate from an external library or provider.

  - **`SourcedBlock` Extension (`@scrivr/core`)** — A generic node wrapper that retains source metadata (`instanceId`, `kind`, `resourceId`, `versionId`, and `baseHash`). It leverages a new `insertSourcedBlock` command to seamlessly request and insert content from registered `SourceProvider` implementations.
  - **Divergence Detection (`@scrivr/core`)** — A built-in plugin hashes block content and compares it against the `baseHash` to detect if the local content has drifted from the source. Diverged blocks are visually indicated using a new `divergedGutter` theme property.
  - **Node Actions (`@scrivr/core`)** — Includes built-in Node Actions for Sourced Blocks, providing "Update to Latest", "Discard Local Edits" and "Detach from Library" capabilities based on user permissions.
  - **`layout` node spec declaration (`@scrivr/core`)** — Nodes now declare how they participate in layout, independent of what they mean in the document tree: `{ kind: "block" }` (the default — the node occupies its own box) or `{ kind: "transparent" }` (the node stays in the tree but contributes no box; its children lay out into the enclosing flow). Previously layout participation was inferred from the node's name — lists and tables expanded, everything else was assumed to be a text block — so a structural node like `sourcedBlock` laid out as a single empty line and never painted its content. The painter for a `block` node still comes from `addLayoutHandlers()`; folding the strategy into this declaration, and turning the text-block fallback into an error for undeclared nodes, is the next step.
  - **`addPasteTransforms()` (`@scrivr/core`)** — New extension seam for rewriting pasted content before it enters the document, applied by `PasteTransformer` to every clipboard flavour. This is the engine's equivalent of ProseMirror's `transformPasted` view prop, which never fires because Scrivr has no `EditorView`. Sourced blocks use it to re-mint `instanceId` so a pasted block is a second instance rather than a duplicate identity.
  - **DOCX Interoperability (`@scrivr/docx`)** — Sourced Blocks seamlessly round-trip through MS Word using `<w:sdt>` (Structured Document Tag) content controls. Source metadata is encoded in the `w:tag` attribute, meaning blocks retain their provenance even after being edited in Word. Provenance that would exceed the 255-character OOXML limit for `w:tag` is dropped with an export diagnostic rather than producing a file Word rejects.
  - **Semantic Mapping (`@scrivr/core`)** — Ensures Sourced Blocks preserve their boundaries and metadata when processed for semantic analysis.

- 1b42472: **Paste improvements**

  `@scrivr/core`

  - **Slice-accurate paste.** Copying now records the slice's open depths on the clipboard HTML (`data-pm-slice`, ProseMirror's own convention), and pasting rebuilds that slice exactly. Copy/paste inside the editor round-trips, including whitespace, which is document content in an internal slice but collapsible markup in foreign HTML.
  - **Inline HTML no longer splits the paragraph.** `fromHtml` previously forced `openStart: 0`, so pasting an inline fragment mid-sentence broke the paragraph into three. Openness is now derived from the pasted content: a default-attr paragraph merges into the cursor's block (matching Word/Docs), while anything carrying its own identity — a heading, a list, an aligned paragraph — stays a separate block and keeps its attrs.
  - **Paste without formatting (`Mod-Shift-v`).** Inserts the clipboard's text form only, skipping both HTML and markdown inference.
  - **Multi-line plain text becomes paragraphs** instead of one paragraph holding newline characters the canvas cannot render.
  - **Image paste.** A screenshot or image file on the clipboard is inserted as an image node, sized to its natural dimensions and scaled to fit the page. The default embeds an inline `data:` URL; the new `uploadPastedImage` editor option takes the bytes and returns a URL instead. Ignored when the clipboard also carries HTML, so a web-page image copy is not inserted twice.
  - **Word/Outlook lists.** Word emits lists as `mso-list`-tagged paragraphs whose bullet is literal text; these are now rebuilt into real `bulletList`/`orderedList` nodes, nesting included, with the marker glyphs dropped.
  - **Image placement survives an HTML round-trip.** `wrapMode`, `xAlign`, `x`, `yOffset`, `zIndex`, `margin`, and `verticalAlign` now serialize to and parse from `data-*` attributes; copying a floating image previously pasted it back as inline. One declaration drives both directions.
  - **`safeImageUrl`** — image `src` now accepts inline base64 `data:` URLs for raster types (png, jpeg, gif, webp, bmp, avif). `image/svg+xml` stays rejected, since SVG can carry script. Link `href` keeps the stricter `safeUrl` gate. This is what lets a pasted screenshot, and an image imported from a `.docx`, survive ingestion.
  - New public exports: `serializeSelectionToHtml`, `serializeSelectionToText`, `SLICE_DATA_ATTR`, `safeImageUrl`, `PasteOptions`, `PasteTransformerOptions`.

  `@scrivr/docx`

  - Adds a chain round-trip test covering images in all five wrap modes across export → import → clipboard copy → paste.

  Other packages are version-only (lockstep).

- e2431a2: **Section substrate**

  `@scrivr/core` gains the boundary-derived section model that per-section
  columns, page chrome, and page geometry will build on
  (`docs/sections-roadmap.md` step 1).

  - **`sectionBreak`** — a block atom carrying the settings of the section it
    terminates, mirroring DOCX's paragraph-level `sectPr` ownership. The body
    tree stays flat.
  - **`doc.attrs.finalSection`** — settings for the trailing section, which has
    no terminating break.
  - **`deriveSections(doc)`** — projects the boundaries into `{ id, from, to,
breakPos, settings }` ranges. Pure, mints no ids, and never persists
    positions, so it is safe on the read path.
  - **Commands** — `insertSectionBreak`, `setSectionSettings`,
    `removeSectionBreak`. Inserting copies the current section's settings to both
    halves; removing merges forward, which is Word's behavior and also what a raw
    deletion of the node produces.
  - **Layout** — a `continuous` break has no flow effect, `nextPage` starts the
    next page, and `evenPage`/`oddPage` skip a page when the next one has the
    wrong parity. Documents with no section break are unchanged.

  Also in `@scrivr/core`: pasted content now goes through `recloneDocumentIds`,
  so a clipboard paste no longer duplicates the source nodes' persistent
  structural ids into the destination document.

  All other `@scrivr/*` packages bump for lockstep version alignment only — no
  code changes in them.

- 4c0b3f4: **Sourced blocks: the host's half**

  Sourced blocks shipped with the document half reachable and the host half not.
  A host could register providers and insert blocks, but the reconciler the
  design hands it — read the provenance out of a document, compare a hash, see
  which instances have drifted — was never exported, and the provider callback
  for drift never fired.

  - **`@scrivr/core`** — `collectSourcedBlocks`, `computeBlockHash`,
    `sourcedBlockDivergenceKey` and `NORMALIZER_VERSION` are now exported, along
    with the provider contract a host implements against: `SourceProvider`,
    `SourceContent`, `SourceSearchResult`, `SourceCapability`,
    `SourcedBlockEvent`, `SourcedBlockChangedEvent`, `SourcedBlockOptions`,
    `SourcedBlockRecord`, `SourcedBlockDivergenceState`. Reconciliation stays the
    host's to trigger (there is no safe trigger under collaborative editing);
    core supplies the pure parts.
  - **`@scrivr/core`** — `SourceProvider.onInstanceChanged` now fires. It reports
    both facts and says which is which: `modified` is the document's, computed by
    hashing content against the base it was inserted with; `outdated` is the
    library's, and the editor only relays what the host told it. Nothing fires
    for the state a document already had when it opened.
  - **`@scrivr/core`** — new `setSourcedBlocksOutdated({ instanceIds, outdated })`
    command and an `outdated` attr on the node. A library check answers for many
    instances at once, so the command takes a list and writes one transaction:
    one undo step, one repaint. Storing it as an attr rather than plugin state
    means one peer can run the check and every collaborator sees the result, and
    it survives a reload.

- c8952d7: Extension bundles now compose instead of forwarding by hand, and keybinding
  precedence is explicit.

  `@scrivr/core`

  - **`addExtensions()`** — an extension may declare the sub-extensions it is
    composed of. `ExtensionManager` flattens them into its own list before any
    resolution phase, so every hook a member declares is collected exactly as if
    the consumer had listed it directly. `StarterKit` uses this and drops from 944
    lines to ~180: it previously re-implemented the manager's merge for **24 of
    27** contribution hooks, which meant each new seam had to be re-plumbed
    through the kit or it silently vanished for everyone using the default. Four
    hooks were already being dropped that way (`addCloneHandlers`, `addDocAttrs`,
    `addPageChrome`, `addSurfaceOwner`).
  - **`keymapPriority` + the `KeymapPriority` ladder** (`table` 400 → `codeBlock`
    300 → `list` 200 → `default` 100). Colliding keybindings now **chain** instead
    of last-wins: a command returning `false` means "not applicable here" and
    delegates to the next binding for that key. Priority decides who gets first
    refusal, which is how `Tab` can be cell navigation, code indentation, or list
    indentation depending on context. Previously bundles hand-chained this
    themselves and two independent extensions binding one key silently lost one of
    them.
  - Keymap precedence is deliberately **not** the extension list's order. That
    order already decides the schema's default block type — ProseMirror fills
    `block+` with the first registered block node — and one list cannot encode two
    orderings. `StarterKit`'s list now carries a single constraint (Paragraph
    first) and is otherwise free to reorder.
  - `findExtension()` returns the **last** match rather than the first, so
    `[StarterKit, Heading.configure({ levels: [1] })]` resolves to the caller's
    Heading rather than the kit's copy — consistent with how every other
    contribution resolves.
  - `Extension.configure()` accepts an optional argument, and `Extension.children()`
    / `flattenExtensions()` are exported for bundle authors.

  Behaviour change worth noting: an extension that previously _replaced_ a
  built-in keybinding by being registered later now chains behind it, and will not
  run if the built-in handles the key. Raise its `keymapPriority` to restore
  first refusal.

  The other packages carry a version-only bump (lockstep group).

- Updated dependencies [15dbf0c]
- Updated dependencies [fc33e99]
- Updated dependencies [87198ec]
- Updated dependencies [81f1b00]
- Updated dependencies [1b42472]
- Updated dependencies [e2431a2]
- Updated dependencies [4c0b3f4]
- Updated dependencies [c8952d7]
  - @scrivr/core@1.0.19

## 1.0.18

### Patch Changes

- 287c6c0: **BREAKING (`@scrivr/plugins`):** the AI toolkit and AI-suggestion overlay have
  moved out of `@scrivr/plugins` into a new package, **`@scrivr/ai`**. There are no
  compatibility re-exports (pre-1.x hard move).

  `@scrivr/ai` (new)

  - Home of the AI layer: `AiToolkit` / `AiToolkitAPI` / `getAiToolkit`,
    `GhostText`, `AiCaret`, and the AI-suggestion overlay (`AiSuggestion`,
    `computeAiSuggestion`, `showAiSuggestion` / `applyAiSuggestion` /
    `rejectAiSuggestion`, `subscribeToAiSuggestions`, `createSuggestionPopover`,
    the op render helpers, and their types).
  - Depends on `@scrivr/core` and `@scrivr/plugins`; it consumes the tracked-merge
    engine from `@scrivr/plugins`' public API.

  Migration: `import { AiToolkit, getAiToolkit, AiSuggestion, … } from "@scrivr/ai"`
  instead of `"@scrivr/plugins"`.

  `@scrivr/plugins`

  - No longer re-exports `ai-toolkit` / `ai-suggestion`.
  - The tracked-merge engine stays here and is the seam `@scrivr/ai` builds on.
    Widened the public surface with the primitives that layer needs:
    `pairReplacements` / `PairedDiffOp` and the tracked-attrs builders
    (`addTrackIdIfDoesntExist`, `createNewPendingAttrs`, `createNewInsertAttrs`,
    `createNewDeleteAttrs`).
  - Cycle fix: `applyDiffAsSuggestion` and `CitationHighlight` now import
    `findNodeById` from `@scrivr/core` (its canonical home) instead of through the
    moved `ai-toolkit`.

  `@scrivr/react`

  - The AI hooks/components (`useAiSuggestionPopover`, `useAiSuggestionCards`,
    `AiSuggestionCards`) import from `@scrivr/ai`. `@scrivr/ai` is a new optional
    peer dependency, mirroring `@scrivr/plugins`.

  Behaviour is unchanged — this is a mechanical package extraction.

- ff38bc1: **`@scrivr/core`:** namespace the `CellSelection` JSON id to `"scrivr:cell"`.

  Consumers of the same prosemirror-state instance share its selection JSON id
  registry, and `CellSelection` claimed the bare `"cell"` — the same id
  prosemirror-tables (which Tiptap ships) uses. An app running Tiptap alongside
  Scrivr threw `Duplicate use of selection JSON ID cell` at import time, whichever
  loaded second.

  `CellSelection` now registers under `"scrivr:cell"`, which cannot collide with
  theirs, and its `toJSON` emits the same namespaced id from a shared constant so
  the two can't drift. Duplicate Scrivr registrations still fail fast because two
  different `CellSelection` classes sharing one JSON id are not runtime-compatible.

  **Behavior change:** a persisted selection serialized before this release
  carries `"type": "cell"` and is no longer supported. Passing it to
  `Selection.fromJSON` throws because Scrivr no longer registers that id. The
  document itself is unaffected, and applications normally persist document JSON
  rather than transient editor selections.

  The other packages carry a version-only bump (lockstep group).

- da917c2: **`@scrivr/core`:** document clone mode.

  Create an editor with `clone` to deep-copy its initial document into a fresh id
  space: every node AND mark that carries a `nodeId` is re-minted, and the old→new
  mapping is exposed via `editor.cloneIdMap` so references held outside the doc
  (comment stores, citation indexes, semantic chunk tables) can be remapped onto
  the clone. The source content is never mutated.

  ```ts
  const editor = new ServerEditor({ content, clone: true });
  editor.cloneIdMap; // ReadonlyMap<oldId, newId> | null
  ```

  Available on both `ServerEditor` (headless) and the browser `Editor` — the logic
  lives in the shared `BaseEditor`. The underlying primitive,
  `recloneDocumentIds(doc, opts?) → { doc, idMap }`, is exported for callers that
  want to re-key a document without an editor.

  - **Schema-driven, custom nodes/marks included.** Any node (block or inline) or
    mark whose spec declares a `nodeId` attr is re-keyed — no per-type wiring.
  - **Typed lookup.** `cloneIdMap.getByType(oldId, typeName, kind?)` resolves the
    exact node, mark, or extension-owned id space when different types reuse the
    same source string; ordinary `get(oldId)` remains available for globally
    unique ids.
  - **Caller control.** `RecloneOptions` lets you restrict which types re-key
    (`shouldReclone`, so the map holds exactly what you chose) and set the new id
    values (`generate`). Pass them via `clone: { … }`.
  - **Tracked changes.** Change ids and their `referenceId`, `moveNodeId`, and
    `groupId` links are re-keyed together when the TrackChanges extension is in
    use, so a source and its clone can safely coexist.
  - **Extension hook.** Extensions can implement `addCloneHandlers()` to re-key
    their own id spaces or rewrite `nodeId` references during a clone, using the
    accumulated old→new map. Runs after the core re-key.

  Clone is a pure re-key: only non-null ids change; nulls are left as-is. Other
  custom id spaces pass through unless their owning extension contributes a clone
  handler. Clone is an explicit write, so it mints ids —
  distinct from the load-time read path, which never fabricates them.

  The other packages carry a version-only bump (lockstep group).

- 90e96e9: Substrate for node-level incremental re-embedding (freshness engine).

  `@scrivr/export-semantic` — new change-detection helpers so a consumer can
  re-embed only what changed between document versions instead of the whole doc:

  - `unitEmbeddingInput(unit)` — the canonical string to embed (`breadcrumb + text`),
    one source of truth for both embedding and hashing.
  - `unitContentHash(unit)` — deterministic hash of that input. Identical hash ⇒
    the vector is unchanged ⇒ skip re-embed. Formatting-only edits (bold, color,
    alignment) don't change it; a text or breadcrumb change does.
  - `diffSemanticUnits(prev, next)` — matches units by stable anchor id and returns
    `{ added, removed, changed, unchanged }`. Editing one paragraph marks exactly
    one unit changed.
  - `unitRichHash(unit)` — a formatting-aware companion hash (`type` + `breadcrumb` +
    `text` + `spans` + `attrs`). Unlike `unitContentHash` it DOES change on a
    formatting-only edit (bold, color, alignment), so it's the detector for the
    upcoming rich AI-edit loop, not embedding freshness.

  `@scrivr/core` — collab-safe stable ids. `UniqueId` now stamps a `nodeId` only on
  LOCAL edits; a remote Yjs apply (tagged `COLLAB_SYNC_META` by the collaboration
  binding) is skipped, so a block's id is assigned once by its author and synced
  rather than re-stamped with a divergent uuid on every receiving client. Also
  exports `fnv1aHex` + `stableStringify`, the shared hash + canonical serializer used
  by the document fingerprint and the per-unit hashes (no parallel copies).

  `@scrivr/plugins` — the Yjs binding marks remote applies with `COLLAB_SYNC_META`.

- de5fff9: Leaf-based rich semantic editing — an AI agent can now read a document with its
  formatting and write inline edits back that land as tracked-change suggestions,
  without churning the parts it didn't touch. The editable surface is the **leaf
  textblock addressed by its stable `nodeId`**; structure (lists, tables) stays
  read-only context. Replaces the earlier flattened-string merge that turned a
  verbatim echo of a list into hundreds of spurious changes.

  `@scrivr/ai`

  - `getRichBlocks(editor)` — the read half: semantic units where container units
    (lists, tables) expose their editable leaves as nested `parts`, each a
    paragraph/heading/codeBlock addressed by `nodeId`. The agent sees the grouping;
    every leaf is individually editable.
  - `applyRichEdit(editor, edit, { asSuggestion })` — the write half: resolves the
    target leaf by `nodeId`, auto-diffs against a per-leaf rich hash as a stale
    guard, and applies via the track-changes engine. When a whole **container**
    unit (list/table) is passed, its editable `parts` are diffed leaf-by-leaf and
    only the changed leaves are applied — the container is never sent to the
    leaf-only merge. Targets that no longer exist are reported via `notFound`; a
    rich edit resolving to a non-textblock is rejected, never flat-edited.
  - **zod schemas are first-class public API.** `RichSemanticEditSchema` plus the
    reused primitives (`InlineSpanSchema`, `InlineMarkSchema`) let any consumer
    `safeParse` untrusted agent output into validated, typed edits before it can
    touch the document. The structural-edit union is specced for later phases.

  `@scrivr/export-semantic`

  - Container units now carry `parts: SemanticPart[]` — the editable leaves inside
    a list or table, each with `nodeId` / `type` / `breadcrumb` / `text` / `spans`
    / `attrs`. A unit has EITHER `spans` (it is a leaf) OR `parts` (it is a
    container). The flat `text` projection for embedding is unchanged; `parts` is
    the universal edit surface. Table `cells` geometry stays read-only.
  - New `semanticPartRichHash(part)` — the formatting-aware hash for a single
    editable leaf, the freshness base for per-leaf auto-diff. `unitRichHash` now
    folds in a container's `parts`, so a formatting-only edit to a nested leaf is
    observable at the container level (previously invisible).

  `@scrivr/plugins`

  - Track-changes: `applyRichDiffAsSuggestion` now operates on a **single leaf
    textblock** — one text derivation over the leaf's real doc positions (no
    recursion into containers, no synthetic newline separators, no cross-package
    lockstep). Guards against non-textblock targets. Exported from the package's
    public API for `@scrivr/ai` to build on. `applyDiffAsSuggestion` imports
    `findNodeById` from `@scrivr/core` (canonical home).
  - An **attrs-only** rich edit no longer clears the author's pending inline text
    suggestion — only an edit carrying `spans` supersedes prior inline intent — so
    changing a block attr (e.g. alignment) preserves an in-flight text suggestion.

  `@scrivr/core`

  - `spansToFragment(spans, schema, opts)` reconstructs a ProseMirror inline
    fragment from agent-emitted `InlineSpan[]`, with `sameMark` / `resolveInlineMark`
    — the primitive that turns validated agent spans into real inline content.
  - `exports/semantic` gains the `SemanticPart` type and the `parts?` field on
    `SemanticUnit`.

  The other packages carry a version-only bump (lockstep group).

- d677454: `@scrivr/plugins`

  - Track-changes engine: `mergeTrackedMarks` now fuses adjacent **formatting**
    marks (bold/highlight/color/…), not only tracked insert/delete text. A run of
    the same mark with the same author, operation and status collapses to one
    tracking id — the grouping typed text already got, now for formatting. Marks
    with different own attrs (e.g. two colors) never merge. `trackTransaction`
    invokes the merge after `AddMarkStep`/`RemoveMarkStep` at both boundaries.

    Fixes a live-editing bug: bolding two adjacent words (or applying a mark in
    several steps over a run) previously produced one tracked change per segment
    instead of a single reviewable change.

- Updated dependencies [287c6c0]
- Updated dependencies [ff38bc1]
- Updated dependencies [da917c2]
- Updated dependencies [90e96e9]
- Updated dependencies [de5fff9]
- Updated dependencies [d677454]
  - @scrivr/core@1.0.18

## 1.0.17

### Patch Changes

- aea772a: `@scrivr/export-semantic` — new `semantic` export lane that emits AI-ready
  `SemanticUnit[]` for RAG pipelines. `toSemanticUnits(editor)` walks the document
  tree headless (ServerEditor, from `contentJSON`) and produces ordered units
  carrying structure, stable identity (`nodeId`, with a deterministic positional
  fallback), and heading breadcrumb. Ships a `SemanticExport` extension — add it to
  the editor and call `editor.commands.exportSemantic()` (downloads a `.json`, or
  pass `{ onExport: units => … }` to receive the data headlessly), mirroring
  `DocxExport` / `PdfExport`.

  `@scrivr/core` — `IBaseEditor` now declares `getMarkdownSerializer()` (both
  `Editor` and `ServerEditor` already implement it) so headless export lanes can
  serialize arbitrary node groups.

  Lossless formatting on `SemanticUnit` (markdown can't express alignment/color/font):

  - `attrs` — the block's non-default styling (`align`, `indent`, `fontFamily`, list
    start, …), with identity/level bookkeeping stripped.
  - `spans` — inline formatting runs (`InlineSpan`), each carrying its marks + attrs
    (bold, italic, color, highlight, fontSize, link, …). Reconstructs `text` exactly.
  - Both also on `TableCell`; both emitted only when non-empty. Tracked-change marks
    are review metadata (surfaced in `changes`) and are excluded from `spans`; the
    TrackChanges extension registers a `trackedInsert` seam handler so it is kept in
    text but not treated as formatting.
  - `view: "proposed"` states the text contract explicitly (pending inserts included,
    pending deletes excluded into `changes`). `markdown` is a lossy convenience
    projection and is omitted when a unit has `changes`, so its redline rendering
    never contradicts the proposed `text`. Grouping's "short lede" test uses
    mark-aware length; `spans` are emitted only when they reconstruct the final text.

  `@scrivr/core` — adds the canonical `semantic` handler types (`SemanticUnit`,
  `TableCells`, `SemanticNodeHandler`, `SemanticMarkHandler`, `UnitCtx`) and, via
  the per-extension `addExports().semantic` seam, node handlers for paragraph,
  heading, list, table (structured cells with gridSpan/vMerge), codeBlock,
  horizontalRule, pageBreak, and image. Unregistered nodes degrade to a visible
  `type:"unknown"` unit rather than being dropped.

  `@scrivr/plugins` — TrackChanges contributes a `semantic` mark handler so
  suggested-deletion text is excluded from unit text (not embedded) while inserted
  text is kept.

  Deterministic block identity (fixes non-deterministic chunk ids):

  - `UniqueId` now ships in `@scrivr/core` and is bundled in **StarterKit** (opt
    out with `StarterKit.configure({ uniqueId: false })`), so stable, persisted
    block `nodeId`s are the default with or without the AI toolkit. It also now
    preserves pending `storedMarks` when it stamps, so mark inheritance across an
    Enter split is unaffected. `@scrivr/plugins` re-exports `UniqueId` /
    `findNodeById` from core for back-compat.
  - `ServerEditor` no longer fabricates block ids on load. A headless read/emit
    surface must be deterministic: it preserves persisted `nodeId`s and never
    stamps random ones, so loading the same `contentJSON` twice yields the same
    ids (previously every load churned ids, breaking chunk identity and causing
    duplicate chunk sets). The interactive `Editor` still assigns ids on load, and
    `normalizeDocument({ assignIds })` remains available for explicit assign passes.

- Updated dependencies [aea772a]
  - @scrivr/core@1.0.17

## 1.0.16

### Patch Changes

- 2e01d56: `@scrivr/plugins` — page headers and footers now export to DOCX, including images.

  Headers and footers set in the editor now appear in the exported Word document as
  real `<w:hdr>` / `<w:ftr>` parts referenced from the section. Different-first-page
  is supported (`<w:titlePg/>` + a first-page part), page-number / total-pages /
  date tokens export as live Word field codes (`PAGE`, `NUMPAGES`, `DATE`), and
  images placed in a header or footer export with their bytes and a part-scoped
  relationship (`word/_rels/header1.xml.rels`).

  `@scrivr/core` — paragraph and heading exports now emit `<w:jc>` for the `align`
  attribute, so centered / right-aligned / justified text keeps its alignment in
  Word (previously dropped to left). `prepareDocxImages(ctx, doc)` is exported so
  contributions that render their own sub-documents can pull images through the
  same fetch/media path as the body.

  `@scrivr/core` / `@scrivr/docx` — the DOCX export context gained reusable
  capabilities the HeaderFooter contribution is the first to use: `ctx.walkContent`
  (render a sub-document through the same node/mark handlers as the body) and
  `ctx.parts.add({ kind, build })` (register an extra OOXML part; relationships
  allocated inside `build` are scoped to that part's own `.rels`). Footnotes,
  comments, and text boxes can reuse the same seam.

- 11dfd4d: `@scrivr/plugins` — page headers and footers now import from DOCX, completing the round-trip.

  A `.docx` with headers/footers (exported by Scrivr, or any document using the
  `<w:fldSimple>` field form) now reconstructs its chrome on import: header/footer
  text, page-number / total-pages / date tokens, images, first-page, and odd/even
  slots all land back on the document's `headerFooter` policy. Activation follows
  Word — first-page chrome is gated on `<w:titlePg>` and even-page chrome on
  `<w:evenAndOddHeaders>`, not on the mere presence of a reference.

  Odd/even headers and footers are now a first-class rendered feature:
  `differentOddEven` + `evenPageHeader` / `evenPageFooter` render distinct even-page
  chrome (previously reserved), so imported even-page content is displayed, not just
  stored.

  `@scrivr/core` / `@scrivr/docx` — the DOCX import context gained the inverse of
  the export-side part seam: `ctx.section` exposes the `<w:sectPr>` header/footer
  references (previously dropped), and `ctx.walkPart(relId)` reads a header/footer
  part and walks its content back through the same node/mark handlers as the body,
  with relationships resolved against the part's own `word/_rels/{part}.rels`. A new
  `field` inline kind carries `<w:fldSimple>` fields through Stage 1 so extensions
  can map them back to nodes. The older `<w:fldChar>` run-sequence field form is not
  yet parsed.

- 8bf11bb: `@scrivr/core` — DOCX export: tables now fill the page width.

  A table exported to DOCX previously used its raw grid pixel widths, so Word
  rendered it much smaller than the page even though the canvas fits the table to
  the content area. Tables now export at 100% of the text area (`<w:tblW>` percent
  width, with the grid preserved as column proportions), matching what you see in
  the editor.

- 56aae1c: `@scrivr/core` — Table cell selection, built on a real `CellSelection`.

  You can now **drag across table cells to select a rectangle**, **Shift-click a
  second cell to extend the selection**, and **Backspace/Delete or type to clear
  the selected cells**. Copy/cut round-trips the selection to an HTML `<table>`
  (with `colspan`/`rowspan` for merged cells) plus tab/newline text, so it pastes
  into Docs/Word/Notion as a grid. Because the cell selection is now a real
  ProseMirror selection, undo, collaboration, and clipboard all work without any
  special cases.

  Selecting **across a table boundary** now matches Word/Google Docs: a drag that
  runs from body text through a table selects the leading text, the **whole table**
  (every cell washed), and the trailing text as one continuous selection — pointer
  drag and Shift+Arrow behave identically at the boundary. Clicking inside a cell
  places the caret exactly where you click (it no longer jumps to a neighbouring
  cell near a cell edge or in padding). **Double-click selects the word and
  triple-click the cell's text** — only a drag or Shift-click selects whole cells.

  Under the hood this replaces the Phase-6 plugin shadow (a stored range + a
  collapsed caret) with a `CellSelection` registered entirely through the selection
  seam — a behavior, a hit tester, and a gesture. A text selection defers the
  interior of any node that opts into painting its own wash
  (`NodeSpec.selectionWash`), and untrusted serialized selections validate and
  degrade to a caret instead of throwing.

- 890638d: `@scrivr/core` — unified selection system: one canonical ProseMirror selection
  with an extension-owned behavior/geometry/gesture seam.

  - **Cleaner mouse selection.** Selecting across multiple lines or block atoms
    (image, horizontal rule, page break) now paints continuous Word/Docs-style
    bands — first line to the margin, middle lines full width, last line to the
    selection end — instead of ragged per-glyph fills that left gaps.
  - **`editor.getSelectionDescriptor()`** — a kind-tagged, capability-carrying view
    of the active selection (`kind`, `empty`, `surfaceId`, and a
    `SelectionCapabilities` bag). UI reads this instead of `instanceof`-ing the
    ProseMirror selection.
  - **Extension seams** so an extension can own a selection kind on its own terms
    without patching the renderer or pointer controller:
    - `addSelectionBehavior()` — describe + geometry (paint primitives) for a
      selection kind, with a required default fallback for unregistered kinds.
    - `addHitTester()` / `addSelectionGesture()` — turn a pointer position into a
      semantic target and own the resulting drag.

  The canvas renderer now paints selection geometry primitives type-blind, and the
  pointer controller delegates gestures to registered providers — the same seam a
  table cell selection or a custom node plugs into. No app-facing behavior changes
  for text or image selection beyond the band-rendering improvement.

- Updated dependencies [2e01d56]
- Updated dependencies [11dfd4d]
- Updated dependencies [8bf11bb]
- Updated dependencies [56aae1c]
- Updated dependencies [890638d]
  - @scrivr/core@1.0.16

## 1.0.15

### Patch Changes

- dd224ef: `@scrivr/core` — the render flush now scrolls the cursor into view only when a
  transaction intended it.

  Every transaction converges on `viewDispatch` → `scheduleFlush`, whose rAF
  previously called `scrollCursorIntoView()` unconditionally. That meant any
  programmatic or remote transaction — a collaborator's edit, an AI overlay, or a
  citation highlight — yanked the viewport back to the local caret. Most visibly,
  `revealCitation` set its highlight (via `applyTransaction`) and then scrolled the
  cited range into view, only for the next frame's flush to scroll back to the
  cursor.

  Local edits and commands still scroll the caret into view as before. External
  transactions (those dispatched through `applyTransaction`: Y.js, AI toolkit/
  suggestions, header/footer, citation highlights, imports) now scroll only when
  they explicitly called `tr.scrollIntoView()`. So `revealCitation` and
  `scrollRangeIntoView` land on the cited passage and stay there.

- 4cd72e5: `@scrivr/core` — persist block ids on the horizontal rule, page break, and
  table node families.

  `horizontalRule`, `pageBreak`, `table`, `tableRow`, `tableCell`, and
  `tableHeader` now declare a `nodeId` attribute and round-trip it through HTML as
  `data-node-id` (parse + serialize), matching the paragraph/heading/codeBlock/
  list/image nodes. Previously these block families dropped their id at parse, so
  a copy/paste or HTML re-import lost the stable id that comment anchors, AI block
  targeting, and citation reveal rely on. `assignBlockIds` already populates any
  block node whose schema declares the attr, so ids are assigned automatically —
  no other wiring changed.

- 87515de: `@scrivr/core` — Tables Phase 5: cell-editing semantics for the opt-in Table
  extension (`StarterKit.configure({ table: true })`).

  - **Tab / Shift-Tab** move between cells; Tab past the last cell appends a row
    and lands the caret in its first cell.
  - **Backspace / Delete** never escape a cell boundary — a Backspace at the start
    of a cell (or Delete at its end) is swallowed instead of merging cells or
    deleting the table, while ordinary in-cell deletion falls through to the
    normal handler. Boundary detection walks the full path from the cell down, so
    a Backspace inside a nested list at the cell's top outdents. On a multi-cell
    selection they clear the selected cells in one undoable step.

  Cross-cell selection geometry lives in `table/cellSelection.ts`: a `CellRange`
  is derived on demand from a text selection that spans cells, with a partially
  covered merged cell normalized in whole.

  Keys are wired through `Table.addKeymap()` and chained in `StarterKit` (the
  canvas input path dispatches through the merged extension keymap, not
  ProseMirror plugin key props); each guard returns false when it doesn't apply so
  the chain falls through to List/CodeBlock Tab and the base Backspace/Delete.

  Paste distribution into a cell rectangle is deferred to Phase 7 (its seam is the
  paste transformer, and it needs the cross-cell drag selection Phase 6 adds).

- Updated dependencies [dd224ef]
- Updated dependencies [4cd72e5]
- Updated dependencies [87515de]
  - @scrivr/core@1.0.15

## 1.0.14

### Patch Changes

- ab64370: `@scrivr/plugins` — `getAiToolkit()` now works on a headless `ServerEditor`.

  The toolkit was registered in the extension's `onViewReady` hook and the registry
  plus `getAiToolkit()` were keyed on the browser-only `IEditor`, so `ServerEditor`
  (an `IBaseEditor`) neither received a toolkit instance nor type-checked at the
  call site — `getBlocks()` and the rest of the read/stream/suggestion API were
  unreachable server-side. Every `AiToolkitAPI` method only touches `IBaseEditor`
  surface (`getState` / `applyTransaction` / `getMarkdown` / `schema`), so the API
  is now created in `onEditorReady` (fires in both `Editor` and `ServerEditor`) and
  the registry + accessor are typed to `IBaseEditor`. Only the overlay-painting
  sub-extensions (GhostText / AiCaret / AiSuggestion) remain wired in `onViewReady`.

- dd92049: `@scrivr/plugins` — new `CitationHighlight` extension.

  Paints translucent highlight rects over document ranges referenced by an
  external citation (e.g. an AI answer citing a passage). The highlight is
  ephemeral view state: nothing is written into the document, nothing syncs to
  collaborators, and undo history is untouched. Ranges live in ProseMirror
  plugin state, remap through every edit (text typed at a boundary stays
  outside the highlight), and a citation whose text is deleted disappears.

  Commands `setCitationHighlights(citations)` / `addCitationHighlight(citation)`
  / `citeSelection()` / `citeNode(nodeId)` / `removeCitationHighlight(id)` /
  `clearCitationHighlights()` work headlessly on `ServerEditor`. `citeSelection`
  with a caret cites the enclosing block; `citeNode` cites the block stamped
  with a UniqueId nodeId (the AI-answer flow, paired with the `revealCitedNode`
  helper). Painting
  reuses the core `renderSelection` two-pass renderer via
  `addOverlayRenderHandler`, so multi-line, multi-page, and empty-paragraph
  ranges render like native selection. Highlight color is configurable via
  `CitationHighlight.configure({ color })`. `revealCitation(editor, citation)`
  upserts one highlight and scrolls it into view — the "click a citation chip,
  jump to the passage" affordance. The extension registers Cite/Uncite toolbar
  items (group `"citation"`) for data-driven toolbars.

  `@scrivr/core` — new `Editor.scrollRangeIntoView(from, to?)` on `IEditor`.

  Scrolls an arbitrary doc range into view: centered when it fits the
  viewport, top-pinned when taller, no-op when already visible. Completes a
  partial streamed layout first when the target lies beyond the laid-out
  region, and virtualized pages paint automatically after the jump. The
  existing cursor scroll (`scrollCursorIntoView`) now shares the same
  page-to-container coordinate conversion.

- Updated dependencies [ab64370]
- Updated dependencies [dd92049]
  - @scrivr/core@1.0.14

## 1.0.13

### Patch Changes

- 741709c: `@scrivr/core` — `ensureFullLayout()` no longer inherits a truncated tail (fixes
  PDF export still dropping the end of large documents, the residual from 1.0.12).

  It seeded the re-layout with the partial layout, so pagination's
  early-termination copied that partial's downstream pages — which end at the
  streamed block cutoff (the tail was never laid out). A mid-document cache miss
  (e.g. a `tableRow`, whose measurement bypasses the cache) followed by cached
  paragraphs was enough to trigger the copy, producing a "complete" layout that
  was actually cut off at the partial boundary. It also forced `layoutIsPartial =
false`, so `exportToPdf`'s partial-layout guard could never fire.

  `ensureFullLayout` now lays out from scratch (no `previousLayout`), making the
  early-termination guard unsatisfiable, and reads `isPartial` back instead of
  forcing it false (restoring the export guard as a real backstop). The
  `measureCache` still speeds per-block measurement.

  Regression test: a 300-paragraph doc with a mid-document table lays out all
  blocks after `ensureFullLayout` (truncated to the 100-block partial before).

  Other packages: lockstep version bump, no behavior change.

- Updated dependencies [741709c]
  - @scrivr/core@1.0.13

## 1.0.12

### Patch Changes

- 80e1e65: `@scrivr/core` — an anchored object no longer paints over a preceding paragraph
  that splits across a natural page boundary.

  Root cause (the natural-split sibling of the explicit-page-break fix): Stage 4
  paginates at the line level — a line that would cross a page bottom moves whole
  to the next page, leaving an unused sub-line gap. Stage 2's continuous
  `globalY` ignored those gaps, so an anchored object whose anchor sits after a
  paragraph that splits was placed from a coordinate that ran ahead of where
  Stage 4 actually puts the surrounding lines — the float landed a page early /
  too high and overlapped the paragraph's tail.

  Fix: `assignGlobalY` and `restampGlobalYFrom` now advance through each flow with
  a shared `advanceFlowGlobalY` helper that models the page-bottom gaps, reusing
  the same `fitLinesInCapacity` primitive `paginateFlow` uses so the line-fit
  decision can't diverge. With `globalY` reflecting true paginated positions,
  Stage 3's page derivation, anchor-push, and exclusion zones agree with Stage 4
  for every wrap mode — the model invariant ("no content after an anchored object
  renders on an earlier page than the object") now holds for natural splits too.

  Regression test: a top-bottom float after a paragraph that splits 4 + 1 at a
  non-line-aligned page boundary stays below the tail (fails before, passes now).
  Full core suite green (1173 tests) — no pagination/streaming/cache regressions.
  The demo's "Top and bottom" intro is restored to its full multi-line form,
  which now paginates correctly.

  Other packages: lockstep version bump, no behavior change.

- d91051d: `@scrivr/core` — an anchored object after an explicit page break now stays on
  the same page as its anchor instead of being left behind on the previous page.

  Root cause: a `pageBreak` flow has height 0, so Stage 2 (`assignGlobalY`) gave
  it no contribution to the continuous `globalY`. Stage 3 then derived the
  anchor's page from that continuous coordinate — which still pointed at the
  pre-break page — so an image anchored after the break was placed there, while
  Stage 4 force-advanced the anchor text to the next page. The float and its
  anchor split across pages (the "behind"/"front"/"square" image stranded on the
  prior page, with text wrapping the wrong page).

  Fix at the Stage 2/3 seam: `assignGlobalY` (and `restampGlobalYFrom`, used by
  the anchor-push and wrap-zone reflow) now advance `globalY` to the next page's
  content top when they cross a forced page break. With `globalY` reflecting the
  real vertical position, Stage 3's page derivation, anchor-push, and exclusion
  zones all agree with Stage 4's pagination — the model invariant ("no content
  after an anchored object renders on an earlier page than the object") holds by
  construction for the explicit-page-break case.

  Regression test: a square float anchored after a `pageBreak` lands on page 2
  with its anchor (fails before, passes now).

  Remaining known limitation: a float can still desync from its anchor when the
  _preceding paragraph_ splits across a natural page boundary (no explicit
  break) — a separate Stage 3/Stage 4 case tracked for later.

  Other packages: lockstep version bump, no behavior change.

- 8ba5a90: `@scrivr/core` — defensive clamp so `AnchoredObjectPlacement.page` never
  exceeds `layout.pages.length`.

  Under extreme inputs (huge image height + dense float packing + extreme
  `yOffset`), the anchored-object solver picks `placement.page` based on
  geometry before pagination finalizes the page count. If no flow content
  lands on that geometry-derived page, the page list truncates but the
  placement keeps the higher index — and downstream consumers (PDF export
  indexed by page, hit-testing reaching for `CharacterMap` on a
  non-existent page) reference a page that doesn't exist.

  `runPipeline` now calls `clampPlacementsToPages(mergedPlacements,
pages.length)` on the **final** layout (non-partial branch) so every
  placement that survives into `layout.anchoredObjects` satisfies
  `placement.page <= layout.pages.length`. Partial layouts are
  intentionally left un-clamped: they get carried forward to the next
  streaming chunk as `previousLayout?.anchoredObjects`, and clamping there
  would permanently lose a placement's original page when a later chunk
  grows the layout back. View consumers reading a partial layout during
  streaming may briefly observe `placement.page > pages.length`; the
  window closes when the next chunk arrives.

  The clamp leaves `placement.y` untouched — the float was already
  painting off the bottom of its intended page; the visual is no worse,
  but every loop that iterates pages can now trust the index. Common
  case stays allocation-free (returns the input reference when no
  clamping is needed).

  `clampPlacementsToPages` is `@internal` — used by `runPipeline`
  finalization, not part of the `@scrivr/core` public API. The package
  barrel does not re-export it.

  Tests: 5 new cases in `PageLayout.test.ts` cover the clamp, the
  `y`-preservation contract, the allocation-free no-op path, the empty
  input, and the `pageCount === 0` guard.

  Other packages: lockstep version bump, no behavior change.

- 5fb5ddd: `@scrivr/core` — fix text-selection drag getting stuck at the source page
  when the cursor crosses into a page whose CharacterMap has not been
  populated yet.

  `PointerController.handlePointerMove` calls
  `editor.charMap.posAtCoords(x, y, page)` on every frame of a text-select
  drag. `posAtCoords` is page-scoped: on a destination page whose glyphs
  have not been registered (the common case during the first drag into an
  off-cursor page), `nearestLine` returns `undefined`, the lookup falls
  through to `0`, and `setSelection(anchor, 0)` collapses the selection to
  the document start — visually appearing as "drag stuck at the source
  page" because the destination half never receives a valid head.

  The anchored-object drag handler in the same controller already mitigates
  this: it calls `editor.ensurePagePopulated(hit.page)` before resolving
  `posAtCoords` (see `resolveDragTargetDocPos`). Text drag now does the
  same. The selection head now updates correctly as the pointer enters
  each new page during a drag.

  In the same fix, mid-drag pointermoves whose `hitTest` result lands in
  the inter-page gap (`hit.gap === true`) are now skipped instead of
  re-running `posAtCoords` with `docY` clamped to the source-page bottom.
  Without this, every gap-traversal frame would re-collapse the selection
  head to end-of-source-page on the way down. The last valid selection now
  sticks until the pointer enters real page content again.

  Tests: three new cases in `PointerController.test.ts` cover (a) the
  `ensurePagePopulated` call during a cross-page drag, (b) the gap-skip
  behavior, and (c) the end-to-end selection-head update when dragging
  into page 2.

  Other packages: lockstep version bump, no behavior change.

- 758dd29: `@scrivr/core` — expose `cursorManager: CursorManager` on the `IEditor`
  interface so extensions running in `onViewReady` can reset the blink
  cycle and read the current blink phase with full typing instead of
  ad-hoc structural mirrors.

  `ServerEditor` still does not implement this surface — blink is a
  view-layer concern and only `Editor` (browser) carries a `CursorManager`.
  The `IBaseEditor` interface is unchanged.

  `@scrivr/plugins` — `HeaderFooter` no longer carries the `CursorManagerLike`
  structural-typing workaround. The `isCursorManagerLike` runtime guard
  and `getCursorManager` / `isCursorVisible` helpers are gone; call sites
  now read `editor.cursorManager` directly. No behavior change — the
  blink reset on every header keystroke and the cursor-visibility gate
  on the overlay handler fire identically. Just the wrong-shape failure
  class (a rename of `CursorManager.resetSilent` would have silently
  broken header blink behavior) is removed.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: `@scrivr/core` + `@scrivr/docx` — DOCX export and import for tables, so the
  table extension round-trips through Word the same way it already does through
  PDF.

  Export is extension-owned: `Table.addExports()` now contributes `docx` node
  handlers (`table` / `tableRow` / `tableCell` / `tableHeader`) alongside the
  existing `pdf` handler, keeping `@scrivr/docx` free of table-specific
  knowledge. The walker dispatches them like any other node — a `table` becomes
  `<w:tbl>` with `<w:tblPr>` (single-line borders matching the canvas grid) +
  `<w:tblGrid>` (column widths px→twips), each row a `<w:tr>` (with
  `<w:tblHeader/>` when `repeatHeader` is set), each cell a `<w:tc>` carrying
  `<w:gridSpan>`, `<w:vMerge>`, and `<w:shd w:fill>` for the background.

  Import mirrors the list precedent — nested structural blocks are
  package-handled (not extension-dispatched) so the recursion has the full
  handler set. `parser.ts` claims `<w:tbl>` into a new `DocxBlock` table shape
  (grid twips→px, rows, cells with gridSpan/vMerge/background); `transform.ts`'s
  `buildTableNode` builds the `table` node, reconstructing a `<w:tblHeader/>` row
  as `repeatHeader` + `tableHeader` cells so header semantics survive the trip.

  A table imported into a schema without the table nodes warns
  (`schema-missing-table`) and drops, the same non-fatal way a list does when
  `bulletList`/`listItem` are absent.

  Tests: round-trip coverage in `@scrivr/docx` (rows/cells/text, grid widths,
  header row + background, and the emitted OOXML elements). The pre-existing
  "unsupported element" policy tests move from `<w:tbl>` (now supported) to
  `<w:sdt>`.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: `@scrivr/core` — anchored floats no longer paint over text at their top edge.

  The line-space exclusion probe in `LineBreaker` sampled each prospective line
  with a 1px height (`lineY..lineY+1`). A line whose top sat just above a float's
  exclusion zone but whose body extended into it was therefore read as
  non-overlapping and laid out full-width, so text — or a heading directly above
  the float — painted under the float's top edge.

  The four probes now pass the line's real height (the starting word's font
  metrics, or an inline object's height), and the `BlockLayout` first-line-indent
  wrapper forwards that height instead of replacing it with 1. Every line that
  actually overlaps a float now wraps out of its column.

  Two regression tests cover it: a square float whose zone top falls mid-line,
  and a top-bottom float reserving its full vertical band — both overlap at the
  old 1px probe and are clean now.

  Known limitation (unchanged): a float still desyncs from its anchor across an
  explicit page break or a paragraph that splits across a page boundary; that's a
  separate Stage 3/Stage 4 placement issue tracked for a later fix.

  Other packages: lockstep version bump, no behavior change.

- ff43b26: `@scrivr/plugins` — fix heading/paragraph (and every other extension
  command) inside header and footer editing surfaces.

  Header/footer surfaces previously built their own restricted `Schema`
  instance by copying the host editor's node specs into a fresh
  `new Schema(...)`. `Heading.addKeymap()` and `addCommands()` capture
  the host schema's `NodeType` at extension-resolve time and pass it to
  `setBlockType()`. When the user pressed `Mod-Alt-1` (or invoked
  `setHeading1` via a toolbar) inside a header, the keymap fired with a
  host-schema `NodeType` against a surface state built from a _different_
  `Schema` instance; ProseMirror's `canChangeType` rejected the mismatch
  and the command silently returned `false`. The user saw nothing happen.

  Surfaces now share `editor.schema` directly — same `Schema` instance,
  same `NodeType` identity — so heading↔paragraph conversion, list
  toggles, marks, and every other extension command work in headers and
  footers exactly as they do in the body.

  The "no tables, no page breaks in header/footer" restriction moves
  from a rebuilt schema to a `filterTransaction` ProseMirror plugin on
  the surface (`createBlockedNodeFilter`). The plugin walks the resulting
  doc and rejects any transaction that introduces `table`, `tableRow`,
  `tableCell`, or `pageBreak`. Same enforcement guarantee, applied at
  the transaction layer instead of the schema layer, with one
  mechanism covering paste, command insertions, and external dispatches.

  **Public API surface:** `buildRestrictedSchema` is no longer exported
  from `@scrivr/plugins` (the function is gone). The blocklist is
  exposed as `HEADER_FOOTER_BLOCKED_NODES: ReadonlySet<string>` for
  consumers that want to inspect or extend it.

  Other packages: lockstep version bump, no behavior change.

- c18ea0b: `@scrivr/plugins` — the Collaboration extension now connects on a headless
  `ServerEditor`.

  Provider/binding setup lived in `onViewReady`, which only fires in the browser
  `Editor` — so a `ServerEditor` (no view) never created its Y binding or provider
  and never joined the document. Setup moves to `onEditorReady`, which fires in
  both environments; `YBinding` already depends only on `IBaseEditor`, so it works
  unchanged. The two `setReady` calls (layout/paint suppression during Y.js sync)
  are view-only and are now guarded — they no-op headless, where there is no paint
  to suppress. `collaborationRegistry` is keyed by `IBaseEditor` so server-side
  collab registers there too.

  A side benefit: collaboration now wires up in `onEditorReady`, which always runs
  before `CollaborationCursor`'s `onViewReady`, so the cursor extension can rely on
  the provider already being registered.

  Test: a `ServerEditor` configured with Collaboration registers its provider and
  Y.Doc on construction (fails on the old `onViewReady` path).

  Other packages: lockstep version bump, no behavior change.

- be79212: `@scrivr/core` + `@scrivr/export-pdf` — PDF export of large documents no longer
  truncates.

  Large documents stream their layout: first paint lays out an initial chunk and
  idle callbacks complete the rest. `exportToPdf` read `editor.layout.pages`
  before the stream finished (and in a server/node context the idle callbacks may
  never fire), so the exported PDF contained only the first chunk's pages.

  `@scrivr/core` adds `IEditor.ensureFullLayout()`, which cancels pending idle
  layout work and runs the full pipeline synchronously with no block cutoff.
  `exportToPdf` now calls it before reading the layout and throws a clear error if
  the layout is still partial (e.g. an older core without the method).

  Tests: `Editor.ensureFullLayout` synchronously completes a streamed 160-block
  layout; `buildPdf`/`exportToPdf` cover the paged-layout path.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: Table fit/hit-test fixes, and a **breaking** `buildPdf` signature change.

  **`@scrivr/export-pdf` — BREAKING:** `buildPdf(layout, options?, editor?)` is now
  `buildPdf(layout, editor, options?)` with `editor` **required**. PDF handlers for
  extension nodes (e.g. `table`) are contributed through
  `editor.getExportContributions()`, so calling `buildPdf` without an editor
  silently dropped those blocks (blank table rows). Making the editor required
  removes that footgun at the type level. The editor only needs the
  `getExportContributions` surface, so a `ServerEditor` is sufficient for
  server-side/test use. `exportToPdf(editor, options?)` is unchanged. Migration:
  `buildPdf(layout)` → `buildPdf(layout, editor)`; `buildPdf(layout, opts)` →
  `buildPdf(layout, editor, opts)`. A block whose node type still has no handler is
  skipped with a one-time `console.warn` instead of failing silently.

  **`@scrivr/core` — table column fit:** `TableLayoutEngine` now scales the
  `table.grid` widths to fill the available content width (Word/Docs behaviour), so
  a grid whose sum exceeds the page no longer overflows the margin, and a narrow
  grid stretches to fill. `availableWidth` is threaded into the engine.

  **`@scrivr/core` — table cursor navigation:** Home/End and vertical line
  navigation (`lineStartPos`/`lineEndPos`/`posAbove`/`posBelow`) now resolve the
  line in 2D (x and y). Previously they used a y-only lookup that, in a table row
  where cells share a y band, could resolve the first cell's line instead of the
  cell the cursor is in. The y-only `lineAtCoords` helper is removed; all
  point-based lookups use the unified 2D resolver.

  Other packages: lockstep version bump, no behavior change.

- 7b54708: `@scrivr/core` — Table Phase 3: structural row/column commands, mapped to Word.

  The Table extension (opt-in via `StarterKit.configure({ table: true })`) now
  exposes the structural editing commands on top of the existing
  `insertTable`/`deleteTable`:

  - `addRowBefore` / `addRowAfter` — insert an empty row above/below the
    selected cell's row. Inserting a row through a vertical merge extends the
    merge (a `continue` cell is added) instead of splitting it.
  - `deleteRow` — remove the selected row. Deleting the top row of a vertical
    merge promotes the continuation below to the new master so the merge
    survives one row shorter. Deleting the last remaining row removes the whole
    table (an empty table is invalid).
  - `addColumnBefore` / `addColumnAfter` — insert an empty column left/right of
    the selected cell and extend `table.grid`. Inserting through a horizontal
    `gridSpan` grows that cell's span rather than adding a stray cell.
  - `deleteColumn` — remove the selected column and shrink `table.grid`. A cell
    whose span covers the deleted column shrinks by one; deleting the last
    column removes the table.

  When deleting the last row or column would remove a table that is the entire
  document, the table is replaced with an empty paragraph so the document stays
  valid rather than empty. A selection resting in a vertical-merge continuation
  cell resolves to its master cell, so the commands operate on the right cell.

  - `goToNextCell` / `goToPreviousCell` — move the selection between cells in
    document order. Binding these to `Tab`/`Shift-Tab` (with new-row-on-overflow)
    is the editing-guards plugin's job in a later phase.

  Edits are fine-grained `setNodeMarkup` / `insert` / `delete` steps against the
  live document, so cells untouched by a command keep their `Node` identity and
  the measurement cache stays warm. `tableIntegrityPlugin` continues to repair
  any residual structural drift after each command.

  Other packages: lockstep version bump, no behavior change.

- 1e76d7c: `@scrivr/core` — Table Phase 4: real cell layout, rendering, cursor, and PDF
  parity. Tables (opt-in via `StarterKit.configure({ table: true })`) are now a
  usable feature, not a placeholder.

  - **Layout** — `TableLayoutEngine` lays out each cell's child blocks inside its
    column box (width from the table's `grid`, minus padding) by reusing
    `layoutBlock`, and sizes each row to its tallest cell. Cell `x` is absolute,
    cell/child `y` is relative to the row top, so the layout stays
    position-independent and reuses across page placements. Table rows are
    re-measured fresh (bypass the block measure cache) so cell span positions stay
    correct.
  - **Rendering** — `TableRowStrategy` paints cell borders/backgrounds and the
    cell text (reusing the body-text `drawBlock` path), with the top border
    suppressed for `vMerge` continuations so a vertical merge reads as one cell.
  - **Cursor** — `populateCharMap` descends into cells, so clicking a cell places
    the caret inside it and typing works like any other block.
  - **PDF parity** — table rows export to PDF. The handler is owned by the Table
    extension (`addExports({ pdf: { nodes: { tableRow } } })`) using a structural
    PDF-context shape, so core stays free of `pdf-lib`.

  Demo: tables are enabled in the playground (`apps/docs`).

  Other packages: lockstep version bump, no behavior change.

- Updated dependencies [80e1e65]
- Updated dependencies [d91051d]
- Updated dependencies [8ba5a90]
- Updated dependencies [5fb5ddd]
- Updated dependencies [758dd29]
- Updated dependencies [1e76d7c]
- Updated dependencies [1e76d7c]
- Updated dependencies [ff43b26]
- Updated dependencies [c18ea0b]
- Updated dependencies [be79212]
- Updated dependencies [1e76d7c]
- Updated dependencies [7b54708]
- Updated dependencies [1e76d7c]
  - @scrivr/core@1.0.12

## 1.0.11

### Patch Changes

- ec550ce: `@scrivr/docx` — lock the DOCX export base contract AND ship the
  semantic-core default handlers. Replaces the type-only skeleton with a
  real, deterministic pipeline that produces a Word-openable `.docx` out of
  the box. Built so feature PRs (lists, tables, images, hyperlinks,
  track-changes) can add handlers without renegotiating the contract.

  The default handlers cover the StarterKit semantic primitives — paragraph,
  heading (with auto-registered Heading1-6 paragraph styles), hardBreak,
  pageBreak, horizontalRule, codeBlock, and the basic marks (bold, italic,
  underline, strikethrough, code, color, highlight, fontSize, fontFamily).
  Without them an unconfigured editor would export an empty body that Word
  rejects, so they're part of the base, not deferred.

  A new `DocxExport` extension contributes `editor.commands.exportDocx()` +
  an "⬇ DOCX" toolbar button, mirroring the `PdfExport` pattern.

  The base PR ships the pieces that are expensive to change later:

  **Contract (locked)**

  - `DocxNodeHandler(node, children, ctx, meta)` — walker owns recursion and
    passes already-composed child XML in; handlers wrap or position it.
  - `DocxMarkHandler(props, mark, ctx) → DocxRunProps` — marks accumulate
    into a run-property bag, never wrap XML, so `bold(italic(...))` cannot
    produce nested `<w:r>` (invalid OOXML).
  - `DocxRunProps` reserves `trackedInsert`/`trackedDelete` fields. The
    walker intentionally does NOT emit `<w:ins>`/`<w:del>` — track-changes
    XML lands in a dedicated feature PR with author/date/comment-range
    semantics.
  - `DocxExportResult { bytes, diagnostics }` from `exportDocx()` — DOCX
    is inherently lossy, so the API surfaces fidelity warnings from day
    one. `exportDocxBytes()` is the ergonomic alias.
  - `DocxExportError` carries `diagnostics` so fatal failures preserve the
    warnings that preceded them.
  - `options.unsupported: "drop" | "placeholder" | "throw"` and
    `options.fidelity: "strict" | "compatible" | "best-effort"` — value
    types locked even though only `"drop"` and `"compatible"` are honored
    by the base walker (feature PRs branch on these without touching the
    contract).

  **Pipeline**

  - `collect → createContext → onBeforeExport → walk → onBuildTreeComplete
→ finalize / default packager → zip`.
  - Handler layering: built-in defaults → extension `addExports().docx`
    contributions → per-call `options.overrides`.
  - `walkDocument` skips the implicit root, returns body XML; default
    packager wraps it in `<w:document>/<w:body>` plus a US-Letter sectPr.
  - `createDocxContext` exposes producer registries (`styles.getOrCreate`,
    `numbering.getOrCreate`, `rels.addImage/addHyperlink`, `media.add`,
    `diagnostics.warn/error`, `shared.getOrInit`) backed by an internal
    `DocxBuildState` the OPC builder walks.
  - `buildDocxPackage` emits all required OPC parts:
    `[Content_Types].xml`, `_rels/.rels`, `word/document.xml`,
    `word/_rels/document.xml.rels`, `word/styles.xml`, `word/numbering.xml`,
    `word/settings.xml`, plus media parts and extension content-type
    defaults per unique extension.
  - Internal document rels use stable named IDs (`rIdStyles`,
    `rIdNumbering`, `rIdSettings`) so they never collide with user-allocated
    `rId{n}` IDs.

  **Serializer**

  - `xml(name, attrs?, children?)` builder + `serializeXml(root, opts?)`
    with alphabetical attribute ordering for golden-test stability and
    proper XML escaping for both text and attribute values.
  - `xml:space="preserve"` is automatically applied to text runs with edge
    whitespace.

  **Mark merging**

  - `<w:rPr>` children emitted in OOXML spec order (`rStyle`, `rFonts`,
    `b`, `i`, `strike`, `color`, `sz`, `highlight`, `u`).
  - Run-prop conversion: `fontSize` (px) → half-points (×1.5), `color`
    strips leading `#`, `code` mark sets Courier New `rFonts` when no
    explicit `fontFamily`.

  **ZIP**

  - `fflate` (`zipSync`) — small (~8KB), zero deps, browser + Node compatible.
  - `mtime` pinned to the ZIP epoch so identical input produces identical
    bytes (deterministic for content-addressable storage and golden tests).

  **Word compatibility**

  - The walker's "drop" policy now wraps orphan inline children of a
    dropped textblock in `<w:p>` — bare `<w:r>` as a direct child of
    `<w:body>` is invalid OOXML and Word refuses to open the file.
  - `buildDocumentRoot` injects an empty `<w:p/>` when the walked body
    is empty (same reason — Word rejects empty bodies).

  **Tests**

  - 51 unit tests across `xml`, `walker`, `package`, `defaults`,
    `exportDocx`. Walker tests drive a real `ServerEditor` + StarterKit
    schema (no fake nodes / fixtures) — exercises text emission,
    whitespace preservation, mark merging into a single run, missing-mark
    warnings, all three unsupported policies, font-size unit conversion,
    and the reserved track-changes fields (verifies no `<w:ins>`/`<w:del>`
    emission yet).
  - End-to-end test exports a `ServerEditor` doc, unzips the bytes, and
    asserts every required OPC part is present and well-formed.

  Other packages: lockstep version bump, no behavior change.

- ec550ce: DOCX image export — `image` node now exports to `<w:drawing>` with all five
  Scrivr wrap modes mapped to the corresponding OOXML wrap elements. Embedded
  as binary parts under `word/media/`, referenced by document-level rels.

  **Where it lives**

  - `packages/core/src/extensions/built-in/Image.docx.ts` — the extension owns
    its DOCX export shape. Uses LOCAL structural type stand-ins (no runtime
    imports of `@scrivr/docx`) so the dependency direction stays
    one-way (docx → core). The integration test in `@scrivr/docx`
    asserts the local types stay structurally compatible with `DocxContext`.
  - Image extension's `addExports()` returns `{ docx: imageDocxContribution }`.
    StarterKit got a new `addExports()` that aggregates sub-extension
    contributions (format-aware merge: `nodes`/`marks` combine, lifecycle
    hooks chain, `onFinalize` is last-writer-wins) — Image's docx
    contribution now propagates through StarterKit to the export pipeline.

  **Wrap-mode mapping (Scrivr → OOXML)**
  | Scrivr `wrapMode` | OOXML wrapper | Wrap element |
  |-------------------|---------------------|-------------------------------|
  | `inline` | `<wp:inline>` | (atom inside `<w:r>`) |
  | `square` | `<wp:anchor>` | `<wp:wrapSquare wrapText=…/>` |
  | `top-bottom` | `<wp:anchor>` | `<wp:wrapTopAndBottom/>` |
  | `behind` | `<wp:anchor behindDoc="1">` | `<wp:wrapNone/>` |
  | `front` | `<wp:anchor behindDoc="0">` | `<wp:wrapNone/>` |

  **Pipeline**

  - `onBeforeExport` walks the doc once, collects unique `image.src` values,
    fetches the bytes (data URLs decoded synchronously; http(s) via `fetch`),
    sniffs MIME from magic bytes (PNG / JPEG / GIF / WebP — fallback PNG),
    registers media + rel via `ctx.media.add` / `ctx.rels.addImage`, and
    stores `Map<src, ImageRecord>` under `ctx.shared["docx:images"]`.
  - Sync `image` node handler reads the precomputed record, picks
    `<wp:inline>` for `wrapMode: "inline"` and `<wp:anchor>` for the four
    float modes, with the right wrap element per mode.

  **Unit + position**

  - `pxToEmu(px)` = `round(px × 9525)` (1px @ 96 DPI = 9525 EMU).
  - Anchored position: `xAlign: left | center | right` → `<wp:align>`;
    literal `x` (px) → `<wp:posOffset>` in EMU relative to column; `yOffset`
    (px) → `<wp:posOffset>` relative to paragraph; `margin` (px) → all four
    `dist*` attrs.

  **Base contract tweak**

  - `DocxContext.editor: IBaseEditor` — lifecycle hooks like
    `onBeforeExport` need the doc to walk it for resource precomputation.
    Previously hooks only received `ctx` with no way back to the source.

  **Tests**

  - 8 integration tests across all 5 wrap modes, dedup by src,
    fetch-failure diagnostic, EMU conversion sanity. Mocked `fetch`
    serves a real 1×1 PNG so the bytes survive ZIP encode/decode.

  Other packages: lockstep version bump, no behavior change.

- 19b2879: `@scrivr/docx` — add DOCX import. The package now round-trips: import a
  `.docx` to a ProseMirror `Node` against the editor's schema, edit, and
  re-export with semantic fidelity for everything the playground exercises.

  Same architectural shape as the export side:

  **Contract types in core**

  - `@scrivr/core/exports/docx.ts` is the single source of truth for both
    directions. New: `DocxImports` (blocks/paragraphStyles/marks/inlines +
    lifecycle hooks), `DocxImportContext` (mirror of `DocxContext` with
    `resolveImage` / `resolveHyperlink` instead of `addImage` / `addHyperlink`),
    `DocxBlock` / `DocxInline` / `DocxMark` for the normalized intermediate
    model the parser emits.
  - `addImports()` extension lane added to `Extension`, collected by the
    manager alongside `addExports()`.

  **Two-stage pipeline**

  - **Stage 1 — parser** (`packages/docx/src/import/parser.ts`). OOXML-pure;
    no ProseMirror awareness. Emits `DocxImportModel { blocks: DocxBlock[] }`.
    Tolerates real Word output via allowlists for ignorable metadata
    (bookmarks, `proofErr`, comment markers, `smartTag`, permission ranges).
    Hyperlinks survive as `link` marks carrying relId/anchor/history;
    inline `<w:br w:type="page"/>` splits the surrounding paragraph;
    toggle rPr (b/i/u/strike/...) is normalized via `parseOnOff` so
    `<w:b w:val="false"/>` drops the mark instead of reaching Stage 2.
    Images deep-look for `<a:blip>` to tolerate non-standard drawingML
    nesting and preserve `relativeFrom` on positionH/positionV.
  - **List reconstruction** (between stages) — flat `numPr` paragraphs →
    nested `bulletList > listItem > paragraph` trees. Handles mixed nested
    lists (bullet outer, ordered inner): nested paragraphs with a different
    numId at `ilvl > 0` stay in the same run instead of splitting into
    separate top-level lists.
  - **Stage 2 — transform** (`transform.ts`). Dispatches via extension
    contributions plus per-call overrides. Three dispatch lanes mirror
    export: `blocks[block.type]`, `paragraphStyles[styleId]`,
    `marks[mark.kind]`, plus a new `inlines[inline.type]` lane for images.
    Handlers return real PM `Node` / `Mark` instances — no invented JSON
    shape to drift from ProseMirror.

  **Built-in import handlers (extension owns its import)**

  - Heading — paragraphStyles dispatch for `Heading1`/`Heading2`/`Heading3`.
  - Marks: bold, italic, underline, strikethrough, color, highlight
    (named `val` and hex shading), fontSize (half-points → px),
    fontFamily, link (relId → URL via `ctx.rels.resolveHyperlink`).
  - Image — five wrap modes (`inline` / `square` / `topAndBottom` /
    `behind` / `front`) with rel-resolved src.
  - HorizontalRule — Stage 1 detects Word's empty-paragraph-with-bottom-
    border convention and emits a `horizontalRule` block (matches the
    export side's output shape).
  - CodeBlock, PageBreak, Paragraph fallbacks live in the transform.

  **Media materialization** (`media.ts`)

  - `options.media`: `"data-url"` (default, base64 `data:` URL, works
    everywhere) / `"object-url"` (`URL.createObjectURL(blob)`, browser-only)
    / `"drop"` (emit no `src`, record a diagnostic — caller handles uploads).

  **Unsupported policy honored on both sides**

  - Parser emits `unsupported-docx-element` for any unmodeled body child
    (tables, sdt, etc.) with an explicit ignorable allowlist for harmless
    markup. Transform emits `unsupported-block` / `unsupported-mark` for
    unknown kinds. `importDocx` escalates to `DocxImportError` post-pipeline
    when `options.unsupported === "throw"`. Mirrors export-side semantics:
    any content loss is fatal under `throw`, silent (but diagnosed) under
    `drop`/`placeholder`.

  **`DocxImport` extension** (`packages/docx/src/import/DocxImport.ts`)

  - Toolbar button + file-picker flow. Opens a native `<input type="file">`,
    runs `importDocx`, replaces the editor's doc via
    `tr.replaceWith(0, doc.content.size, …)` — the same pattern the collab
    YBinding uses for hard resets. Browser-only; server callers continue
    to use `importDocx(editor, bytes)` directly.
  - Playground wires the icon (Lucide `FileUp`) into the toolbar `ICON_MAP`
    next to `⬇ DOCX` and registers the extension in both the collab and
    standalone extension lists.

  **Tests**

  - 33 import tests in `import.test.ts`. Round-trips through
    `exportDocxBytes`: build a known doc, serialize → bytes, parse bytes →
    PM `Node`, assert structure. Covers all built-in marks, headings, code
    blocks, page breaks, horizontal rule, bullet/ordered/nested/mixed-nested
    lists, all five image wrap modes (inline + four anchored), drop policy,
    extension dispatch.
  - 4 dedicated tests for code-review fixes: HR round-trip, mixed-nested
    list reconstruction, `unsupported-docx-element` diagnostic, `throw`
    policy escalation.
  - Full `@scrivr/docx` suite at 105 tests (export 72 + import 33).

  Other packages: lockstep version bump, no behavior change.

- 6f5fb5d: `@scrivr/docx` — replace the placeholder README with a proper one. Covers
  installation, in-editor usage via the `DocxImport` / `DocxExport` extensions,
  server-side usage via `importDocx` / `exportDocx` with `ServerEditor`, the
  shared option dials (`unsupported`, `fidelity`, `media`), and how custom
  extensions contribute their own DOCX handlers via `addImports` / `addExports`.

  No code changes — the placeholder text was a leftover from when the package
  was a type-only skeleton.

  Other packages: lockstep version bump, no behavior change.

- 8b3c741: `@scrivr/core` — new `editor.findExtension(name)` API and React
  ribbon sizes itself from `HeaderFooter.options.activeEditingGap`
  (no more parallel magic constant).

  **New public API:**

  ```ts
  const ext = editor.findExtension("headerFooter");
  if (ext) {
    // ext.options is typed as `object` (the manager has no compile-time
    // link from name → option shape); narrow with a runtime guard.
  }
  ```

  Returns the registered `Extension` instance or `null`. Mirrors the
  existing `ExtensionManager.findExtension(name)` it delegates to.
  Useful for cross-package consumers (React adapter hooks, future
  DevTools) that want to read another extension's configured options
  without coupling to its presence.

  **Ribbon now reads its size from the extension config:**

  `useHeaderFooterRibbon` (in `@scrivr/react`) now calls
  `editor.findExtension("headerFooter")` and reads
  `options.activeEditingGap`. The returned hook value exposes
  `ribbonHeight`, which `HeaderFooterRibbon.tsx` uses for both the
  ribbon's CSS `height` and its top offset. The previous hardcoded
  `28` is gone from the React side — the only remaining `28` is a
  defensive fallback for the case where the `HeaderFooter` extension
  is not registered at all (so `findExtension` returns null).

  Change `HeaderFooter.configure({ activeEditingGap: 40 })` and the
  extension's reserved gap _and_ the ribbon's height move together,
  no manual sync.

  Other packages: lockstep version bump, no behavior change.

- 8b3c741: `@scrivr/plugins` — `HeaderFooter` extension is now configurable with
  `activeEditingGap` so consumers can match the reserved gap to the
  height of their editing affordance.

  ```ts
  HeaderFooter.configure({ activeEditingGap: 28 }); // default — matches React HeaderFooterRibbon
  HeaderFooter.configure({ activeEditingGap: 40 }); // custom ribbon at a different height
  HeaderFooter.configure({ activeEditingGap: 0 }); // headless — no UI to reserve for
  ```

  The value acts as a floor on `slot.margin`: smaller user-set margins
  are clamped up at measure time so activating a surface does not push
  body content down. Margins larger than the gap are honored as-is.

  **Where the value lives.** Applied once at layout time inside
  `resolveChrome.measureSlot` and baked into `slot.reservedHeight` +
  `metrics.contentTop`. Every downstream consumer — canvas paint, PDF
  chrome render, anything reading `editor.layout` — reads the same
  baked value. The PDF render side is intentionally pure render and
  has no knob of its own; configuring this option at editor
  construction is the only place the gap is decided.

  **Dual-use editor limitation.** A single browser `Editor` used for
  both interactive editing and PDF export carries one value across
  both modes — the same layout drives both. Configure for the editing
  case (so the ribbon doesn't push content) and accept the same gap
  in the exported PDF. Consumers that need a ribbon-friendly editor
  _and_ a tight printed PDF should run PDF export against a separate
  `ServerEditor` constructed with `activeEditingGap: 0`, sharing the
  same doc JSON. A future per-export override would require a
  layout-pipeline primitive that accepts per-call chrome option
  overrides — deferred until a concrete consumer requests it.

  Default unchanged for React consumers — the `HeaderFooterRibbon`
  remains 28px tall, the extension defaults to 28, and the React
  hook offsets the ribbon by `-28`. All three locations are
  cross-referenced in code comments so a custom ribbon at a different
  height has clear instructions.

  Other packages: lockstep version bump, no behavior change.

- 8b3c741: `@scrivr/plugins` — header/footer ribbon no longer pushes body content
  down when activated.

  Previously the layout reserved the slot's configured `margin` (default
  12px) as the gap between header content and body. When the user clicked
  into the header, the React ribbon (28px tall) needed more room than the
  gap could fit — `policyWithLiveSurface` widened the margin to 28 on the
  fly, recomputing the band's reserved height and shifting body content
  down by ~16px. Clicking out reversed it. The shift was jarring.

  Fix — always reserve at least ribbon-height for the gap at measure time,
  inside `resolveChrome.measureSlot`. The body now sits at the same
  position whether or not a surface is active; the ribbon simply appears
  in space that was already there. The active-time clamp in
  `policyWithLiveSurface` is gone — the function only updates the live
  slot's content now.

  Behavior delta — a header/footer with `margin < 28` is silently floored
  to 28 at measure time (no API change; the stored value is preserved).
  Documents that already used `margin >= 28` are unaffected. The slight
  extra whitespace below tight headers is the cost of stable body
  positioning.

  Other packages: lockstep version bump, no behavior change.

- a749a3c: `@scrivr/core` — lift ingestion-time normalization from `ServerEditor`
  up to `BaseEditor` so the browser `Editor` benefits too.

  Previously `new Editor({ content: jsonFromAi })` only got URL safety
  on the initial doc; node-ID assignment and table repair waited for the
  first transaction to fire the `UniqueId` and `tableIntegrityPlugin`.
  A consumer who constructed an editor and immediately serialised
  without typing anything saw an un-normalized snapshot.

  Now `BaseEditor`'s constructor routes the initial doc through
  `normalizeDocument` — JSON, markdown, or extension-supplied default —
  so every initial state is URL-safe, table-repaired, and fully
  ID-stamped before the first transaction. `editor.lastNormalizeResult`
  exposes the same `{ doc, warnings, fingerprint, changed }` shape that
  `ServerEditor.setContent` already populated.

  `normalizeDocument(input, options)` also now accepts a parsed
  ProseMirror `Node` (not just JSON), so callers that already have a
  Node — including `BaseEditor`'s own constructor after the markdown
  parse — skip the wasted JSON round-trip.

  Behaviour delta — the browser `Editor` now also stamps node IDs and
  repairs tables on initial load. Symmetric with the server side; the
  in-editor plugins (`UniqueId`, `tableIntegrityPlugin`) still run on
  subsequent transactions and find no work to do because the constructor
  already handled it. Full suite green (core 1105/1105, plugins 328 + 5
  skipped, typecheck 13/13).

  Other packages: lockstep version bump, no behavior change.

- a749a3c: `@scrivr/core` — extract pure-function normalization primitives from the
  plugin layer in preparation for a public `normalizeDocument` entry point.

  **New core exports** (`@scrivr/core`):

  - `assignBlockIds(doc, { generate? })` — pure function that stamps a
    stable `nodeId` onto every block whose schema declares the attr but
    whose current value is `null`. Returns the same `Node` reference when
    nothing needed assignment (fast-path), so callers can detect a no-op
    cheaply. Mirrors the shape of `sanitizeDocUrls`.
  - `planBlockIdAssignments(doc, { generate? })` — sibling for
    transaction-grain callers. Returns one `{ pos, attrs }` entry per
    block that needs an ID, so the caller can emit one `setNodeMarkup`
    step per block instead of a whole-doc replace (better grain for
    history and collab).
  - `normalizeTablesDoc(doc, schema)` — doc-level wrapper around the
    existing `normalizeTables(state)` so table-integrity repair is
    reachable without materialising an `EditorState`. Same fast-path
    semantics.

  **`@scrivr/plugins`** — `UniqueId` plugin no longer carries its own
  walk. `appendTransaction` calls `planBlockIdAssignments(newState.doc)`
  and translates the result into `setNodeMarkup` steps. Single source of
  truth for the "which blocks need IDs?" predicate, so server-side and
  AI ingestion paths apply identical semantics to the live editor.

  Behaviour delta: none. All existing tests pass unchanged
  (core 1085/1085, plugins 328 + 5 skipped). Strictly a refactor that
  makes the upcoming `normalizeDocument` and `diffDocuments` public APIs
  possible without duplicating logic across packages.

  Other packages: lockstep version bump, no behavior change.

- a749a3c: `@scrivr/core` — ingestion-time `normalizeDocument` and `ServerEditor`
  wire-up.

  **New public API**

  ```ts
  import { normalizeDocument } from "@scrivr/core";

  const result = normalizeDocument(jsonFromAi, {
    schema: editor.manager.schema,
    // optional knobs
    mode: "repair", // or "strict" — strict throws on bounds breach
    assignIds: true, // default — stamp nodeId on blocks missing one
    generate: () => uuid(), // override the ID generator (deterministic in tests)
    maxNodes: 5000, // bounds check
    maxDepth: 50,
  });

  // result.doc         — normalized PM Node
  // result.warnings    — per-stage diagnostics (urls-sanitized, tables-normalized,
  //                       ids-assigned, bounds-exceeded)
  // result.fingerprint — FNV-1a 8-hex-char hash, deterministic per doc shape
  // result.changed     — true when normalization mutated the input
  ```

  Pipeline composes the existing primitives in one pass:

  1. `schema.nodeFromJSON(input)` — schema validation
  2. bounds check (maxNodes / maxDepth)
  3. `sanitizeDocUrls` — URL allow-list
  4. `normalizeTablesDoc` — table integrity (gridSpan / vMerge / grid)
  5. `assignBlockIds` — stable `nodeId` on every id-bearing block
  6. fingerprint over a deterministic stringification of `doc.toJSON()`

  Warnings are aggregate per stage (`{ code, message, count? }`) — enough
  for an AI server-side review pipeline to decide "did the model output
  something that needed repair?" without diffing two trees.

  **`ServerEditor.setContent` now routes through `normalizeDocument`**.
  The previous standalone `sanitizeDocUrls` call is gone; the same URL
  gate still runs as one stage of the new pipeline, plus table repair
  and ID assignment that previously only happened inside a live editor
  transaction. The result lives on `editor.lastNormalizeResult` for
  consumers that want to inspect warnings (e.g. reject AI output
  containing `urls-sanitized`).

  **Behaviour delta** — `ServerEditor.setContent` now also stamps node
  IDs and repairs tables on initial load instead of waiting for the
  first transaction. This brings server-side ingestion to parity with
  the live editor (where the `UniqueId` and table-integrity plugins
  were already doing it incrementally). Existing tests pass unchanged
  (core 1100/1100, plugins 328 + 5 skipped).

  Other packages: lockstep version bump, no behavior change.

- 65cafa2: `@scrivr/docx` — first public release. Dropped `private: true`, aligned
  version (`0.0.6` → `1.0.10`) with the lockstep version of the other
  `@scrivr/*` packages, and added the missing publish metadata (author,
  repository.directory, homepage, bugs, keywords, publishConfig). The
  package now joins the changeset `fixed` group so future releases keep
  all `@scrivr/*` packages in lockstep.

  Why now: the DOCX round-trip (export PR #92 + import PR #94) shipped two
  weeks ago and the demo has been exercising it. The package is ready to
  ship to npm; the previous independent `0.0.x` versioning track and
  `private: true` flag were holdovers from when only the skeleton existed.

  No code or behavior changes — purely packaging metadata.

  Other packages: lockstep version bump, no behavior change.

- Updated dependencies [ec550ce]
- Updated dependencies [ec550ce]
- Updated dependencies [19b2879]
- Updated dependencies [6f5fb5d]
- Updated dependencies [8b3c741]
- Updated dependencies [8b3c741]
- Updated dependencies [8b3c741]
- Updated dependencies [a749a3c]
- Updated dependencies [a749a3c]
- Updated dependencies [a749a3c]
- Updated dependencies [65cafa2]
- Updated dependencies [51c1d1f]
  - @scrivr/core@1.0.11

## 1.0.10

### Patch Changes

- 6d6f642: `@scrivr/core` — new `addPageConfig?(): PageConfig | undefined` extension
  lane. Extensions can now contribute page dimensions, margins, and the
  pageless toggle through the same first-class hook pattern used for nodes,
  marks, page chrome, etc. `ExtensionManager.buildPageConfig()` resolves the
  config by iterating the lane rather than looking extensions up by name —
  the manager no longer hardcodes `"pagination"` or `"starterKit"`.

  Behavior changes:

  - `Pagination` extension now implements `addPageConfig()` returning its
    configured `PageConfig` options.
  - `StarterKit` implements `addPageConfig()` reading its nested
    `pagination` option. Returns `undefined` when unset (so a downstream
    `Pagination.configure(...)` wins cleanly), the partial-merged config
    when set to an object, and `undefined` again when set to `false`.
  - Multi-provider warning fires when two extensions contribute non-undefined
    page configs — same pattern as the initial-doc lane.
  - The two `Extension.options` runtime predicates (`isPageConfig`,
    `readStarterKitPagination`) that existed to dodge `as` casts on
    `unknown` option lookups are gone — the typed lane removes the need.

  The `[StarterKit, Pagination.configure(usLetter)]` user pattern continues
  to resolve to `usLetter`. Bare `[StarterKit]` continues to render at
  `defaultPageConfig` via Editor's existing fallback chain.

  Future: when page config moves to `doc.attrs.pageSettings` (see
  `project_page_config_to_docattrs` memory — collaborative page settings,
  ruler-driven margin drags), the same `addPageConfig` lane stays in place
  and the extension just sources from `state.doc.attrs.pageSettings`
  instead of `this.options`. No manager-side rewiring needed.

  Other packages: lockstep version bump, no behavior change.

- 1db8abc: `@scrivr/core` — extension authors now get a `console.warn` whenever one
  extension silently overrides another's node, mark, keymap binding, command,
  input handler, markdown parser token, or markdown serializer rule (per kind
  or lane). Each warning names the previous and new contributor so accidental
  typos that shadow built-ins surface immediately. Doc attrs and surface owners
  remain `throw` on collision; the new warn lane covers everything else where
  override is sometimes intentional but always worth knowing about.

  Additionally:

  - New baseline warning when an extension overrides ProseMirror's required
    `doc` or `text` node — points at `addDocAttrs()` as the supported path for
    doc-level data.
  - New warning when more than one extension provides an initial document
    (e.g. `Collaboration` + `DefaultContent` stacking).
  - `buildSchemaFromPhase1` no longer mutates its input contributions object.
  - `Phase1SchemaContributions` now types `nodes` / `marks` as `NodeSpec` /
    `MarkSpec` instead of `object`, removing two `as` casts from the schema
    merge step.
  - `buildPageConfig` reads `Extension.options` via runtime predicates
    (`isPageConfig`, `readStarterKitPagination`) instead of unchecked `as`
    casts.

  Internal refactor: nodes, marks, keymap, commands, input handlers, markdown
  parser tokens, markdown serializer rules, and doc-attrs all share one
  `mergeContributions<T>()` helper with a `"warn"` / `"throw"` policy.

  Other packages: lockstep version bump, no behavior change.

- 2f74d3e: `@scrivr/core` — new first-class `HardBreak` extension, individually
  importable as `import { HardBreak } from "@scrivr/core"` and matching
  the shape of the other built-ins (Bold, Heading, HorizontalRule, etc.).

  Previously the `hardBreak` node lived bundled inside the `Document`
  extension and the `Shift-Enter` keymap was hardcoded in `BaseEditing`.
  That made it impossible to opt out cleanly, to swap in a different
  implementation, or to disable just the shortcut while keeping the node.

  The new extension owns:

  - The `hardBreak` inline-leaf node spec
  - The `Shift-Enter` keymap (gated by `shortcut: boolean` option)
  - The `insertHardBreak()` command (`editor.commands.insertHardBreak()`)
  - The markdown serializer rule (with trailing-break suppression — a
    trailing hardBreak no longer leaks a stray `\\\n` into the output)
  - The markdown PARSER token mapping (new — closes a long-standing
    asymmetry where the old `Document` extension serialized hard breaks
    but couldn't parse them back in, throwing `Token type "hardbreak"
not supported` on any markdown input containing one)

  `Document` shrinks to contributing only the baseline `text` markdown
  serializer rule (kept here because every doc has text nodes and
  prosemirror-markdown needs an explicit serializer for them).
  `BaseEditing` drops its Shift-Enter binding entirely — Backspace,
  Delete, Mod-a, and arrow navigation are still owned there.

  `StarterKit` gains a new option:

  ```ts
  StarterKit.configure({
    hardBreak: false, // drop entirely
  });

  StarterKit.configure({
    hardBreak: { shortcut: false }, // keep node + command, drop Shift-Enter
  });
  ```

  Default behavior is unchanged: `StarterKit` includes `HardBreak` with
  the Shift-Enter shortcut bound, so existing apps see no observable
  difference except that `ServerEditor({ content: "alpha\\\nbeta" })`
  now parses correctly instead of throwing.

  19 tests cover the extension surface (node shape, keymap presence /
  opt-out, command behaviour against a real `ServerEditor`, markdown
  parse + serialize + full roundtrip including the trailing-break edge
  case), regression guards proving `Document` and `BaseEditing` no
  longer own this responsibility, and `StarterKit` integration through
  all three option shapes (`undefined`, `false`, `{ shortcut: false }`).

  Other packages: lockstep version bump, no behavior change.

- 6c1945a: Collaborative headers & footers (Phase 5 of the header-footer plan).

  **`@scrivr/core`** — `ExtensionManager` exposes `getDocAttrNames()` and
  `getDocAttrOwners()`, sourced from the doc-attr ownership map already built
  during schema construction. `IBaseEditor` grows `getDocAttrNames(): string[]`
  so headless consumers (collab bindings, future audit tooling) can read the
  declared-attr whitelist without touching schema internals. `BaseEditor`
  implements the delegation, inherited by `Editor` and `ServerEditor`. Pure
  additive surface.

  **`@scrivr/plugins`** — `YBinding` now syncs `doc.attrs` across peers via a
  sibling `Y.Map("prose_doc_attrs")` keyed by attr name with `DocAttrEnvelope`
  values (`{ localSeq, value }`). Header/footer policy edits propagate between
  peers, late joiners adopt the room's current policy on `markSynced`, and
  the `Y.UndoManager` scope grows to cover the attrs map so Cmd-Z reverses a
  policy change like any other document edit. The whitelist comes from
  `editor.getDocAttrNames()` so only declared attrs cross the wire; undeclared
  keys and malformed envelopes are silently dropped. Yjs remains authoritative
  for conflict resolution — `localSeq` is a local dedup hint, not a tiebreaker.

  `HeaderFooterRibbon` placement fix (it now sits above the header band rather
  than overlapping the painted header content).

  **`@scrivr/react`** — `HeaderFooterRibbon` + `useHeaderFooterRibbon` updated
  to match the new ribbon-placement contract.

  **`@scrivr/export`, `@scrivr/export-pdf`, `@scrivr/export-docx`,
  `@scrivr/export-markdown`** — lockstep version bump only; no behavior change.

- 4c2dd5e: `@scrivr/core` — regression coverage for `PasteTransformer` and the
  markdown ingestion path against real-world hostile inputs. No
  functional changes; documents what the existing pipeline already does.

  `PasteTransformer.test.ts` gains five new describe-blocks asserting
  the cleaning contract on every output doc:

  - **drops script and style elements** — `<script>`, `<style>`, nested
    scripts inside divs
  - **strips event-handler attributes** — `onerror`, `onclick`,
    `onmouseover`, body-level `onload`
  - **rejects forbidden URL schemes** — `javascript:`, `data:text/html`,
    `vbscript:`, `file:`, plus obfuscation variants (mixed case,
    whitespace prefix, HTML-entity-encoded scheme)
  - **ignores embedded objects** — `iframe`, `object`, `embed`, `form`
  - **SVG content model** — `<svg><script>`, `<svg onload>`

  Plus a deeply-nested-wrappers case proving the cleaning walks through
  any depth.

  `parseMarkdown.test.ts` (new file) covers the markdown ingestion path
  the constructor uses when given `content: "..."`. With
  `MarkdownIt({ html: false })` raw HTML in markdown source survives as
  literal text — safe in every render target the framework supports
  (canvas paints glyphs, exports use textContent / structured writers,
  DOM renderers are required to use textContent per the security model).
  The structural and URL invariants are asserted; the literal-text
  behavior is documented as intentional.

  Each describe-block reads as a normal regression test for how the
  component behaves under hostile input — not as a labelled "security
  suite" that would advertise the threat surface or frame defenses as
  separable from the features they protect.

  Comment cleanup along the way: removed temporal references from
  `Document.ts` ("hardBreak lives in its own HardBreak extension as of
  the extraction PR") and `HardBreak.ts` ("Previously bundled inside
  the Document extension. Extracted so it...") that coupled the code
  to specific PR work.

  Other packages: lockstep version bump, no behavior change.

- fcd166b: **Popover UX — close on editor focus loss.** Floating menus (bubble menu,
  slash menu, link popover, image menu, floating block menu, AI suggestion
  popover, track-changes popover) now hide when the editor loses DOM focus
  to something that isn't the popover itself. Previously they stayed
  anchored to invisible selection state when the user clicked into a sidebar,
  the browser address bar, or another window — the classic "feels weird"
  artifact of subscribing only to PM state changes (DOM blur leaves the
  selection untouched).

  New `subscribeEditorFocusOutside(editor, onHide, { getPopoverElement? })`
  helper in `@scrivr/core/menus` is the shared signal source. Defers the
  hide one microtask so a click _into_ a popover (which blurs the editor
  then focuses an input inside) settles before the check runs.

  Popover detection, in priority:

  1. `getPopoverElement()` — accessor returning the popover's root DOM node.
     Each `createXMenu` controller now accepts this, and each React hook
     threads its `rootRef.current` through. Bulletproof for internal
     popovers — no marker attribute required.
  2. `[data-scrivr-popover="<menu-name>"]` ancestor — fallback for vanilla
     / third-party popovers that don't have a ref accessor. The seven React
     components ship with a named marker (`bubble-menu`, `link-popover`,
     etc.) as defense in depth and to keep DOM inspection self-documenting.

  Header/footer surfaces are intentionally excluded — they're a persistent
  editing mode, not a popover.

  **`cx` utility upgrade.** The class-name combiner in `@scrivr/react/utils`
  now accepts strings, numbers, falsy values, nested arrays, and conditional
  dictionaries in addition to the previous string-only positional form. The
  eight existing callers continue to work unchanged (they pass positional
  strings, which the new shape handles identically). New shapes available:

  ```ts
  cx("btn", isActive && "btn-active"); // already worked
  cx("btn", { "btn-active": isActive }); // NEW — conditional dict
  cx(["base", flagged && "flag"]); // NEW — nested arrays
  cx("col-", count); // NEW — numbers
  ```

  Return contract preserved: `string | undefined`. Tailwind utility-class
  conflicts are NOT auto-merged (pull in `tailwind-merge` for that).

  **React test runner bootstrap.** `@scrivr/react`'s `"test": "true"`
  placeholder is replaced with real vitest + a node-environment config.
  First occupant: 15 tests for the upgraded `cx` covering positional
  strings, conditional dicts, nested arrays, numbers, dedup order, and the
  documented Tailwind non-merge limitation. Removes one item from the
  stable-1.x roadmap's "React adapter has no regression tests" gap.

  Other packages: lockstep version bump, no behavior change.

- b61e408: `@scrivr/core` — central URL allow-list at the document boundary. PR 2
  of the pre-1.x security baseline (`SECURITY.md` shipped in PR 1).

  Adds `safeUrl(value)` in `@scrivr/core/model`. Returns the trimmed input
  when the value is safe to store, `null` when it isn't. Allow-list:
  `http`, `https`, `mailto`, `tel`, fragment-only (`#anchor`), and
  relative URLs. Everything else — `javascript:`, `data:`, `vbscript:`,
  `file:`, unknown custom schemes — returns `null`. Strips ASCII control
  characters before validating so the classic `"java\x00script:"`
  obfuscation can't slip past a naive prefix check. Trims whitespace.
  Case-insensitive scheme match per RFC 3986. Defensive against non-string
  input so callers reading from `unknown`-typed sources (collab apply,
  parseDOM attribute getters) can pass values through without their own
  type guard.

  Wired at every URL ingestion point in `Link` and `Image`:

  - `Link` parseDOM — `<a href="javascript:...">click</a>` → mark dropped,
    text preserved (returning `false` from `getAttrs` is the canonical
    "drop this match" signal)
  - `Link.setLink` command — prompt validated; unsafe input is a no-op
  - `Link.setLinkHref` command — returns `false` on unsafe href; safe
    href stored normalised
  - `Image` parseDOM — `<img src="javascript:...">` → node dropped entirely
  - `Image.insertImage` command — prompt validated; unsafe input is a no-op

  **JSON-load gate** — addresses the codex-flagged gap that parseDOM-only
  validation leaves: `schema.nodeFromJSON` bypasses parseDOM entirely, so
  a saved doc on disk with `link.attrs.href = "javascript:..."` would
  round-trip unchanged.

  New `sanitizeDocUrls(doc, schema)` walks a constructed PM doc and
  applies the same allow-list to URL-bearing attrs. Image with unsafe
  `src` → node dropped. Link mark with unsafe `href` → mark stripped,
  text and co-occurring marks preserved. Cheap idempotent fast-path: a
  clean doc returns the same `Node` reference, no allocation.

  Wired at both raw-JSON ingestion sites:

  - `BaseEditor` constructor — covers `content: json`, `content: "markdown"`,
    and extension-supplied `addInitialDoc()` (like `DefaultContent`) in
    one place
  - `ServerEditor.setContent(json)` — runtime doc replacement

  **Out of scope** (deliberate, separate PRs):

  - **Collab Y→PM apply** — `yXmlFragmentToProseMirrorRootNode` bypasses
    both parseDOM and constructor init. Adversarial-peer trust is already
    documented in `SECURITY.md` as an app-layer concern (auth, validation,
    potentially E2EE). A post-apply walker is a separate design.
  - **Hand-rolled raw-node transactions** (`editor.applyTransaction(tr.replaceWith(0, 5, rawNode))`)
    — covered if the node came through commands, not if hand-rolled. A
    doc-wide transaction filter would catch it but trades for per-keystroke
    overhead. Defer.

  **Bonus cleanup** (the user's no-`as` rule extends here):

  - New `getNodeAttrs<K>` / `getMarkAttrs<K>` typed accessors in
    `@scrivr/core/model`. Look up `NodeAttributes[K]` / `MarkAttributes[K]`
    augmentations to give extension authors typed `attrs.src` /
    `attrs.href` access. Single `as` lives inside the helper behind a
    runtime kind check — no scattered casts at usage sites.
  - Augmented `NodeAttributes.image` (existing `MarkAttributes.link` was
    already in place from a prior PR).
  - Removed 4 scattered `as` casts from `Link.ts` and `Image.ts`. Zero
    type assertions remain in either file.

  **Tests** (43 new):

  - 25 fuzz tests on `safeUrl` covering all the agreed obfuscation
    scenarios from the security baseline plan
  - 11 tests on `sanitizeDocUrls` covering helper behaviour + ServerEditor
    constructor + setContent integration
  - 7 integration tests on `Link` covering parseDOM rejection and command
    rejection

  All 12 monorepo typecheck tasks pass. All 11 test tasks pass.

  Other packages: lockstep version bump, no behavior change.

- 6d49fe0: **Repo:** add `SECURITY.md` — first PR of the pre-1.x security baseline.

  Establishes the disclosure surface and the trust model so external
  researchers know how to report vulnerabilities responsibly and app
  authors know where the framework's defended surface ends.

  Disclosure channel is GitHub Security Advisories (private, encrypted,
  CVE-integrated). Coordinated-disclosure window is 90 days. Acknowledge
  within 3 business days, substantive response within 10.

  Explicitly out-of-scope (so reporters don't burn time and app authors
  know to handle these at their layer):

  - **Extensions are trusted code** — same model as TipTap / ProseMirror /
    CodeMirror / Slate. No sandbox. Audit extensions like dependencies.
  - **Collaborative peers can mutate the document** — Scrivr enforces
    schema invariants but not authorisation. Adversarial-peer scenarios
    need app-level permissioning, validation, and potentially E2EE.
  - **AI prompt injection** — defended at the prompt layer + accept-time
    UX, not the suggestion overlay primitive.
  - **DoS via pathological input** — documented as recommended app-level
    limits today; hard guards in core planned for 1.1+.

  States the load-bearing invariant: **storage-safe forever**. Anything
  that enters the ProseMirror JSON document must be safe to render
  through any future surface (DOM a11y mirror, PDF, DOCX, exports).
  Validation happens at ingestion time, not render time.

  No code changes — lockstep patch bump only so the policy is visible
  in every published package's release notes.

  **Action required by the repo owner before this policy is real:** enable
  "Private vulnerability reporting" in repo Settings → Security → Code
  security and analysis. Without it the disclosure URL 404s for non-
  maintainers.

- Updated dependencies [6d6f642]
- Updated dependencies [1db8abc]
- Updated dependencies [2f74d3e]
- Updated dependencies [6c1945a]
- Updated dependencies [4c2dd5e]
- Updated dependencies [fcd166b]
- Updated dependencies [b61e408]
- Updated dependencies [6d49fe0]
  - @scrivr/core@1.0.10

## 1.0.9

### Patch Changes

- dd3f3d6: `@scrivr/plugins`: drop the hand-rolled `TestAiEditor` `IEditor` stub. The
  ai-suggestion test suites now drive a real headless `ServerEditor` (wrapped
  in a thin `AiTestEditor` subclass that adds test sugar — `showSuggestion`,
  `apply`, `reject`, `text`, `suggestionState`). The 110-LOC blob of
  `as never` view stubs (canvas, layout, surfaces, full SelectionController)
  is gone — the test driver is now a real editor with the actual minimal
  schema + `aiSuggestionPlugin` + `trackChangesPlugin` + `history()` wired
  through `ServerEditor`'s extension lifecycle.

  To make this possible, three public function signatures widen from
  `IEditor` to `IBaseEditor`:

  - `showAiSuggestion(editor: IBaseEditor, …)`
  - `applyAiSuggestion(editor: IBaseEditor, …)`
  - `rejectAiSuggestion(editor: IBaseEditor, …)`

  These functions only use `getState` + `applyTransaction` — both on
  `IBaseEditor`. Backwards-compatible: any existing caller passing a
  browser `Editor` still satisfies the broader requirement.

  `subscribeToAiSuggestions` also widens to `IBaseEditor`. Its internal
  `activate(blockId)` callback used to call `editor.selection.moveCursorTo`
  unconditionally; it now uses a type-predicate guard (`hasSelectionApi`)
  so view-bound editors keep moving the cursor while headless editors
  skip the no-op-on-headless cursor move. No `as` cast — the guard returns
  a TypeScript type predicate (`editor is IBaseEditor & Pick<IEditor,
"selection">`).

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- 0a17632: `@scrivr/core`: drop the static `model/schema.ts` `export const schema`
  and the `model/state.ts` (`createEditorState`, `createEditorStateFromJSON`)
  factories. Both were drifting out of sync with what the production editor
  actually builds — `Editor` and `ServerEditor` construct their schema
  dynamically from extensions (`StarterKit` adds `paragraph.dataTracked`,
  `paragraph.nodeId`, etc.; `TrackChanges` from `@scrivr/plugins` adds
  `trackedInsert` / `trackedDelete` marks) and the static schema couldn't
  keep up.

  **Stability note (beta `0.x`):** the removed surfaces below were technically
  reachable through `@scrivr/core` but were never part of the documented public
  API — `Editor` / `ServerEditor` / `StarterKit` (the documented entry points)
  do not consume them, and they had drifted out of sync with the runtime
  schema. They are removed as internal cleanup. Per the project's beta
  versioning rule (`feedback_changeset_patch_only`) the lockstep bump stays
  `patch`; any external consumer reaching past the documented surface should
  migrate as described below.

  Migration story:

  - The `schema` runtime value, `NodeTypeName` type, `MarkTypeName` type,
    `createEditorState`, `createEditorStateFromJSON`, and the
    `model/schema.ts` + `model/state.ts` modules themselves are removed from
    the package. The `EditorState` type re-export now comes from
    `prosemirror-state` directly. Build a live schema with
    `getSchema([StarterKit, …])` (or `buildStarterKitContext()` in tests) —
    that's what the production editor uses.
  - `model/commands.ts` had ~110 LOC of schema-using helpers (`toggleBold`,
    `toggleItalic`, `toggleUnderline`, `toggleStrikethrough`, `setFontSize`,
    `setFontFamily`, `setColor`, `applyUndo`, `applyRedo`, `splitBlock`,
    `applyToggleMark`) that were never imported in production — each
    extension already exposes its equivalent via `addCommands()` (Bold,
    Italic, FontSize, History, …). All removed. The surviving exports
    (`insertText`, `deleteSelection`, `deleteBackward`, `deleteForward`)
    power `InputBridge` / `PasteTransformer` / `BaseEditing` and don't
    reference any schema.
  - Test consumers of the static schema now build it locally per file via
    `buildStarterKitContext()` (existing helper) or `getSchema([StarterKit])`
    — same StarterKit-built source the runtime editor uses. The describes
    that need `schema` directly (e.g. for `align`-specific attrs) declare
    their own `const { schema } = buildStarterKitContext()` at the describe
    top.

  `@scrivr/plugins`:

  - ai-suggestion test fixture: the `AiTestEditor` (introduced in PR #81)
    now extends `ServerEditor` and wires the production `StarterKit` +
    `TrackChanges` extensions through it. The custom `nodeSpecs` /
    `markSpecs` / `TestSchemaExtension` blob is gone — the test driver runs
    on the same schema and plugins that production runs on.
  - `TrackChanges.onEditorReady` widens `editor: IEditor` to
    `editor: IBaseEditor` and uses a `hasOverlayApi(editor)` type-predicate
    guard to no-op overlay registration on headless editors. Browser-path
    behaviour is unchanged. Mirrors the existing guards in
    `HeaderFooterController` / `HeaderFooter` and the
    `subscribeToAiSuggestions` guard from PR #81. One of the seven
    extensions documented in `todo_extension_oneditorready_guard.md`.

  No runtime behaviour change in the browser path. Test surfaces reduced
  by 25 tests (8 from `state.test.ts`, 5 from dropped commands describes,
  12 from `schema.test.ts`) — coverage of the removed code is replaced by
  the production extensions' own tests.

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- ebd52d1: `@scrivr/core` + `@scrivr/plugins`: drop the `_`-prefix on the remaining
  underscore-tagged members — interface methods, cross-class internal API,
  and layout shape fields. Completes the underscore sweep started in the
  previous release.

  **Breaking** (BUT pre-1.0 / beta, no external consumers known beyond the
  in-repo plugins which migrate in this same PR):

  - `IBaseEditor._applyTransaction(tr)` → `IBaseEditor.applyTransaction(tr)`.
    The previous public `applyTransaction(tr)` wrapper that just delegated to
    `_applyTransaction` is removed — there's now a single canonical method.
    Plugins (`YBinding`, `AiToolkit`, `ai-suggestion`, `header-footer`) and
    app code that called `editor._applyTransaction(tr)` should call
    `editor.applyTransaction(tr)` — same behaviour, no underscore.
  - `SurfaceRegistry._setOwnerMediator()` → `setOwnerMediator()`. Still
    `@internal` — only called by `Editor` during construction.
  - `EditorSurface._committing` → `committing`. Still `@internal` — set by
    `SurfaceRegistry` during commit lifecycle, checked by
    `EditorSurface.dispatch()` to refuse re-entrant dispatch.
  - `DocumentLayout._chromePayloads` → `chromePayloads`. Layout shape field
    read by `TileManager` + written by `PageLayout` + `runMiniPipeline`.
  - Module-scope helpers in `PageLayout` (`_runPipelineDepth`,
    `_runPipelineBody`) and `OverlayRenderer` (`_activeDpr`,
    `_setActiveDpr`) lose their underscores.
  - `Paragraph` extension's module-local `_split` const renamed to
    `splitParagraph`.

  Unused-parameter underscores (`_pageNumber`, `_charMap`, `_event`, …) stay
  — that's TS/ESLint convention, not the same pattern.

  No runtime behaviour change. 1,260 / 1,260 tests pass.

- d85d4af: `@scrivr/core`: drop the `_`-prefix convention on internal class members and
  rely on TypeScript visibility modifiers (`private` / `protected`) instead.
  Touches `BaseEditor`, `Editor`, `ServerEditor`, `EditorSurface`,
  `SurfaceRegistry`, `SelectionController`, `LayoutCoordinator`, `TileManager`,
  `PointerController`, `InputBridge`, `CursorManager`.

  Notable renames:

  - `BaseEditor._state` → `BaseEditor.editorState` (root editor state, distinct
    from `EditorSurface`'s `editorState` and any layout `Flow*` concept).
  - `BaseEditor._readOnly` → `readOnlyValue` (backing field for `get readOnly()`).
  - `BaseEditor._applyState` / `_notifyListeners` / `_fireEditorReady` /
    `_dispatchToActive` / `_getActiveState` / `_buildCommands` → underscore
    dropped.
  - `Editor._onChange` → `onChangeHandler`, `_onFocusChange` →
    `onFocusChangeHandler` (avoid shadowing the constructor option names).
  - `Editor._viewDispatch` → `viewDispatch`, plus theme / debug / raf private
    fields stripped of their underscore.
  - `LayoutCoordinator._cursorPage` → `cursorPageValue` (backing for the
    public `get cursorPage()`); everything else dropped the underscore.
  - `EditorSurface._state` / `_isDirty` / `_listeners` → `editorState` / `dirty` /
    `listeners`.
  - `SurfaceRegistry._activeId` / `_activeSurface` → `activeIdValue` /
    `activeSurfaceValue` (backing fields for the public getters); other
    private fields dropped the underscore.

  Comment updates: "flow document" / "flow state" wording that was contrasting
  the root editor against active surfaces is rewritten to "root editor
  document" / "root editor state" so the same vocabulary doesn't blur with
  layout's `Flow*` types (`FlowBlock`, `FlowConfig`).

  **Public API is unchanged.** Interface members (`IBaseEditor._applyTransaction`,
  `IBaseEditor._setOwnerMediator`-style cross-class API), layout shape fields
  (`_chromePayloads`), and `EditorSurface._committing` remain `_`-prefixed —
  those are intentional "internal-ish public" signals and migrate separately.

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- d508775: **⚠️ Visual behaviour change for `@scrivr/react` menu components — see migration note below.**

  Make the React menu and popover components headless-friendly by removing baked-in visual inline styles, adding stable `data-*` state and part selectors, exposing per-part class name props for consumer styling, shipping an optional `@scrivr/react/styles.css` reference stylesheet that can be overridden by app CSS or Tailwind utilities, and exporting hooks for consumers who want to render fully custom UI.

  **Migration:** the previous inline styles are gone. Consumers who relied on the default look must either (a) import `@scrivr/react/styles.css`, or (b) provide their own styles via the new per-part class name props / `data-*` selectors. This bump is **patch** in keeping with Scrivr's beta-only patch policy (`feedback_changeset_patch_only`); semver discipline begins at the future deliberate 1.0 → 2.0 graduation, not here.

- 972dab2: Double-click the page margin to create a header/footer (Word/Docs UX). Previously, a fresh doc with `doc.attrs.headerFooter === null` had a dead margin area — clicks did nothing and the user had to call `setEnabled(true)` from custom UI or pre-seed a policy to even reach the bands.

  **@scrivr/core**

  - `TileManager`'s `onPageClick` hit test now falls back to `pageConfig.margins.top` / `pageConfig.margins.bottom` when band heights are zero, so the margin strip is always hit-testable. When a real policy is loaded and bands are rendered, the resolved band bounds still win (no regression on documents that already use the chrome bands).

  **@scrivr/plugins**

  - `tableIntegrityPlugin`'s sibling concern in the HeaderFooter extension: the `chromeClick` listener now bootstraps a policy on double-click instead of bailing when `policy` is null/disabled. Single clicks remain a no-op. Force-enables a lingering disabled policy and creates an empty default slot when `differentFirstPage` is set but the first-page slot wasn't seeded.
  - `ensurePolicy()` is now exported from `HeaderFooterController.ts` so the chrome-click handler can reuse the same bootstrap path that the controller's `setEnabled(true)` uses.
  - `addPageChrome.measure()` now reserves a default ghost band (empty paragraph slot) on every page when no policy exists, so the margin strip is visually present before the user clicks. The first margin double-click upgrades the ghost into a real on-doc policy.

  **@scrivr/react / @scrivr/export-pdf / @scrivr/export-markdown**

  - Lockstep version bump only — no API changes.

  **Out of scope (follow-ups):**

  - Hover-state placeholder ("Click to add header" hint text) — Word/Docs do this on hover only. Worth a separate PR once the activation flow is in.
  - Manual playground verification: temporarily comment out `DemoContent` in `apps/docs/src/playground/Playground.tsx` so the policy isn't pre-seeded, then double-click the top margin — header band should appear and gain focus. Body clicks deactivate. Restore `DemoContent` before merging.

- 0a17632: `@scrivr/core`: split the extension lifecycle into engine + view phases.

  **Before:** every extension declared `onEditorReady(editor: IBaseEditor)`
  and either cast to `IEditor` (the documented workaround) or accepted
  `IEditor` directly (silently overriding the parameter type). The result
  was that view-only extensions (Image / TrackChanges / CollaborationCursor
  / AiCaret / GhostText / AiSuggestion / HeaderFooter / PdfExport / etc.)
  would crash at runtime when loaded into `ServerEditor` because the hook
  fired headlessly and reached for `addOverlayRenderHandler` / `redraw` /
  `selection` / `surfaces`.

  **Now:** two hooks, two phases:

  ```ts
  Extension.create({
    onEditorReady?(editor: IBaseEditor) {
      /* engine setup */
    },
    onViewReady?(editor: IEditor) {
      /* view setup  */
    },
  });
  ```

  - `onEditorReady` fires in **both** `Editor` and `ServerEditor` after the
    document engine is ready. Parameter is `IBaseEditor`; only engine APIs
    are reachable. Use for: collaboration document binding, plugin-state
    bootstrap, subscribers, export/markdown setup.
  - `onViewReady` fires **only in browser `Editor`**, after layout / input
    bridge / surfaces / overlay layer are initialised. Parameter is
    `IEditor`; full view surface is reachable. Use for: overlay handlers,
    redraw triggers, selection wiring, layout reads, `setReady`.

  Cleanup fns from both hooks collect in one `runtimeCleanup` array on
  `BaseEditor` and fire on `destroy()` in registration order.

  **Extensions migrated to `onViewReady`** (paint/view-only work that was
  crashing on `ServerEditor` and now simply doesn't run there):

  - `@scrivr/core`: `Image` (redraw on image load), `StarterKit`
    (aggregates Image's view-only setup).
  - `@scrivr/plugins`: `TrackChanges`, `CollaborationCursor`,
    `Collaboration`, `AiCaret`, `GhostText`, `AiSuggestion`, `AiToolkit`,
    `HeaderFooter`.
  - `@scrivr/export-pdf`: `PdfExport`.

  `HeaderFooter`'s and `TrackChanges`'s ad-hoc `isViewEditor` runtime
  guards are removed — the engine guarantees the hook only fires when the
  view is real.

  **Closes** `todo_extension_oneditorready_guard.md` (was tracking the 7
  extensions that crashed on `ServerEditor`; all migrated).

  **New tests:** `packages/core/src/extensions/lifecycle.test.ts` — 6 tests
  prove the contract:

  1. `ServerEditor` calls `onEditorReady` but not `onViewReady`.
  2. `Editor` calls both, in order (`editor` then `view`).
  3. Cleanup from both hooks runs on `destroy()`.
  4. `ServerEditor` only runs `onEditorReady` cleanup on `destroy()`.
  5. A view-only extension that uses `addOverlayRenderHandler` inside
     `onViewReady` loads in `ServerEditor` without crash (no guard, no
     cast — the hook never fires there).
  6. A mixed extension runs engine setup on server and view setup only in
     browser.

  **Plugin authors going forward:** if your extension touches `editor.layout`,
  `editor.addOverlayRenderHandler`, `editor.redraw`, `editor.selection`,
  `editor.surfaces`, or `editor.setReady`, put that work in `onViewReady`.
  If it only touches `editor.getState`, `editor.applyTransaction`,
  `editor.subscribe`, etc., keep it in `onEditorReady`.

  `onEditorReady` and `onViewReady` are both optional — declare neither,
  either, or both per your extension's needs.

  No runtime behaviour change in the browser path. Headless `ServerEditor`
  now loads every built-in / plugin extension without runtime errors;
  view-only setup is silently skipped.

  1,241 / 1,241 tests pass (1,235 baseline + 6 new lifecycle tests).

- 020e362: `@scrivr/core`:

  - New public type `TextMeasurerLike` — the four-method contract
    (`measureWidth`, `getFontMetrics`, `measureRun`, `invalidate`) that the
    layout pipeline consumes. Re-exported from the package entry. Layout +
    rendering signatures (`BlockLayoutOptions.measurer`,
    `BlockRenderContext.measurer`, `LayoutCoordinatorOptions.measurer`,
    `PageChromeMeasureInput.measurer`, `RenderPageOptions.measurer`,
    `MiniPipelineOptions.measurer`, `InlineStrategy.measure`, etc.) widen
    from concrete `TextMeasurer` to `TextMeasurerLike`. Backwards
    compatible — real `TextMeasurer` still satisfies the interface.
  - New `EditorOptions.textMeasurer?: TextMeasurerLike` injection point.
    Production code leaves it undefined and gets the existing DOM-canvas
    default; tests and custom runtimes pass a real `@napi-rs/canvas` or
    other backend.
  - New `TextMeasurerOptions.context?: TextMeasureContext` injection point
    on the `TextMeasurer` constructor. Same purpose: tests inject a real
    Skia ctx so widths and metrics come from a real backend.

  `@scrivr/plugins`:

  - `YBinding`'s constructor `editor` parameter widens from `IEditor` to
    `IBaseEditor`. The binding only uses base-editor APIs (`getState`,
    `subscribe`, `_applyTransaction`), so the narrower interface covers
    both browser `Editor` and headless `ServerEditor`. Backwards
    compatible — existing `IEditor` callers still satisfy `IBaseEditor`.
  - `tokenStrategies` (header-footer) re-types its measurer parameters as
    `TextMeasurerLike` instead of concrete `TextMeasurer`. No runtime
    change.

  Other packages: no runtime / API change — bumps included for lockstep
  versioning.

- 0dec8aa: Tables Phase 2 — `TableMap` + document-validity normalization. Editing operations and the upcoming Phase 3 row/column commands have a stable grid view of any table, and structurally invalid tables produced by paste, collab merges, or buggy authoring are silently repaired before the next render. Tables remain opt-in via `StarterKit.configure({ table: true })`.

  **@scrivr/core**

  - New `TableMap` (`packages/core/src/table/TableMap.ts`):
    - `width` / `height` / `map: number[]` (row-major flat array of cell offsets, `-1` for empty slots).
    - `positionAt(row, col)`, `findCell(cellOffset): Rect`, `cellsInRect(rect)`, `rowSpanAt(cellOffset)`.
    - vMerge chains walked once at build time; `rowSpanAt` is O(1). Broken chains (continue with no preceding restart) are defensively treated as fresh placements so queries still resolve.
    - Identity-cached via `WeakMap<Node, TableMap>` (`getTableMap(node)`); structural changes produce a new ProseMirror Node, which invalidates the cache for free.
  - New `normalizeTables(state): Transaction | null` and `tableIntegrityPlugin()` (`packages/core/src/table/normalize.ts`):
    - Rule 1: clamp `cell.attrs.gridSpan < 1` to 1.
    - Rule 2: `vMerge: "continue"` with no preceding `restart` / `continue` at that column → reset to `"none"`.
    - Rule 3: `table.attrs.grid` shorter than the widest row → extend with default 100px columns.
    - Rule 4: rows narrower than `table.grid` → pad with empty `tableCell > paragraph` cells.
    - Fixed-point loop capped at `MAX_ITERATIONS = 8`; emits a console warning if the cap is hit. Selection-only transactions skip normalization (cheap path).
    - Plugin attaches via the Table extension's `addProseMirrorPlugins()`. Wired through `StarterKit` only when `table: true`.
  - `Table` extension now contributes `addProseMirrorPlugins()` returning `[tableIntegrityPlugin()]`.
  - 36 new tests: 19 covering `TableMap` (rectangular / horizontal merge / vertical merge / combined / cache identity / broken chain), 12 covering `normalizeTables` + `tableIntegrityPlugin` wiring, 5 covering `<table>` / `<tr>` / `<td>` / `<th>` / `<tbody>` parse via the schema's `parseDOM`.

  **Known follow-up:** `appendTransaction` only fires on transactions, so a malformed initial doc loaded via `EditorOptions.content` does not get normalized until the first edit. Phase 5 (`tableEditingGuards`) will likely co-locate an initial-doc normalization pass in `BaseEditor` to close that gap.

  **@scrivr/react / @scrivr/plugins / @scrivr/export-pdf / @scrivr/export-markdown**

  - Lockstep version bump only — no API changes.

- Updated dependencies [dd3f3d6]
- Updated dependencies [0a17632]
- Updated dependencies [ebd52d1]
- Updated dependencies [d85d4af]
- Updated dependencies [d508775]
- Updated dependencies [972dab2]
- Updated dependencies [0a17632]
- Updated dependencies [020e362]
- Updated dependencies [0dec8aa]
  - @scrivr/core@1.0.9

## 1.0.8

### Patch Changes

- bc1652d: Two new ways to seed initial editor content: a `DefaultContent` extension that takes either markdown or JSON, and a widened `content` constructor option that accepts strings (markdown) alongside the existing JSON object. Both surfaces share a single parser implementation; the constructor option overrides any extension contribution. Server users typically reach for `new ServerEditor({ content: "# md" })`, kit-builders compose `DefaultContent.configure({ markdown })` into an extensions list — either path lands the same document.

  **@scrivr/core**

  - New `DefaultContent` extension at `extensions/built-in/DefaultContent.ts`. Takes `{ markdown?: string } | { json?: object }` (mutually exclusive — throws on both or neither). Use via `DefaultContent.configure({ markdown: "# Hello" })` or `DefaultContent.configure({ json: docJson })`.
  - `BaseEditorOptions.content`, `EditorOptions.content`, and `ServerEditorOptions.content` widened from `Record<string, unknown>` to `string | Record<string, unknown>`. Strings are parsed as markdown via the merged extension token map; objects keep the existing JSON path. Passing `content` on the constructor overrides any `DefaultContent` (or other `addInitialDoc`) contribution from the extensions list.
  - `addInitialDoc` lifecycle now runs _after_ every extension has fully resolved (previously it ran inside each extension's `resolve()`, before others were known). The hook's `this` context is the new `InitialDocContext` — `ExtensionContext` plus a `parseMarkdown(text)` helper that uses the merged token map. This is what lets the extension seed from markdown without an editor instance. Existing extensions that only used `this.schema` keep working unchanged.
  - New `parseMarkdownToDoc(schema, tokens, text)` helper in `model/parseMarkdown.ts` — the shared core used by `BaseEditor.parseMarkdown`, the constructor `content` option, and `InitialDocContext.parseMarkdown`. `BaseEditor.parseMarkdown` is now a one-line wrapper.
  - New `InitialDocContext` type exported from `extensions/index.ts` for consumers writing custom content-seeding extensions.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 40be274: Tables ship behind an opt-in flag. Phase 1's placeholder render is intentionally not in default `StarterKit` while the layout/render/export pipeline is filled in (Phases 2–4 of `docs/tables.md`). Apps consuming the released packages get unchanged behavior; tables are silent until explicitly enabled.

  **Breaking-ish for early adopters:**

  ```ts
  // Before — default-on:
  new Editor({ extensions: [StarterKit] });

  // After — opt-in:
  new Editor({ extensions: [StarterKit.configure({ table: true })] });
  ```

  **@scrivr/core**

  - `StarterKitOptions.table` flips from `false?` (default-on, opt-out) to `true?` (default-off, opt-in). All five `if (opts.table !== false)` gates in `StarterKit` flip to `if (opts.table === true)` (nodes, commands, layout handlers, toolbar items, markdown serializer rules).
  - `Table` extension and its types (`CellSubBlock`, `LayoutBlockKind === "tableRow"`) remain exported. Power users can continue composing `Table` directly without StarterKit:

    ```ts
    new Editor({ extensions: [StarterKit, Table] });
    ```

  - 3 new regression tests in `Table.test.ts` lock in the contract:
    - default `StarterKit` does not include `table` / `tableRow` / `tableCell` / `tableHeader` in the schema,
    - default `StarterKit` does not expose `insertTable` / `deleteTable` commands,
    - `StarterKit.configure({ table: true })` registers the full schema.

  **@scrivr/react / @scrivr/plugins / @scrivr/export-pdf / @scrivr/export-markdown**

  - Lockstep version bump only — no API changes.

- dad19d0: Tables Phase 1 — schema + insert/delete + placeholder render. Tables can now be inserted, removed, serialised to JSON, and survive page boundaries with a one-bordered-box-per-row placeholder. Real cell layout, cell text rendering, and PDF parity land in Phase 4 (see `docs/tables.md`).

  **@scrivr/core**

  - New `Table` extension with four Word-shaped node specs: `table` (`grid: number[]`, `layout: "fixed"`, `isolating`), `tableRow` (`repeatHeader`, `allowBreakAcrossPages`), `tableCell` and `tableHeader` (`gridSpan`, `vMerge`, `hMerge`, `hAlign`, `vAlign`, `background`, `margins`, `borders`, all `isolating`).
  - New commands `insertTable({ rows, cols })` and `deleteTable()`. Insert places the table after the current top-level block with uniform 100px columns, an empty paragraph in each cell, and parks the cursor in the first cell. Delete walks up to the surrounding `table` ancestor.
  - New `LayoutBlock.cells?: CellSubBlock[]` field and `CellSubBlock` interface (Phase 1: always `[]`; Phase 4 fills it).
  - New `layoutTableRow()` in `BlockLayout.ts` — stub that returns a fixed-height (32px) `kind: "tableRow"` block per row.
  - New `TableLayoutEngine` re-export module (placeholder for Phase 4's full engine) and `TableRowStrategy` placeholder renderer that paints a single 1px gray bordered rectangle per row.
  - `PageLayout.collectLayoutItems()` now expands `table` nodes into one `LayoutItem` per row. Pagination treats `tableRow` as atomic alongside `leaf` blocks: whole rows move to the next page on overflow, and a row taller than the content area clips on the next page (Word's `cantSplit` policy).
  - `StarterKit` accepts `table?: false` and registers Table by default.
  - New `insertTable` toolbar item (▦ icon) inserts a 3×3 table.
  - New markdown serializer rules for `table` / `tableRow` / `tableCell` / `tableHeader`. Phase 1 emits GFM-style pipe tables: first row becomes the header, cells flatten to pipe-escaped single-line text. Block content, marks, and merged cells collapse to plain text (full markdown serializer with merged-cell skip lands in Phase 8). Without this, `getMarkdown()` would throw on any document containing an inserted table since StarterKit enables Table by default.
  - Regression test: `new Editor({ content: { ...table... } })` hydrates the table into the proper `tableHeader` / `tableCell` / `tableRow` / `table` structure. Locks in compatibility with `EditorOptions.content` (added by the DefaultContent extension PR) and confirms the schema round-trips through the constructor's content path.

  **@scrivr/react / @scrivr/plugins / @scrivr/export-pdf / @scrivr/export-markdown**

  - Lockstep version bump only — no API changes. PDF export ignores tables for now (canvas placeholder only); Phase 4 adds the PDF table handler in lockstep with real cell rendering, per the parity rule.

- bf33e14: Theming: 12 canvas tokens + per-extension theme + PDF override path. Tailwind dark mode (or any CSS-variable-driven theme system) can drive both DOM chrome and canvas paint from a single source of truth. PDF export defaults to a print-ready palette that ignores the canvas theme; callers opt into themed PDF via `exportPdf({ theme })`.

  **Note:** This bumps `MarkDecorator`, `InlineStrategy.render`, `OverlayRenderHandler`, `BlockRenderContext`, and `PageChromePaintContext` signatures with new theme/effective-color parameters. Third-party extensions that hook these will pick up TypeScript errors and need to update their signatures (most can ignore the new args; underline/strikethrough-style decorators read `effectiveTextColor`).

  **@scrivr/core**

  - New `EditorTheme` (input — accepts CSS color strings including `var(--token)` references) and `ResolvedTheme` (output — literal colors only, what render contexts consume). Both exported from `@scrivr/core`. 12 tokens cover cross-cutting paint surfaces: pageBg, pageShadow, defaultText, link, cursor, selectionFill, imagePlaceholderBg/Border/Text, listMarker, hrColor, resizeHandle.
  - New constants: `defaultEditorTheme` (matches every hardcoded color used today — zero visual regression for apps that don't pass `theme`) and `defaultPdfTheme` (print-ready palette: white bg, black text, blue link, light placeholders).
  - New `EditorOptions.theme` and `EditorOptions.themeRoot`. `themeRoot` defaults to the mounted container, falling back to `document.documentElement` for unmounted instances. `var(--token)` strings resolve against `themeRoot` via a hidden `<div>` probe + `getComputedStyle` (the browser handles every CSS color form for free — `var()`, `var()` with fallback, `color-mix()`, `oklch()`, `calc()`).
  - New `editor.setTheme(partial)` API. Partial merge with explicit semantics: `null` resets a token to its default, `undefined` leaves the token alone, any other value overrides. Calling with `{}` is a pure refresh (re-resolves and bumps `renderGeneration`).
  - New `editor.getTheme()` and `editor.getResolvedTheme()` accessors.
  - Auto-installed `MutationObserver` on `themeRoot` (watching `class`, `style`, `data-theme`) when any theme value contains `var(`. rAF-coalesced — burst mutations produce one re-resolve per frame. Toggling the Tailwind `dark` class triggers a single canvas repaint without explicit calls.
  - Theme threaded into every paint surface today: `canvas.ts` clearCanvas (pageBg), `TextBlockStrategy` default text fill (defaultText), `Underline`/`Strikethrough` decorations (theme.defaultText — color marks do NOT bleed into decoration color, matching Word/Docs convention), `Link` decorator (theme.link), `Image` placeholders (3 tokens), `HorizontalRule` (hrColor), `ListItemStrategy` markers (listMarker), `ResizeController` handles (resizeHandle), `OverlayRenderer` cursor + selection (cursor, selectionFill), `TileManager` page wrapper (pageBg + pageShadow).
  - `BlockRenderContext`, `PageChromePaintContext`, `MarkDecorator.decoratePre`/`decoratePost`/`decorateFill`, `InlineStrategy.render`, and `OverlayRenderHandler` now carry/receive a resolved theme (and `effectiveTextColor` for mark decorators) so third-party extensions get dark mode automatically without forking the paint contract.
  - `CodeBlock` extension now accepts a `theme: { bg, border }` option for per-extension palette overrides. Other built-ins read from the cross-cutting `ResolvedTheme` directly.
  - `ServerEditor` accepts `theme` and exposes `getTheme()` + `getResolvedTheme()`. Server-side any `var(...)` entries are dropped (warned at construct via `console.warn`) and the rest are merged over `defaultEditorTheme`. PDF callers can pass `editor.getResolvedTheme()` directly into `exportPdf({ theme })` without re-specifying colors.
  - Probe element lifecycle is leak-free across construct → mount → unmount → remount → destroy. The probe is disposed when `_themeRoot` switches (constructor's documentElement → mount's container) and again on destroy. The MutationObserver-driven rAF refresh is tracked + cancelled on unmount/destroy so stray callbacks can't recreate a probe on a torn-down editor.
  - Header/footer surfaces inherit the body's resolved theme via `PageChromePaintContext.theme` — they never store a copy, so `setTheme()` on the body propagates without surface-side refresh.
  - `TileManager` paged-mode page wrapper now reads `pageShadow` and `pageBg` from the active resolved theme on every paint. User-supplied `pageStyle.boxShadow` / `pageStyle.background` overrides still win.

  **@scrivr/export-pdf**

  - New `PdfExportOptions.theme` — `Partial<ResolvedTheme>` (literal CSS colors only). Shallow-merged over `defaultPdfTheme`. PDF default is independent of `editor.theme` so a dark canvas still produces a print-ready PDF unless the caller explicitly opts in.
  - The PDF per-page loop now paints `theme.pageBg` as the first draw call so themed exports actually have the requested background color (pdf-lib's default white was previously visible regardless of theme).
  - `editor.commands.exportPdf({ theme, filename })` accepts the same theme override at the command level. Type-safe via the augmented `Commands` interface.
  - New `parseCssColor` helper supports `#hex`, `#rgb`, `rgb(...)`, and `rgba(...)` formats — used internally to parse theme tokens into pdf-lib `rgb()` colors.
  - `PdfContext.theme` field carries the resolved theme to every PDF handler. Built-in handlers (paragraph/heading/image/hr/codeblock/listItem/underline/strikethrough/link) read from `ctx.theme`; extension-contributed PDF handlers via `addExports().pdf` get the same context shape.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning. Plugins' header-footer chrome paint reads `paintCtx.theme` to render header/footer body content with the same theme as the page body — surface theme parity with no surface-side state.

- Updated dependencies [bc1652d]
- Updated dependencies [40be274]
- Updated dependencies [dad19d0]
- Updated dependencies [bf33e14]
  - @scrivr/core@1.0.8

## 1.0.7

### Patch Changes

- b9d64c1: Anchored-object yOffset deferred fixes — closes the items left open by the prior yOffset PR. Core gets the architecture work; export-pdf gets paint-order parity; react/plugins/export-markdown bump in lockstep with no code changes.

  **@scrivr/core**

  - **Phase 5 V2 — FlowBlock rip-out for top-bottom.** The `partKind: "anchored-object"` synthetic FlowBlock split (with its `before / image / after` paragraph fragmentation in `buildBlockFlow`) is gone. Top-bottom now contributes a `side: "full"` rect via `addFullWidthRect` and reflows flows through the same `reflowFlowsAgainstExclusions` path as square. One path, one question. Removes `topBottomImageInfo`, the four `anchoredObject*` fields on `FlowBlock`, and the top-bottom `yOffset` suppression hack in `PointerController` that Phase 5 V1 needed.
  - **`zIndex` attribute on image nodes** (default `0`). Two new helpers — `compareAnchoredObjectPaintOrder` (asc by zIndex, then docPos) and `compareAnchoredObjectHitOrder` (paint order reversed) — drive painting in `PageRenderer`/`export-pdf` and hit-testing in `PointerController`. Schema attr round-trips through PM as a normal number.
  - **Cross-page exact-position drop.** `PointerController.commitAnchoredDrag` now resolves the destination `yOffset` against the new anchor's globalY instead of resetting to `0`. The image lands at the cursor position rather than snapping to the new anchor's natural row. Closes the deferred TODO from the prior PR.
  - **Same-page re-anchor with threshold.** `resolveSamePageReanchor` re-parents an image to the closest paragraph when the committed yOffset would shrink dramatically (past `RE_ANCHOR_THRESHOLD_PX = 24`). Without this the offset accumulates across many drags.
  - **Inline image drag overlay.** Inline images now show the same translucent ghost + caret marker as anchored drags, with `disabled = true` styling for in-gap drops. Mirrors the anchored-drag overlay state contract.
  - **`pageStartGlobal` / `pageLocalYToGlobal` lifted to `PageMetrics`** (`pageStartGlobalForMetrics`, `pageLocalYToGlobalForMetrics`, `PageFlowMetrics` type). One implementation, called from both `PageLayout` and `PointerController`.
  - **`pageRectsDigest` invalidates pagination cache** when anchored-object placements change between layout runs. The runFlowPipeline path now drops `previousLayout` for pagination if the digest mismatches.
  - **Magic-number constants extracted.** `DRAG_THRESHOLD_PX`, `AXIS_STILL_THRESHOLD_PX`, `RE_ANCHOR_THRESHOLD_PX` are file-level `const`s in PointerController.
  - **Tests.** New tests for: zIndex paint/hit order helpers (3), pageRectsDigest invalidation (2), same-page re-anchor (2), cross-page yOffset (1). Existing top-bottom tests updated to the unified-rect shape.

  **@scrivr/export-pdf**

  - Paints anchored objects in `compareAnchoredObjectPaintOrder` to match the canvas renderer. Without this, zIndex would silently differ between PDF and on-screen output.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- dc23d63: Default anchored-image margin (wrap-zone breathing room) bumped from `8px` to `12px` to match Word's `~0.13"` Square / Tight wrap default. The previous 8px default left text appearing flush against the image's visible pixels — 12px is closer to Word and visually clearly separates text from the image at typical reading sizes. Documents with an explicit `margin` attr are unaffected.

  **@scrivr/core**

  - `ANCHORED_OBJECT_MARGIN` constant: `8` → `12`.
  - Image schema default in `Image.ts` extension and `model/schema.ts`: `8` → `12`.
  - One affected test updated (`square-left: constrained lines …` — text now starts at `image.right + 12 = 212` instead of `208`).

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- a958911: New opt-in debug overlay that visualises anchored-object placement state on the canvas. Useful when "the image looks wrong" — paints the exclusion area, the page-edge clamp boundary, and the paint-order metadata that normally lives only in `LayoutPage.anchoredObjects[]`.

  **@scrivr/core**

  - New `AnchoredObjectDebugOverlay.ts` — `installAnchoredObjectDebugOverlay(editor)` registers an overlay render handler that, when `editor.debug.anchoredObjects` is true, paints on every visible page:
    - **Wrap-zone fill** (translucent blue) at the margin-inflated exclusion rect. Square wrap inflates on all four sides; top-bottom inflates top/bottom only and spans the full content width. Behind/front contribute no exclusion and so render no fill.
    - **Clamp outline** (red, 2px) around the painted rect when `placement.clamped` is true.
    - **wrapMode + zIndex label** pinned to the painted rect's bottom-right corner.
  - `DragDebugConfig.anchoredObjects?: boolean` — new config slot, gated by `editor.debug.anchoredObjects`.
  - The overlay is always installed (zero cost when the flag is off); flip the flag at runtime via `editor.debug.anchoredObjects = true; editor.redraw()`.
  - **Tests.** 7 new cases covering: handler registration, no-op when flag is off, paint invocation when flag is on (square + top-bottom + behind/front variants), clamp outline, and per-page filtering.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 4d76706: Anchored-object drag UX hardening + critical drag fix. Core gets the behavior changes; export-pdf gets a type rename to match; react/plugins/export-markdown bump in lockstep with no code changes.

  **@scrivr/core**

  - **Square-right images now draggable.** Fixed `resolveXAlign` legacy shadow bug — `wrappingMode: "square-right"` was overriding explicit `xAlign: "custom"` set by drag commits, so right-flushed images stayed pinned regardless of drop target. Explicit non-default `xAlign` now always wins.
  - **Drag UX hardening.** Edge-band resize handles (12px) so inner image body is reachable for body drag instead of the 8-handle grid stealing every click. Clamp-no-move guard skips no-op PM transactions when drag clamps to source X. Inter-page gap drops are flagged invalid: ghost goes disabled, no transaction dispatched. Cross-page drag onto a virtualized destination falls back to layout-page block scan instead of silently collapsing to docPos 0.
  - **Single source of truth for image rects.** New `editor.getNodeRect(docPos)` reads `layout.anchoredObjects` first (Stage 3 authoritative), falls back to `charMap` for inline images. Resize handles + selection rendering now derive from the same coordinates as body drag.
  - **Drag debug overlay.** New `DragDebugOverlay` paints solver vs charMap rects (green vs yellow) and the page-gap zone (red strip) when `editor.debug = { drag: true }`. `dragDebugLog` emits structured `[drag]` events at down/move/commit/clampedNoMove/gapDrop.
  - **Phase 1b cache invalidation for square wrap zones.** New `flow.overlapsWrapZone` flag stamped during `reflowFlowsAgainstSquareObject`; `paginateFlow` now skips cached-tail reuse when an upstream wrap zone changed. Closes a silent layout-staleness gap when image attrs flip between runs.
  - **wrap-side spec hint.** `docs/anchored-objects/04-edit-ux.md` now documents the v1 wider-side wrap behavior with a tooltip spec for the future Square wrap-mode picker.

  **@scrivr/export-pdf**

  - Renamed `floats` → `anchoredObjects`, `FloatLayout` → `AnchoredObjectPlacement`, and collapsed `mode: "square-left" | "square-right"` to `wrapMode: "square"` to match the core API. Anchor field renamed `anchorBlockY` → `anchorGlobalY`. Internal helper `drawPdfFloat` → `drawPdfAnchoredObject`. No behavior change — pure rename to track the core type surface.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, to keep all `@scrivr/*` packages on the same version.

- 85a8aea: Float-image bug fixes, new `PageBreak` extension, and stricter `ToolbarItemSpec` typing.

  **@scrivr/core**

  - **Anchor-only paragraph is never a flow citizen.** Four layers were leaking the orphan empty paragraph that appeared after dragging a float out of its host paragraph; each is now closed:

    - `BlockLayout.ts` — anchor-only paragraphs now bypass `LineBreaker` entirely. `layoutBlock` synthesises a single hidden anchor line directly via `createHiddenAnchorLine`, so the zero-height invariant is preserved even when the paragraph overlaps its own exclusion zone (top-bottom wrap with `skipToY` was the failing case).
    - `PageLayout.ts` — square and top-bottom exclusion rects now clamp `[zoneTop, zoneBottom]` to the float's own page so a float anchored near the bottom of page N can't leak exclusion onto page N+1. Flows track `wrapZonePage`, and `rebreakWrappedLinesWithoutExclusions` re-breaks lines at full width when a wrapped flow's continuation lands on a page with no overlapping float.
    - `Editor.ts` — `moveAndUpdateNode` / `moveNode` now compute a `moveDeleteRange` that swallows the parent textblock when an inline image is the sole child. The drag transaction deletes the husk in the same tx and re-maps `targetPos` through the resulting mapping. Word-style: dragging a float out never leaves an orphan paragraph behind.
    - `SelectionController.ts` — `moveLeft` / `moveRight` consolidated into `_moveHorizontally`. If the next position would land on a non-inline image, a `NodeSelection` is made on the image; if `extend=true`, the navigation skips past the hidden anchor; positions with no `CharacterMap` entry are walked through. The cursor cannot park in a zero-height anchor line.

  - **New `PageBreak` extension.** Layout already supported `pageBreak` (`paginateFlow` branches on `flow.isPageBreak` at PageLayout.ts:1183, `collectLayoutItems` detects `node.type.name === "pageBreak"`), but the active StarterKit schema didn't register the node. The new extension closes that gap:

    - `addNodes` — `pageBreak` as a non-selectable atom block, with `<div class="scrivr-page-break">` round-trip.
    - `addCommands` — `insertPageBreak()` inserts after the current top-level block.
    - `addKeymap` — `Mod-Enter` (Word/Docs convention).
    - `addToolbarItems` — `↵` button in the `insert` group.
    - Wired into `StarterKit` (`addNodes`, `addCommands`, `addKeymap`, `addToolbarItems`) gated on a new `pageBreak?: false` option.

  - **Stricter `ToolbarItemSpec.command` typing.** `command` is now `keyof SafeFlatCommands` instead of `string`, so toolbar items are validated against contributed `Commands<ReturnType>` augmentations. Filled the pre-existing gaps the new type surfaced:

    - `FontFamily.ts` — added `setBlockFontFamily` and `unsetBlockFontFamily` to the Commands augmentation (toolbar was using these untyped).
    - `Heading.ts` — Commands augmentation switched to a mapped type `[K in 1|2|3|4|5|6 as setHeading${K}]: () => ReturnType` so the toolbar's template literal narrows; `HeadingLevel = 1|...|6` exported and `HeadingOptions.levels` narrowed to `HeadingLevel[]`. `StarterKitOptions.heading.levels` updated to match.
    - `Indent.ts` — added the missing Commands augmentation for `increaseIndent` / `decreaseIndent`.

  - **Public re-exports for `CodeBlock`, `HorizontalRule`, `PageBreak`.** These extensions had `declare module "@scrivr/core"` augmentations but weren't re-exported from `extensions/index.ts`, so the augmentations never reached consumers' type graph (consumer apps saw `setHeading1`/`setLink`/`toggleBold` but not `toggleCodeBlock`/`insertHorizontalRule`/`insertPageBreak`). Adding the exports propagates the augmentations and unblocks typed `editor.commands.*` calls in consumer apps.

  - **Tests.** 12 new cases:
    - `BlockLayout.test.ts` — anchor-only paragraph stays zero-height when overlapping its own exclusion zone.
    - `PageLayout.test.ts` — anchor-only paragraph contributes no vertical gap before following text; floats at page bottom don't leak exclusion onto the next page.
    - `Editor.test.ts` — drag deletes the orphan parent paragraph; `moveRight` selects a non-inline image instead of landing in its hidden anchor; `Shift+moveRight` skips a hidden anchor when extending selection.
    - `PageBreak.test.ts` — node registration, atom/selectable flags, command exposure, keymap binding, schema integration, JSON round-trip.

  **apps/docs**

  - Demo content polished: tightened the welcome and Layout Engine paragraphs (less marketing-y, no redundant phrasing).
  - New "Floating Images" section that exercises every wrap mode with text actually wrapping around it: square (left, with surrounding flow), top-and-bottom (full-width, text above and below, plus a contrast-with-square closing line), behind (right, `yOffset: 40`), in-front (left, `yOffset: 30`).
  - A page-break drops the behind/in-front demos onto their own page.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 10ea56e: Anchored images can now extend horizontally into the left or right page margins (Word-aligned). Vertical clamp remains at content bounds — top/bottom margins are reserved for headers and footers, so images cannot extend into them. This narrows a divergence from Word's behaviour; Google Docs allows broader margin overflow including footer/off-page drops, which we explicitly do not adopt.

  **@scrivr/core**

  - **`resolveImageX` accepts `pageWidth` and applies a different clamp per `xAlign`.** Named alignments (`left` / `center` / `right`) still snap to content bounds — the typography convention and Word's default "Margin" horizontal anchor. `xAlign: "custom"` (the user-positioned result of a drag) clamps to page bounds: `[0, pageWidth - imageWidth]`. The image can therefore hang into the left or right margin but cannot escape the page.
  - **`PointerController.resolveDragTargetX` clamps the dragged image to page bounds** instead of content bounds, so live drag feedback matches the new commit behaviour.
  - **Vertical `yOffset` clamp is unchanged** — painted top stays in `[pageStart, pageStart + contentHeight - height]`. Top/bottom margins are reserved for headers/footers.
  - **Tests.** Two new `resolveImageX` cases cover left-margin and right-margin overflow; two existing custom-clamp cases updated to assert page-edge clamping. The "Step 3 — clamp-no-move" drag test is reframed around the page-left edge instead of the content-left edge.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 12e8476: Add an explicit `kind: "text" | "leaf" | "tableRow"` discriminator to `LayoutBlock` and migrate every consumer that previously branched on `lines.length === 0`. Foundation-only change: the `tableRow` variant is reserved for the upcoming Table extension and is not produced by any code path yet — paragraph, heading, list, listItem, image, hr, and pageBreak rendering are unchanged.

  **@scrivr/core**

  - New `LayoutBlockKind` type exported from `BlockLayout.ts`. `LayoutBlock.kind` is now a required field with documented invariants:
    - `"text"` — block has rendered lines (paragraph, heading, list_item, codeBlock; anchor-only paragraphs still qualify because they hold a hidden anchor line).
    - `"leaf"` — block has no inline content (image, horizontalRule, pageBreak, and the inline-atom sub-blocks dispatched by the PDF exporter); `lines` is `[]`.
    - `"tableRow"` — reserved; not constructed yet.
  - `layoutBlock` returns `kind: "text"` for textblocks; `layoutLeafBlock` returns `kind: "leaf"`. The split-path partBlocks in `paginateFlow` are tagged `"text"`.
  - `MeasureCacheEntry` and `FlowBlock` mirror `kind` so the pagination loop and exclusion-reflow pass route on the discriminator without re-probing line counts. Page-break flow markers carry `kind: "leaf"`.
  - Migrated consumers: `paginateFlow`'s leaf-overflow branch and split-path guard, `reflowFlowsAgainstExclusions`, `isAnchorOnlyFlowEntry`, `LayoutCoordinator._indexLayout` and `ensurePagePopulated`, and `populateCharMap` in `BlockLayout.ts`. Each now switches on `block.kind === "leaf"` (or its inverse) rather than `block.lines.length === 0`.
  - All 829 core tests, 15 export-pdf tests, and 311 plugins tests stay green; full typecheck and build are clean across all 12 packages.

  **@scrivr/export-pdf**

  - The inline-atom dispatch in `context.ts` constructs its synthetic atom block with `kind: "leaf"` and drops the prior `as LayoutBlock` cast in favour of a typed annotation. PDF rendering output is unchanged.
  - Test fixtures in `buildPdf.test.ts` carry the new field (`kind: "text"` for `paragraphBlock`, `kind: "leaf"` for `hrBlock`).

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 3e5ec8f: Closes the double-click rapid-drag race condition: while a drag is in flight, a second `mousedown` is now ignored. Without this guard, an accidental double-click during drag could fire two PM transactions from a single user gesture, or resolve text selection at a stale point.

  **@scrivr/core**

  - `PointerController.handleMouseDown` returns early when any drag is active (`isDragging`, `resizeDrag`, `anchoredDrag`, or `inlineImageDrag`). The guard releases on `mouseup` so a fresh gesture can start cleanly. Equivalent to `setPointerCapture` + `pointerdown` ignore — we use mouse events so the guard is explicit.
  - **Tests.** Three new cases in `PointerController.dragUX.test.ts § Step 9 — pointer capture during drag`: anchored-drag re-entry, resize-drag re-entry, and post-mouseup re-acquisition.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 9be941a: Segment-based wrap exclusions. Square-wrap text now flows through every available segment around an anchored object instead of picking one side. Core gets the layout refactor and a latent-bug fix; react gets a UI consolidation; export-pdf gets the renderer-side equivalent. Plugins and export-markdown bump in lockstep with no code changes.

  **@scrivr/core**

  - **Multi-segment line layout.** `LineBreaker` swapped its single-rect `ConstraintProvider` for a true `LineSpaceProvider` returning `AvailableSegment[]`. A visual line can now span multiple segments — text on both sides of a square-wrap image is filled left-to-right within one line. Lines carry `{ positioned, segments? }` instead of the old `{ constraintX, effectiveWidth }`.
  - **`ExclusionManager` is the single source of rect math.** `PageLayout.reflowFlowsAgainstSquareObject` now populates an `ExclusionManager` and queries `getAvailableSegments`, replacing the inlined subtraction helper that had drifted from the manager implementation.
  - **Schema: `wrapText` attr removed.** The per-image `largest | left | right` wrap-side override is moot now that both sides are usable simultaneously. Existing documents with `wrapText: "left"` etc. parse fine and silently lose the override (no migration needed — visual outcome is just both-sides wrap from now on).
  - **Latent bug fix in `blockHasAnchoredObject`.** The cache-invalidation predicate was reading legacy `wrappingMode` only. Combined with the new ImageMenu writing `{ wrapMode, wrappingMode: "inline" }`, anchored images set via the new menu were misclassified as inline. Now reads through `normalizeImageAttrs` so canonical and legacy attrs both resolve.
  - **Tests:** `ExclusionManager.test.ts` covers `getAvailableSegments` and `getNextFreeY`. `PageLayout.test.ts` asserts that segmented lines preserve word order across the exclusion hole (no drops or duplicates).

  **@scrivr/export-pdf**

  - Renderer skips alignment / justify offsets when `line.positioned`, since segmented lines carry final absolute span x values. Removed an `as`-cast that had been working around a stale type import.

  **@scrivr/react**

  - `ImageMenu` collapses `square-left` + `square-right` buttons into a single `square` toggle — the wrap-side preference is no longer meaningful with segment-based exclusions. `resolveWrappingMode` shims legacy persisted values.

  **@scrivr/plugins**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, to keep all `@scrivr/*` packages on the same version.

- 331160e: Delete the legacy `table` / `tableRow` / `tableCell` node specs from `schema.ts`. They predated the Table extension plan, used an incompatible `columnWidths` attr, and lacked `isolating` / `parseDOM`. The forthcoming Table extension (Phase 1 step 4+ of `docs/tables.md`) will be the single source of truth for table schema.

  **@scrivr/core**

  - Removed the `table`, `tableRow`, `tableCell` node specs from `model/schema.ts`. No code path produces or consumes these nodes today — verified by grep across the monorepo.
  - Updated `model/schema.test.ts` to drop the table nodes from the required-types list and remove the `columnWidths` attr assertion.
  - Documentation (`CLAUDE.md`, `packages/core/README.md`) updated to reflect the trimmed node list.
  - Regression sweep per `docs/tables.md` Phase 1 step 3: paragraph/heading/list/listItem/image/hr/pageBreak rendering unchanged. All 842 core tests, 15 export-pdf tests, 311 plugins tests, 12 export-markdown tests green; full typecheck clean across all 12 packages.

  **@scrivr/export-pdf**, **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 0d419b7: yOffset Phase 1: structural placement attribute for anchored images. Default `0` is a no-op — pre-Phase-1 documents render identically. Spec: `docs/anchored-objects/06-yoffset-redesign.md`.

  **@scrivr/core**

  - **New image attr `yOffset` (default `0`).** Vertical placement delta from the anchor flow's globalY. `imageRect.y = anchorFlow.globalY + yOffset` is now the single source of truth for paint, exclusion rects, hit-test, and PDF — every consumer reads from `placement.x/y/width/height/page`, no recomputation from anchor flow Y.
  - **`AnchoredObjectPlacement` gains `globalY` and optional `clamped`.** `globalY` is the painted top in continuous global-Y coordinates (= `anchorGlobalY + yOffset`, post-clamp). `clamped: true` is set when the user-set `yOffset` was clamped to keep the image on its anchor's page — Phase 2's drag overlay will read this for the boundary indicator. `anchorGlobalY` keeps its meaning (anchor flow's globalY); the Phase 2 drag snapshot reads it.
  - **Page-edge clamp (V1).** `image.page === anchor.page` is a hard invariant. A `yOffset` that would paint the image off the anchor's page is clamped silently in layout (Phase 2's drag overlay surfaces stickiness visually).
  - **Square-stacking math now uses painted bottoms.** `PageLayout` previously stacked the next square image against the prior placement's _anchor flow_ bottom; under non-zero `yOffset` that re-creates the "moves visually but wraps old location" bug class. Switched to `placed.globalY + height + margin`. Identical behavior when all `yOffset` values are 0.
  - **Square exclusion rect uses painted Y.** `reflowFlowsAgainstSquareObject` is fed the painted `globalY`/`localY`, so text wraps the image's actual position rather than its anchor flow row.
  - **Legacy `floatOffset.y` migrates to `yOffset` on read.** A non-zero `yOffset` is authoritative; the schema-default `0` falls back to `floatOffset.y` so legacy documents keep their vertical placement. New code should write `yOffset` directly.
  - **Tests.** `AnchoredObjects.test.ts` covers the `yOffset` migration table (default, explicit, legacy fallback, malformed `floatOffset` shapes). `PageLayout.test.ts` asserts `yOffset=0` is a no-op, `yOffset=40` shifts paint together with anchor preserved, legacy `floatOffset.y` produces the same painted position as new `yOffset`, page-edge clamp sets `clamped` and pulls overflow back onto the page (positive and negative), and square-stacking respects painted bottoms.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, to keep all `@scrivr/*` packages on the same version. PDF export already reads `placement.x/y/width/height/page`, so it picks up `yOffset` for free through the layout layer.

- 0d419b7: yOffset Phase 2: drag commits `yOffset`, anchor stays put. Anchored images can now be dragged anywhere on their page without parenting to a different paragraph. Spec: `docs/anchored-objects/06-yoffset-redesign.md` § Phase 2.

  **@scrivr/core**

  - **`PointerController` drag rewrite.** At pointerdown we snapshot the anchor flow's globalY, the image's painted globalY, and the current `yOffset` from `placement.anchorGlobalY` / `placement.globalY` (Phase 1 fields). The snapshot is frozen for the gesture's lifetime — drag math never reads live layout, so vertical drag no longer feeds back into the anchor position.
  - **Same-page drag → `setNodeAttrs({ xAlign, x, yOffset })`.** Pure attr update; the image's docPos doesn't change. The user-visible behavior is the one the redesign was about: "drag an image anywhere on its page and it stays put — the anchor doesn't drift to another paragraph because the cursor passed over one."
  - **Cross-page drag → `moveAndUpdateNode({ ..., yOffset: 0 })`.** Anchor relocates to a paragraph on the new page in one transaction; `yOffset` resets so the image lands at the new anchor's natural position. (Preserving exact visual position across the page break — adjusted yOffset against new anchor's globalY — needs a `pageStartGlobal` helper not yet exposed to PointerController; deferred to a follow-up.)
  - **Y_THRESHOLD = 3px on same-page commits.** Mirrors the existing horizontal threshold. A "pure horizontal" drag with natural mouse jitter (≤3px Y wobble) doesn't write a spurious `yOffset`.
  - **Tests updated.** `PointerController.test.ts` and `PointerController.dragUX.test.ts` switched from the old commit matrix (moveAndUpdateNode for diagonal, moveNode for vertical) to the new one (setNodeAttrs same-page, moveAndUpdateNode cross-page). Pure-horizontal tests now use `dy=0` to assert that `yOffset` is omitted when there's no vertical intent.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning. Drag UX is core-side; React just mounts the renderer.

- 349da18: yOffset Phase 3: anchored-image height stops contributing to paragraph height. An image-only paragraph now reserves one default-font line of vertical space instead of inflating to the image's full height. Spec: `docs/anchored-objects/06-yoffset-redesign.md` § Phase 3.

  **@scrivr/core**

  - **`BlockLayout`'s empty-node fallback widens from "renderable" to "non-zero".** Previously the ZWS injection only fired when no spans existed (or only `kind: "break"` spans). Now it also fires when every span is a zero-size object sentinel — i.e. a paragraph whose only content is one or more anchored images.
  - **Sentinel preserved alongside ZWS.** When zero-size object sentinels are present, the ZWS is **appended** rather than substituted, so `getAnchoredObjectAnchors` still finds the image's docPos via `flow.lines[].spans[]`. Empty / break-only paragraphs keep the old substitute-with-ZWS behavior — no behavior change for those.
  - **Result.** Image-only paragraph now has `block.height ≈ MOCK_LINE_HEIGHT` (default font line) rather than `block.height = imageHeight`. Inline images are untouched (their non-zero size keeps `hasNonZeroContent` true). Phase 1 invariant _"`paragraph.height === text.height` (no image contribution)"_ is now true for the empty-anchor case too.
  - **Tests.** `BlockLayout.test.ts` adds four Phase 3 tests: (1) image-only paragraph collapses to default font line, (2) sentinel is preserved on the line, (3) text + non-inline image keeps text line height, (4) inline image still inflates as before.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- aef1835: yOffset Phase 4: square reflow shares one `ExclusionManager` per page. Multi-image-on-same-flow now wraps against the union of all rects rather than the last one. Spec: `docs/anchored-objects/06-yoffset-redesign.md` § Phase 4.

  **@scrivr/core**

  - **`resolveAnchoredObjects` owns a `Map<pageNumber, ExclusionManager>`.** When a square anchor is processed, the rect is added to the page's shared manager _before_ the reflow call. Subsequent square anchors on the same page accumulate into the same manager, so flows that overlap multiple images see the union of all rects via `getAvailableSegments`.
  - **`reflowFlowsAgainstSquareObject` → `reflowFlowsAgainstSquareExclusions`.** The function no longer creates its own `ExclusionManager` or calls `addRect`. It receives the shared manager and a `{ pageNumber, zoneTop, zoneBottom, contentX, contentWidth }` zone for early-exit bounds. The `lineSpaceProvider` queries the manager directly so each line sees every rect added so far on the page.
  - **Latent bug fix.** Two square images in the same paragraph (or in adjacent paragraphs with overlapping wrap zones) used to corrupt subsequent text wrap: the second reflow's single-rect query returned segments around image B only, overwriting the first call's result and silently positioning text underneath image A. The shared manager fixes this by construction. Tracked as `todo_anchor_stacked_reflow.md`.
  - **Iteration semantics preserved for the common case.** Sequential anchors in document order — the realistic workload — re-iterate downstream flows against the current manager state, so adding a rect always reflows everything below it. Pathological out-of-document-order overlaps (anchor A late in the doc with a yOffset that places its rect above anchor B earlier in the doc) are not handled by this iteration; that's a Phase 4 follow-up if it appears in real documents.
  - **Cache invalidation deferred.** Spec calls for a `pageRectsDigest` to widen the per-flow `overlapsWrapZone` cache key; this PR keeps the existing flag (set when a flow's Y intersects the current zone) and accepts that flow caching can stale when an image rect moves under yOffset. Will land in a follow-up.
  - **Tests.** New `PageLayout.test.ts` test: two square images (`xAlign: "left"` and `xAlign: "right"`) on the same page with a long text paragraph below — text spans are asserted to fall entirely between the two rects' painted edges, not beneath either image.

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- 2189983: yOffset Phase 5 (minimal): top-bottom anchored objects contribute a `side: "full"` rect to the page's shared `ExclusionManager`. Architectural unification — all wrap modes now feed one manager. Spec: `docs/anchored-objects/06-yoffset-redesign.md` § Phase 5.

  **@scrivr/core**

  - **`ExclusionManager.addFullWidthRect(...)` helper.** Closes the spec's correctness gap on `side: "full"` rects: a manually-set `addRect` with `side: "full"` but `x` / `right` narrower than the queried content area silently leaves side segments, which makes `getAvailableSegments` drop the `skipToY` (segments.length ≠ 0 → skipToY suppressed in the return). The helper takes `{ page, y, bottom, contentX, contentWidth, docPos }` and forces the rect to span the content bounds — the failure mode is unreachable.
  - **Top-bottom rects flow into the page-level manager.** In `resolveAnchoredObjects`, when `wrapMode === "top-bottom"`, the placement now also contributes a full-width rect via `addFullWidthRect`. Square reflows on the same page therefore see top-bottom bands as real exclusions through the same manager that drives square wrap — Phase 4's per-page `ExclusionManager` now holds rects for _every_ anchored wrap mode.
  - **Scope choice — minimal V1.** The spec also calls for ripping out the `partKind: "anchored-object"` `FlowBlock` splitting in `buildBlockFlow` so top-bottom and square share the layout-pipeline path entirely. That rewrite forces test rewrites (8+ existing tests assert the image lives as its own layout block separated from "before" / "after" text fragments). Deferred to Phase 5 V2; the current FlowBlock splitting still positions the image vertically for the no-overlap-with-square common case. The user-visible win — top-bottom and square interacting cleanly through one manager — lands now; the structural rip-out is a separate change.
  - **Tests.** New `ExclusionManager.test.ts` tests: (1) `addFullWidthRect` produces `skipToY` for overlapping queries, (2) demonstrates the failure mode the helper prevents (manual `addRect` with mismatched bounds suppresses `skipToY`).

  **@scrivr/react**, **@scrivr/plugins**, **@scrivr/export-pdf**, **@scrivr/export-markdown**

  - No code changes. Patch bump only, lockstep versioning.

- Updated dependencies [b9d64c1]
- Updated dependencies [dc23d63]
- Updated dependencies [a958911]
- Updated dependencies [4d76706]
- Updated dependencies [85a8aea]
- Updated dependencies [10ea56e]
- Updated dependencies [12e8476]
- Updated dependencies [3e5ec8f]
- Updated dependencies [9be941a]
- Updated dependencies [331160e]
- Updated dependencies [0d419b7]
- Updated dependencies [0d419b7]
- Updated dependencies [349da18]
- Updated dependencies [aef1835]
- Updated dependencies [2189983]
  - @scrivr/core@1.0.7

## 1.0.6

### Patch Changes

- 39e008c: Add public `applyTransaction` to Editor, move command augmentations to per-extension files, remove phantom yjs/y-prosemirror deps from core
- 36a7776: **@scrivr/react** — Add `readOnly` option to `useScrivrEditor` hook. Reset `letterSpacing`, `wordSpacing`, `textTransform` on the `<Scrivr>` container to prevent host app CSS from causing cursor drift.

  **@scrivr/core** — New `Indent` extension with block indent (`Mod-]`/`Mod-[`, 0-8 levels at 24px each) and first-line indent (`textIndent` attr in px). Both inherited on Enter split, parsed from paste, serialized to DOM. Expose `getMarkdownParserTokens()` and `parseMarkdown(text)` on `BaseEditor` for server-side markdown parsing.

- 88016a6: Add LICENSE file and README to all packages. Add missing `license` field to export-pdf, export-markdown, and export-docx package.json files.
- ddd1448: Allow mouse selection (click, drag, double/triple-click) in readOnly mode so users can select and copy text. Block programmatic command dispatch (`editor.commands.*`) in readOnly to prevent extensions from bypassing InputBridge.
- Updated dependencies [39e008c]
- Updated dependencies [36a7776]
- Updated dependencies [88016a6]
- Updated dependencies [ddd1448]
  - @scrivr/core@1.0.6

## 1.0.5

### Patch Changes

- f6950b5: Add token authentication and connection lifecycle callbacks to the Collaboration plugin and collab server.

  **@scrivr/plugins** — `Collaboration.configure()` now accepts `token` (string or async function) forwarded to HocuspocusProvider for WebSocket auth, plus optional `onConnect`/`onDisconnect` callbacks for connection lifecycle visibility.

- 0f6d00a: Fix cross-page selection highlight and cursor fallback for float-only pages
- 81970d5: Refactor monolithic `buildPdf()` into a 7-phase handler dispatch pipeline. Extensions can now contribute PDF node/mark/chrome handlers via `addExports()`.

  - `@scrivr/core`: add `ExtensionManager.getExportContributions()` and `BaseEditor.getExportContributions()` on `IBaseEditor`; fix missing `text` + `hardBreak` markdown serializer rules in Document extension
  - `@scrivr/export-pdf`: extract `PdfContext`, `PdfDrawHelpers`, `PdfFontRegistry`, and default node/mark handlers into dedicated modules; fill `PdfHandlers` with real typed interfaces (`PdfNodeHandler`, `PdfMarkHandler`, `PdfChromeHandler`)
  - `@scrivr/export-markdown`: fill `MarkdownHandlers` with `MarkdownNodeHandler` and `MarkdownMarkHandler`; widen `exportToMarkdown()` to accept `BaseEditor`; add 12 tests

- ff7390f: Split `@scrivr/export` into `@scrivr/export-pdf` (pdf-lib) and `@scrivr/export-markdown` (prosemirror-markdown) so each format carries only its own deps. The original `@scrivr/export` becomes a compat shim that re-exports from both — existing consumers keep working.

  Add `addExports()` extension lane to `@scrivr/core` with the `FormatHandlers` augmentation pattern. Format packages declare their handler shape via module augmentation; extensions contribute format-tagged handlers via `addExports()`. Handler interfaces are placeholders until the M2 export dispatch refactor fills them.

  Dependent packages bumped to pick up the new export extensibility types.

- a198d0f: Add HeaderFooter extension with configurable headers and footers, live inline editing, token substitution, and PDF export parity.

  **@scrivr/plugins** — New `HeaderFooter` extension: doc-level `headerFooter` policy, per-page slot resolution (`differentFirstPage`, `differentOddEven` reserved), `pageNumber`/`totalPages`/`date` inline atom tokens with dynamic `measure()`, headless `HeaderFooterController` for building settings UI, surface-based live editing with undo/redo history, restricted schema (no tables/page breaks), and PDF chrome + token export handlers.

  **@scrivr/core** — Surface-aware command routing (`_getActiveState`/`_dispatchToActive`), `chromeClick` event, `PageChromePaintContext` gains `measurer`/`markDecorators`/`blockRegistry`/`inlineRegistry`, `ChromeContribution` gains `replacesTopMargin`/`replacesBottomMargin`/`topBandStart`/`bottomBandStart`, `EditorSurface` accepts plugins, `IEditor` exposes `surfaces`/`invalidateLayout`/`getPageScreenPosition`, `InlineStrategy` type exported from layout index, and `addCommands` signature widened to support typed command parameters.

  **@scrivr/export-pdf** — Chrome payload image scanning for `embedImages`, WinAnsi sanitizer expanded to cover smart quotes and em/en dashes.

  **@scrivr/react** — New `HeaderFooterRibbon` component (Google Docs-style ribbon bar with "Different first page" toggle, margin controls, token insert buttons, and remove header/footer actions).

- 8ccf3ea: Add `EditorSurface` + `SurfaceRegistry` + `addSurfaceOwner()` extension lane for multi-surface document editing. Plugins can now register plugin-owned edit regions (headers, footnote bodies, comment threads) that own their own `EditorState` and participate in a full activate/commit/deactivate lifecycle. Body (flow doc) remains the default active surface — `activeId === null` — and `editor.state` always returns flow state regardless of activation. Zero user-visible change. Enables the upcoming HeaderFooter plugin to ship fully editable in-place rather than paint-only.

  Dependent packages bumped to pick up the new `@scrivr/core` surface API exports.

- Updated dependencies [bf50408]
- Updated dependencies [f6950b5]
- Updated dependencies [0f6d00a]
- Updated dependencies [81970d5]
- Updated dependencies [ff7390f]
- Updated dependencies [a198d0f]
- Updated dependencies [8ccf3ea]
  - @scrivr/core@1.0.5

## 1.0.4

### Patch Changes

- c963158: Add standalone `getSchema()` function for building a ProseMirror schema from extensions without instantiating an Editor. Standardize all node/mark type names to camelCase (`tableRow`, `hardBreak`, `fontSize`, `fontFamily`, `trackedInsert`, `trackedDelete`, etc.) for a consistent naming convention across the schema.
- 5752be2: `TrackChangesPopover` and `AiSuggestionPopover` now follow their anchor on scroll and hide when it leaves the visible content area — wired to the new `viewport` event and `isAnchorInsideContainer` helper from `@scrivr/core`. See the `@scrivr/core` changelog for the full set of image + popover fixes this release.

- Updated dependencies [c963158]
- Updated dependencies [5752be2]
  - @scrivr/core@1.0.4

## 1.0.3

### Patch Changes

- 914daad: ### Editing UX improvements

  - Double-click to select word, triple-click to select paragraph, with word-granularity drag extension
  - Platform-specific keyboard shortcuts: Option/Ctrl+Arrow word navigation, Cmd/Home/End line start/end, Cmd+Up/Down doc start/end, Option/Ctrl+Backspace/Delete word delete — all with Shift variants for extending selection

  ### Crisp rendering

  - Pixel-snap all overlay rectangles (selection, tracked changes) to the device pixel grid — eliminates antialiasing seams between adjacent rects
  - DPR change detection via matchMedia + Visual Viewport API — canvases repaint at correct resolution on browser zoom, display switch, and pinch-to-zoom

  ### Architecture

  - **New:** `SelectionController` — extracted from Editor, owns all cursor movement, word/line navigation, and selection logic. Accessed via `editor.selection`
  - **New:** `PointerController` — extracted from TileManager, owns all mouse interaction (hit testing, click counting, drag tracking)
  - **Breaking:** `editor.moveCursorTo()` and other navigation methods removed from Editor — use `editor.selection.moveCursorTo()` instead
  - **Breaking:** `ViewManager` deleted (was deprecated, replaced by TileManager). Remove any `ViewManager` imports

- Updated dependencies [914daad]
  - @scrivr/core@1.0.3

## 1.0.2

### Patch Changes

- 1d7dde7: Add CommonJS output to all packages so CJS consumers can `require()` the library
- Updated dependencies [1d7dde7]
  - @scrivr/core@1.0.2

## 1.0.1

### Patch Changes

- 4b0e9c0: Add README.md to all packages with installation instructions, API overview, and usage examples. Fix root README to reference the correct hook name (`useScrivrEditor`) and renderer (`TileManager`).
- f4442e8: feat(core): addDocAttrs() extension lane for doc-level attributes

  Extensions can now contribute attributes to the `doc` node via a new `addDocAttrs()` Phase 1 hook:

  ```ts
  const HeaderFooter = Extension.create({
    name: "headerFooter",
    addDocAttrs() {
      return { headerFooter: { default: null } };
    },
  });
  ```

  `ExtensionManager.buildSchema` merges contributions from every extension into the doc node spec. Two extensions contributing the same attr name is a collision and throws at schema-build time with an error naming both owners — extensions are expected to namespace their attr names to avoid collisions in practice.

  Once declared, attrs are writable via ProseMirror's built-in `tr.setDocAttribute(name, value)`, which routes through `DocAttrStep` (jsonID `"docAttr"`, shipped in `prosemirror-transform` since 1.8.0). `@scrivr/core` now re-exports `DocAttrStep` as a convenience — extensions don't need to import from `prosemirror-transform` directly.

  This is the foundation for PR 4's HeaderFooter extension and future footnotes / comments / page-settings extensions that need document-level metadata participating in undo/redo, history snapshots, and collaboration round-trips.

- 3dcb134: refactor(layout): per-page PageMetrics, runMiniPipeline, recursion guard

  Internal refactor to `@scrivr/core`'s layout engine. Zero behavior change — all 566 tests pass unchanged.

  ### New primitives

  - `PageMetrics` — per-page geometry bundle (contentTop, contentBottom, contentHeight, contentWidth, header/footer heights). Replaces raw `margins.top` / `pageHeight - margins.bottom` arithmetic throughout the pipeline.
  - `computePageMetrics` — pure function deriving PageMetrics from PageConfig + chrome reservations.
  - `ChromeContribution` / `ResolvedChrome` — types for future chrome contributors (headers, footers, footnotes).
  - `fitLinesInCapacity` — shared line-fitting primitive extracted from paginateFlow's split loop.
  - `runMiniPipeline` — measurement-only pipeline for mini-documents (headers, footers, footnote bodies). Safe to call from chrome contributor hooks without triggering recursive pagination.
  - Recursion guard on `runPipeline` that throws with a readable error pointing at `runMiniPipeline`.

  ### Refactored hot paths

  - `paginateFlow` reads all vertical positions through `metricsFor(pageNumber)` instead of raw margin arithmetic (10 call sites).
  - `applyFloatLayout` uses `metricsForPage` helper across 9 call sites (float placement, exclusion re-layout, overflow cascade).
  - `DocumentLayout` gains optional `metrics[]`, `runId`, `convergence`, `iterationCount` fields.
  - `MeasureCacheEntry` gains `placedRunId` / `placedContentTop` for the early-termination guard to detect chrome configuration changes between runs.
  - `EMPTY_RESOLVED_CHROME` is `Object.freeze`d to prevent accidental mutation.

  ### Test coverage

  566 tests passing (555 pre-existing + 11 new covering PageMetrics, fitLinesInCapacity, runMiniPipeline, and the recursion guard).

- Updated dependencies [4b0e9c0]
- Updated dependencies [f4442e8]
- Updated dependencies [3dcb134]
  - @scrivr/core@1.0.1

## 1.0.0

### Patch Changes

- Updated dependencies [7ba7cb5]
  - @scrivr/core@1.0.0
