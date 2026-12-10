import type { Node as PmNode } from "prosemirror-model";
import { Extension } from "../Extension";
import type { DocxContext, DocxImportContext } from "../../exports/docx";
import { defaultTabStop, WORD_DEFAULT_TAB_STOP } from "../../model/defaultTabStop";

/**
 * Document — root-of-doc extension. It contributes the baseline `text`
 * markdown serializer rule (every doc has text nodes; `prosemirror-markdown`
 * needs an explicit serializer for them) and the document's own settings.
 *
 * The `doc` and `text` node specs are seeded by `ExtensionManager` as a
 * baseline so an editor with no extensions still parses. The
 * `hardBreak` node lives in the `HardBreak` extension.
 *
 * Kept as a separate extension (rather than folded into the baseline)
 * so apps that want a custom doc shape can disable it via
 * `StarterKit.configure({ document: false })` and supply their own.
 */
export const Document = Extension.create({
  name: "document",

  addDocAttrs() {
    // Word's default tab stops, in px; null is Word's own, half an inch. Read through defaultTabStop.
    return { defaultTabStop: { default: null } };
  },

  addImports() {
    return {
      docx: {
        onImportComplete: (doc: PmNode, ctx: DocxImportContext) => {
          const { defaultTabStop: tabStop } = ctx.settings;
          return tabStop === null ? doc : doc.type.create({ ...doc.attrs, defaultTabStop: tabStop }, doc.content, doc.marks);
        },
      },
    };
  },

  addExports() {
    return {
      docx: {
        onBeforeExport: (ctx: DocxContext) => {
          const tabStop = defaultTabStop(ctx.editor.getState().doc);
          if (tabStop !== WORD_DEFAULT_TAB_STOP) ctx.settings.setDefaultTabStop(tabStop);
        },
      },
    };
  },

  addMarkdownSerializerRules() {
    return {
      nodes: {
        text(state, node) {
          state.text(node.text!);
        },
      },
    };
  },
});
