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
  type PageSettings,
  type PageSettingsPatch,
} from "../../model/pageSettings";

/**
 * Pagination — the page a document is laid out on.
 *
 * Its options are the page an editor is configured with. A document stores
 * its own page in `doc.attrs.pageSettings`, which wins over the configured one
 * and travels with the document: a new document is given its editor's page
 * when it is created, and an imported one the page its file sets. Without this
 * extension the editor falls back to `EditorOptions.pageConfig`, then to A4.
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
    return { pageSettings: { default: null } };
  },

  addImports() {
    return {
      docx: {
        onImportComplete: (doc: PmNode, ctx: DocxImportContext) => {
          const page = ctx.section.page;
          if (!page) return doc;
          const { pageWidth, pageHeight, margins, pageNumberStart } = page;
          const pageSettings = { pageWidth, pageHeight, margins, ...(pageNumberStart === undefined ? {} : { pageNumberStart }) };
          return isPageSettings(pageSettings)
            ? doc.type.create({ ...doc.attrs, pageSettings }, doc.content, doc.marks)
            : doc;
        },
      },
    };
  },

  addExports() {
    return {
      docx: {
        onBeforeExport: (ctx: DocxContext) => {
          const page = pageShownBy(ctx.editor);
          if (page) ctx.section.setPage(page);
        },
      },
    };
  },

  addCommands() {
    // The page a change starts from: the one the document is shown on, else this extension's own.
    const currentPage = (doc: PmNode): PageSettings =>
      pageSettingsOf(doc) ?? pageShownBy(this.editor()) ?? pageSettingsFrom(this.options);
    const setPageSettings = (patch: PageSettingsPatch): Command => (state, dispatch) => {
      const next = applyPageSettingsPatch(currentPage(state.doc), patch);
      if (!isPageSettings(next)) return false;
      if (dispatch) dispatch(state.tr.setDocAttribute("pageSettings", next));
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

/** The page a document is shown on: its own, else the one its editor lays it out on; null for an editor without a view and a document without a page. */
function pageShownBy(editor: IBaseEditor): PageSettings | null {
  const own = pageSettingsOf(editor.getState().doc);
  if (own) return own;
  const shown: unknown = "pageConfig" in editor ? editor.pageConfig : undefined;
  return isPageSettings(shown) ? pageSettingsFrom(shown) : null;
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
