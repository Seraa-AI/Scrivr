import { describe, expect, it } from "vitest";
import { StarterKit } from "../StarterKit";
import { Extension } from "../Extension";
import { Paragraph } from "./Paragraph";
import { Pagination } from "./Pagination";
import { ServerEditor } from "../../ServerEditor";
import { defaultPagelessConfig } from "../../layout/PageLayout";
import { createTestEditor } from "../../test-utils";
// Through the package barrel: what a host reads a document's page with.
import { isPageSettings, pageSettingsOf, shownPageNumber, type PageSettings, type PageSettingsPatch } from "../../index";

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

  it("counts from 1 again when a change clears the start, keeping the rest of the page", () => {
    const editor = letterEditor(doc({ pageSettings: { ...NARROW, pageNumberStart: 0 } }));
    editor.commands.setPageSettings({ pageNumberStart: null });
    expect(editor.getState().doc.attrs["pageSettings"]).toEqual(NARROW);
  });

  it("writes nothing for a change that changes nothing", () => {
    const editor = letterEditor(doc(null));
    expect(editor.commands.setPageSettings({ pageNumberStart: null })).toBe(true);
    expect(editor.commands.setPageSettings({ margins: { left: 96 } })).toBe(true);
    expect(editor.getState().doc.attrs["pageSettings"]).toBeNull();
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
      { ...NARROW, margins: { ...NARROW.margins, left: -50 } },
      { ...NARROW, pageWidth: 23 * 96 },
      { ...NARROW, pageNumberStart: -1 },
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

describe("the page an editor without a view lays a document out on", () => {
  it("is its kit's configured page, which a change to a document without one starts from", () => {
    const server = new ServerEditor({ extensions: [StarterKit.configure({ pagination: LETTER })], content: doc(null) });
    expect(server.pageConfig).toMatchObject(LETTER);
    server.commands.setPageSettings({ margins: { left: 48 } });
    expect(server.getState().doc.attrs["pageSettings"]).toEqual({ ...LETTER, margins: { ...LETTER.margins, left: 48 } });
  });

  it("follows the document's own page", () => {
    expect(new ServerEditor({ content: doc({ pageSettings: NARROW }) }).pageConfig).toMatchObject(NARROW);
  });
});

describe("a pageless editor and the document's page", () => {
  const pageless = (content?: Record<string, unknown>) =>
    createTestEditor({ extensions: [StarterKit.configure({ pagination: defaultPagelessConfig })], ...(content ? { content } : {}) });

  it("gives a new document no page, having none of its own to give", () => {
    expect(pageless().getState().doc.attrs["pageSettings"]).toBeNull();
  });

  it("takes the document's width and margins but keeps its own height", () => {
    const editor = pageless(doc({ pageSettings: NARROW }));
    expect(editor.pageConfig).toMatchObject({ pageWidth: 600, margins: NARROW.margins, pageHeight: 0, pageless: true });
  });

  it("keeps its column when a change leaves the size alone", () => {
    const editor = pageless(doc(null));
    editor.commands.setPageSettings({ pageNumberStart: 5 });
    expect(editor.pageConfig).toMatchObject({ pageWidth: defaultPagelessConfig.pageWidth, margins: defaultPagelessConfig.margins });
  });
});

describe("an extension listed again", () => {
  it("replaces the kit's own where it stood, so a paragraph still opens a new document", () => {
    const editor = createTestEditor({ extensions: [StarterKit, Paragraph.configure({}), Pagination.configure(LETTER)] });
    expect(editor.getState().doc.firstChild?.type.name).toBe("paragraph");
    expect(editor.pageConfig.pageWidth).toBe(816);
  });

  it("keeps the one the caller lists, before the kit as after it", () => {
    for (const extensions of [[Pagination.configure(LETTER), StarterKit], [StarterKit, Pagination.configure(LETTER)]]) {
      expect(createTestEditor({ extensions }).pageConfig.pageWidth).toBe(816);
    }
  });

  it("still clashes with an unrelated extension of the same name", () => {
    const impostor = Extension.create({ name: "pagination", addDocAttrs: () => ({ pageSettings: { default: null } }) });
    expect(() => createTestEditor({ extensions: [StarterKit, impostor] })).toThrow(/pageSettings/);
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

describe("reading a document's page", () => {
  it("answers with the page it stores, or null for none or one it cannot be laid out on", () => {
    const page: PageSettings = { ...LETTER, pageNumberStart: 0 };
    const patch: PageSettingsPatch = { margins: { left: 48 } };
    expect(isPageSettings(page)).toBe(true);
    expect(isPageSettings(patch)).toBe(false);
    expect(pageSettingsOf(letterEditor(doc({ pageSettings: page })).getState().doc)).toEqual(page);
    expect(pageSettingsOf(letterEditor(doc({ pageSettings: { pageWidth: 600 } })).getState().doc)).toBeNull();
  });
});
