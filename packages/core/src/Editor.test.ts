import { describe, it, expect, vi } from "vitest";
import { Editor } from "./Editor";
import { StarterKit } from "./extensions/StarterKit";
import { Extension } from "./extensions/Extension";
import { NodeSelection, TextSelection } from "prosemirror-state";
import type { EditorState } from "prosemirror-state";
import { createTestEditor } from "./test-utils";
import { Field } from "./extensions/built-in/Field";
import type { Node as PmNode } from "prosemirror-model";

/**
 * Editor tests — cursor movement, selection, and edge case safety.
 *
 * We mount the editor into a real (happy-dom) div so the textarea is
 * available, then simulate input via the textarea to seed document content.
 *
 * All assertions go through editor.getState().selection so we stay
 * framework-agnostic and don't depend on the canvas or layout engine.
 *
 * Canvas measurement comes from the real `@napi-rs/canvas` (Skia) backend
 * wired in `vitest.setup.ts` — no fake measureText.
 */

function makeEditor() {
  const container = document.createElement("div");
  document.body.appendChild(container);

  let latestState: EditorState | null = null;
  const editor = createTestEditor({
    onChange: (s) => { latestState = s; },
  });
  editor.mount(container);

  /** Type text into the editor via textarea simulation */
  function type(text: string) {
    const ta = container.querySelector("textarea")!;
    ta.value = text;
    ta.dispatchEvent(new Event("input"));
  }

  function cleanup() {
    editor.destroy();
    container.remove();
  }

  return {
    editor,
    container,
    type,
    cleanup,
    getState: () => latestState ?? editor.getState(),
  };
}

function findNodePos(state: EditorState, typeName: string): number | null {
  let found: number | null = null;
  state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name === typeName) {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}

function findTextPos(state: EditorState, text: string): number | null {
  let found: number | null = null;
  state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.isText && node.text?.includes(text)) {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}

// ── Initial cursor placement ──────────────────────────────────────────────────

describe("Editor — initial cursor placement", () => {
  it("places the cursor at the start of the document on mount", () => {
    const { editor, cleanup } = makeEditor();
    const sel = editor.getState().selection;
    // PM default: position 1 (inside the first paragraph, before any text)
    expect(sel.head).toBe(1);
    expect(sel.anchor).toBe(1);
    cleanup();
  });

  it("cursor is collapsed (not a selection) on mount", () => {
    const { editor, cleanup } = makeEditor();
    expect(editor.getState().selection.empty).toBe(true);
    cleanup();
  });
});

describe("charMap generation", () => {
  it("carries the version of the layout that populated it", () => {
    const { editor, cleanup } = makeEditor();
    const version = editor.layout.version;
    expect(editor.charMap.generation).toBe(version);
    cleanup();
  });

  it("advances with the layout when the document changes", () => {
    const { editor, type, cleanup } = makeEditor();
    const before = editor.layout.version;
    type("hello");
    const after = editor.layout.version;
    expect(after).toBeGreaterThan(before);
    expect(editor.charMap.generation).toBe(after);
    cleanup();
  });
});

describe("publication order", () => {
  it("marks the layout stale before the new document is observable", () => {
    const { editor, type, cleanup } = makeEditor();
    const before = editor.layout.version;

    // Capture the FIRST notification only — the rAF flush that follows would
    // report a correct version either way and mask the ordering.
    let seenByListener: number | null = null;
    const off = editor.subscribe(() => {
      if (seenByListener === null) seenByListener = editor.layout.version;
    });
    type("hello");
    off();

    expect(seenByListener).not.toBeNull();
    expect(seenByListener).toBeGreaterThan(before);
    cleanup();
  });

  it("hands the same layout to an update handler and a subscriber", () => {
    const { editor, type, cleanup } = makeEditor();

    let seenByEvent: number | null = null;
    let seenByListener: number | null = null;
    const offEvent = editor.on("update", () => {
      if (seenByEvent === null) seenByEvent = editor.layout.version;
    });
    const offListener = editor.subscribe(() => {
      if (seenByListener === null) seenByListener = editor.layout.version;
    });
    type("hello");
    offEvent();
    offListener();

    expect(seenByEvent).toBe(seenByListener);
    cleanup();
  });
});

describe("Editor.ensureFullLayout", () => {
  it("synchronously completes a streamed initial layout", () => {
    const content = {
      type: "doc",
      content: Array.from({ length: 160 }, (_, index) => ({
        type: "paragraph",
        content: [{ type: "text", text: `Paragraph ${index + 1}` }],
      })),
    };
    const editor = createTestEditor({ content });

    const initialLayout = editor.layout;
    expect(initialLayout.isPartial).toBe(true);
    expect(
      initialLayout.pages.reduce((count, page) => count + page.blocks.length, 0),
    ).toBe(100);

    editor.ensureFullLayout();
    const fullLayout = editor.layout;

    expect(fullLayout.isPartial).toBeUndefined();
    expect(
      fullLayout.pages.reduce((count, page) => count + page.blocks.length, 0),
    ).toBe(160);

    editor.destroy();
  });

  it("lays out the full tail past a mid-document table (no truncated copy)", () => {
    // A tableRow bypasses the measure cache, so it's a cache miss mid-document;
    // the cached paragraphs after it used to trigger pagination's
    // early-termination, which copied the partial layout's truncated tail.
    const cell = (t: string) => ({
      type: "tableCell",
      content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
    });
    const para = (i: number) => ({
      type: "paragraph",
      content: [{ type: "text", text: `Paragraph ${i} with enough words to wrap across a couple of lines in the column.` }],
    });
    const content = {
      type: "doc",
      content: [
        ...Array.from({ length: 40 }, (_, i) => para(i + 1)),
        {
          type: "table",
          attrs: { layout: "fixed", grid: [100, 100] },
          content: [{ type: "tableRow", content: [cell("A"), cell("B")] }],
        },
        ...Array.from({ length: 260 }, (_, i) => para(i + 41)),
      ],
    };
    const editor = createTestEditor({
      content,
      extensions: [StarterKit.configure({ table: true })],
    });
    expect(editor.layout.isPartial).toBe(true); // 300 paragraphs → streamed

    editor.ensureFullLayout();

    // Every paragraph must survive (≥300 blocks; page splits add a few more).
    const blocks = editor.layout.pages.reduce((c, p) => c + p.blocks.length, 0);
    expect(editor.layout.isPartial).toBeUndefined();
    expect(blocks).toBeGreaterThanOrEqual(300);

    editor.destroy();
  });
});

describe("Editor.scrollRangeIntoView", () => {
  const paragraph = (index: number) => ({
    type: "paragraph",
    content: [
      {
        type: "text",
        text: `Target paragraph ${index} with enough text to occupy its own layout line.`,
      },
    ],
  });

  it("populates a distant target page before resolving its coordinates", () => {
    const editor = createTestEditor({
      content: {
        type: "doc",
        content: Array.from({ length: 80 }, (_, index) => paragraph(index)),
      },
    });
    const target = findTextPos(editor.getState(), "Target paragraph 79")!;

    expect(editor.charMap.glyphsInRange(target, target + 1)).toHaveLength(0);
    editor.scrollRangeIntoView(target, target + 6);

    const glyph = editor.charMap.glyphsInRange(target, target + 1)[0];
    expect(glyph).toBeDefined();
    expect(glyph!.page).toBeGreaterThan(1);
    editor.destroy();
  });

  it("finishes a streamed layout when the target lies in its tail", () => {
    const editor = createTestEditor({
      content: {
        type: "doc",
        content: Array.from({ length: 160 }, (_, index) => paragraph(index)),
      },
    });
    const target = findTextPos(editor.getState(), "Target paragraph 159")!;
    expect(editor.layout.isPartial).toBe(true);

    editor.scrollRangeIntoView(target, target + 6);

    expect(editor.layout.isPartial).toBeUndefined();
    expect(editor.charMap.glyphsInRange(target, target + 1)[0]?.page).toBeGreaterThan(1);
    editor.destroy();
  });
});

describe("flush scrolls the cursor only on intent", () => {
  /** Capture rAF callbacks so the pending flush can be run synchronously. */
  function rafHarness() {
    const cbs: FrameRequestCallback[] = [];
    const spy = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => cbs.push(cb));
    return {
      flush: () => cbs.splice(0).forEach((cb) => cb(0)),
      restore: () => spy.mockRestore(),
    };
  }

  const docWith = (text: string) => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });

  it("does not scroll for an external transaction that didn't ask to", () => {
    const editor = createTestEditor({ content: docWith("hello world") });
    const scroll = vi.spyOn(editor, "scrollCursorIntoView").mockImplementation(() => {});
    const raf = rafHarness();
    raf.flush(); // drain any construction-time flush
    scroll.mockClear();

    editor.applyTransaction(editor.getState().tr.insertText("!", 1));
    raf.flush();
    expect(scroll).not.toHaveBeenCalled();

    // ...but an external transaction that explicitly requested it still scrolls.
    editor.applyTransaction(editor.getState().tr.insertText("?", 1).scrollIntoView());
    raf.flush();
    expect(scroll).toHaveBeenCalledTimes(1);

    raf.restore();
    editor.destroy();
  });

  it("scrolls for local input (typing)", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor();
    editor.mount(container);
    const scroll = vi.spyOn(editor, "scrollCursorIntoView").mockImplementation(() => {});
    const raf = rafHarness();
    raf.flush(); // drain mount-time flush
    scroll.mockClear();

    const ta = container.querySelector("textarea")!;
    ta.value = "abc";
    ta.dispatchEvent(new Event("input"));
    raf.flush();
    expect(scroll).toHaveBeenCalled();

    raf.restore();
    editor.destroy();
    container.remove();
  });

  it("an explicit range scroll cancels a cursor scroll coalesced into the same frame", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ content: docWith("hello world") });
    editor.mount(container);
    const scroll = vi.spyOn(editor, "scrollCursorIntoView").mockImplementation(() => {});
    const raf = rafHarness();
    raf.flush();
    scroll.mockClear();

    // Local edit sets the pending cursor scroll, then a range scroll supersedes
    // it before the frame flushes (the revealCitation-after-edit case).
    const ta = container.querySelector("textarea")!;
    ta.value = "x";
    ta.dispatchEvent(new Event("input"));
    editor.scrollRangeIntoView(1, 3);
    raf.flush();
    expect(scroll).not.toHaveBeenCalled();

    raf.restore();
    editor.destroy();
    container.remove();
  });

  it("cancelling the flush on setReady(false) drops the pending scroll intent", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ content: docWith("hello world") });
    editor.mount(container);
    const scroll = vi.spyOn(editor, "scrollCursorIntoView").mockImplementation(() => {});
    const raf = rafHarness();
    raf.flush();
    scroll.mockClear();

    const ta = container.querySelector("textarea")!;
    ta.value = "a";
    ta.dispatchEvent(new Event("input")); // sets flag + schedules the flush
    editor.setReady(false); // cancels the flush and should drop the intent
    editor.setReady(true);
    // An external transaction after resume must not inherit the stale intent.
    editor.applyTransaction(editor.getState().tr.insertText("!", 1));
    raf.flush();
    expect(scroll).not.toHaveBeenCalled();

    raf.restore();
    editor.destroy();
    container.remove();
  });
});

describe("Editor.moveNode", () => {
  function installImageParagraph(editor: Editor) {
    const schema = editor.schema;
    const image = schema.nodes["image"]!.create({
      src: "",
      width: 100,
      height: 80,
      wrappingMode: "square-left",
      floatOffset: { x: 0, y: 0 },
    });
    const para = schema.node("paragraph", null, [
      schema.text("A"),
      image,
      schema.text("B"),
    ]);
    editor.applyTransaction(
      editor.getState().tr.replaceWith(0, editor.getState().doc.content.size, para),
    );
    return { imagePos: 2, paragraphEnd: editor.getState().doc.resolve(2).end(1), paragraphStart: editor.getState().doc.resolve(2).start(1) };
  }

  it("moves an inline image structurally to the start of its paragraph", () => {
    const { editor, cleanup } = makeEditor();
    const { imagePos, paragraphStart } = installImageParagraph(editor);

    expect(editor.moveNode(imagePos, paragraphStart)).toBe(true);

    const movedPara = editor.getState().doc.firstChild!;
    expect(movedPara.child(0).type.name).toBe("image");
    expect(movedPara.textContent).toBe("AB");
    expect(editor.getState().selection.from).toBe(1);
    cleanup();
  });

  it("moves an inline image structurally to the end of its paragraph", () => {
    const { editor, cleanup } = makeEditor();
    const { imagePos, paragraphEnd } = installImageParagraph(editor);

    expect(editor.moveNode(imagePos, paragraphEnd)).toBe(true);

    const movedPara = editor.getState().doc.firstChild!;
    expect(movedPara.child(movedPara.childCount - 1).type.name).toBe("image");
    expect(movedPara.textContent).toBe("AB");
    cleanup();
  });
});

describe("Editor.placeInlineAtVisualPosition", () => {
  it("moves a floating image to the visual insertion point and clears placement attrs", () => {
    const { editor, cleanup } = makeEditor();
    const schema = editor.schema;
    const image = schema.nodes["image"]!.create({
      src: "",
      width: 100,
      height: 80,
      wrapMode: "square",
      xAlign: "custom",
      x: 120,
      yOffset: -20,
      floatOffset: { x: 0, y: 40 },
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Before")]),
      schema.node("paragraph", null, [image]),
    ]);
    editor.applyTransaction(
      editor.getState().tr.replaceWith(0, editor.getState().doc.content.size, doc.content),
    );

    let imagePos = -1;
    editor.getState().doc.descendants((node, pos) => {
      if (node.type.name === "image") imagePos = pos;
    });
    expect(imagePos).toBeGreaterThan(0);

    const posAtCoords = vi.spyOn(editor.charMap, "posAtCoords").mockReturnValue(1);
    expect(editor.placeInlineAtVisualPosition(imagePos)).toBe(true);

    const firstParagraph = editor.getState().doc.child(0);
    const movedImage = firstParagraph.child(0);
    // The paragraph it was alone in stays, as Word leaves it.
    expect(editor.getState().doc.childCount).toBe(2);
    expect(editor.getState().doc.child(1).childCount).toBe(0);
    expect(movedImage.type.name).toBe("image");
    expect(movedImage.attrs["wrapMode"]).toBe("inline");
    expect(movedImage.attrs["wrappingMode"]).toBe("inline");
    expect(movedImage.attrs["x"]).toBeNull();
    expect(movedImage.attrs["yOffset"]).toBe(0);
    expect(movedImage.attrs["floatOffset"]).toEqual({ x: 0, y: 0 });
    expect(posAtCoords).toHaveBeenCalled();
    cleanup();
  });

  it("leaves the paragraph a moved floating image was alone in, as Word does", () => {
    const { editor, cleanup } = makeEditor();
    const schema = editor.schema;
    const image = schema.nodes["image"]!.create({
      src: "",
      width: 100,
      height: 80,
      wrapMode: "square",
    });
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Before")]),
      schema.node("paragraph", null, [image]),
      schema.node("paragraph", null, [schema.text("After")]),
    ]);
    editor.applyTransaction(
      editor.getState().tr.replaceWith(0, editor.getState().doc.content.size, doc.content),
    );

    const imagePos = findNodePos(editor.getState(), "image")!;
    const afterPos = findTextPos(editor.getState(), "After")!;

    expect(editor.moveAndUpdateNode(imagePos, afterPos, { yOffset: 0 })).toBe(true);

    const paragraphs = Array.from({ length: editor.getState().doc.childCount }, (_, index) =>
      editor.getState().doc.child(index),
    );
    expect(paragraphs.map((node) => node.textContent)).toEqual(["Before", "", "After"]);
    expect(paragraphs.map((node) => node.childCount)).toEqual([1, 0, 2]);
    cleanup();
  });
});

// ── moveCursorTo ─────────────────────────────────────────────────────────────

describe("Editor.moveCursorTo", () => {
  it("does not throw when called with position 0", () => {
    const { editor, cleanup } = makeEditor();
    expect(() => editor.selection.moveCursorTo(0)).not.toThrow();
    cleanup();
  });

  it("clamps to a valid position when called with a negative number", () => {
    const { editor, cleanup } = makeEditor();
    expect(() => editor.selection.moveCursorTo(-999)).not.toThrow();
    cleanup();
  });

  it("clamps to a valid position when called beyond doc end", () => {
    const { editor, cleanup } = makeEditor();
    expect(() => editor.selection.moveCursorTo(999999)).not.toThrow();
    cleanup();
  });

  it("places the cursor at a valid position inside the document", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    // "Hello" in one paragraph: positions 1-5 are the characters
    editor.selection.moveCursorTo(3);
    const sel = editor.getState().selection;
    expect(sel.empty).toBe(true);
    expect(sel.head).toBeGreaterThanOrEqual(1);
    cleanup();
  });
});

// ── setSelection ─────────────────────────────────────────────────────────────

describe("Editor.setSelection", () => {
  it("creates a non-collapsed selection", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 4);
    const sel = editor.getState().selection;
    expect(sel.empty).toBe(false);
    expect(sel.from).toBe(1);
    expect(sel.to).toBe(4);
    cleanup();
  });

  it("anchor and head can be reversed (backward selection)", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(4, 1);
    const sel = editor.getState().selection;
    expect(sel.from).toBe(1);
    expect(sel.to).toBe(4);
    expect(sel.anchor).toBe(4);
    expect(sel.head).toBe(1);
    cleanup();
  });

  it("equal anchor and head collapses to a cursor", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(3, 3);
    const sel = editor.getState().selection;
    expect(sel.empty).toBe(true);
    cleanup();
  });

  it("does not throw with out-of-range positions", () => {
    const { editor, cleanup } = makeEditor();
    expect(() => editor.selection.setSelection(0, 999)).not.toThrow();
    cleanup();
  });
});

// ── moveLeft / moveRight ──────────────────────────────────────────────────────

describe("Editor.moveLeft / moveRight", () => {
  it("moveRight advances the cursor by one position", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(1);
    const before = editor.getState().selection.head;
    editor.selection.moveRight();
    const after = editor.getState().selection.head;
    expect(after).toBeGreaterThan(before);
    cleanup();
  });

  it("moveLeft moves the cursor back by one position", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(3);
    const before = editor.getState().selection.head;
    editor.selection.moveLeft();
    const after = editor.getState().selection.head;
    expect(after).toBeLessThan(before);
    cleanup();
  });

  it("moveLeft at the document start is a no-op", () => {
    const { editor, cleanup } = makeEditor();
    // Move to start
    editor.selection.moveCursorTo(1);
    const before = editor.getState().selection.head;
    editor.selection.moveLeft();
    const after = editor.getState().selection.head;
    expect(after).toBe(before);
    cleanup();
  });

  it("moveRight at the document end is a no-op", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hi");
    const docSize = editor.getState().doc.content.size;
    editor.selection.moveCursorTo(docSize);
    const before = editor.getState().selection.head;
    editor.selection.moveRight();
    const after = editor.getState().selection.head;
    expect(after).toBe(before);
    cleanup();
  });

  it("moveRight(true) extends the selection rightward", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(2);
    const anchor = editor.getState().selection.anchor;
    editor.selection.moveRight(true);
    const sel = editor.getState().selection;
    expect(sel.empty).toBe(false);
    expect(sel.anchor).toBe(anchor); // anchor does not move
    expect(sel.head).toBeGreaterThan(anchor);
    cleanup();
  });

  it("moveLeft(true) extends the selection leftward", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(4);
    const anchor = editor.getState().selection.anchor;
    editor.selection.moveLeft(true);
    const sel = editor.getState().selection;
    expect(sel.empty).toBe(false);
    expect(sel.anchor).toBe(anchor); // anchor does not move
    expect(sel.head).toBeLessThan(anchor);
    cleanup();
  });

  /** A heading, a paragraph holding only a floating image, then body text. */
  const withFloatOnlyParagraph = () => {
    const { editor, cleanup } = makeEditor();
    const schema = editor.schema;
    const image = schema.nodes["image"]!.create({ src: "", width: 120, height: 80, wrapMode: "square" });
    const title = "Layout Engine";
    const doc = schema.node("doc", null, [
      schema.node("heading", { level: 2 }, [schema.text(title)]),
      schema.node("paragraph", null, [image]),
      schema.node("paragraph", null, [schema.text("Body text")]),
    ]);
    editor.applyTransaction(
      editor.getState().tr.replaceWith(0, editor.getState().doc.content.size, doc.content),
    );
    const imagePos = findNodePos(editor.getState(), "image")!;
    const bodyStart = findTextPos(editor.getState(), "Body text")!;
    editor.selection.moveCursorTo(1 + title.length);
    return { editor, cleanup, imagePos, bodyStart };
  };

  it("moveRight stops once on a floating image's paragraph line and steps over the image, never selecting it", () => {
    const { editor, cleanup, imagePos, bodyStart } = withFloatOnlyParagraph();
    editor.selection.moveRight();
    expect(editor.getState().selection).toBeInstanceOf(TextSelection);
    expect(editor.getState().selection.head).toBe(imagePos);
    editor.selection.moveRight();
    expect(editor.getState().selection.head).toBe(bodyStart);
    editor.selection.moveLeft();
    expect(editor.getState().selection.head).toBe(imagePos + 1);
    editor.selection.moveLeft();
    expect(editor.getState().selection.head).toBeLessThan(imagePos);
    cleanup();
  });

  it("Left and Right from a selected floating image put the caret beside it, as after a drag", () => {
    const { editor, cleanup } = makeEditor();
    const schema = editor.schema;
    const image = schema.nodes["image"]!.create({ src: "", width: 120, height: 80, wrapMode: "square" });
    editor.applyTransaction(editor.getState().tr.replaceWith(0, editor.getState().doc.content.size,
      schema.node("paragraph", null, [schema.text("ab"), image, schema.text("cd")])));
    const imagePos = findNodePos(editor.getState(), "image")!;
    const select = () => editor.applyTransaction(editor.getState().tr.setSelection(NodeSelection.create(editor.getState().doc, imagePos)));
    select();
    editor.selection.moveLeft();
    expect(editor.getState().selection.head).toBe(imagePos);
    select();
    editor.selection.moveRight();
    expect(editor.getState().selection.head).toBe(imagePos + 1);
    cleanup();
  });

  it("Left and Right from a selected float in a hidden paragraph go the way the arrow points", () => {
    const { editor, cleanup } = makeEditor();
    const schema = editor.schema;
    const image = schema.nodes["image"]!.create({ src: "", width: 120, height: 80, wrapMode: "square" });
    editor.applyTransaction(editor.getState().tr.replaceWith(0, editor.getState().doc.content.size, [
      schema.node("paragraph", null, [schema.text("Before")]),
      schema.node("paragraph", { hiddenMark: true }, [image]),
      schema.node("paragraph", null, [schema.text("After")]),
    ]));
    const imagePos = findNodePos(editor.getState(), "image")!;
    const select = () => editor.applyTransaction(editor.getState().tr.setSelection(NodeSelection.create(editor.getState().doc, imagePos)));
    select();
    editor.selection.moveLeft();
    expect(editor.getState().selection.head).toBe(findTextPos(editor.getState(), "Before")! + "Before".length);
    select();
    editor.selection.moveRight();
    expect(editor.getState().selection.head).toBe(findTextPos(editor.getState(), "After"));
    cleanup();
  });

  it("Left and Right from a selected rule or table put the caret on that side of it", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ extensions: [StarterKit.configure({ table: true })] });
    editor.mount(container);
    const cleanup = () => { editor.destroy(); container.remove(); };
    const schema = editor.schema;
    const cell = (text: string) => schema.node("tableCell", null, [schema.node("paragraph", null, [schema.text(text)])]);
    const blocks = [schema.node("horizontalRule"), schema.node("table", null, [schema.node("tableRow", null, [cell("x")])])];
    for (const block of blocks) {
      editor.applyTransaction(editor.getState().tr.replaceWith(0, editor.getState().doc.content.size,
        [schema.node("paragraph", null, [schema.text("ab")]), block, schema.node("paragraph", null, [schema.text("cd")])]));
      // "ab" ends at 3; the block runs from 4 to 4 + its size; "cd" starts one past that.
      const blockEnd = 4 + block.nodeSize;
      const select = () => editor.applyTransaction(editor.getState().tr.setSelection(NodeSelection.create(editor.getState().doc, 4)));
      select();
      editor.selection.moveLeft();
      expect(editor.getState().selection.head).toBe(3);
      select();
      editor.selection.moveRight();
      expect(editor.getState().selection.head).toBe(blockEnd + 1);
    }
    cleanup();
  });

  it("shift+moveRight extends over a floating image's paragraph line by line", () => {
    const { editor, cleanup, imagePos, bodyStart } = withFloatOnlyParagraph();
    editor.selection.moveRight(true);
    expect(editor.getState().selection).toBeInstanceOf(TextSelection);
    expect(editor.getState().selection.head).toBe(imagePos);
    editor.selection.moveRight(true);
    expect(editor.getState().selection.head).toBe(bodyStart);
    cleanup();
  });

  it("typing replaces the active selection", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 4); // select "Hel"
    type("X");                  // type replaces selection
    expect(editor.getState().doc.textContent).toBe("Xlo");
    cleanup();
  });
});

// ── paste ────────────────────────────────────────────────────────────────────

describe("Editor — paste", () => {
  function paste(container: HTMLElement, text: string) {
    const ta = container.querySelector("textarea")!;
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    event.clipboardData!.setData("text/plain", text);
    ta.dispatchEvent(event);
  }

  it("inserts pasted plain text at the cursor", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "Hello");
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("replaces the active selection with pasted text", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 4); // select "Hel"
    paste(container, "X");
    expect(editor.getState().doc.textContent).toBe("Xlo");
    cleanup();
  });

  it("does nothing when paste data is empty", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    const before = editor.getState().doc.textContent;
    paste(container, "");
    expect(editor.getState().doc.textContent).toBe(before);
    cleanup();
  });
});

// ── HTML paste ───────────────────────────────────────────────────────────────

describe("Editor — HTML paste", () => {
  function pasteHtml(container: HTMLElement, html: string, plain = "") {
    const ta = container.querySelector("textarea")!;
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    event.clipboardData!.setData("text/html", html);
    if (plain) event.clipboardData!.setData("text/plain", plain);
    ta.dispatchEvent(event);
  }

  it("pastes bold text from HTML", () => {
    const { editor, container, cleanup } = makeEditor();
    pasteHtml(container, "<b>Hello</b>");
    expect(editor.getState().doc.textContent).toBe("Hello");
    let hasBold = false;
    editor.getState().doc.descendants((node) => {
      if (node.isText && node.marks.some((m) => m.type.name === "bold")) hasBold = true;
    });
    expect(hasBold).toBe(true);
    cleanup();
  });

  it("pastes a heading from HTML", () => {
    const { editor, container, cleanup } = makeEditor();
    pasteHtml(container, "<h2>My Heading</h2>");
    expect(editor.getState().doc.textContent).toBe("My Heading");
    let foundHeading = false;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "heading" && node.attrs["level"] === 2) foundHeading = true;
    });
    expect(foundHeading).toBe(true);
    cleanup();
  });

  it("pastes a bullet list from HTML", () => {
    const { editor, container, cleanup } = makeEditor();
    pasteHtml(container, "<ul><li>Alpha</li><li>Beta</li></ul>");
    expect(editor.getState().doc.textContent).toBe("AlphaBeta");
    let foundList = false;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "bulletList") foundList = true;
    });
    expect(foundList).toBe(true);
    cleanup();
  });

  it("strips unsupported tags and preserves text", () => {
    const { editor, container, cleanup } = makeEditor();
    pasteHtml(container, "<meta charset='utf-8'><p>Clean text</p>");
    expect(editor.getState().doc.textContent).toBe("Clean text");
    cleanup();
  });

  it("HTML takes priority over plain text", () => {
    const { editor, container, cleanup } = makeEditor();
    pasteHtml(container, "<b>Rich</b>", "plain fallback");
    // Should use HTML path — bold mark present
    let hasBold = false;
    editor.getState().doc.descendants((node) => {
      if (node.isText && node.marks.some((m) => m.type.name === "bold")) hasBold = true;
    });
    expect(hasBold).toBe(true);
    cleanup();
  });
});

// ── Markdown paste ────────────────────────────────────────────────────────────

describe("Editor — Markdown paste", () => {
  function paste(container: HTMLElement, text: string) {
    const ta = container.querySelector("textarea")!;
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    event.clipboardData!.setData("text/plain", text);
    ta.dispatchEvent(event);
  }

  it("pastes a markdown heading as a heading node", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "# Hello World");
    expect(editor.getState().doc.textContent).toBe("Hello World");
    let foundHeading = false;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "heading" && node.attrs["level"] === 1) foundHeading = true;
    });
    expect(foundHeading).toBe(true);
    cleanup();
  });

  it("pastes markdown h2 correctly", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "## Subtitle");
    let level = 0;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "heading") level = node.attrs["level"] as number;
    });
    expect(level).toBe(2);
    cleanup();
  });

  it("pastes **bold** as bold mark", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "- **bold item**");
    let hasBold = false;
    editor.getState().doc.descendants((node) => {
      if (node.isText && node.marks.some((m) => m.type.name === "bold")) hasBold = true;
    });
    expect(hasBold).toBe(true);
    cleanup();
  });

  it("pastes a bullet list as bulletList node", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "- Alpha\n- Beta\n- Gamma");
    expect(editor.getState().doc.textContent).toBe("AlphaBetaGamma");
    let listItemCount = 0;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "listItem") listItemCount++;
    });
    expect(listItemCount).toBe(3);
    cleanup();
  });

  it("pastes an ordered list as orderedList node", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "1. First\n2. Second");
    let foundOrderedList = false;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "orderedList") foundOrderedList = true;
    });
    expect(foundOrderedList).toBe(true);
    cleanup();
  });

  it("does NOT parse plain text without markdown patterns as markdown", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "This is a normal sentence with no markdown.");
    expect(editor.getState().doc.textContent).toBe("This is a normal sentence with no markdown.");
    // No heading or list nodes — just a paragraph
    let hasSpecialNode = false;
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "heading" || node.type.name === "bulletList") hasSpecialNode = true;
    });
    expect(hasSpecialNode).toBe(false);
    cleanup();
  });

  it("mid-sentence asterisks are NOT treated as markdown", () => {
    const { editor, container, cleanup } = makeEditor();
    paste(container, "Section 4* applies here. See also clause 2*.");
    // No bold marks created
    let hasBold = false;
    editor.getState().doc.descendants((node) => {
      if (node.isText && node.marks.some((m) => m.type.name === "bold")) hasBold = true;
    });
    expect(hasBold).toBe(false);
    cleanup();
  });
});

// ── getActiveMarks ───────────────────────────────────────────────────────────

describe("Editor.getActiveMarks", () => {
  it("returns empty array when cursor is in plain text", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(3);
    expect(editor.getActiveMarks()).toEqual([]);
    cleanup();
  });

  it("returns ['bold'] after toggling bold with cursor collapsed", () => {
    const { editor, cleanup } = makeEditor();
    editor.commands["toggleBold"]?.();
    expect(editor.getActiveMarks()).toContain("bold");
    cleanup();
  });

  it("returns ['bold'] when entire selection is bold", () => {
    const { editor, type, cleanup } = makeEditor();
    // Apply bold to "Hello" by selecting it then toggling
    type("Hello");
    editor.selection.setSelection(1, 6);
    editor.commands["toggleBold"]?.();
    editor.selection.setSelection(1, 6);
    expect(editor.getActiveMarks()).toContain("bold");
    cleanup();
  });

  it("does not return 'bold' when selection is mixed (some plain, some bold)", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    // Bold only "Hel" (positions 1-4)
    editor.selection.setSelection(1, 4);
    editor.commands["toggleBold"]?.();
    // Now select the full word including non-bold part
    editor.selection.setSelection(1, 6);
    expect(editor.getActiveMarks()).not.toContain("bold");
    cleanup();
  });

  it("returns ['italic'] after toggling italic", () => {
    const { editor, cleanup } = makeEditor();
    editor.commands["toggleItalic"]?.();
    expect(editor.getActiveMarks()).toContain("italic");
    cleanup();
  });

  it("returns both marks when bold and italic are both active", () => {
    const { editor, cleanup } = makeEditor();
    editor.commands["toggleBold"]?.();
    editor.commands["toggleItalic"]?.();
    const marks = editor.getActiveMarks();
    expect(marks).toContain("bold");
    expect(marks).toContain("italic");
    cleanup();
  });
});

// ── CursorManager integration ────────────────────────────────────────────────

describe("Editor — CursorManager", () => {
  it("cursorManager.isVisible is true after construction", () => {
    const { editor, cleanup } = makeEditor();
    // CursorManager starts in visible state (timer not yet running, but visible=true)
    expect(editor.cursorManager.isVisible).toBe(true);
    cleanup();
  });

  it("cursorManager.reset() keeps isVisible true and restarts timer", () => {
    const { editor, cleanup } = makeEditor();
    editor.cursorManager.reset();
    expect(editor.cursorManager.isVisible).toBe(true);
    editor.cursorManager.stop();
    cleanup();
  });
});

// ── Heading commands ─────────────────────────────────────────────────────────

describe("Editor — heading commands", () => {
  it("setHeading converts the current paragraph to h1", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands.setHeading({ level: 1 });
    const info = editor.getBlockInfo();
    expect(info.blockType).toBe("heading");
    expect(info.blockAttrs["level"]).toBe(1);
    cleanup();
  });

  it("setParagraph converts a heading back to paragraph", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands.setHeading({ level: 1 });
    editor.commands["setParagraph"]?.();
    const info = editor.getBlockInfo();
    expect(info.blockType).toBe("paragraph");
    cleanup();
  });

  it("getBlockInfo returns paragraph for plain text", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    const info = editor.getBlockInfo();
    expect(info.blockType).toBe("paragraph");
    cleanup();
  });
});

// ── List commands ─────────────────────────────────────────────────────────────

describe("Editor — list commands", () => {
  it("toggleBulletList wraps a paragraph into a bullet list", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleBulletList"]?.();
    expect(editor.isActive("bulletList")).toBe(true);
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("toggleBulletList a second time removes the list (toggle off)", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleBulletList"]?.();
    editor.commands["toggleBulletList"]?.();
    expect(editor.getBlockInfo().blockType).toBe("paragraph");
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("toggleOrderedList wraps a paragraph into an ordered list", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleOrderedList"]?.();
    expect(editor.isActive("orderedList")).toBe(true);
    cleanup();
  });

  it("toggleOrderedList a second time removes the list (toggle off)", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleOrderedList"]?.();
    editor.commands["toggleOrderedList"]?.();
    expect(editor.getBlockInfo().blockType).toBe("paragraph");
    cleanup();
  });

  it("toggleOrderedList while in a bullet list converts to ordered list", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleBulletList"]?.();
    expect(editor.isActive("bulletList")).toBe(true);
    editor.commands["toggleOrderedList"]?.();
    expect(editor.isActive("orderedList")).toBe(true);
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("toggleBulletList while in an ordered list converts to bullet list", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleOrderedList"]?.();
    editor.commands["toggleBulletList"]?.();
    expect(editor.isActive("bulletList")).toBe(true);
    cleanup();
  });

  it("isActive(\"bulletList\") when the cursor is inside a bullet list", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleBulletList"]?.();
    expect(editor.isActive("bulletList")).toBe(true);
    cleanup();
  });

  it("getBlockInfo returns paragraph after list is removed", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["toggleBulletList"]?.();
    editor.commands["toggleBulletList"]?.();
    expect(editor.getBlockInfo().blockType).toBe("paragraph");
    cleanup();
  });
});

// ── Alignment commands ────────────────────────────────────────────────────────

describe("Editor — alignment commands", () => {
  it("setAlignCenter changes paragraph align attr to center", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["setAlignCenter"]?.();
    expect(editor.getBlockInfo().blockAttrs["align"]).toBe("center");
    cleanup();
  });

  it("setAlignRight changes paragraph align attr to right", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["setAlignRight"]?.();
    expect(editor.getBlockInfo().blockAttrs["align"]).toBe("right");
    cleanup();
  });

  it("setAlignLeft restores default alignment", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["setAlignCenter"]?.();
    editor.commands["setAlignLeft"]?.();
    expect(editor.getBlockInfo().blockAttrs["align"]).toBe("left");
    cleanup();
  });

  it("setAlignCenter preserves heading level attr", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands.setHeading({ level: 2 });
    editor.commands["setAlignCenter"]?.();
    const info = editor.getBlockInfo();
    expect(info.blockType).toBe("heading");
    expect(info.blockAttrs["level"]).toBe(2);
    expect(info.blockAttrs["align"]).toBe("center");
    cleanup();
  });

  it("setAlignJustify sets align to justify", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.commands["setAlignJustify"]?.();
    expect(editor.getBlockInfo().blockAttrs["align"]).toBe("justify");
    cleanup();
  });
});

// ── Underline / Strikethrough ─────────────────────────────────────────────────

describe("Editor — underline and strikethrough", () => {
  it("toggleUnderline adds underline mark", () => {
    const { editor, cleanup } = makeEditor();
    editor.commands["toggleUnderline"]?.();
    expect(editor.getActiveMarks()).toContain("underline");
    cleanup();
  });

  it("toggleStrikethrough adds strikethrough mark", () => {
    const { editor, cleanup } = makeEditor();
    editor.commands["toggleStrikethrough"]?.();
    expect(editor.getActiveMarks()).toContain("strikethrough");
    cleanup();
  });

  it("typing after toggleUnderline produces text with underline mark", () => {
    const { editor, type, cleanup } = makeEditor();
    editor.commands["toggleUnderline"]?.();
    type("Hello");
    let foundUnderline = false;
    editor.getState().doc.descendants((node) => {
      if (node.isText) {
        if (node.marks.some((m) => m.type.name === "underline")) foundUnderline = true;
      }
    });
    expect(foundUnderline).toBe(true);
    cleanup();
  });

  it("typing after toggleStrikethrough produces text with strikethrough mark", () => {
    const { editor, type, cleanup } = makeEditor();
    editor.commands["toggleStrikethrough"]?.();
    type("Hello");
    let foundStrikethrough = false;
    editor.getState().doc.descendants((node) => {
      if (node.isText) {
        if (node.marks.some((m) => m.type.name === "strikethrough")) foundStrikethrough = true;
      }
    });
    expect(foundStrikethrough).toBe(true);
    cleanup();
  });

  it("toggling underline on a selection marks all text nodes", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 6);
    editor.commands["toggleUnderline"]?.();
    let allUnderlined = true;
    editor.getState().doc.descendants((node) => {
      if (node.isText && node.text) {
        if (!node.marks.some((m) => m.type.name === "underline")) allUnderlined = false;
      }
    });
    expect(allUnderlined).toBe(true);
    cleanup();
  });

  it("toggling strikethrough off removes the mark", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 6);
    editor.commands["toggleStrikethrough"]?.();
    // toggleStrikethrough again should remove it
    editor.selection.setSelection(1, 6);
    editor.commands["toggleStrikethrough"]?.();
    expect(editor.getActiveMarks()).not.toContain("strikethrough");
    cleanup();
  });
});

// ── keyboard event dispatch ───────────────────────────────────────────────────
// These tests guard against regressions where a keymap command runs but
// e.preventDefault() is not called, causing the browser's default textarea
// behaviour to also fire (e.g. Enter inserts "\n" as text, Tab shifts focus).

describe("Editor — keyboard event handling", () => {
  /** Fire a keydown on the textarea and return the event (so callers can
   *  check .defaultPrevented). */
  function pressKey(
    container: HTMLElement,
    key: string,
    opts: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean } = {}
  ): KeyboardEvent {
    const ta = container.querySelector("textarea")!;
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...opts,
    });
    ta.dispatchEvent(event);
    return event;
  }

  it("Enter inside a list calls splitListItem and prevents default", () => {
    const { editor, type, container, cleanup } = makeEditor();

    editor.commands["toggleBulletList"]?.();
    type("Hello");

    const docBefore = editor.getState().doc.toString();
    const event = pressKey(container, "Enter");

    // Default must be prevented — no "\n" leaks into handleInput
    expect(event.defaultPrevented).toBe(true);
    // List item was split — doc structure changed
    expect(editor.getState().doc.toString()).not.toBe(docBefore);
    // textContent must still be "Hello", not "Hello\n"
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("Enter outside a list prevents default and does not insert newline text", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");

    const event = pressKey(container, "Enter");

    // splitBlock is registered — default must be prevented
    expect(event.defaultPrevented).toBe(true);
    // No literal "\n" must appear in the document text
    expect(editor.getState().doc.textContent).not.toContain("\n");
    cleanup();
  });

  it("Tab is always prevented regardless of context (never shifts browser focus)", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");

    const event = pressKey(container, "Tab");
    expect(event.defaultPrevented).toBe(true);
    cleanup();
  });

  it("Tab outside a list is prevented and inserts no text", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");

    pressKey(container, "Tab");
    // No tab character must appear in the document
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("Tab inside a list is prevented and inserts no text", () => {
    const { editor, type, container, cleanup } = makeEditor();

    editor.commands["toggleBulletList"]?.();
    type("Item 1");
    pressKey(container, "Enter");
    type("Item 2");

    const event = pressKey(container, "Tab");
    expect(event.defaultPrevented).toBe(true);
    // No tab character must appear in the document
    expect(editor.getState().doc.textContent).not.toContain("\t");
    cleanup();
  });

  it("Shift-Tab is always prevented", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");

    const event = pressKey(container, "Tab", { shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    cleanup();
  });

  it("Space key resolves to 'Space' in keymap lookup (not ' ')", () => {
    // Register a command under the ProseMirror-convention key "Space" via a
    // tiny extension and verify that pressing the space bar dispatches it.
    let called = false;
    const spaceExt = Extension.create({
      name: "test_space_binding",
      addKeymap: () => ({
        Space: () => {
          called = true;
          return true;
        },
      }),
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ extensions: [StarterKit, spaceExt] });
    editor.mount(container);

    pressKey(container, " ");
    expect(called).toBe(true);

    editor.destroy();
    container.remove();
  });
});

// ── Phase 2: lazy CharacterMap + cursorPage ───────────────────────────────────

describe("Editor — cursorPage", () => {
  it("returns 1 for a fresh single-page document", () => {
    const { editor, cleanup } = makeEditor();
    expect(editor.cursorPage).toBe(1);
    cleanup();
  });

  it("reflects the page the cursor is on after typing", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    // Still a single page — cursor page should remain 1
    expect(editor.cursorPage).toBe(1);
    cleanup();
  });

  it("only populates the cursor page and its neighbours in the charmap", () => {
    const { editor, cleanup } = makeEditor();

    // Access the private populatedPages set via the public ensurePagePopulated
    // contract: after ensureLayout, only pages cursor±1 should be in the set.
    // We verify indirectly: calling ensurePagePopulated for page 99 (doesn't exist)
    // is a no-op and won't throw.
    expect(() => editor.ensurePagePopulated(99)).not.toThrow();

    // The charmap should have entries for page 1 (the only page) after construction.
    const coords = editor.charMap.coordsAtPos(1);
    // A fresh doc has an empty paragraph — coordsAtPos may return null (no glyphs)
    // or a result on page 1. Either way it must NOT be on a page other than 1.
    if (coords !== null) {
      expect(coords.page).toBe(1);
    }
    cleanup();
  });

  it("charmap.coordsAtPos with scopeToPage only returns glyphs from that page", () => {
    const { editor, type, cleanup } = makeEditor();
    type("Hello");
    // The cursor is after "Hello" — coordsAtPos with scopeToPage=1 should
    // return a result on page 1 (the only page).
    const sel = editor.getSelectionSnapshot();
    const coords = editor.charMap.coordsAtPos(sel.head, 1);
    expect(coords).not.toBeNull();
    expect(coords?.page).toBe(1);

    // Scoped to a page that doesn't exist — should return null.
    const wrongPage = editor.charMap.coordsAtPos(sel.head, 99);
    expect(wrongPage).toBeNull();
    cleanup();
  });

  it("cursorPage returns page 2 when cursor is in the continuation block of a split paragraph", () => {
    // Regression: _blockIndex used nodePos ranges which overlap for split-paragraph
    // blocks (kept part on page 1 and continuation on page 2 share the same nodePos
    // and nodeSize). Binary search always returned page 1, so cursorPage was stuck
    // at 1 even when the cursor was visually on page 2.
    //
    // Setup: tiny pages so any reasonable amount of text overflows. Word count
    // is generous (real Skia widths vary by font/glyph, so don't hand-compute
    // line counts — just produce enough text to guarantee a split).
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({
      extensions: [StarterKit.configure({ pagination: { pageWidth: 200, pageHeight: 200, margins: { top: 20, bottom: 20, left: 20, right: 20 } } })],
    });
    editor.mount(container);

    const ta = container.querySelector("textarea")!;
    ta.value = "hello ".repeat(60).trim();
    ta.dispatchEvent(new Event("input"));
    editor.ensureLayout();
    expect(editor.layout.pages.length).toBeGreaterThanOrEqual(2);
    editor.ensurePagePopulated(2);

    // End-of-paragraph cursor must resolve to the last page (>= 2).
    const para = editor.getState().doc.child(0)!;
    const endCursorPos = 1 + para.content.size;
    editor.selection.moveCursorTo(endCursorPos);
    editor.ensureLayout();
    expect(editor.cursorPage).toBe(editor.layout.pages.length);
    expect(editor.cursorPage).toBeGreaterThanOrEqual(2);

    editor.destroy();
    container.remove();
  });

  it("cursorPage resolves correctly for all three parts of a 3-page paragraph split", () => {
    // Geometry: pageWidth=200 pageHeight=200 margins=20. Generate enough text
    // for at least three pages, then derive cursor positions from the layout
    // (real Skia widths preclude hand-computed offsets).
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({
      extensions: [StarterKit.configure({ pagination: { pageWidth: 200, pageHeight: 200, margins: { top: 20, bottom: 20, left: 20, right: 20 } } })],
    });
    editor.mount(container);

    const ta = container.querySelector("textarea")!;
    ta.value = "hello ".repeat(120).trim();
    ta.dispatchEvent(new Event("input"));
    editor.ensureLayout();
    expect(editor.layout.pages.length).toBeGreaterThanOrEqual(3);
    editor.ensurePagePopulated(1);
    editor.ensurePagePopulated(2);
    editor.ensurePagePopulated(3);

    const para = editor.getState().doc.child(0)!;

    /** First doc position rendered on `page` — read from the first span of
     * page's first block's first line. */
    function firstDocPosOnPage(page: number): number {
      const block = editor.layout.pages[page - 1]!.blocks[0]!;
      const span = block.lines[0]!.spans[0]!;
      return span.docPos;
    }

    // Part 1: cursor at very start of paragraph → page 1.
    editor.selection.moveCursorTo(firstDocPosOnPage(1));
    editor.ensureLayout();
    expect(editor.cursorPage).toBe(1);

    // Part 2: cursor at first char of page 2 → page 2.
    editor.selection.moveCursorTo(firstDocPosOnPage(2));
    editor.ensureLayout();
    expect(editor.cursorPage).toBe(2);

    // Part 3: cursor at first char of page 3 → page 3.
    editor.selection.moveCursorTo(firstDocPosOnPage(3));
    editor.ensureLayout();
    expect(editor.cursorPage).toBe(3);

    // End of paragraph: stays on the last page.
    const lastPage = editor.layout.pages.length;
    editor.selection.moveCursorTo(1 + para.content.size);
    editor.ensureLayout();
    expect(editor.cursorPage).toBe(lastPage);

    editor.destroy();
    container.remove();
  });
});

// ── copy / cut ────────────────────────────────────────────────────────────────

describe("Editor — copy and cut", () => {
  /** Dispatch a copy/cut event on the textarea and return the clipboardData. */
  function dispatchClipboard(
    container: HTMLElement,
    type: "copy" | "cut",
  ): DataTransfer {
    const ta = container.querySelector("textarea")!;
    const dt = new DataTransfer();
    const event = new ClipboardEvent(type, {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    ta.dispatchEvent(event);
    return dt;
  }

  it("copy writes text/plain of the selected text", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 6);
    const dt = dispatchClipboard(container, "copy");
    expect(dt.getData("text/plain")).toBe("Hello");
    cleanup();
  });

  it("copy writes text/html containing the selected text", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 6);
    const dt = dispatchClipboard(container, "copy");
    const html = dt.getData("text/html");
    expect(html).toContain("Hello");
    cleanup();
  });

  it("copy with an empty selection writes nothing to clipboard", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(3); // collapsed cursor
    const dt = dispatchClipboard(container, "copy");
    expect(dt.getData("text/plain")).toBe("");
    cleanup();
  });

  it("cut writes text/plain of the selected text", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 6);
    const dt = dispatchClipboard(container, "cut");
    expect(dt.getData("text/plain")).toBe("Hello");
    cleanup();
  });

  it("cut removes the selected text from the document", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello World");
    // Select "Hello " (positions 1–7)
    editor.selection.setSelection(1, 7);
    dispatchClipboard(container, "cut");
    expect(editor.getState().doc.textContent).toBe("World");
    cleanup();
  });

  it("cut writes text/html of the selected content", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.setSelection(1, 6);
    const dt = dispatchClipboard(container, "cut");
    const html = dt.getData("text/html");
    expect(html).toContain("Hello");
    cleanup();
  });

  it("cut with an empty selection leaves the document unchanged", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Hello");
    editor.selection.moveCursorTo(3); // collapsed cursor
    dispatchClipboard(container, "cut");
    expect(editor.getState().doc.textContent).toBe("Hello");
    cleanup();
  });

  it("copy of bold text serializes <strong> in the HTML", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("Bold");
    editor.selection.setSelection(1, 5);
    editor.commands["toggleBold"]?.();
    editor.selection.setSelection(1, 5);
    const dt = dispatchClipboard(container, "copy");
    const html = dt.getData("text/html");
    expect(html).toContain("<strong>");
    cleanup();
  });
});

// ── Read-only / view mode ─────────────────────────────────────────────────────

describe("Editor — read-only mode", () => {
  function dispatchPaste(container: HTMLElement, text: string) {
    const ta = container.querySelector("textarea")!;
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    event.clipboardData!.setData("text/plain", text);
    ta.dispatchEvent(event);
  }

  it("readOnly is false by default", () => {
    const { editor, cleanup } = makeEditor();
    expect(editor.readOnly).toBe(false);
    cleanup();
  });

  it("readOnly option starts the editor in read-only mode", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = new Editor({ readOnly: true });
    editor.mount(container);
    expect(editor.readOnly).toBe(true);
    editor.destroy();
    container.remove();
  });

  it("setReadOnly(true) sets the flag and notifies subscribers", () => {
    const { editor, cleanup } = makeEditor();
    let notified = false;
    editor.subscribe(() => { notified = true; });
    editor.setReadOnly(true);
    expect(editor.readOnly).toBe(true);
    expect(notified).toBe(true);
    cleanup();
  });

  it("setReadOnly(false) clears the flag and notifies subscribers", () => {
    const { editor, cleanup } = makeEditor();
    editor.setReadOnly(true);
    let notified = false;
    editor.subscribe(() => { notified = true; });
    editor.setReadOnly(false);
    expect(editor.readOnly).toBe(false);
    expect(notified).toBe(true);
    cleanup();
  });

  it("setting the same value twice does not notify subscribers a second time", () => {
    const { editor, cleanup } = makeEditor();
    editor.setReadOnly(true);
    let count = 0;
    editor.subscribe(() => { count++; });
    editor.setReadOnly(true); // same value — should be a no-op
    expect(count).toBe(0);
    cleanup();
  });

  it("blocks typing when read-only", () => {
    const { editor, type, cleanup } = makeEditor();
    // First type some content to establish a baseline
    type("Hello");
    const before = editor.getState().doc.textContent;
    editor.setReadOnly(true);
    type(" world");
    expect(editor.getState().doc.textContent).toBe(before);
    cleanup();
  });

  it("blocks paste when read-only", () => {
    const { editor, container, cleanup } = makeEditor();
    editor.setReadOnly(true);
    dispatchPaste(container, "pasted text");
    expect(editor.getState().doc.textContent).toBe("");
    cleanup();
  });

  it("unblocks typing after setReadOnly(false)", () => {
    const { editor, type, cleanup } = makeEditor();
    editor.setReadOnly(true);
    type("blocked");
    expect(editor.getState().doc.textContent).toBe("");
    editor.setReadOnly(false);
    type("allowed");
    expect(editor.getState().doc.textContent).toBe("allowed");
    cleanup();
  });

  it("allows copy in read-only mode (does not throw)", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("copy me");
    editor.setReadOnly(true);
    const ta = container.querySelector("textarea")!;
    // Selecting all text so copy has something to work with
    const event = new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    expect(() => ta.dispatchEvent(event)).not.toThrow();
    cleanup();
  });

  it("blocks cut mutation in read-only mode (content unchanged)", () => {
    const { editor, type, container, cleanup } = makeEditor();
    type("do not cut");
    editor.selection.setSelection(1, 11);
    const before = editor.getState().doc.textContent;
    editor.setReadOnly(true);
    const ta = container.querySelector("textarea")!;
    const event = new ClipboardEvent("cut", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    ta.dispatchEvent(event);
    expect(editor.getState().doc.textContent).toBe(before);
    cleanup();
  });
});

// ── Word boundary / selectWordAt / selectBlockAt ─────────────────────────────

describe("Editor — word boundary helpers", () => {
  it("selectWordAt selects a word in the middle of a sentence", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world foo");
    // Position inside "world" (h=1, e=2, l=3, l=4, o=5, ' '=6, w=7)
    const { from, to } = editor.selection.selectWordAt(8);
    const selected = editor.getState().doc.textBetween(from, to);
    expect(selected).toBe("world");
    cleanup();
  });

  it("selectWordAt selects the first word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    const { from, to } = editor.selection.selectWordAt(2);
    const selected = editor.getState().doc.textBetween(from, to);
    expect(selected).toBe("hello");
    cleanup();
  });

  it("selectWordAt selects the last word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    const { from, to } = editor.selection.selectWordAt(10);
    const selected = editor.getState().doc.textBetween(from, to);
    expect(selected).toBe("world");
    cleanup();
  });

  it("selectWordAt on whitespace selects nothing or adjacent word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    // Position 6 is the space between hello and world
    const { from, to } = editor.selection.selectWordAt(6);
    // Word boundary scanning from a space: left scans past space to "hello",
    // right scans past space to "world" — result includes the space.
    // The exact behavior depends on the scanning algorithm; just verify
    // we don't crash and the selection is valid.
    expect(from).toBeGreaterThanOrEqual(1);
    expect(to).toBeLessThanOrEqual(12);
    cleanup();
  });

  it("selectBlockAt selects the entire paragraph", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.selectBlockAt(3);
    const sel = editor.getState().selection;
    expect(sel.from).toBe(1);
    expect(sel.to).toBe(12); // "hello world" = 11 chars, blockEnd = 12
    cleanup();
  });

  it("wordBoundary(-1) jumps left past a word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    // From end of "world" (pos 12), scan left
    const pos = editor.selection.wordBoundary(12, -1);
    // Should land at start of "world" (pos 7)
    expect(pos).toBe(7);
    cleanup();
  });

  it("wordBoundary(1) jumps right past a word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    // From start of "hello" (pos 1), scan right
    const pos = editor.selection.wordBoundary(1, 1);
    // Should land at end of "hello" (pos 6)
    expect(pos).toBe(6);
    cleanup();
  });
});

// ── Word navigation ──────────────────────────────────────────────────────────

describe("Editor — word navigation", () => {
  it("moveWordRight jumps to the end of the current word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(1);
    editor.selection.moveWordRight();
    expect(editor.getState().selection.head).toBe(6); // end of "hello"
    cleanup();
  });

  it("moveWordLeft jumps to the start of the current word", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(12); // end of "world"
    editor.selection.moveWordLeft();
    expect(editor.getState().selection.head).toBe(7); // start of "world"
    cleanup();
  });

  it("moveWordRight(true) extends selection word-right", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(1);
    editor.selection.moveWordRight(true);
    const sel = editor.getState().selection;
    expect(sel.anchor).toBe(1);
    expect(sel.head).toBe(6);
    expect(sel.empty).toBe(false);
    cleanup();
  });

  it("moveWordLeft(true) extends selection word-left", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(12);
    editor.selection.moveWordLeft(true);
    const sel = editor.getState().selection;
    expect(sel.anchor).toBe(12);
    expect(sel.head).toBe(7);
    expect(sel.empty).toBe(false);
    cleanup();
  });
});

// ── Word delete ──────────────────────────────────────────────────────────────

describe("Editor — word delete", () => {
  it("deleteWordBackward removes the word before the cursor", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(6); // after "hello"
    editor.selection.deleteWordBackward();
    expect(editor.getState().doc.textContent).toBe(" world");
    cleanup();
  });

  it("deleteWordForward removes the word after the cursor", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(7); // start of "world"
    editor.selection.deleteWordForward();
    expect(editor.getState().doc.textContent).toBe("hello ");
    cleanup();
  });

  it("deleteWordBackward with a selection deletes the selection", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.setSelection(1, 6);
    editor.selection.deleteWordBackward();
    expect(editor.getState().doc.textContent).toBe(" world");
    cleanup();
  });
});

// ── Doc start / end navigation ───────────────────────────────────────────────

describe("Editor — doc start/end navigation", () => {
  it("moveToDocStart moves to the beginning of the document", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(8);
    editor.selection.moveToDocStart();
    expect(editor.getState().selection.head).toBe(1);
    cleanup();
  });

  it("moveToDocEnd moves to the end of the document", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello world");
    editor.selection.moveCursorTo(1);
    editor.selection.moveToDocEnd();
    expect(editor.getState().selection.head).toBe(12);
    cleanup();
  });

  it("moveToDocStart(true) extends selection to doc start", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello");
    editor.selection.moveCursorTo(4);
    editor.selection.moveToDocStart(true);
    const sel = editor.getState().selection;
    expect(sel.anchor).toBe(4);
    expect(sel.head).toBe(1);
    cleanup();
  });

  it("moveToDocEnd(true) extends selection to doc end", () => {
    const { editor, type, cleanup } = makeEditor();
    type("hello");
    editor.selection.moveCursorTo(2);
    editor.selection.moveToDocEnd(true);
    const sel = editor.getState().selection;
    expect(sel.anchor).toBe(2);
    expect(sel.head).toBe(6);
    cleanup();
  });
});

// ── Paste HTML transforms ────────────────────────────────────────────────────

describe("Editor — pasted HTML reaches extension transforms", () => {
  function pasteInto(container: HTMLElement, html: string) {
    const ta = container.querySelector("textarea")!;
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    event.clipboardData!.setData("text/html", html);
    ta.dispatchEvent(event);
  }

  // The wiring from ExtensionManager to PasteTransformer is one line in the
  // Editor. Driving a real paste is what makes deleting it fail out loud,
  // rather than every test passing its own transforms in by hand.
  it("runs an extension's paste HTML transform on a real paste", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const Rewriter = Extension.create({
      name: "htmlRewriter",
      addPasteHtmlTransforms() {
        return [
          (root: HTMLElement) => {
            for (const em of root.querySelectorAll("em")) em.textContent = "rewritten";
          },
        ];
      },
    });

    const editor = createTestEditor({ extensions: [StarterKit, Rewriter] });
    editor.mount(container);

    pasteInto(container, "<p><em>original</em></p>");
    expect(editor.getState().doc.textContent).toContain("rewritten");

    editor.destroy();
    container.remove();
  });

  it("expands a pasted table's rowspan into the cells the schema models", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const editor = createTestEditor({ extensions: [StarterKit.configure({ table: true })] });
    editor.mount(container);

    pasteInto(
      container,
      `<table><tbody><tr><td rowspan="2">Tall</td><td>X</td></tr><tr><td>Y</td></tr></tbody></table>`,
    );

    const merges: string[] = [];
    editor.getState().doc.descendants((node) => {
      if (node.type.name === "tableCell") merges.push(String(node.attrs["vMerge"]));
      return true;
    });
    expect(merges).toEqual(["restart", "none", "continue", "none"]);

    editor.destroy();
    container.remove();
  });
});

/** A floating logo, and a paragraph of text and inline nodes, for the float tests below. */
const logo = { type: "image", attrs: { src: "https://example.com/logo.png", width: 40, height: 20, wrapMode: "square" } };
const p = (...content: Array<string | Record<string, unknown>>) =>
  ({ type: "paragraph", content: content.map((c) => (typeof c === "string" ? { type: "text", text: c } : c)) });
const countOf = (doc: PmNode, type: string) => {
  let n = 0;
  doc.descendants((node) => { if (node.type.name === type) n++; });
  return n;
};

describe("Backspace and Delete beside a floating image, as in Word", () => {
  const field = { type: "field", attrs: { kind: "signature", fill: "signer", role: "client" } };
  const li = (...content: Record<string, unknown>[]) => ({ type: "listItem", content });
  const hidden = { type: "paragraph", attrs: { hiddenMark: true } };

  type Press = { key: "Backspace" | "Delete"; altKey?: boolean; bold?: boolean };
  /**
   * The editor after pressing a key with the caret at `caret`, through its own
   * keydown handling: the doc, what it selected, where the caret is, and the
   * marks waiting for the next typed text.
   */
  const pressFor = (content: Record<string, unknown>[], caret: number, { key, altKey = false, bold = false }: Press) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ extensions: [StarterKit, Field], content: { type: "doc", content } });
    editor.mount(container);
    const placed = editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, caret));
    editor.applyTransaction(bold ? placed.setStoredMarks([editor.schema.marks["bold"]!.create()]) : placed);
    container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key, altKey, bubbles: true, cancelable: true }));
    const { doc, selection, storedMarks } = editor.getState();
    editor.destroy();
    container.remove();
    return {
      doc,
      selected: selection instanceof NodeSelection ? selection.node.type.name : null,
      head: selection.head,
      pending: (storedMarks ?? []).map((mark) => mark.type.name),
    };
  };
  const press = (content: Record<string, unknown>[], caret: number, key: "Backspace" | "Delete") => pressFor(content, caret, { key }).doc;

  it("Backspace after a float deletes the character before it, keeping the float", () => {
    // "Hello " 1–7, the logo at 7, "world" from 8.
    const doc = press([p("Hello ", logo, "world")], 8, "Backspace");
    expect(doc.textContent).toBe("Helloworld");
    expect(countOf(doc, "image")).toBe(1);
  });

  it("Delete before a float deletes the character after it, keeping the float", () => {
    const doc = press([p("Hello ", logo, "world")], 7, "Delete");
    expect(doc.textContent).toBe("Hello orld");
    expect(countOf(doc, "image")).toBe(1);
  });

  it("joins a float-only paragraph's line to its neighbours, wherever the caret sits by the float", () => {
    for (const caret of [9, 10]) {
      const back = press([p("Before"), p(logo), p("After")], caret, "Backspace");
      expect([back.childCount, back.child(0).textContent, countOf(back, "image")]).toEqual([2, "Before", 1]);
      const forward = press([p("Before"), p(logo), p("After")], caret, "Delete");
      expect([forward.childCount, forward.child(1).textContent, countOf(forward, "image")]).toEqual([2, "After", 1]);
    }
  });

  it("outdents a nested item that opens with a float", () => {
    const nested = (first: Record<string, unknown>) => [{ type: "bulletList", content: [li(p("ab"), { type: "bulletList", content: [li(first)] })] }];
    // The nested item's text starts at 9; with the logo first, the caret after it is 10.
    expect(press(nested(p("cd")), 9, "Backspace").child(0).childCount).toBe(2);
    expect(press(nested(p(logo, "cd")), 10, "Backspace").child(0).childCount).toBe(2);
  });

  it("joins a line that opens with a float onto the list above", () => {
    const doc = press([{ type: "bulletList", content: [li(p("ab"))] }, p(logo, "cd")], 9, "Backspace");
    expect([doc.child(0).type.name, doc.child(0).childCount, doc.child(0).textContent]).toEqual(["bulletList", 1, "abcd"]);
  });

  it("joins past a hidden counter onto the item above, keeping every number", () => {
    // "ab" 3–5; the counter's item 6–10; the last item's paragraph opens at 11, the logo at 12, "cd" from 13.
    const doc = press([{ type: "orderedList", content: [li(p("ab")), li(hidden), li(p(logo, "cd"))] }], 13, "Backspace");
    const items: string[] = [];
    doc.child(0).forEach((item) => items.push(item.textContent));
    expect(items).toEqual(["abcd", ""]);
  });

  it("selects a field beside the caret before deleting anything, with a float between", () => {
    // "ab" 1–3, the field at 3, the logo at 4, "cd" from 5.
    const back = pressFor([p("ab", field, logo, "cd")], 5, { key: "Backspace" });
    expect([countOf(back.doc, "field"), back.selected]).toEqual([1, "field"]);
    const forward = pressFor([p("ab", logo, field, "cd")], 3, { key: "Delete" });
    expect([countOf(forward.doc, "field"), forward.selected]).toEqual([1, "field"]);
  });

  it("deletes the word beside a float with Option+Backspace and Option+Delete, keeping the float", () => {
    // "ab " 1–4, the logo at 4, "cd" from 5.
    const back = pressFor([p("ab ", logo, "cd")], 5, { key: "Backspace", altKey: true }).doc;
    expect([back.textContent, countOf(back, "image")]).toEqual(["cd", 1]);
    const forward = pressFor([p("ab ", logo, "cd")], 4, { key: "Delete", altKey: true }).doc;
    expect([forward.textContent, countOf(forward, "image")]).toEqual(["ab ", 1]);
  });

  it("deletes a whole word past an inline image with Option+Backspace", () => {
    const inline = { type: "image", attrs: { src: "https://example.com/logo.png", width: 40, height: 20 } };
    // "Hello " 1–7, the image at 7, "world" 8–13, " foo" after.
    const doc = pressFor([p("Hello ", inline, "world foo")], 13, { key: "Backspace", altKey: true }).doc;
    expect([doc.textContent, countOf(doc, "image")]).toEqual(["Hello  foo", 1]);
  });

  it("leaves the caret and the formatting waiting for the next text where they were when there is nothing to delete", () => {
    // The logo at 1, "ab" from 2: Backspace beside the float at the document's start has nothing to delete.
    const result = pressFor([p(logo, "ab")], 2, { key: "Backspace", bold: true });
    expect([result.doc.textContent, countOf(result.doc, "image"), result.head, result.pending]).toEqual(["ab", 1, 2, ["bold"]]);
  });
});

describe("Word by word past a floating image, as in Word", () => {
  // A float is invisible to words: it neither splits one nor counts as one.
  const withParagraph = (paragraph: Record<string, unknown>, caret: number) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ content: { type: "doc", content: [paragraph] } });
    editor.mount(container);
    editor.applyTransaction(editor.getState().tr.setSelection(TextSelection.create(editor.getState().doc, caret)));
    const images = () => countOf(editor.getState().doc, "image");
    const cleanup = () => { editor.destroy(); container.remove(); };
    return { editor, images, cleanup };
  };

  it("moves word by word over a float in the middle of a line without stopping at it", () => {
    // "ab " 1–4, the logo at 4, " cd" 5–8.
    const { editor, cleanup } = withParagraph(p("ab ", logo, " cd"), 1);
    const stops: number[] = [];
    for (let i = 0; i < 2; i++) { editor.selection.moveWordRight(); stops.push(editor.getState().selection.head); }
    for (let i = 0; i < 2; i++) { editor.selection.moveWordLeft(); stops.push(editor.getState().selection.head); }
    expect(stops).toEqual([3, 8, 6, 1]);
    cleanup();
  });

  it("takes a float inside the words it deletes, as Word does", () => {
    // "ab " 1–4, the logo at 4, " cd" 5–8: the second delete spans "ab ", the logo and " ".
    const { editor, images, cleanup } = withParagraph(p("ab ", logo, " cd"), 8);
    editor.selection.deleteWordBackward();
    expect([editor.getState().doc.textContent, images()]).toEqual(["ab  ", 1]);
    editor.selection.deleteWordBackward();
    expect([editor.getState().doc.textContent, images()]).toEqual(["", 0]);
    cleanup();
  });

  it("deletes a word a float sits inside in one go, float and all, as Word does", () => {
    // "ab" 1–3, the logo at 3, "cd" 4–6.
    const { editor, images, cleanup } = withParagraph(p("ab", logo, "cd"), 6);
    editor.selection.deleteWordBackward();
    expect([editor.getState().doc.textContent, images()]).toEqual(["", 0]);
    cleanup();
  });

  it("leaves a float the caret sits beside when deleting the word before it, as Word does", () => {
    // "ab" 1–3, the logo at 3, "cd" 4–6: the caret just after the logo.
    const { editor, images, cleanup } = withParagraph(p("ab", logo, "cd"), 4);
    editor.selection.deleteWordBackward();
    expect([editor.getState().doc.textContent, images()]).toEqual(["cd", 1]);
    cleanup();
  });

  it("selects no word at a position between blocks", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const editor = createTestEditor({ content: { type: "doc", content: [p("ab"), { type: "horizontalRule" }, p("cd")] } });
    editor.mount(container);
    // The rule sits between 4 and 5, outside any paragraph.
    expect(editor.selection.selectWordAt(4)).toEqual({ from: 4, to: 4 });
    editor.destroy();
    container.remove();
  });

  it("deletes the word beside a float from either side through the editor's API, keeping the float", () => {
    // "hello world" 1–12, the logo at 12.
    const back = withParagraph(p("hello world", logo), 13);
    back.editor.selection.deleteWordBackward();
    expect([back.editor.getState().doc.textContent, back.images()]).toEqual(["hello ", 1]);
    back.cleanup();
    const forward = withParagraph(p(logo, "hello world"), 1);
    forward.editor.selection.deleteWordForward();
    expect([forward.editor.getState().doc.textContent, forward.images()]).toEqual([" world", 1]);
    forward.cleanup();
  });

  it("moves word by word across a line break as across a space", () => {
    // "ab" 1–3, the break at 3, "cd" 4–6.
    const { editor, cleanup } = withParagraph(p("ab", { type: "hardBreak" }, "cd"), 6);
    const stops: number[] = [];
    for (let i = 0; i < 2; i++) { editor.selection.moveWordLeft(); stops.push(editor.getState().selection.head); }
    expect(stops).toEqual([4, 1]);
    cleanup();
  });

  it("selects a word without the float beside it", () => {
    const { editor, cleanup } = withParagraph(p("hello world", logo), 1);
    expect(editor.selection.selectWordAt(12)).toEqual({ from: 7, to: 12 });
    cleanup();
  });
});
