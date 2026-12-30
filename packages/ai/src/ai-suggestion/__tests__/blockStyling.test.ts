/**
 * A suggestion can propose a block's styling — its heading level, alignment or
 * indent — and it is shown before anything changes, then written on Accept as
 * a tracked change, the way its words are.
 */
import { describe, expect, it, vi } from "vitest";
import { CharacterMap, defaultEditorTheme, defaultPageConfig } from "@scrivr/core";
import { findWrapping } from "@scrivr/core/pm";
import type { Node as PmNode } from "@scrivr/core/pm";
import { AGENT_BLOCK_ATTRS, acceptedTextMapFor, agentBlockMarkup, attrChanges, describeAttrChanges, findLiveNodeById, trackChangesPluginKey } from "@scrivr/plugins";
import type { AgentBlockMarkup, AttrChanges } from "@scrivr/plugins";
import { computeAiSuggestion, type ComputeAiSuggestionOptions } from "../computeAiSuggestion";
import { createSuggestionOverlayHandler } from "../AiSuggestion";
import { AI_SUGGESTION_SET, AI_SUGGESTION_SET_STALE } from "../AiSuggestionPlugin";
import { subscribeToAiSuggestions, type AiSuggestionCardData } from "../subscribeToAiSuggestions";
import type { AiSuggestion } from "../types";
import type { AiAttrsChange } from "../../index";
import { AiTestEditor, doc, h, p, schema } from "./helpers";

type ProposedBlock = ComputeAiSuggestionOptions["blocks"][number];

const propose = (editor: AiTestEditor, block: Partial<ProposedBlock>, onWarn?: (message: string) => void) =>
  computeAiSuggestion(editor.getState(), {
    blocks: [{ nodeId: "b", ...block }],
    authorID: "AI",
    ...(onWarn ? { onWarn } : {}),
  });

const shown = (editor: AiTestEditor, block: Partial<ProposedBlock>): AiSuggestion => {
  const suggestion = propose(editor, block);
  if (!suggestion) throw new Error("expected a suggestion");
  editor.showSuggestion(suggestion);
  return suggestion;
};

const block = (editor: AiTestEditor): PmNode => {
  const found = findLiveNodeById(editor.getState().doc, "b");
  if (!found) throw new Error("block b is gone");
  return found.node;
};

const pending = (editor: AiTestEditor) => trackChangesPluginKey.getState(editor.getState())!.changeSet.pending;

/** Hand the plugin a payload as storage gives it back: whatever was saved, unchecked. */
const showRaw = (editor: AiTestEditor, payload: unknown) =>
  editor.applyTransaction(editor.getState().tr.setMeta(AI_SUGGESTION_SET, { payload }));

/** The block's words as they read with its pending changes accepted: a tracked deletion stays in the text, struck. */
const readsAs = (editor: AiTestEditor): string => {
  const found = findLiveNodeById(editor.getState().doc, "b");
  if (!found) throw new Error("block b is gone");
  return acceptedTextMapFor(found.node, found.pos, editor.getState().schema).acceptedText;
};

/** The styling group of the shown suggestion's only block. */
const stylingGroup = (suggestion: AiSuggestion): string => {
  const groupId = suggestion.blocks[0]?.attrsChange?.groupId;
  if (!groupId) throw new Error("the suggestion proposes no styling");
  return groupId;
};

/** The first word-change group of the shown suggestion's only block. */
const wordGroup = (suggestion: AiSuggestion): string => {
  const groupId = suggestion.blocks[0]?.ops.find((op) => op.type !== "keep")?.groupId;
  if (!groupId) throw new Error("the suggestion proposes no words");
  return groupId;
};

describe("a suggestion that proposes block styling", () => {
  it("is a suggestion on its own, holding only what would change and its value now", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));

    const suggestion = propose(editor, { proposedAttrs: { level: 2, align: "center", indentLeft: 0 } });

    expect(suggestion?.blocks[0]?.ops.every((op) => op.type === "keep" && !op.marks)).toBe(true);
    expect(suggestion?.blocks[0]?.attrsChange).toEqual({
      groupId: expect.any(String),
      accepted: { level: null, align: "left" },
      proposed: { level: 2, align: "center" },
    } satisfies AiAttrsChange);
  });

  // A guard: it passes without styling proposals too, since restating the
  // block's own styling must never become one.
  it("guards against proposing a value the block already has", () => {
    const editor = new AiTestEditor(doc(h(2, "Purpose", "b")));

    expect(propose(editor, { proposedAttrs: { level: 2 } })).toBeNull();
  });

  it.each([
    { name: "a key an agent may not set", proposedAttrs: { color: "red" } },
    { name: "a level out of range", proposedAttrs: { level: 9 } },
  ])("leaves the block out, words too, and warns, for $name", ({ proposedAttrs }) => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const onWarn = vi.fn();

    expect(propose(editor, { proposedText: "Our purpose", proposedAttrs }, onWarn)).toBeNull();
    expect(onWarn).toHaveBeenCalledOnce();
  });

  it("keeps the words and the styling of one block together", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));

    const suggestion = propose(editor, { proposedText: "Our purpose", proposedAttrs: { level: 1 } });

    expect(suggestion?.blocks).toHaveLength(1);
    expect(suggestion?.blocks[0]?.ops.some((op) => op.type === "insert")).toBe(true);
    expect(suggestion?.blocks[0]?.attrsChange?.proposed).toEqual({ level: 1 });
  });
});

describe("accepting proposed block styling", () => {
  it("records it as one tracked change, read as the suggestion's own line", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedAttrs: { level: 2, align: "center" } });
    const { accepted, proposed } = suggestion.blocks[0]!.attrsChange!;

    expect(editor.apply({ mode: "tracked" })).toBe(true);

    expect(block(editor).type.name).toBe("heading");
    expect(block(editor).attrs).toMatchObject({ level: 2, align: "center" });
    const [change, ...rest] = pending(editor);
    expect(rest).toHaveLength(0);
    if (change?.type !== "node-attr-change") throw new Error("expected an attribute change");
    expect(describeAttrChanges(change.oldAttrs, change.newAttrs)).toBe(describeAttrChanges(accepted, proposed));
    expect(editor.suggestionState?.suggestion).toBeNull();
  });

  it("writes it plainly in direct mode", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedAttrs: { align: "right" } });

    editor.apply({ mode: "direct" });

    expect(block(editor).attrs["align"]).toBe("right");
    expect(pending(editor)).toHaveLength(0);
  });

  it("applies only the styling when its group is named, and keeps the words proposed", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { level: 1 } });

    editor.apply({ mode: "tracked", groupId: stylingGroup(suggestion) });

    expect(block(editor).type.name).toBe("heading");
    expect(readsAs(editor)).toBe("Purpose");
    const left = editor.suggestionState?.suggestion?.blocks[0];
    expect(left?.attrsChange).toBeUndefined();
    expect(left?.ops.some((op) => op.type === "insert")).toBe(true);
  });

  it("applies only the words when a word group is named, and keeps the styling proposed", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { level: 1 } });

    editor.apply({ mode: "tracked", groupId: wordGroup(suggestion) });

    expect(readsAs(editor)).toBe("Our purpose");
    expect(block(editor).type.name).toBe("paragraph");
    expect(editor.suggestionState?.suggestion?.blocks[0]?.attrsChange?.proposed).toEqual({ level: 1 });
  });

  // A guard: it passes without styling proposals too, since a span of text
  // must never carry the whole block's styling with it.
  it("guards against writing the block's styling for a span of its text", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedText: "Our purpose", proposedAttrs: { level: 1 } });

    editor.apply({ mode: "tracked", blockId: "b", range: { from: 0, to: 7, acceptedText: "Purpose" } });

    expect(readsAs(editor)).toBe("Our purpose");
    expect(block(editor).type.name).toBe("paragraph");
  });
});

describe("rejecting proposed block styling", () => {
  it("drops the styling and keeps the words proposed", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { level: 1 } });

    editor.reject({ groupId: stylingGroup(suggestion) });

    const left = editor.suggestionState?.suggestion?.blocks[0];
    expect(left?.attrsChange).toBeUndefined();
    expect(left?.ops.some((op) => op.type === "insert")).toBe(true);
    expect(block(editor).type.name).toBe("paragraph");
  });
});

describe("proposed block styling the reader has since changed", () => {
  it("is stale, and Accept is refused", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")), "user1", { trackChanges: false });
    shown(editor, { proposedAttrs: { align: "center" } });
    editor.applyTransaction(editor.getState().tr.setNodeAttribute(0, "align", "right"));

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(true);
    expect(editor.apply({ mode: "direct" })).toBe(false);
    expect(block(editor).attrs["align"]).toBe("right");
  });

  it("stays unwritable once its words are rejected", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")), "user1", { trackChanges: false });
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { align: "center" } });
    editor.applyTransaction(editor.getState().tr.setNodeAttribute(0, "align", "right"));

    editor.reject({ groupId: wordGroup(suggestion) });
    editor.apply({ mode: "direct" });

    expect(block(editor).attrs["align"]).toBe("right");
  });
});

describe("proposed block styling the agent rule would no longer write", () => {
  /** The reader turns block b into a code block: same node id and text, but a code block takes no heading level. */
  const makeCodeBlock = (editor: AiTestEditor) => {
    const state = editor.getState();
    const found = findLiveNodeById(state.doc, "b");
    const codeBlock = state.schema.nodes["codeBlock"];
    if (!found || !codeBlock) throw new Error("expected block b and a code block type");
    editor.applyTransaction(state.tr.setBlockType(found.pos, found.pos + found.node.nodeSize, codeBlock));
  };

  it("is stale once the block can't take it, and Accept is refused", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedAttrs: { level: 2 } });
    makeCodeBlock(editor);

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(true);
    expect(editor.apply({ mode: "tracked" })).toBe(false);
    expect(block(editor).type.name).toBe("codeBlock");
  });

  it("is stale, so accepting one of the block's word groups is refused rather than dropping its styling unseen", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { level: 2 } });
    makeCodeBlock(editor);

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(true);
    expect(editor.apply({ mode: "tracked", groupId: wordGroup(suggestion) })).toBe(false);
    expect(readsAs(editor)).toBe("Purpose");
    expect(editor.suggestionState?.suggestion?.blocks[0]?.attrsChange?.proposed).toEqual({ level: 2 });
  });

  it("is stale when a stored value is one the rule can't take", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const computed = propose(editor, { proposedAttrs: { level: 2 } });
    if (!computed) throw new Error("expected a suggestion");
    const stored = computed.blocks.map((b) =>
      b.attrsChange ? { ...b, attrsChange: { ...b.attrsChange, proposed: { level: "2" } } } : b);

    editor.showSuggestion({ ...computed, blocks: stored });

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(true);
  });

  it.each([
    ["proposes nothing", {}, {}],
    ["proposes only a key the rule ignores", { hiddenMark: false }, { hiddenMark: true }],
    ["proposes what the block already has", { align: "left" }, { align: "left" }],
  ])("is stale when a stored proposal %s, so no card offers an Accept that writes nothing", (_, accepted, proposed) => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const computed = propose(editor, { proposedAttrs: { align: "center" } });
    if (!computed) throw new Error("expected a suggestion");
    const stored = computed.blocks.map((b) =>
      b.attrsChange ? { ...b, attrsChange: { ...b.attrsChange, accepted, proposed } } : b);

    editor.showSuggestion({ ...computed, blocks: stored });

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(true);
  });

  // A guard: a list item may lead with a heading, as in Word, so a block the
  // reader wraps in a list still takes its proposed level.
  it("guards against counting a block wrapped in a list as stale", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedAttrs: { level: 2 } });
    const state = editor.getState();
    const found = findLiveNodeById(state.doc, "b");
    const range = found && state.doc.resolve(found.pos + 1).blockRange();
    const bulletList = state.schema.nodes["bulletList"];
    const wrapping = range && bulletList && findWrapping(range, bulletList);
    if (!range || !wrapping) throw new Error("block b can't be wrapped in a list");
    editor.applyTransaction(state.tr.wrap(range, wrapping));

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(false);
    expect(editor.apply({ mode: "tracked" })).toBe(true);
    expect(block(editor).type.name).toBe("heading");
  });
});

describe("Apply on a block a host has cleared the stale mark of", () => {
  /** The host overrides staleness, as AI_SUGGESTION_SET_STALE lets it. */
  const clearStale = (editor: AiTestEditor) =>
    editor.applyTransaction(editor.getState().tr.setMeta(AI_SUGGESTION_SET_STALE, new Set<string>()));

  it("refuses a stored styling proposal that changes nothing, words included", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const computed = propose(editor, { proposedText: "Our purpose", proposedAttrs: { align: "center" } });
    if (!computed) throw new Error("expected a suggestion");
    editor.showSuggestion({
      ...computed,
      blocks: computed.blocks.map((b) => b.attrsChange ? { ...b, attrsChange: { ...b.attrsChange, accepted: { align: "left" }, proposed: { align: "left" } } } : b),
    });
    clearStale(editor);

    expect(editor.apply({ mode: "direct" })).toBe(false);
    expect(readsAs(editor)).toBe("Purpose");
    expect(editor.suggestionState?.suggestion?.blocks).toHaveLength(1);
  });

  it("refuses styling the reader has changed since, rather than overwrite theirs", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")), "user1", { trackChanges: false });
    shown(editor, { proposedAttrs: { align: "center" } });
    editor.applyTransaction(editor.getState().tr.setNodeAttribute(0, "align", "right"));
    clearStale(editor);

    expect(editor.apply({ mode: "direct" })).toBe(false);
    expect(block(editor).attrs["align"]).toBe("right");
  });

  it("refuses words for a block whose text the reader has changed since, rather than write them at old offsets", () => {
    const editor = new AiTestEditor(doc(p("quick", "b")), "user1", { trackChanges: false });
    shown(editor, { proposedText: "slow" });
    editor.applyTransaction(editor.getState().tr.insertText("very ", 1));
    clearStale(editor);

    expect(editor.apply({ mode: "direct" })).toBe(false);
    expect(readsAs(editor)).toBe("very quick");
    expect(editor.suggestionState?.suggestion?.blocks).toHaveLength(1);
  });

  it("guards that accepting only its words still writes them", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")), "user1", { trackChanges: false });
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { align: "center" } });
    editor.applyTransaction(editor.getState().tr.setNodeAttribute(0, "align", "right"));
    clearStale(editor);

    editor.apply({ mode: "direct", groupId: wordGroup(suggestion) });

    expect(readsAs(editor)).toBe("Our purpose");
    expect(block(editor).attrs["align"]).toBe("right");
  });
});

describe("the card of a block whose styling alone is proposed", () => {
  it("is a formatting card, labelled with the change the styling makes", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedAttrs: { level: 2 } });
    const { accepted, proposed } = suggestion.blocks[0]!.attrsChange!;
    let cards: AiSuggestionCardData[] = [];

    subscribeToAiSuggestions(editor, (next) => { cards = next; })();

    expect(cards[0]?.kind).toBe("format");
    expect(cards[0]?.label).toBe(describeAttrChanges(accepted, proposed));
  });
});

describe("a card's styling description", () => {
  const cardsFor = (editor: AiTestEditor) => {
    let cards: AiSuggestionCardData[] = [];
    subscribeToAiSuggestions(editor, (next) => { cards = next; })();
    return cards;
  };

  it("is the whole line TrackChanges' card reads, however long", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = shown(editor, { proposedText: "Our purpose", proposedAttrs: { level: 2, align: "center" } });
    const { accepted, proposed } = suggestion.blocks[0]!.attrsChange!;

    expect(cardsFor(editor)[0]?.stylingDescription).toBe(describeAttrChanges(accepted, proposed));
  });

  // A guard: a card about words must never carry a styling line.
  it("guards against a styling description on a card about words alone", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedText: "Our purpose" });

    expect(cardsFor(editor)[0]?.stylingDescription).toBeUndefined();
  });

  // A type guard: `pnpm typecheck` fails here if the field becomes required.
  it("guards that a host building card objects itself can leave the styling description out", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedText: "Our purpose" });
    const card = cardsFor(editor)[0];
    if (!card) throw new Error("expected a card");
    const { stylingDescription: _omitted, ...rest } = card;
    const hostCard: AiSuggestionCardData = rest;

    expect(hostCard).not.toHaveProperty("stylingDescription");
  });

  // A guard: an empty styling line must never be shown.
  it("guards against a styling description for styling that changes nothing", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const suggestion = propose(editor, { proposedText: "Our purpose" });
    if (!suggestion?.blocks[0]) throw new Error("expected a suggestion");
    editor.showSuggestion({
      ...suggestion,
      blocks: [{ ...suggestion.blocks[0], attrsChange: { groupId: "attrs_b", accepted: { align: "left" }, proposed: { align: "left" } } }],
    });

    expect(cardsFor(editor)[0]?.stylingDescription).toBeUndefined();
  });
});

describe("the overlay on a block whose styling is proposed", () => {
  it("draws the bar a tracked styling change draws", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    shown(editor, { proposedAttrs: { align: "center" } });
    const text = "Purpose";
    const charMap = new CharacterMap();
    charMap.registerLine({
      page: 0, lineIndex: 0, y: 0, height: 12, x: 20, contentWidth: text.length * 10,
      startDocPos: 1, endDocPos: 1 + text.length,
    });
    for (let i = 0; i < text.length; i++) {
      charMap.registerGlyph({ docPos: 1 + i, x: 20 + i * 10, y: 0, lineY: 0, width: 10, height: 12, page: 0, lineIndex: 0 });
    }
    const fills: string[] = [];
    const ctx = {
      save() {}, restore() {}, beginPath() {}, stroke() {}, moveTo() {}, lineTo() {}, setLineDash() {},
      fillRect() { fills.push(String(this.fillStyle)); },
      strokeStyle: "", lineWidth: 0, lineCap: "", globalAlpha: 1, fillStyle: "",
    };
    if (!isContext(ctx)) throw new Error("recording context lacks drawing calls");

    createSuggestionOverlayHandler(editor, "all")(ctx, 0, defaultPageConfig, charMap, defaultEditorTheme);

    // #d97706, the colour TrackChanges draws a styling change in.
    expect(fills.some((style) => style.includes("217,119,6"))).toBe(true);
  });
});

describe("proposed styling on a block holding an attribute no agent sets", () => {
  // An empty paragraph imported from DOCX can carry `hiddenMark`, which a heading lacks.
  const hiddenMarkDoc = () => doc(schema.node("paragraph", { nodeId: "b", hiddenMark: true }), p("Other", "c"));

  it("is accepted alone, and its card and its tracked change read the same", () => {
    const editor = new AiTestEditor(hiddenMarkDoc());
    const suggestion = shown(editor, { proposedAttrs: { level: 2 } });
    const { accepted, proposed } = suggestion.blocks[0]!.attrsChange!;

    expect(editor.apply({ mode: "tracked", blockId: "b" })).toBe(true);

    expect(block(editor).type.name).toBe("heading");
    expect(describeAttrChanges(accepted, proposed)).not.toContain("hiddenMark");
    const change = pending(editor).find((c) => c.type === "node-attr-change");
    if (change?.type !== "node-attr-change") throw new Error("expected an attribute change");
    expect(describeAttrChanges(change.oldAttrs, change.newAttrs)).toBe(describeAttrChanges(accepted, proposed));
  });

  it("is written by Accept all with another block", () => {
    const editor = new AiTestEditor(hiddenMarkDoc());
    const suggestion = computeAiSuggestion(editor.getState(), {
      blocks: [{ nodeId: "b", proposedAttrs: { level: 2 } }, { nodeId: "c", proposedAttrs: { align: "center" } }],
      authorID: "AI",
    });
    if (!suggestion) throw new Error("expected a suggestion");
    editor.showSuggestion(suggestion);

    expect(editor.apply({ mode: "tracked" })).toBe(true);

    expect(block(editor).type.name).toBe("heading");
    expect(editor.suggestionState?.suggestion).toBeNull();
  });
});

describe("Accept all over a block whose styling can't be written", () => {
  it.each([
    ["a heading level past 6", { level: 9 }],
    ["an alignment no block has", { align: "bogus" }],
    ["an indent past what layout draws", { indentLeft: 5000 }],
  ])("writes the other blocks and keeps that one proposed: %s", (_, proposed: Record<string, unknown>) => {
    const editor = new AiTestEditor(doc(p("Purpose", "b"), p("Other", "c")));
    const computed = computeAiSuggestion(editor.getState(), {
      blocks: [{ nodeId: "b", proposedAttrs: { level: 2 } }, { nodeId: "c", proposedText: "Another" }],
      authorID: "AI",
    });
    if (!computed) throw new Error("expected a suggestion");
    // A stored suggestion is untrusted: by the time it is applied, its styling may be one the agent rule refuses.
    const refusedStyling = computed.blocks.map((b) =>
      b.attrsChange ? { ...b, attrsChange: { ...b.attrsChange, proposed } } : b);
    editor.showSuggestion({ ...computed, blocks: refusedStyling });

    expect(editor.apply({ mode: "tracked" })).toBe(true);

    expect(block(editor).type.name).toBe("paragraph");
    expect(editor.suggestionState?.suggestion?.blocks.map((b) => b.nodeId)).toEqual(["b"]);
  });
});

describe("proposed styling on a block a saved document indents by steps", () => {
  // `indent: 2` draws at 48px, folded into the left indent.
  const stepIndented = () => doc(schema.node("paragraph", { nodeId: "b", indent: 2, indentLeft: 0 }, schema.text("Purpose")));

  it("records the left indent it draws at, not the attribute it stores", () => {
    const editor = new AiTestEditor(stepIndented());

    const suggestion = propose(editor, { proposedAttrs: { indentLeft: 96 } });

    expect(suggestion?.blocks[0]?.attrsChange).toMatchObject({ accepted: { indentLeft: 48 }, proposed: { indentLeft: 96 } });
  });

  it("proposes moving it back to the margin as a change from 48", () => {
    const editor = new AiTestEditor(stepIndented());

    const suggestion = propose(editor, { proposedAttrs: { indentLeft: 0 } });

    expect(suggestion?.blocks[0]?.attrsChange).toMatchObject({ accepted: { indentLeft: 48 }, proposed: { indentLeft: 0 } });
  });

  it("is not stale until the indent it draws at changes, and then is", () => {
    const editor = new AiTestEditor(stepIndented(), "user1", { trackChanges: false });
    shown(editor, { proposedAttrs: { indentLeft: 96 } });

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(false);
    editor.applyTransaction(editor.getState().tr.setNodeAttribute(0, "indent", 3));

    expect(editor.suggestionState?.staleBlockIds.has("b")).toBe(true);
  });
});

describe("proposed styling a block can't show", () => {
  it.each([
    { name: "an indent past what layout draws", nodeType: "paragraph", proposedAttrs: { indentLeft: -5000 } },
    { name: "alignment on a code block", nodeType: "codeBlock", proposedAttrs: { align: "center" } },
  ])("leaves the block out and warns, for $name", ({ nodeType, proposedAttrs }) => {
    const editor = new AiTestEditor(doc(schema.node(nodeType, { nodeId: "b" }, schema.text("const x"))));
    const onWarn = vi.fn();

    expect(propose(editor, { proposedAttrs }, onWarn)).toBeNull();
    expect(onWarn).toHaveBeenCalledOnce();
  });
});

describe("a stored suggestion that is malformed", () => {
  it("is dropped at load rather than throwing, leaving no suggestion when it was the only block", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const computed = propose(editor, { proposedAttrs: { align: "center" } });
    if (!computed) throw new Error("expected a suggestion");
    const malformed: unknown = { ...computed.blocks[0], attrsChange: { groupId: "attrs_b", accepted: null, proposed: { align: "center" } } };

    // Read from storage, a suggestion's shape is whatever was saved.
    expect(() => editor.showSuggestion(JSON.parse(JSON.stringify({ ...computed, blocks: [malformed] })))).not.toThrow();

    expect(editor.suggestionState?.suggestion).toBeNull();
  });

  // Storage layers often write `null` for a missing optional field.
  it("keeps a block whose stored styling is null, as a block with none", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const computed = propose(editor, { proposedText: "Our purpose" });
    if (!computed) throw new Error("expected a suggestion");
    const stored: unknown = JSON.parse(JSON.stringify({ ...computed, blocks: [{ ...computed.blocks[0], attrsChange: null }] }));

    showRaw(editor, stored);

    expect(editor.suggestionState?.suggestion?.blocks[0]?.ops).toEqual(computed.blocks[0]?.ops);
    expect(editor.apply({ mode: "tracked" })).toBe(true);
    expect(readsAs(editor)).toBe("Our purpose");
  });

  it("keeps a suggestion whose every optional field is stored as null, as one that left them out", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const computed = propose(editor, { proposedText: "Our purpose" });
    const block = computed?.blocks[0];
    if (!computed || !block) throw new Error("expected a suggestion");
    const stored: unknown = JSON.parse(JSON.stringify({
      ...computed,
      label: null,
      author: null,
      blocks: [{ ...block, summary: null, attrsChange: null, ops: block.ops.map((op) => ({ ...op, groupId: null, marks: null })) }],
    }));

    showRaw(editor, stored);

    expect(editor.suggestionState?.suggestion?.blocks.map((b) => b.ops.map((op) => op.text))).toEqual([block.ops.map((op) => op.text)]);
    expect(editor.apply({ mode: "tracked" })).toBe(true);
    expect(readsAs(editor)).toBe("Our purpose");
  });

  it("keeps a block whose stored mark has null attrs, as a mark with none", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const stored: unknown = {
      blocks: [{ nodeId: "b", acceptedText: "Purpose", ops: [{ type: "keep", text: "Purpose", groupId: "fmt_b_0", marks: [{ type: "bold", attrs: null }] }] }],
    };

    showRaw(editor, stored);

    expect(editor.suggestionState?.suggestion?.blocks.map((b) => b.ops)).toEqual([
      [{ type: "keep", text: "Purpose", groupId: "fmt_b_0", marks: [{ type: "bold" }] }],
    ]);
    expect(editor.suggestionState?.suggestion?.blocks[0]?.ops[0]?.marks?.[0]).not.toHaveProperty("attrs");
  });

  it.each([
    ["a payload that is not a suggestion", "nonsense"],
    ["a block with no ops", { blocks: [{ nodeId: "b", acceptedText: "Purpose" }] }],
    ["a suggestion with no blocks", { blocks: [] }],
    // Applied, these ops would write "PuZZrpose": text the block never held.
    ["a block whose ops don't read as its accepted text", {
      blocks: [{ nodeId: "b", acceptedText: "Purpose", ops: [{ type: "keep", text: "Pu" }, { type: "insert", text: "ZZ" }] }],
    }],
    ["an op whose mark's attrs are not a record", {
      blocks: [{ nodeId: "b", acceptedText: "Purpose", ops: [{ type: "keep", text: "Purpose" }, { type: "insert", text: "!", marks: [{ type: "bold", attrs: 5 }] }] }],
    }],
  ])("loads no suggestion from %s, rather than throwing when it is read", (_, payload) => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));

    expect(() => showRaw(editor, payload)).not.toThrow();

    expect(editor.suggestionState?.suggestion).toBeNull();
  });
});

describe("the agent rule, as a consumer imports it", () => {
  // A guard: it fails if the barrel drops the allowlist, or a consumer could widen it.
  it("gives an allowlist of the styling an agent may set that no consumer can change", () => {
    expect(AGENT_BLOCK_ATTRS).toEqual(["align", "indentLeft", "indentRight", "textIndent"]);
    expect(Object.isFrozen(AGENT_BLOCK_ATTRS)).toBe(true);
  });

  // A guard: it fails if the plugins barrel drops the rule or its type.
  it("names a heading level as a change to a heading", () => {
    const editor = new AiTestEditor(doc(p("Purpose", "b")));
    const state = editor.getState();
    const found = findLiveNodeById(state.doc, "b");
    if (!found) throw new Error("expected block b");

    const markup: AgentBlockMarkup = agentBlockMarkup(state.doc, found.pos, found.node, { level: 2 });

    expect(markup.kind === "changed" ? markup.type.name : markup.kind).toBe("heading");
  });

  // A guard: it fails if the plugins barrel drops `attrChanges` or its type.
  it("reads a saved step indent as the left indent it draws at", () => {
    const changes: AttrChanges = attrChanges({ indent: 2, indentLeft: 0 }, { indent: 0, indentLeft: 96 });

    expect(changes).toMatchObject({ keys: ["indentLeft"], before: { indentLeft: 48 }, after: { indentLeft: 96 } });
  });
});

/** The recording context, checked to have what the handler draws with. */
function isContext(value: unknown): value is CanvasRenderingContext2D {
  return typeof value === "object" && value !== null && "fillRect" in value && "stroke" in value;
}
