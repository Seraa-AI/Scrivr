/**
 * Fields under the keyboard, driven by real key events: a key only works if
 * the editor's own dispatch reaches it.
 *
 * Documents read as text: `[Ann]` is a filled field, `[?Name]` one still
 * showing its prompt, `<signature>` a box, `/` a new paragraph. `|` is the
 * caret, inside the brackets or outside them, and `{…}` a selection.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeSelection, TextSelection } from "prosemirror-state";
import type { Mark, Node as PmNode } from "prosemirror-model";
import type { Editor } from "../../Editor";
import { createTestEditor } from "../../test-utils";
import { StarterKit } from "../StarterKit";
import { Field } from "./Field";
import { COLLAB_SYNC_META } from "./UniqueId";

type Piece = Record<string, unknown>;

const words = (text: string): Piece => ({ type: "text", text });
const range = (nodeId: string, text: string, placeholder = false): Piece => ({
  type: "text",
  text,
  marks: [{ type: "fieldRange", attrs: { nodeId, kind: "text", prompt: "Name", placeholder } }],
});
const blank = (nodeId: string) => range(nodeId, "Name", true);
const box = (kind: string, fill: "author" | "signer"): Piece => ({
  type: "field",
  attrs: { nodeId: kind, kind, fill, role: fill === "signer" ? "client" : null },
});
const signature = box("signature", "signer");
const tickbox = box("checkbox", "author");
const paragraph = (...content: Piece[]): Piece => ({ type: "paragraph", content });

const fieldIn = (marks: readonly Mark[]) => marks.find((m) => m.type.name === "fieldRange");

/** The document as text, with the caret or selection in it. */
function read(editor: Editor): string {
  const { doc, selection, storedMarks } = editor.getState();
  const caretField = fieldIn(storedMarks ?? selection.$from.marks())?.attrs["nodeId"];
  let out = "";
  const block = (node: PmNode, start: number) => {
    if (start > 1) out += "/";
    let open: unknown;
    const caretAt = (pos: number, next: unknown) => {
      if (!selection.empty || selection.from !== pos) {
        if (open !== undefined && open !== next) out += "]";
        return;
      }
      const inOpen = open !== undefined && caretField === open;
      const inNext = next !== undefined && next !== open && caretField === next;
      if (inOpen) out += "|";
      if (open !== undefined && open !== next) out += "]";
      if (!inOpen && !inNext) out += "|";
      if (inNext) pendingCaret = true;
    };
    let pendingCaret = false;
    node.forEach((child, offset) => {
      const from = start + offset;
      const mark = fieldIn(child.marks);
      const id: unknown = mark?.attrs["nodeId"];
      caretAt(from, id);
      if (id !== undefined && id !== open) out += mark?.attrs["placeholder"] === true ? "[?" : "[";
      if (pendingCaret) out += "|";
      pendingCaret = false;
      open = id;
      const text = child.isText ? (child.text ?? "") : child.type.name === "hardBreak" ? "⏎" : `<${String(child.attrs["kind"])}${child.attrs["checked"] === true ? "✓" : ""}>`;
      if (selection.empty) {
        const at = selection.from - from;
        out += child.isText && at > 0 && at < text.length ? `${text.slice(0, at)}|${text.slice(at)}` : text;
        return;
      }
      for (let i = 0; i < child.nodeSize; i++) {
        if (selection.from === from + i) out += "{";
        out += child.isText ? text.charAt(i) : text;
        if (selection.to === from + i + 1) out += "}";
      }
    });
    caretAt(start + node.content.size, undefined);
  };
  doc.descendants((node, pos) => {
    if (!node.inlineContent) return true;
    block(node, pos + 1);
    return false;
  });
  return out;
}

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((clean) => clean()));

function open(...content: Piece[]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const editor = createTestEditor({ extensions: [StarterKit.configure({ trailingNode: false }), Field], content: { type: "doc", content } });
  editor.mount(container);
  cleanups.push(() => {
    editor.destroy();
    container.remove();
  });
  const textarea = container.querySelector("textarea")!;
  const press = (...keys: string[]) => {
    for (const name of keys) {
      const parts = name.split("-");
      const key = parts.pop() ?? "";
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: key === "Space" ? " " : key,
          altKey: parts.includes("Alt"),
          metaKey: parts.includes("Mod"),
          shiftKey: parts.includes("Shift"),
          bubbles: true,
          cancelable: true,
        }),
      );
    }
    return read(editor);
  };
  const type = (text: string) => {
    textarea.value = text;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    return read(editor);
  };
  /** As a click does: a selection, and no word on which side of an edge it is. */
  const click = (pos: number, to = pos) => {
    const { doc, tr } = editor.getState();
    editor.applyTransaction(tr.setSelection(TextSelection.create(doc, pos, to)));
    return read(editor);
  };
  const pick = (pos: number) => {
    const { doc, tr } = editor.getState();
    editor.applyTransaction(tr.setSelection(NodeSelection.create(doc, pos)));
    return read(editor);
  };
  return { editor, press, type, click, pick };
}

// "To: " puts the field's first character at 5.
const filled = () => open(paragraph(words("To: "), range("a", "Ann")));
const filledInText = () => open(paragraph(words("To: "), range("a", "Ann"), words(" ok")));

describe("Enter in a field", () => {
  it("leaves it: the new paragraph is an ordinary one", () => {
    const { press, type, click } = filled();
    expect(click(8)).toBe("To: [Ann|]");

    press("Enter");

    expect(type("x")).toBe("To: [Ann]/x|");
  });

  it("never cuts one field into two, wherever in it the caret is", () => {
    const { press, type, click } = filledInText();
    click(6);

    press("Enter");

    expect(type("x")).toBe("To: [Ann]/x| ok");
  });

  it("keeps a prompt, or a value that is selected", () => {
    const empty = open(paragraph(words("To: "), blank("a")));
    empty.click(6);
    empty.press("Enter");
    expect(empty.type("x")).toBe("To: [?Name]/x|");

    const value = filled();
    value.click(5, 8);
    value.press("Enter");
    expect(value.type("x")).toBe("To: [Ann]/x|");
  });

  it("pushes the field down when the caret is before it", () => {
    const { press, click } = open(paragraph(range("a", "Ann")));
    click(1);

    expect(press("Enter").replace("|", "")).toBe("/[Ann]");
  });

  it("starts the next item in a list, and a paragraph after a heading", () => {
    const list = open({ type: "bulletList", content: [{ type: "listItem", content: [paragraph(range("a", "Ann"))] }] });
    list.click(6);
    list.press("Enter");
    list.type("x");
    expect(list.editor.getState().doc.firstChild?.childCount).toBe(2);

    const heading = open({ type: "heading", attrs: { level: 1 }, content: [range("a", "Ann")] });
    heading.click(4);
    heading.press("Enter");
    expect(heading.type("x")).toBe("[Ann]/x|");
    expect(heading.editor.getState().doc.child(1).type.name).toBe("paragraph");
  });

  it("goes on after a selected box", () => {
    const { press, type, pick } = open(paragraph(words("By "), signature, words("!")));
    pick(4);

    press("Enter");

    expect(type("x")).toBe("By <signature>/x|!");
  });

  it("is one step to undo", () => {
    const { editor, press, click } = filled();
    click(6);
    press("Enter");

    editor.commands.undo();

    expect(read(editor).replace("|", "")).toBe("To: [Ann]");
  });

  it("stays in it with Shift, as an address runs over lines", () => {
    const { press, type, click } = filled();
    click(8);
    press("Shift-Enter");
    expect(type("x")).toBe("To: [Ann⏎x|]");
  });
});

describe("the arrows at a field's edges", () => {
  it("stop outside the field, so the line goes on as plain text", () => {
    const { press, type, click } = filled();
    click(8);

    expect(press("ArrowRight")).toBe("To: [Ann]|");

    expect(type(" ok")).toBe("To: [Ann] ok|");
  });

  it("stop on each side of each edge, both ways", () => {
    const { press, click } = open(paragraph(words("a"), range("a", "B"), words("c")));
    click(1);

    const right = Array.from({ length: 5 }, () => press("ArrowRight"));
    expect(right).toEqual(["a|[B]c", "a[|B]c", "a[B|]c", "a[B]|c", "a[B]c|"]);

    const left = Array.from({ length: 5 }, () => press("ArrowLeft"));
    expect(left).toEqual(["a[B]|c", "a[B|]c", "a[|B]c", "a|[B]c", "|a[B]c"]);
  });

  it("stop between two fields that touch", () => {
    const { press, type, click } = open(paragraph(range("a", "A"), range("b", "B")));
    click(2);

    expect(press("ArrowRight")).toBe("[A]|[B]");
    expect(press("ArrowRight")).toBe("[A][|B]");
    press("ArrowLeft");

    expect(type(", ")).toBe("[A], |[B]");
  });

  it("go in and out of a prompt, which is taken whole", () => {
    const { press, type } = open(paragraph(words("a"), blank("a")));
    const after = [press("End"), press("ArrowLeft"), press("ArrowLeft"), press("ArrowRight"), press("ArrowRight")];

    expect(after).toEqual(["a[?Name]|", "a[?{Name}]", "a|[?Name]", "a[?{Name}]", "a[?Name]|"]);
    expect(type("x")).toBe("a[?Name]x|");
  });

  it("extend a selection with Shift, letter by letter, as anywhere", () => {
    const { press, click } = filledInText();
    click(8);
    expect(press("Shift-ArrowRight")).toBe("To: [Ann]{ }ok");
  });
});

describe("Home and End", () => {
  it("go outside a field that starts or ends the line", () => {
    const { press, type, click } = open(paragraph(range("a", "Ann")));
    click(2);

    expect(press("End")).toBe("[Ann]|");
    expect(press("Home")).toBe("|[Ann]");
    expect(type("To ")).toBe("To |[Ann]");
  });
});

describe("Escape in a field", () => {
  it("puts the caret right after it, from anywhere in it", () => {
    const { press, type, click } = filledInText();
    click(6);

    expect(press("Escape")).toBe("To: [Ann]| ok");

    expect(type("!")).toBe("To: [Ann]!| ok");
  });

  it("leaves a prompt or a box that is selected", () => {
    const prompt = open(paragraph(blank("a")));
    prompt.click(2);
    expect(prompt.press("Escape")).toBe("[?Name]|");

    const selected = open(paragraph(signature));
    selected.pick(1);
    expect(selected.press("Escape")).toBe("<signature>|");
  });
});

describe("Tab in a field", () => {
  const form = () => open(paragraph(range("a", "Ann"), words(", "), tickbox, signature), paragraph(blank("b")));

  it("goes to the next one the author fills, selected to be typed over", () => {
    const { press, click } = form();
    click(2);

    expect(press("Tab")).toBe("[Ann], {<checkbox>}<signature>/[?Name]");
    expect(press("Tab")).toBe("[Ann], <checkbox><signature>/[?{Name}]");
  });

  it("steps out after the last one", () => {
    const { press, click } = form();
    click(14);
    expect(press("Tab")).toBe("[Ann], <checkbox><signature>/[?Name]|");
  });

  it("goes back with Shift, and stays on the first", () => {
    const { press, click } = form();
    click(12);

    expect(press("Shift-Tab")).toBe("[Ann], {<checkbox>}<signature>/[?Name]");
    expect(press("Shift-Tab")).toBe("[{Ann}], <checkbox><signature>/[?Name]");
    expect(press("Shift-Tab")).toBe("[{Ann}], <checkbox><signature>/[?Name]");
  });

  it("keeps its own meaning outside a field", () => {
    const item = (text: string) => ({ type: "listItem", content: [paragraph(words(text))] });
    const { editor, press, click } = open({ type: "bulletList", content: [item("one"), item("two")] });
    click(10);
    const before = editor.getState().doc;
    press("Tab");
    expect(editor.getState().doc.eq(before)).toBe(false);
  });
});

describe("Space on a checkbox", () => {
  it("ticks the author's box, and never a signer's", () => {
    const mine = open(paragraph(tickbox));
    mine.pick(1);
    expect(mine.press("Space")).toContain("<checkbox✓>");

    const theirs = open(paragraph(box("checkbox", "signer")));
    theirs.pick(1);
    expect(theirs.press("Space")).not.toContain("✓");
  });
});

describe("Backspace and Delete by a field", () => {
  it("leave the caret outside when they take the text beside it", () => {
    const { press, type, click } = filled();
    click(8);
    press("ArrowRight");
    type("x");

    expect(press("Backspace")).toBe("To: [Ann]|");

    expect(type("y")).toBe("To: [Ann]y|");
  });

  it("go into the field when they take its own text", () => {
    const { press, click } = filled();
    click(8);
    press("ArrowRight");
    expect(press("Backspace")).toBe("To: [An|]");
  });

  it("show the prompt, selected, once the last letter is gone", () => {
    const { press, type, click } = open(paragraph(words("To: "), range("a", "A"), words(" ok")));
    click(6);
    expect(press("Backspace")).toBe("To: [?{Name}] ok");
    expect(type("Bo")).toBe("To: [Bo|] ok");
  });

  it("remove an empty field: selected by the first press, gone by the second", () => {
    for (const [side, key] of [["End", "Backspace"], ["Home", "Delete"], ["End", "Alt-Backspace"], ["Home", "Alt-Delete"]] as const) {
      const { editor, press } = open(paragraph(blank("a")));
      press(side);
      expect(press(key)).toBe("[?{Name}]");
      expect(press(key)).toBe("|");

      editor.commands.undo();
      expect(editor.getState().doc.textContent).toBe("Name");
    }
  });

  it("never lose a signer's box to one press, by the word either", () => {
    const { press, click } = open(paragraph(words("By "), signature));
    click(5);
    expect(press("Alt-Backspace")).toBe("By {<signature>}");
    expect(press("Alt-Backspace")).toBe("By |");
  });
});

describe("a field just inserted", () => {
  it("is selected, ready to be typed over", () => {
    const { editor, click, type } = open(paragraph(words("To: ok")));
    click(5);
    editor.commands.insertFieldRange({ kind: "text", prompt: "Name" });
    expect(read(editor)).toBe("To: [?{Name}]ok");
    expect(type("Ann")).toBe("To: [Ann|]ok");
  });
});

describe("a field's own formatting", () => {
  it("is what is typed before its first letter takes", () => {
    const bold = { ...range("a", "Ann"), marks: [{ type: "bold" }, { type: "fieldRange", attrs: { nodeId: "a", kind: "text", prompt: "Name", placeholder: false } }] };
    const { editor, press, type } = open(paragraph(words("To: "), bold));
    press("Home", ...Array.from({ length: 5 }, () => "ArrowRight"));
    expect(read(editor)).toBe("To: [|Ann]");
    type("x");
    expect(editor.getState().doc.nodeAt(5)?.text).toBe("xAnn");
  });
});

describe("another person's edit", () => {
  it("leaves the caret on the side of the edge it was", () => {
    const { editor, press, type, click } = filled();
    click(8);
    press("ArrowRight");

    editor.applyTransaction(editor.getState().tr.insertText("Hi. ", 1).setMeta(COLLAB_SYNC_META, true));
    expect(type("x")).toBe("Hi. To: [Ann]x|");
    press("Backspace");

    editor.applyTransaction(editor.getState().tr.insertText("J", 9).setMeta(COLLAB_SYNC_META, true));
    expect(read(editor)).toMatch(/\]\|$/);
  });
});

describe("the frame around the field the caret is in", () => {
  it("is there while typing goes in the field, and gone once the caret is out", () => {
    const { editor, press, click } = filledInText();
    const frames = () => {
      const roundRect = vi.fn();
      const ctx = new Proxy(document.createElement("canvas").getContext("2d")!, {
        get: (target, key) => (key === "roundRect" ? roundRect : typeof Reflect.get(target, key) === "function" ? () => undefined : Reflect.get(target, key)),
        set: () => true,
      });
      editor.ensureLayout();
      editor.runOverlayHandlers(ctx, 1, editor.layout.pageConfig);
      return roundRect.mock.calls.length;
    };
    click(8);
    expect(frames()).toBe(1);
    press("ArrowRight");
    expect(frames()).toBe(0);
  });
});
