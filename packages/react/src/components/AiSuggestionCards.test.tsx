// @vitest-environment happy-dom
/**
 * A suggestion's card shows what accepting it does. For proposed block styling
 * that is the line TrackChanges' card reads once the styling is applied.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Editor, StarterKit, TextMeasurer, type TextMeasureContext } from "@scrivr/core";
import { AiSuggestion, computeAiSuggestion, showAiSuggestion } from "@scrivr/ai";
import { describeAttrChanges, TrackChanges, TrackChangesStatus } from "@scrivr/plugins";
// Through the ai entry, as a host imports it.
import { AiSuggestionCardsPanel } from "../ai";

/** Nothing here reads a width: every glyph is 8px wide. */
const fixedWidthContext: TextMeasureContext = {
  font: "",
  measureText: (text) => ({
    width: text.length * 8,
    actualBoundingBoxAscent: 10,
    actualBoundingBoxDescent: 3,
    actualBoundingBoxLeft: 0,
    actualBoundingBoxRight: text.length * 8,
    fontBoundingBoxAscent: 12,
    fontBoundingBoxDescent: 4,
    alphabeticBaseline: 0,
    emHeightAscent: 12,
    emHeightDescent: 4,
    hangingBaseline: 10,
    ideographicBaseline: -4,
  }),
};

let container: HTMLDivElement;
let root: Root;
let editor: Editor;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  editor = new Editor({
    extensions: [
      StarterKit,
      TrackChanges.configure({ userID: "alice", initialStatus: TrackChangesStatus.enabled }),
      AiSuggestion,
    ],
    textMeasurer: new TextMeasurer({ context: fixedWidthContext }),
    content: {
      type: "doc",
      content: [{ type: "paragraph", attrs: { nodeId: "b" }, content: [{ type: "text", text: "Purpose" }] }],
    },
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  editor.destroy();
});

/** Shows a suggestion for block "b", renders the panel, and opens the block's card. */
const openCard = (proposal: { proposedText?: string; proposedAttrs?: Record<string, unknown> }) => {
  const suggestion = computeAiSuggestion(editor.getState(), {
    blocks: [{ nodeId: "b", ...proposal }],
    authorID: "AI",
  });
  if (!suggestion) throw new Error("expected a suggestion");
  showAiSuggestion(editor, suggestion);
  act(() => root.render(<AiSuggestionCardsPanel editor={editor} />));
  // The caret starts in the block, which opens its card already; a click then would close it.
  if (!isOpen()) {
    const header = container.querySelector<HTMLElement>(".scrivr-ai-card-header");
    if (!header) throw new Error("no card rendered");
    act(() => header.click());
  }
  if (!isOpen()) throw new Error("the card did not open");
  return suggestion;
};

/** An open card shows its actions. */
const isOpen = () => [...container.querySelectorAll(".scrivr-ai-card button")].some((b) => b.textContent === "Reject");

const stylingLine = () => container.querySelector('[data-change-kind="styling"]');

describe("the card of a block whose styling is proposed", () => {
  it("reads the line TrackChanges' card reads once the styling is applied", () => {
    const suggestion = openCard({ proposedAttrs: { level: 2, align: "center" } });
    const change = suggestion.blocks[0]?.attrsChange;
    if (!change) throw new Error("the suggestion proposes no styling");

    expect(stylingLine()?.textContent).toBe(describeAttrChanges(change.accepted, change.proposed));
  });

  it("shows the line above the words it would change", () => {
    openCard({ proposedText: "Our purpose", proposedAttrs: { level: 1 } });
    const words = container.querySelector('[data-change-kind="insert"]');
    const line = stylingLine();
    if (!line || !words) throw new Error("expected both the styling line and the word diff");

    expect(line.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // A guard: it passes without the styling line too, since a card for words
  // alone must not grow an empty one.
  it("guards against a styling line on a card for words alone", () => {
    openCard({ proposedText: "Our purpose" });

    expect(stylingLine()).toBeNull();
  });
});
