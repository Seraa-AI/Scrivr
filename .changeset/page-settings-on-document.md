---
"@scrivr/core": patch
"@scrivr/plugins": patch
"@scrivr/docx": patch
---

A document carries its own page. `doc.attrs.pageSettings` holds its size, margins and page-number start, stored on the document as its headers and footers are: it travels with the document, reaches every collaborator, undoes like any edit, and wins over the page the editor is configured with. `editor.commands.setPageSettings(patch)` changes it, keeping any field or margin the patch leaves out, as one undo step. `resetPageSettings()` returns the document to its editor's page. A new document takes its editor's page when it is created. A loaded document that sets none stays as it is. `StarterKit` registers this through `Pagination`, so the schema gains the `pageSettings` doc attribute.

`Editor.pageConfig` is now the page the document is laid out on, read each time, and stays one object while the page is unchanged in value. A fit zoom fits again when the document changes its page. `pageless` and `fontFamily` stay the editor's. `isPageSettings`, `pageSettingsOf`, `shownPageNumber` and the `PageSettings` and `PageSettingsPatch` types are new exports. `LayoutCoordinatorOptions.pageConfig` is now `pageConfigFor(doc)`.

A band in the margin now sits there as Word places it: the body starts below the top margin, or below the header when it reaches further, and ends above the bottom margin, or above the footer. A footer keeps its distance from the bottom edge wherever the body ends. A page without a header or footer keeps its margin. Before, a header or footer replaced the margin, so a header set 0.5" from the edge pulled the body up to just under it. Two related fixes: a footer used to add to the bottom margin whenever the first page had none, and a later copy of an extension (`[StarterKit, Pagination.configure(...)]`) now overrides the kit's own instead of being reported as a clash.

Page numbers count from the document's start: a header or footer's page number shows it on screen and in PDF, its width is reserved for the numbers the pages show, and odd and even pages follow it, as in Word. `SlotContext` gains `shownPageNumber`, `resolveSlotKey` now takes a `SlotContext`, and the resolved header/footer payload carries `shownPageNumber`.

DOCX import reads the last section's page size, margins and `w:pgNumType w:start`, with Word's defaults for what it leaves out. A landscape page's size is taken as given. Import reports a gutter, a fixed top or bottom margin (kept as a minimum) and the page of any earlier section as changed. Imported headers and footers keep the section's distance from the edge, with no gap of their own. Export writes the document's page, page-number start, and header and footer distances back. `DocxImportContext.section.page` and `DocxContext.section.setPage` are new.
