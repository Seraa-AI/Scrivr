import { describe, expect, it } from "vitest";
import { StarterKit } from "../StarterKit";
import { createTestEditor } from "../../test-utils";
import { shownPageNumber } from "../../model/pageSettings";

/** US Letter with 1" margins, at 96 px to the inch. */
const LETTER = { pageWidth: 816, pageHeight: 1056, margins: { top: 96, right: 96, bottom: 96, left: 96 } };
const NARROW = { pageWidth: 600, pageHeight: 800, margins: { top: 40, right: 50, bottom: 40, left: 50 } };

const letterEditor = (content?: Record<string, unknown>) =>
  createTestEditor({ extensions: [StarterKit.configure({ pagination: LETTER })], ...(content ? { content } : {}) });
const doc = (attrs: Record<string, unknown> | null, text = "Some text") =>
  ({ type: "doc", ...(attrs ? { attrs } : {}), content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

describe("page settings on the document", () => {
  it("writes the page a new document's editor is configured with into the document", () => {
    const editor = letterEditor();
    expect(editor.getState().doc.attrs["pageSettings"]).toEqual(LETTER);
    expect(editor.getState().doc.attrs["pageSettings"]).not.toHaveProperty("pageNumberStart");
  });

  it("leaves a loaded document without page settings as it is, on the configured page", () => {
    const editor = letterEditor(doc(null));
    expect(editor.getState().doc.attrs["pageSettings"]).toBeNull();
    expect(editor.pageConfig.pageWidth).toBe(816);
  });

  it("lays a document out on its own page, whatever its editor is configured with", () => {
    const editor = letterEditor(doc({ pageSettings: NARROW }));
    expect(editor.pageConfig).toMatchObject(NARROW);
    expect(editor.layout.pageConfig).toMatchObject(NARROW);
    expect(editor.layout.pages[0]!.blocks[0]!.width).toBe(600 - 50 - 50);
  });

  it("changes the page in one undo step, keeping the margins a change leaves out", () => {
    const editor = letterEditor(doc({ pageSettings: LETTER }));
    editor.commands.setPageSettings({ margins: { left: 48 } });
    expect(editor.pageConfig.margins).toEqual({ top: 96, right: 96, bottom: 96, left: 48 });
    expect(editor.layout.pages[0]!.blocks[0]!.x).toBe(48);
    editor.commands.undo();
    expect(editor.pageConfig.margins).toEqual(LETTER.margins);
    expect(editor.layout.pages[0]!.blocks[0]!.x).toBe(96);
  });

  it("returns a document to its editor's page when its page settings are reset", () => {
    const editor = letterEditor(doc({ pageSettings: NARROW }));
    editor.commands.resetPageSettings();
    expect(editor.getState().doc.attrs["pageSettings"]).toBeNull();
    expect(editor.pageConfig.pageWidth).toBe(816);
  });

  it("lays a document out on its editor's page when its page settings are unusable", () => {
    for (const bad of [
      { ...NARROW, pageWidth: 0 },
      { ...NARROW, pageHeight: Number.NaN },
      { ...NARROW, margins: { ...NARROW.margins, left: 400, right: 400 } },
      { pageWidth: 600 },
    ]) {
      expect(letterEditor(doc({ pageSettings: bad })).pageConfig.pageWidth).toBe(816);
    }
  });

  it("hands out one page object until the page changes in value", () => {
    const editor = letterEditor(doc({ pageSettings: LETTER }));
    const first = editor.pageConfig;
    expect(editor.pageConfig).toBe(first);
    editor.commands.setPageSettings({ margins: { top: 96 } });
    expect(editor.pageConfig).toBe(first);
    editor.commands.setPageSettings({ pageWidth: 700 });
    expect(editor.pageConfig).not.toBe(first);
  });

  it("keeps pageless and the font family as its editor's, not the document's", () => {
    const editor = createTestEditor({
      extensions: [StarterKit.configure({ pagination: { ...LETTER, pageless: true, fontFamily: "Georgia" } })],
      content: doc({ pageSettings: NARROW }),
    });
    expect(editor.pageConfig).toMatchObject({ pageWidth: 600, pageless: true, fontFamily: "Georgia" });
  });
});

describe("the number a page shows", () => {
  const withStart = (pageNumberStart?: number) =>
    letterEditor(doc({ pageSettings: { ...LETTER, ...(pageNumberStart === undefined ? {} : { pageNumberStart }) } })).getState().doc;

  it("counts from 1 by default, and from the start a document sets, 0 included", () => {
    expect([1, 2, 3].map((page) => shownPageNumber(withStart(), page))).toEqual([1, 2, 3]);
    expect([1, 2, 3].map((page) => shownPageNumber(withStart(0), page))).toEqual([0, 1, 2]);
    expect([1, 2, 3].map((page) => shownPageNumber(withStart(5), page))).toEqual([5, 6, 7]);
  });

  it("counts from 1 for a document without page settings", () => {
    expect(shownPageNumber(letterEditor(doc(null)).getState().doc, 4)).toBe(4);
  });
});
