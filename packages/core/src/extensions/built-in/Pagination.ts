import { Extension } from "../Extension";
import { defaultPageConfig } from "../../layout/PageLayout";
import type { PageConfig } from "../../layout/PageLayout";
import type { Command } from "prosemirror-state";
import type { Node as PmNode } from "prosemirror-model";
import type { DocxContext, DocxImportContext } from "../../exports/docx";
import type { IBaseEditor } from "../types";
import {
  applyPageSettingsPatch,
  isPageSettings,
  pageSettingsFrom,
  pageSettingsOf,
  samePageSettings,
  type PageSettings,
  type PageSettingsPatch,
} from "../../model/pageSettings";

/**
 * Pagination — the page a document is laid out on.
 *
 * Its options are the page an editor is configured with; `EditorOptions.pageConfig`
 * goes over them, and without either the editor uses A4. A document stores its
 * own page in `doc.attrs.pageSettings`, which wins over the configured one and
 * travels with the document: a new document is given its editor's page when it
 * is created, and an imported one the page its file sets.
 *
 * Usage:
 *   // US Letter
 *   StarterKit.configure({ pagination: { pageWidth: 816, pageHeight: 1056, margins: { top: 96, right: 96, bottom: 96, left: 96 } } })
 *
 *   // Change a document's page, as one undo step every collaborator sees
 *   editor.commands.setPageSettings({ margins: { left: 48 } })
 */
export const Pagination = Extension.create<PageConfig>({
  name: "pagination",
  defaultOptions: defaultPageConfig,
  addPageConfig() {
    return this.options;
  },

  addDocAttrs() {
    return { pageSettings: { default: null, omittedWhenUnset: true } };
  },

  addImports() {
    return {
      docx: {
        onImportComplete: (doc: PmNode, ctx: DocxImportContext) => {
          const page = ctx.section.page;
          if (!page) return doc;
          const { header: _header, footer: _footer, ...pageSettings } = page;
          if (isPageSettings(pageSettings)) return doc.type.create({ ...doc.attrs, pageSettings }, doc.content, doc.marks);
          ctx.report.changed("w:sectPr", "page ignored: no room for text inside its margins, or larger than Word allows");
          return doc;
        },
      },
    };
  },

  addExports() {
    return {
      docx: {
        onBeforeExport: (ctx: DocxContext) => {
          ctx.section.setPage(pageOf(ctx.editor.getState().doc, ctx.editor));
        },
      },
    };
  },

  addCommands() {
    const setPageSettings = (patch: PageSettingsPatch): Command => (state, dispatch) => {
      const current = pageOf(state.doc, this.editor());
      const next = applyPageSettingsPatch(current, patch);
      if (!isPageSettings(next)) return false;
      // Unchanged, the document keeps following its editor's page if it did.
      if (dispatch && !samePageSettings(next, current)) dispatch(state.tr.setDocAttribute("pageSettings", next));
      return true;
    };
    const resetPageSettings = (): Command => (state, dispatch) => {
      if (state.doc.attrs["pageSettings"] === null) return false;
      if (dispatch) dispatch(state.tr.setDocAttribute("pageSettings", null));
      return true;
    };
    return { setPageSettings, resetPageSettings };
  },
});

/** The page `doc` is on: its own, else the one its editor lays it out on. */
function pageOf(doc: PmNode, editor: IBaseEditor): PageSettings {
  return pageSettingsOf(doc) ?? pageSettingsFrom(editor.pageConfig);
}

declare module "@scrivr/core" {
  interface Commands<ReturnType> {
    pagination: {
      /** Change the document's page; a field or margin the change leaves out stays as it was. */
      setPageSettings: (patch: PageSettingsPatch) => ReturnType;
      /** Lay the document out on its editor's page again. */
      resetPageSettings: () => ReturnType;
    };
  }
}
