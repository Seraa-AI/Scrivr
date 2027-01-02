/**
 * Fields under the keyboard, driven by real key events: a key only works if
 * the editor's own dispatch reaches it.
 *
 * Documents read as text: `[Ann]` is a filled field, `[?Name]` one still
 * showing its prompt, `<signature>` a box, `/` a new paragraph. `|` is the
 * caret, inside the brackets or outside them, and `{…}` a selection.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeSelection, Plugin, TextSelection } from "prosemirror-state";
import type { Mark, Node as PmNode } from "prosemirror-model";
import type { Editor } from "../../Editor";
import { createTestEditor } from "../../test-utils";
import { Extension } from "../Extension";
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
const float: Piece = { type: "image", attrs: { src: "data:image/png;base64,iVBORw0KGgo=", width: 20, height: 20, wrappingMode: "square-left" } };
/** A box whose deletion awaits a reviewer. */
const suggestedGone = (field: Piece): Piece => ({
  ...field,
  attrs: { ...Object(field["attrs"]), dataTracked: [{ id: "d", operation: "delete", status: "pending" }] },
});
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

const open = (...content: Piece[]) => openWith([], ...content);

function openWith(extra: Extension[], ...content: Piece[]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const editor = createTestEditor({ extensions: [StarterKit.configure({ trailingNode: false, table: true }), Field, ...extra], content: { type: "doc", content } });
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
    expect(list.type("x")).toBe("/[Ann]/x|");
    expect(list.editor.getState().doc.firstChild?.childCount).toBe(2);

    const heading = open({ type: "heading", attrs: { level: 1 }, content: [range("a", "Ann")] });
    heading.click(4);
    heading.press("Enter");
    expect(heading.type("x")).toBe("[Ann]/x|");
    expect(heading.editor.getState().doc.child(1).type.name).toBe("paragraph");
  });

  it("leaves it too when the selection it replaces runs on past the field", () => {
    const { press, type, click } = filledInText();
    click(6, 10);
    press("Enter");
    expect(type("x")).toBe("To: [A]/x|k");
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

describe("the arrows by a field", () => {
  it("meet the field's edge past a float, which is no stop of its own", () => {
    const { editor, press, type, click } = open(paragraph(range("a", "Bob"), float, words("cd")));
    click(5);
    press("ArrowLeft");
    type("x");
    expect(editor.getState().doc.firstChild?.firstChild?.text).toBe("Bobx");
  });

  it("go to the end of a field selected whole, and out of it next", () => {
    const { press, click } = open(paragraph(words("x"), range("a", "Ann"), words("yy")));
    click(2, 5);
    expect(press("ArrowRight")).toBe("x[Ann|]yy");
    expect(press("ArrowRight")).toBe("x[Ann]|yy");
    click(2, 5);
    expect(press("ArrowLeft")).toBe("x[|Ann]yy");
    expect(press("ArrowLeft")).toBe("x|[Ann]yy");
  });

  it("go past a prompt by the word, as by the letter", () => {
    const { press } = open(paragraph(words("ab "), blank("a"), words(" cd")));
    press("Home", "Alt-ArrowRight", "Alt-ArrowRight");
    expect(press("Alt-ArrowRight")).toBe("ab [?Name]| cd");
    press("End", "Alt-ArrowLeft", "Alt-ArrowLeft");
    expect(press("Alt-ArrowLeft")).toBe("ab |[?Name] cd");
    expect(press("Alt-ArrowLeft")).toBe("|ab [?Name] cd");
  });

  it("leave a float and an empty field beside it standing at the first Backspace", () => {
    const { editor, press, click } = open(paragraph(words("By "), blank("a"), float, words("z")));
    click(9);
    press("Backspace");
    expect(editor.getState().doc.textContent).toBe("By Namez");
    expect(editor.getState().selection.empty).toBe(false);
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

  it("passes over a checkbox whose deletion is suggested", () => {
    const { press, click } = open(paragraph(range("a", "Ann"), suggestedGone(tickbox), range("b", "Bob")));
    click(2);
    expect(press("Tab")).toBe("[Ann]<checkbox>[{Bob}]");
  });

  it("leaves the list a field is in as it was", () => {
    const item = (...content: Piece[]) => ({ type: "listItem", content: [paragraph(...content)] });
    const { editor, press, click } = open({ type: "bulletList", content: [item(words("x")), item(range("a", "Ann"))] });
    const before = editor.getState().doc;
    click(9);
    press("Shift-Tab", "Shift-Tab", "Tab");
    expect(editor.getState().doc.eq(before)).toBe(true);
  });

  it("goes cell by cell in a table, once the cell has no more fields", () => {
    const cell = (...content: Piece[]) => ({ type: "tableCell", content: [paragraph(...content)] });
    const { editor, press, click } = open({
      type: "table",
      content: [{ type: "tableRow", content: [cell(words("one")), cell(range("a", "Ann")), cell(words("two"))] }],
    });
    const cellText = () => editor.getState().selection.$from.parent.textContent;
    let at = -1;
    editor.getState().doc.descendants((node, pos) => {
      if (node.text === "Ann") at = pos;
    });

    click(at + 1);
    press("Tab");
    expect(cellText()).toBe("two");

    click(at + 1);
    press("Shift-Tab");
    expect(cellText()).toBe("one");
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

  it("by the word stop at a box or an empty field, whatever stands between", () => {
    const after = (between: string, field: Piece) => {
      const { press } = open(paragraph(words("By "), field, words(between)));
      return press("End", "Alt-Backspace");
    };
    expect(after(" ", signature)).toBe("By <signature>|");
    expect(after("!", signature)).toBe("By <signature>|");
    expect(after(". ", signature)).toBe("By <signature>|");
    expect(after("x", blank("a"))).toBe("By [?Name]|");

    const before = open(paragraph(words("x "), signature));
    before.click(2);
    expect(before.press("Alt-Delete")).toBe("x|<signature>");
  });

  it("by the word leave an image by a field where it is", () => {
    const floats = (editor: Editor) => JSON.stringify(editor.getState().doc.toJSON()).split("wrappingMode").length - 1;
    for (const field of [signature, blank("a")]) {
      const after = open(paragraph(field, float, words("z")));
      after.press("End", "Alt-Backspace");
      expect(after.editor.getState().doc.textContent).not.toContain("z");
      expect(floats(after.editor)).toBe(1);

      const before = open(paragraph(words("z "), float, field));
      before.click(2);
      before.press("Alt-Delete");
      expect(floats(before.editor)).toBe(1);
      expect(before.editor.getState().doc.textContent.startsWith("z")).toBe(true);
    }
  });

  it("by the word select an empty field first, past an image beside it too", () => {
    const { editor, press } = open(paragraph(words("z "), blank("a"), float));
    press("End", "Alt-Backspace");
    expect(editor.getState().doc.textContent).toBe("z Name");
    press("Alt-Backspace");
    expect(editor.getState().doc.textContent).toBe("z ");
  });

  it("do not stop at a box whose deletion is suggested already", () => {
    const struck = suggestedGone(signature);
    for (const key of ["Backspace", "Alt-Backspace"]) {
      const { editor, press } = open(paragraph(words("By "), struck));
      const before = editor.getState().doc;
      press("End", key);
      expect(editor.getState().selection).not.toBeInstanceOf(NodeSelection);
      expect(editor.getState().doc.eq(before)).toBe(false);
    }
  });

  it("leave the caret out of the field next to one they remove", () => {
    const { press, type } = open(paragraph(range("a", "A"), blank("b")));
    press("End");
    press("Backspace", "Backspace");
    expect(type("q")).toBe("[A]q|");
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

describe("a field pasted or loaded without an id", () => {
  const anonymous = { type: "text", text: "Ann", marks: [{ type: "fieldRange", attrs: { kind: "text", prompt: "Name" } }] };

  it("works as any other, and gets an id with the first edit", () => {
    const { editor, press, type, click } = open(paragraph(words("To: "), anonymous));
    click(8);
    press("Enter");
    expect(type("x")).toMatch(/\/x\|$/);

    click(6);
    type("n");
    expect(fieldIn(editor.getState().doc.nodeAt(5)?.marks ?? [])?.attrs["nodeId"]).toEqual(expect.stringMatching(/.+/));
  });
});

describe("Backspace and Delete by a struck field", () => {
  /** Puts back what an edit deletes, as suggesting does with text struck already. */
  const PutBack = Extension.create({
    name: "putBack",
    addProseMirrorPlugins: () => [
      new Plugin({
        appendTransaction: (trs, before, after) =>
          trs.some((tr) => tr.docChanged) && !before.doc.eq(after.doc)
            ? after.tr.replaceWith(0, after.doc.content.size, before.doc.content)
            : null,
      }),
    ],
  });
  const Struck = Extension.create({ name: "struck", addMarks: () => ({ trackedDelete: {} }) });
  const struckField = { ...range("a", "Ann"), marks: [...[range("a", "Ann")["marks"]].flat(), { type: "trackedDelete" }] };

  it("go past it where the text stays", () => {
    const { press, click } = openWith([Struck, PutBack], paragraph(words("x"), struckField, words("y")));
    click(5);
    expect(press("Backspace")).toBe("x|[Ann]y");
    expect(press("Delete")).toBe("x[Ann]|y");
    expect(press("Alt-Backspace")).toBe("x|[Ann]y");
  });

  it("delete it where nothing is being suggested", () => {
    const { editor, press, click } = openWith([Struck], paragraph(words("x"), struckField, words("y")));
    click(5);
    press("Backspace", "Backspace", "Backspace");
    expect(editor.getState().doc.textContent).toBe("xNamey");
    press("Backspace");
    expect(editor.getState().doc.textContent).toBe("xy");
  });
});

describe("a field without an id beside another", () => {
  it("gets an id of its own, not its neighbour's", () => {
    const { editor, click, type } = open(
      paragraph(range("a", "Ann"), { type: "text", text: "Bo", marks: [{ type: "fieldRange", attrs: { kind: "text", prompt: "Name" } }] }),
    );
    click(5);
    type("b");
    const ids = editor.getState().doc.firstChild!.children.map((child) => fieldIn(child.marks)?.attrs["nodeId"]);
    expect(ids).toEqual(["a", expect.stringMatching(/.{10}/)]);
  });

  it("is pasted whole over part of a prompt", () => {
    const { editor, click } = open(paragraph(blank("b"), words(" tail "), range("a", "Ann")));
    const ann = editor.getState().doc.nodeAt(11)!;
    click(5);
    const pasted = ann.mark(ann.marks.map((mark) => mark.type.create({ ...mark.attrs, nodeId: null })));
    editor.applyTransaction(editor.getState().tr.replaceWith(2, 5, pasted));
    const fields: string[] = [];
    editor.getState().doc.descendants((node) => {
      if (fieldIn(node.marks)) fields.push(node.text ?? "");
    });
    expect(fields).toEqual(["Name", "Ann", "Ann"]);
  });
});

describe("undo by a field", () => {
  const anonymous = { type: "text", text: "Ann", marks: [{ type: "fieldRange", attrs: { kind: "text", prompt: "Name" } }] };

  it("takes back the first edit to a field without an id, and adds nothing", () => {
    const { editor, type, click } = open(paragraph(words("To: "), anonymous, words(" ok")));
    const before = editor.getState().doc;
    click(6);
    type("x");
    editor.commands.undo();
    expect(editor.getState().doc.eq(before)).toBe(true);
  });

  it("takes back a pasted field whole", () => {
    const { editor, click } = open(paragraph(range("a", "Ann")), paragraph(words("zz")));
    const { doc } = editor.getState();
    click(7);
    editor.applyTransaction(editor.getState().tr.replaceSelection(doc.slice(1, 4)));
    expect(editor.getState().doc.textContent).toBe("AnnzAnnz");
    editor.commands.undo();
    expect(editor.getState().doc.textContent).toBe("Annzz");
  });

  it("takes back an inserted field whole, typed in or not", () => {
    const { editor, click, type } = open(paragraph(words("ok")));
    click(1);
    editor.commands.insertFieldRange({ kind: "text", prompt: "Name" });
    type("Ann");
    for (let i = 0; i < 3; i++) editor.commands.undo();
    expect(editor.getState().doc.textContent).toBe("ok");
  });
});

describe("a key pressed while composing", () => {
  it("is the input method's, and moves no caret", () => {
    const { editor, click } = filledInText();
    click(8);
    const before = editor.getState();
    for (const key of ["Escape", "Tab", "ArrowRight", "Enter"]) {
      document.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true }));
    }
    expect(editor.getState()).toBe(before);
  });
});
