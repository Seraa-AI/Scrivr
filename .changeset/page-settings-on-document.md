---
"@scrivr/core": patch
"@scrivr/plugins": patch
"@scrivr/docx": patch
"@scrivr/react": patch
---

A document carries its own page. `doc.attrs.pageSettings` holds its size, margins and page-number start, stored on the document as its headers and footers are: it travels with the document, reaches every collaborator, undoes like any edit, and wins over the page the editor is configured with. `editor.commands.setPageSettings(patch)` changes it, keeping any field or margin the patch leaves out, as one undo step (`pageNumberStart: null` counts from 1 again); `editor.commands.resetPageSettings()` returns the document to its editor's page. A new document takes its editor's page when it is created, and a shared document the page of the editor that creates its room. A loaded document that sets none stays as it is, and a pageless editor gives a new document none. A page with negative margins, no room between its margins, or a side longer than Word's 22" is not used.

`editor.pageConfig` — on `ServerEditor` too, and on `IBaseEditor` — is the page the document is laid out on: the editor's, with the document's size and margins over it. A pageless editor keeps its own height. It stays one object while the page is unchanged in value. A fit zoom fits again, and the pages on screen move, when the document changes its page. `isPageSettings`, `pageSettingsOf`, `shownPageNumber` and the `PageSettings`, `PageSettingsPatch` and `DocxSectionPage` types are new exports.

Headers and footers sit in the margins as Word places them: the body starts below the top margin, or below the header when it reaches further, and ends above the bottom margin, or above the footer. A footer keeps its distance from the bottom edge wherever the body ends. A page without a header or footer keeps its margin, as does a document with no header or footer at all, where an empty band was reserved; a footer used to add to the bottom margin whenever the first page had none. The body follows a band's content, as in Word, unless the slot sets its own `margin`: layout reserves no room for the editing ribbon, which is drawn over the body beside the band, as Word's tab is, so the page no longer moves for it and a printed PDF carries no gap for it. `HeaderFooterOptions.activeEditingGap`, `DEFAULT_ACTIVE_EDITING_GAP` and `isHeaderFooterOptions` are deprecated and ignored.

Page numbers start at the document's `pageNumberStart`. A header or footer's page number shows it, on screen and in PDF, and its width is reserved for the numbers the pages show. Odd and even pages follow it, as in Word, both for what a page shows and for which band opens on a double-click. `SlotContext` gains `shownPageNumber`, and `bandContentOnPage(layout, page, kind)` says where a band's content sits, for UI drawn beside it; the editing ribbon now uses it, sitting on the body's side of the band's content, never over the band. A click in the bottom margin above a short footer reaches the footer, as one in the top margin reaches the header.

An editor keeps one version of each extension. A configured or extended copy that keeps its name (`Extension.isVersionOf`) replaces the other where it first stood, and the one the caller lists wins over the one a kit holds, in either order: `[Pagination.configure(x), StarterKit]` and `[StarterKit, Pagination.configure(x)]` both use the caller's. `StarterKit.configure({ pagination })` registers a Pagination holding that page. Unrelated extensions that share a name still clash.

DOCX import reads the last section's page size, margins and `w:pgNumType w:start`, lengths with a unit (`2.54cm`) included, with Word's defaults for what it leaves out or cannot read; a landscape page's size is taken as given. It reports a length it cannot read, a gutter, a fixed top or bottom margin (kept as a minimum), page numbers in another format, the page of any earlier section, and a page it cannot use. Imported headers and footers keep the section's distance from the edge. Export writes the document's page — its editor's for a document that sets none — its page-number start, and the bands' distance from the edge, the page margin for a band that sets none; Word keeps one distance a section, so bands at different distances are reported.

**Breaking:**
- `LayoutCoordinatorOptions.pageConfig` is now `pageConfigFor(doc)`.
- `IBaseEditor` requires `pageConfig`; `DocxContext` requires `section` (`setPage`, and `page`, Word's default page until one is set), and `DocxImportContext.section` requires `page`. Code that builds one of these by hand must add them.
- `ResolvedHeaderFooter` requires `shownPageNumber`, and `SlotLayout` requires `gap`.
- `ChromeContribution.replacesTopMargin` and `replacesBottomMargin` are now `inTopMargin` and `inBottomMargin`: a band in the margin, measured from the page edge. The body starts at the larger of the band and the margin, and a page the band reports 0 for keeps its margin.
- `editor.pageConfig` is no longer fixed at construction: it follows the document's page, so read it when you need it rather than keeping it.
- A copy of an extension listed beside a kit that holds it replaces the kit's, instead of both registering and warning.
- A header or footer that sets no `margin` leaves no gap before the body, where it reserved `activeEditingGap` (28px by default); the option is ignored. `resolveChrome` no longer takes it.
- DOCX export writes the document's page, or its editor's page (A4 by default), where it always wrote US Letter.
