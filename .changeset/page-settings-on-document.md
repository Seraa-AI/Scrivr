---
"@scrivr/core": patch
"@scrivr/plugins": patch
"@scrivr/docx": patch
"@scrivr/react": patch
---

A document carries its own page. `doc.attrs.pageSettings` holds its size, margins and page-number start, stored on the document as its headers and footers are: it travels with the document, reaches every collaborator, undoes like any edit, and wins over the page the editor is configured with. `editor.commands.setPageSettings(patch)` changes it, keeping any field or margin the patch leaves out, as one undo step; `editor.commands.resetPageSettings()` returns the document to its editor's page. A new document takes its editor's page when it is created, and a shared document the page of the editor that creates its room. A loaded document that sets none stays as it is, and a pageless editor gives a new document none. A page with negative margins, no room between its margins, or a side longer than Word's 22" is not used.

`editor.pageConfig` — on `ServerEditor` too, and on `IBaseEditor` — is the page the document is laid out on: the editor's, with the document's size and margins over it. A pageless editor keeps its own height. It stays one object while the page is unchanged in value. A fit zoom fits again, and the pages on screen move, when the document changes its page. `isPageSettings`, `pageSettingsOf`, `shownPageNumber` and the `PageSettings`, `PageSettingsPatch` and `DocxSectionPage` types are new exports.

Headers and footers sit in the margins as Word places them: the body starts below the top margin, or below the header when it reaches further, and ends above the bottom margin, or above the footer. A footer keeps its distance from the bottom edge wherever the body ends, with its gap above it, on the body's side. A page without a header or footer keeps its margin; a footer used to add to the bottom margin whenever the first page had none. A slot's own `margin` is kept as set, even below `activeEditingGap`, which now applies only to a slot that sets none, so an imported Word band, which sets 0, lands the body where Word puts it. The React ribbon sits in a footer's gap.

Page numbers count from the document's start: a header or footer's page number shows it on screen and in PDF, its width is reserved for the numbers the pages show, and odd and even pages follow it, as in Word, both for what a page shows and for which band opens when you double-click it. A later copy of an extension, configured or extended under its name, now replaces the earlier one where it stood: `[StarterKit, Pagination.configure(...)]` uses the caller's Pagination, and `StarterKit.configure({ pagination })` registers a Pagination holding that page.

DOCX import reads the last section's page size, margins and `w:pgNumType w:start`, with Word's defaults for what it leaves out; a landscape page's size is taken as given. It reports a gutter, a fixed top or bottom margin (kept as a minimum), page numbers in another format, the page of any earlier section, and a page it cannot use. Imported headers and footers keep the section's distance from the edge. Export writes the document's page — its editor's for a document that sets none — its page-number start, and each band's distance from the edge, the page margin for a band that sets none.

**Breaking:**
- `LayoutCoordinatorOptions.pageConfig` is now `pageConfigFor(doc)`.
- `IBaseEditor` requires `pageConfig`; `DocxContext` requires `section` (`setPage`, `page`), and `DocxImportContext.section` requires `page`. Code that builds one of these by hand must add them.
- `ResolvedHeaderFooter` requires `shownPageNumber`, and `SlotLayout` requires `gap`.
- `ChromeContribution.replacesTopMargin` and `replacesBottomMargin` now mean a band in the margin, measured from the page edge: the body starts at the larger of the band and the margin, and a page the band reports 0 for keeps its margin.
- `HeaderFooterDefinition.margin` is no longer raised to `activeEditingGap`.
- A `ServerEditor` exports a document with no page on its editor's page, A4 by default, where it wrote US Letter.
