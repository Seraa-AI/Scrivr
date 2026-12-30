import { describe, expect, it } from "vitest";
import { changedAttrKeys, describeAttrChanges } from "../attrChanges";

describe("how an attribute change reads", () => {
  it("names each changed attribute with its old and new value", () => {
    expect(describeAttrChanges({ level: 1, align: "left" }, { level: 2, align: "center" }))
      .toBe("Heading level: Heading 1 → Heading 2 · Alignment: Left → Center");
  });

  it("spells out a value that is an object, never as [object Object]", () => {
    const text = describeAttrChanges({ yOffset: 0, floatOffset: { x: 0, y: 0 } }, { yOffset: 48, floatOffset: { x: 0, y: 48 } });
    expect(text).not.toContain("[object Object]");
    expect(text).toContain("x 0, y 48");
  });

  it("leaves out an attribute whose value is equal, though a different object", () => {
    expect(describeAttrChanges({ floatOffset: { x: 0, y: 0 }, level: 1 }, { floatOffset: { x: 0, y: 0 }, level: 2 }))
      .toBe("Heading level: Heading 1 → Heading 2");
  });

  it("names a list item's indent", () => {
    expect(describeAttrChanges({ levelOffset: 0 }, { levelOffset: 1 })).toBe("List indent: 0 → 1");
  });

  it("names a paragraph's left and right indents", () => {
    expect(describeAttrChanges({ indentLeft: 0, indentRight: 0 }, { indentLeft: 142.5, indentRight: 48 }))
      .toBe("Left indent: 0 → 142.5 · Right indent: 0 → 48");
  });

  it("reads a saved document's step indent as the length it draws at", () => {
    expect(describeAttrChanges({ indent: 2, indentLeft: 0 }, { indent: 0, indentLeft: 72 })).toBe("Left indent: 48 → 72");
  });

  it("reads a step indent as layout does: a negative step draws nothing, so nothing changed", () => {
    expect(describeAttrChanges({ indent: -2, indentLeft: 0 }, { indent: 0, indentLeft: 0 })).toBe("");
  });

  it("names a list item's own indent", () => {
    expect(describeAttrChanges({ ownIndent: null }, { ownIndent: { left: 48 } })).toBe("Item indent: default → left 48");
  });

  it("names a field's signer, whether it is required, and its choices by their labels", () => {
    const yesNo = [{ id: "a", label: "Yes" }, { id: "b", label: "No" }];
    expect(describeAttrChanges(
      { role: "Client", required: true, options: yesNo },
      { role: "Witness", required: false, options: [...yesNo, { id: "c", label: "Maybe" }] },
    )).toBe("Signer: Client → Witness · Required: Yes → No · Choices: Yes, No → Yes, No, Maybe");
  });

  it("names who fills a field, its type and its prompt, and a signer not yet named", () => {
    expect(describeAttrChanges(
      { kind: "text", fill: "author", role: null, prompt: "Name" },
      { kind: "signature", fill: "signer", role: "Client", prompt: "Client name" },
    )).toBe("Field type: text → signature · Filled by: author → signer · Signer: Unassigned → Client · Prompt: Name → Client name");
  });

  it("names a field with no choices yet", () => {
    expect(describeAttrChanges({ options: [] }, { options: [{ id: "a", label: "Yes" }] })).toBe("Choices: none → Yes");
  });

  it("names a checkbox ticked", () => {
    expect(describeAttrChanges({ checked: false }, { checked: true })).toBe("Checked: No → Yes");
  });

  it("leaves out what only the old type has, left at its default, when a paragraph becomes a heading", () => {
    expect(describeAttrChanges({ level: null, hiddenMark: false }, { level: 2 })).toBe("Heading level: Paragraph → Heading 2");
  });

  // A guard: a hidden mark that a heading can't keep is a change the reviewer sees.
  it("guards against leaving out what only the old type has when it held something", () => {
    expect(describeAttrChanges({ hiddenMark: true }, { level: 2 })).toBe("Hidden paragraph mark: Yes → default · Heading level: Paragraph → Heading 2");
  });

  it("leaves out ids and tracking records", () => {
    expect(describeAttrChanges({ nodeId: "a", dataTracked: [] }, { nodeId: "b", dataTracked: [{}] })).toBe("");
  });
});

describe("which attributes changed", () => {
  it("counts a missing value as null, as a reviewer reads both", () => {
    expect(changedAttrKeys({ yOffset: 0 }, { yOffset: 48, x: null })).toEqual(["yOffset"]);
  });
});
