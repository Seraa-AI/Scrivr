/**
 * What the overlay actually asks to be drawn.
 *
 * The handler decides, per block, whether to build render instructions at all.
 * It used to ask only when the block contained a deletion — which a formatting
 * proposal never does — so the drawing existed and was never reached. Testing
 * the instruction builder alone cannot see that; the handler has to run.
 */
import { describe, expect, it, vi } from "vitest";
import { CharacterMap, defaultEditorTheme, defaultPageConfig } from "@scrivr/core";
import { computeAiSuggestion } from "../computeAiSuggestion";
import { createSuggestionOverlayHandler } from "../AiSuggestion";
import { AiTestEditor, doc, moveFirstBlockToEnd, p } from "./helpers";

/** A canvas context that records which decorations were drawn. */
function recordingContext() {
  const strokes: number[] = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, stroke() { strokes.push(1); },
    moveTo(_x: number, _y: number) {}, lineTo(_x: number, _y: number) {}, setLineDash() {}, fillRect() {},
    strokeStyle: "", lineWidth: 0, lineCap: "", globalAlpha: 1, fillStyle: "",
  };
  if (!isContext(ctx)) throw new Error("recording context lacks drawing calls");
  return { ctx, strokes };
}

describe("the overlay handler", () => {
  it("asks for instructions on a block that only proposes formatting", () => {
    const editor = new AiTestEditor(doc(p("plain and more", "p1")));
    const suggestion = computeAiSuggestion(editor.getState(), {
      blocks: [{ nodeId: "p1", proposedSpans: [
        { text: "plain ", marks: [] },
        { text: "and", marks: [{ type: "bold" }] },
        { text: " more", marks: [] },
      ] }],
      authorID: "AI Assistant",
    })!;
    // No deletion anywhere — the case the old gate excluded.
    expect(suggestion.blocks[0]!.ops.some((op) => op.type === "delete")).toBe(false);

    editor.showSuggestion(suggestion);
    // "all" so the assertion is about what the handler draws, not about which
    // block happens to hold the caret.
    const handler = createSuggestionOverlayHandler(editor, "all");

    // A real CharacterMap with a real line and the glyphs of the run, so the
    // handler's geometry lookups answer from the same code the renderer uses.
    const charMap = new CharacterMap();
    const text = "plain and more";
    const blockStart = 1;
    charMap.registerLine({
      page: 0, lineIndex: 0, y: 0, height: 12, x: 0, contentWidth: text.length * 10,
      startDocPos: blockStart, endDocPos: blockStart + text.length,
    });
    for (let i = 0; i < text.length; i++) {
      charMap.registerGlyph({
        docPos: blockStart + i, x: i * 10, y: 0, lineY: 0,
        width: 10, height: 12, page: 0, lineIndex: 0,
      });
    }
    const { ctx, strokes } = recordingContext();

    handler(ctx, 0, defaultPageConfig, charMap, defaultEditorTheme);

    // The margin stripe alone is not the formatting decoration: the underline
    // is an extra stroke over the run whose appearance changes.
    expect(strokes.length).toBeGreaterThan(1);
  });
});

/** The recording context, checked to have what the handler draws with. */
function isContext(value: unknown): value is CanvasRenderingContext2D {
  return typeof value === "object" && value !== null && "stroke" in value && "moveTo" in value;
}

describe("the overlay handler on a block with a pending move", () => {
  it("draws on the moved block, not the copy it left behind", () => {
    const editor = new AiTestEditor(doc(p("The quick fox", "b1"), p("tail", "b2")));
    const suggestion = computeAiSuggestion(editor.getState(), {
      blocks: [{ nodeId: "b1", proposedText: "The slow fox" }],
      authorID: "AI Assistant",
    });
    if (!suggestion) throw new Error("no suggestion");
    editor.showSuggestion(suggestion);
    moveFirstBlockToEnd(editor);
    const handler = createSuggestionOverlayHandler(editor, "all");

    // Only the moved block is laid out here, so a handler reading the copy
    // left behind finds no line to draw on.
    const { doc: after } = editor.getState();
    const text = "The quick fox";
    const blockStart = after.content.size - after.child(after.childCount - 1).nodeSize + 1;
    const charMap = new CharacterMap();
    charMap.registerLine({
      page: 0, lineIndex: 0, y: 0, height: 12, x: 0, contentWidth: text.length * 10,
      startDocPos: blockStart, endDocPos: blockStart + text.length,
    });
    for (let i = 0; i < text.length; i++) {
      charMap.registerGlyph({
        docPos: blockStart + i, x: i * 10, y: 0, lineY: 0,
        width: 10, height: 12, page: 0, lineIndex: 0,
      });
    }
    const { ctx, strokes } = recordingContext();

    handler(ctx, 0, defaultPageConfig, charMap, defaultEditorTheme);

    expect(strokes.length).toBeGreaterThan(0);
  });
});

describe("the overlay handler on a block across two columns", () => {
  it("draws a stripe beside each, as high as the block is there", () => {
    const text = "one two";
    const editor = new AiTestEditor(doc(p(text, "b1")));
    const suggestion = computeAiSuggestion(editor.getState(), { blocks: [{ nodeId: "b1", proposedText: "one three" }], authorID: "AI Assistant" });
    if (!suggestion) throw new Error("no suggestion");
    editor.showSuggestion(suggestion);
    const charMap = new CharacterMap();
    charMap.registerRegions(1, [{ x: 50, y: 40, width: 200, height: 100 }, { x: 300, y: 40, width: 200, height: 100 }], [0, 1]);
    charMap.registerLine({ page: 1, lineIndex: 0, y: 120, height: 20, x: 70, contentWidth: 180, startDocPos: 1, endDocPos: 5 });
    charMap.registerLine({ page: 1, lineIndex: 1, y: 40, height: 20, x: 320, contentWidth: 180, startDocPos: 5, endDocPos: 1 + text.length });
    const { ctx } = recordingContext();
    const from: number[][] = [];
    const to: number[][] = [];
    vi.spyOn(ctx, "moveTo").mockImplementation((x: number, y: number) => { from.push([x, y]); });
    vi.spyOn(ctx, "lineTo").mockImplementation((x: number, y: number) => { to.push([x, y]); });

    createSuggestionOverlayHandler(editor, "all")(ctx, 1, defaultPageConfig, charMap, defaultEditorTheme);

    expect(from.slice(0, 2)).toEqual([[45, 123], [295, 43]]);
    expect(to.slice(0, 2)).toEqual([[45, 137], [295, 57]]);
  });
});
