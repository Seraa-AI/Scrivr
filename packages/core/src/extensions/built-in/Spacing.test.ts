import { describe, expect, it } from "vitest";
import { AllSelection, TextSelection } from "prosemirror-state";
import { ServerEditor } from "../../ServerEditor";
import { StarterKit } from "../StarterKit";
import { ExtensionManager } from "../ExtensionManager";
import { paragraphSpacing } from "../../model/paragraphSpacing";
import { Spacing, type BlockStyle, type LineSpacingRule, type TextMeasurerOptions } from "../../index";

/** Line and paragraph spacing, set as Word's and Google Docs' menus set them. */

const PT12 = 16;

function editorWith(blocks: object[], docAttrs: Record<string, unknown> = {}) {
  const editor = new ServerEditor({ extensions: [StarterKit] });
  editor.setContent({ type: "doc", attrs: docAttrs, content: blocks });
  return editor;
}

const paragraph = (text: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs, content: [{ type: "text", text }] });
const heading = (text: string) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });

/** The spacing of each block with text: the editor keeps an empty paragraph at the end. */
function spacings(editor: ServerEditor) {
  const out: ReturnType<typeof paragraphSpacing>[] = [];
  editor.getState().doc.forEach((node) => {
    if (node.textContent) out.push(paragraphSpacing(node));
  });
  return out;
}

const selectAll = (editor: ServerEditor) => editor.applyTransaction(editor.getState().tr.setSelection(new AllSelection(editor.getState().doc)));
const caretIn = (editor: ServerEditor, pos: number) => editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, pos)));

describe("setting a line spacing", () => {
  it("sets every paragraph and heading in the selection, and null takes it back to the default", () => {
    const editor = editorWith([paragraph("a"), heading("h")]);
    selectAll(editor);
    expect(editor.commands.setLineSpacing({ rule: "auto", value: 1.5 })).toBe(true);
    expect(spacings(editor).map((s) => s.line)).toEqual([{ rule: "auto", value: 1.5 }, { rule: "auto", value: 1.5 }]);
    editor.commands.setLineSpacing(null);
    expect(spacings(editor).map((s) => s.line)).toEqual([null, null]);
  });

  it("is the caret's paragraph alone without a selection", () => {
    const editor = editorWith([paragraph("a"), paragraph("b")]);
    caretIn(editor, 1);
    editor.commands.setLineSpacing({ rule: "exact", value: 20 });
    expect(spacings(editor).map((s) => s.line)).toEqual([{ rule: "exact", value: 20 }, null]);
  });
});

describe("setting paragraph spacing", () => {
  it("sets the space before and after each on its own", () => {
    const editor = editorWith([paragraph("a", { spaceBefore: 4, spaceAfter: 8 })]);
    caretIn(editor, 1);
    editor.commands.setParagraphSpacing({ after: 0 });
    expect(spacings(editor)[0]).toMatchObject({ before: 4, after: 0 });
    editor.commands.setParagraphSpacing({ before: null });
    expect(spacings(editor)[0]).toMatchObject({ before: null, after: 0 });
  });

  it("adds 12pt before a paragraph with none, and removes it from one that has some, as Word's menu does", () => {
    const editor = editorWith([paragraph("a", { spaceBefore: 0 }), paragraph("b", { spaceBefore: 0 })]);
    selectAll(editor);
    editor.commands.toggleSpaceBefore();
    expect(spacings(editor).map((s) => s.before)).toEqual([PT12, PT12]);
    editor.commands.toggleSpaceBefore();
    expect(spacings(editor).map((s) => s.before)).toEqual([0, 0]);
  });

  it("removes a space its style gives it, read as the paragraph shows it", () => {
    const editor = editorWith([paragraph("a")], { defaultParagraphSpacing: { before: 0, after: 10, line: { rule: "auto", value: 1 } } });
    caretIn(editor, 1);
    editor.commands.toggleSpaceAfter();
    expect(spacings(editor)[0]?.after).toBe(0);
  });
});

describe("toggling space on a list's paragraph", () => {
  it("reads the space the list shows, not a body paragraph's", () => {
    // A list item's paragraph is spaced by the list's style (no space before),
    // while a body paragraph here has 10px before: adding space must add it.
    const editor = editorWith(
      [{ type: "bulletList", content: [{ type: "listItem", content: [paragraph("item")] }] }],
      { defaultParagraphSpacing: { before: 10, after: 10, line: { rule: "auto", value: 1 } } },
    );
    caretIn(editor, 3);
    editor.commands.toggleSpaceBefore();
    let before: number | null = null;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "paragraph" && node.textContent === "item") before = paragraphSpacing(node).before;
    });
    expect(before).toBe(PT12);
  });
});

describe("the line spacing toolbar", () => {
  it("offers Word's presets, each a multiple of a single line, pressed on a paragraph set to it", () => {
    const editor = editorWith([paragraph("a", { lineSpacing: { rule: "auto", value: 1.15 } })]);
    const items = new ExtensionManager([StarterKit]).buildToolbarItems().filter((item) => item.group === "lineSpacing");
    expect(items.map((item) => item.label)).toEqual(["1.0", "1.15", "1.5", "2.0"]);
    const state = { activeMarks: [], activeMarkAttrs: {}, blockType: "paragraph", blockAttrs: { lineSpacing: { rule: "auto", value: 1.15 } }, ancestors: [] };
    expect(items.filter((item) => item.isActive(state)).map((item) => item.label)).toEqual(["1.15"]);
    const double = items.find((item) => item.label === "2.0");
    expect([double?.command, double?.args]).toEqual(["setLineSpacing", [{ rule: "auto", value: 2 }]]);
  });
});

describe("clearing formatting", () => {
  it("takes a paragraph's spacing back to the document's, as Word and Google Docs do", () => {
    const editor = editorWith([paragraph("a", { spaceBefore: 8, spaceAfter: 0, lineSpacing: { rule: "exact", value: 30 }, contextualSpacing: true })]);
    selectAll(editor);
    editor.commands.clearFormatting();
    expect(spacings(editor)[0]).toMatchObject({ before: null, after: null, line: null, contextual: false });
  });
});

describe("the spacing surface", () => {
  it("is importable from the package", () => {
    const rule: LineSpacingRule = "atLeast";
    const style: BlockStyle = { font: "14px", spaceBefore: 0, spaceAfter: 0, align: "left", lineSpacing: { rule, value: 20 } };
    const options: TextMeasurerOptions = { install: async (resource) => resource.family };
    expect([Spacing.name, style.lineSpacing?.rule, typeof options.install]).toEqual(["spacing", "atLeast", "function"]);
  });
});
