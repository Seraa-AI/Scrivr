/**
 * End-to-end pipeline tests — drives a real `ServerEditor` + `StarterKit`
 * through `exportDocx` and verifies the produced bytes are a valid OPC
 * package. The base PR ships no built-in handlers, so a doc with content
 * exits via the "drop" policy and surfaces diagnostics — those warnings
 * are how a consumer sees that handler registration is still pending.
 */

import { describe, it, expect } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { ServerEditor, Extension, StarterKit, SourcedBlockExtension } from "@scrivr/core";
import { exportDocx, exportDocxBytes } from "./export";
import { DocxExportError } from "./error";
import { xml } from "./xml";
import type { DocxHandlers } from "./handlers";

function highlightedDoc(
  editor: ServerEditor,
  text: string,
  color?: string,
): void {
  editor.setContent({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text,
            ...(color
              ? { marks: [{ type: "highlight", attrs: { color } }] }
              : { marks: [{ type: "highlight" }] }),
          },
        ],
      },
    ],
  });
}

// Minimal extension used to exercise the unsupported-node policy — adds a
// node type that no extension contributes a docx handler for.
const UnhandledNode = Extension.create({
  name: "unhandledNode",
  addNodes() {
    return {
      unhandledNode: {
        group: "block",
        content: "inline*",
        toDOM: () => ["div"],
        parseDOM: [{ tag: "div.unhandled" }],
      },
    };
  },
});

function editorWithUnhandled(): ServerEditor {
  const editor = new ServerEditor({ extensions: [StarterKit, UnhandledNode] });
  const doc = editor.schema.node("doc", null, [
    editor.schema.node("unhandledNode", null, [editor.schema.text("x")]),
  ]);
  editor.setContent(doc.toJSON());
  return editor;
}

function readZip(bytes: Uint8Array): Record<string, string> {
  const entries = unzipSync(bytes);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    out[k] = strFromU8(v);
  }
  return out;
}

describe("exportDocx", () => {
  it("returns { bytes, diagnostics } on success", async () => {
    const editor = new ServerEditor();
    const result = await exportDocx(editor);

    expect(result).toHaveProperty("bytes");
    expect(result).toHaveProperty("diagnostics");
    expect(result.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.isArray(result.diagnostics)).toBe(true);
  });

  it("exports paragraph/heading alignment as <w:jc>", async () => {
    const editor = new ServerEditor();
    editor.setContent({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1, align: "center" }, content: [{ type: "text", text: "Title" }] },
        { type: "paragraph", attrs: { align: "right" }, content: [{ type: "text", text: "Right" }] },
        { type: "paragraph", content: [{ type: "text", text: "Default" }] },
      ],
    });
    const bytes = await exportDocxBytes(editor);
    const doc = readZip(bytes)["word/document.xml"]!;
    expect(doc).toContain('<w:jc w:val="center"/>');
    expect(doc).toContain('<w:jc w:val="right"/>');
    // The default (left) paragraph gets no jc — exactly one jc-bearing paragraph
    // besides the centered heading.
    expect((doc.match(/<w:jc /g) ?? []).length).toBe(2);
  });

  it("exports a table at full text-area width (pct 100%), not the raw grid px", async () => {
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
    editor.setContent({
      type: "doc",
      content: [
        {
          type: "table",
          attrs: { layout: "fixed", grid: [100, 100] },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }] },
                { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] },
              ],
            },
          ],
        },
      ],
    });

    const bytes = await exportDocxBytes(editor);
    const doc = readZip(bytes)["word/document.xml"]!;
    // Full width so Word fits the table to the page (matches the canvas), rather
    // than rendering the small raw grid-px sum.
    expect(doc).toContain('w:type="pct"');
    expect(doc).toContain('w:w="5000"');
    expect(doc).not.toContain('w:type="auto"');
    expect(doc).toContain("<w:tblGrid>");
  });

  it("produces a valid OPC package with all required parts", async () => {
    const editor = new ServerEditor();
    const result = await exportDocx(editor);
    const files = readZip(result.bytes);

    for (const path of [
      "[Content_Types].xml",
      "_rels/.rels",
      "word/document.xml",
      "word/_rels/document.xml.rels",
      "word/styles.xml",
      "word/numbering.xml",
      "word/settings.xml",
    ]) {
      expect(files[path], `missing OPC part: ${path}`).toBeTruthy();
    }
  });

  it("applies default handlers — plain text exports without warnings", async () => {
    const editor = new ServerEditor({ content: "hello **world**" });
    const { bytes, diagnostics } = await exportDocx(editor);
    const files = readZip(bytes);
    const documentXml = files["word/document.xml"]!;

    expect(diagnostics).toEqual([]);
    expect(documentXml).toContain('<w:t xml:space="preserve">hello </w:t>');
    expect(documentXml).toContain("<w:t>world</w:t>");
    expect(documentXml).toContain("<w:b/>");
    expect(documentXml).toMatch(/<w:p>/);
  });

  it("per-call overrides supersede defaults", async () => {
    const editor = new ServerEditor({ content: "hi" });
    const overrides: DocxHandlers = {
      nodes: {
        paragraph: (_n, children) =>
          xml("w:p", undefined, [
            xml("w:pPr", undefined, [xml("w:pStyle", { "w:val": "Custom" })]),
            ...children,
          ]),
      },
    };
    const { bytes } = await exportDocx(editor, { overrides });
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toContain('<w:pStyle w:val="Custom"/>');
  });

  it("emits unsupported-node warnings for node types no extension contributes", async () => {
    const editor = editorWithUnhandled();
    const { diagnostics } = await exportDocx(editor);
    expect(
      diagnostics.some(
        (d) => d.code === "unsupported-node" && d.nodeType === "unhandledNode",
      ),
    ).toBe(true);
  });

  it("upgrades unsupported nodes to a DocxExportError when policy is 'throw'", async () => {
    const editor = editorWithUnhandled();
    await expect(exportDocx(editor, { unsupported: "throw" })).rejects.toThrow(
      DocxExportError,
    );
  });

  it("preserves diagnostics on a thrown DocxExportError", async () => {
    const editor = editorWithUnhandled();
    try {
      await exportDocx(editor, { unsupported: "throw" });
      throw new Error("expected DocxExportError");
    } catch (err) {
      expect(err).toBeInstanceOf(DocxExportError);
      if (!(err instanceof DocxExportError)) throw err;
      expect(err.diagnostics.length).toBeGreaterThan(0);
      expect(err.diagnostics.some((d) => d.level === "error")).toBe(true);
    }
  });

  it("exports bullet lists with numPr referencing a bullet numbering def", async () => {
    const editor = new ServerEditor({ content: "* first\n* second" });
    const { bytes, diagnostics } = await exportDocx(editor);
    const files = readZip(bytes);
    const documentXml = files["word/document.xml"]!;
    const numberingXml = files["word/numbering.xml"]!;

    expect(diagnostics.filter((d) => d.code === "unsupported-node")).toEqual([]);
    // Two listItems → two <w:p> with numPr.
    expect(documentXml.match(/<w:numPr>/g)?.length).toBe(2);
    expect(documentXml).toContain('<w:ilvl w:val="0"/>');
    expect(documentXml).toContain('<w:t>first</w:t>');
    expect(documentXml).toContain('<w:t>second</w:t>');
    // numbering.xml has the bullet def.
    expect(numberingXml).toContain('<w:numFmt w:val="bullet"/>');
  });

  it("exports ordered lists with a decimal numbering def", async () => {
    const editor = new ServerEditor({ content: "1. one\n2. two" });
    const { bytes } = await exportDocx(editor);
    const files = readZip(bytes);
    const documentXml = files["word/document.xml"]!;
    const numberingXml = files["word/numbering.xml"]!;

    expect(documentXml.match(/<w:numPr>/g)?.length).toBe(2);
    expect(numberingXml).toContain('<w:numFmt w:val="decimal"/>');
  });

  it("emits w:highlight for OOXML-named highlight colors", async () => {
    const editor = new ServerEditor({
      extensions: [StarterKit.configure({ highlight: { color: "yellow", multicolor: true } })],
    });
    highlightedDoc(editor, "marked", "yellow");
    const { bytes } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toContain('<w:highlight w:val="yellow"/>');
    expect(documentXml).not.toContain("<w:shd");
  });

  it("emits w:shd with hex fill for arbitrary CSS highlight colors", async () => {
    const editor = new ServerEditor({
      extensions: [StarterKit.configure({ highlight: { color: "#ffdc00", multicolor: true } })],
    });
    highlightedDoc(editor, "marked", "#ffdc00");
    const { bytes } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toContain('<w:shd w:color="auto" w:fill="FFDC00" w:val="clear"/>');
    expect(documentXml).not.toContain("<w:highlight");
  });

  // DOCX shading carries no alpha, and a document with no background is read
  // on a white page — so a translucent highlight is written as what the reader
  // sees rather than at full strength.
  it("composites a translucent highlight onto the page for w:shd", async () => {
    const editor = new ServerEditor({
      extensions: [StarterKit.configure({ highlight: { color: "rgba(255, 220, 0, 0.4)", multicolor: true } })],
    });
    highlightedDoc(editor, "marked", "rgba(255, 220, 0, 0.4)");
    const { bytes } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toContain('w:fill="FFF199"');
  });

  it("converts CSS rgb() text color marks to DOCX hex colors", async () => {
    const editor = new ServerEditor();
    editor.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "red",
              marks: [{ type: "color", attrs: { color: "rgb(220, 38, 38)" } }],
            },
          ],
        },
      ],
    });

    const { bytes, diagnostics } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(diagnostics.filter((d) => d.code === "unsupported-color")).toEqual([]);
    expect(documentXml).toContain('<w:color w:val="DC2626"/>');
    expect(documentXml).not.toContain("rgb(220, 38, 38)");
  });

  it("StarterKit propagates configured Highlight.color to the docx handler", async () => {
    // No color attr on the mark — handler falls back to the configured color.
    const editor = new ServerEditor({
      extensions: [StarterKit.configure({ highlight: { color: "#aabbcc" } })],
    });
    highlightedDoc(editor, "marked");
    const { bytes } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toContain('w:fill="AABBCC"');
  });

  it("splits literal \\n in text into multiple w:t separated by w:br", async () => {
    const editor = new ServerEditor();
    editor.setContent({
      type: "doc",
      content: [
        {
          type: "codeBlock",
          content: [{ type: "text", text: "line1\nline2\nline3" }],
        },
      ],
    });
    const { bytes } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toContain("<w:t>line1</w:t>");
    expect(documentXml).toContain("<w:t>line2</w:t>");
    expect(documentXml).toContain("<w:t>line3</w:t>");
    // Two breaks between three segments.
    expect(documentXml.match(/<w:br\/>/g)?.length).toBe(2);
  });

  it("populates ctx.document before onBuildTreeComplete fires", async () => {
    let observed: string | null = null;
    const editor = new ServerEditor({ content: "hello" });
    const overrides: DocxHandlers = {
      onBuildTreeComplete: (ctx) => {
        observed = ctx.document.name;
      },
    };
    await exportDocx(editor, { overrides });
    expect(observed).toBe("w:document");
  });

  it("always emits a non-empty w:body (Word rejects empty bodies)", async () => {
    // Even with a fully unhandled doc, the body must contain at least
    // one paragraph or Word refuses to open the file.
    const editor = new ServerEditor();
    const doc = editor.schema.node("doc", null, [
      editor.schema.node("paragraph"),
    ]);
    editor.setContent(doc.toJSON());

    const { bytes } = await exportDocx(editor);
    const documentXml = readZip(bytes)["word/document.xml"]!;
    expect(documentXml).toMatch(/<w:body>.*<w:p\/?>/s);
  });

  it("runs onBeforeExport, onBuildTreeComplete, and onFinalize hooks in order", async () => {
    const editor = new ServerEditor();
    const log: string[] = [];

    const overrides: DocxHandlers = {
      onBeforeExport: () => {
        log.push("before");
      },
      onBuildTreeComplete: () => {
        log.push("after-tree");
      },
      onFinalize: () => {
        log.push("finalize");
        return {
          parts: [
            { path: "[Content_Types].xml", data: "<types/>" },
            { path: "word/document.xml", data: "<doc/>" },
          ],
        };
      },
    };

    const { bytes } = await exportDocx(editor, { overrides });
    expect(log).toEqual(["before", "after-tree", "finalize"]);
    // onFinalize replaced the package — only the two parts the hook returned.
    const files = readZip(bytes);
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "word/document.xml",
    ]);
  });
});

describe("exportDocxBytes (ergonomic helper)", () => {
  it("returns just the Uint8Array, dropping diagnostics", async () => {
    const editor = new ServerEditor();
    const bytes = await exportDocxBytes(editor);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(0);
  });
});

describe("exportDocx — determinism", () => {
  it("produces identical bytes for the same input across runs", async () => {
    const editor = new ServerEditor({ content: "hello" });
    const overrides: DocxHandlers = {
      nodes: {
        paragraph: (_n, children) => xml("w:p", undefined, children),
      },
    };
    // The id is part of the input: without one, each export makes a new one.
    const a = await exportDocxBytes(editor, { overrides, documentId: "doc-1" });
    const b = await exportDocxBytes(editor, { overrides, documentId: "doc-1" });
    expect(a).toEqual(b);
  });
});

describe("exportDocx — sourced blocks", () => {
  function editorWith(resourceId: string): ServerEditor {
    return new ServerEditor({
      extensions: [StarterKit, SourcedBlockExtension],
      content: {
        type: "doc",
        content: [
          {
            type: "sourcedBlock",
            attrs: {
              instanceId: "src_1",
              kind: "clause",
              resourceId,
              versionId: "v1",
              baseHash: "abc123",
              baseNormalizer: 1,
            },
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Indemnity clause" }],
              },
            ],
          },
        ],
      },
    });
  }

  async function documentXml(editor: ServerEditor): Promise<string> {
    const bytes = await exportDocxBytes(editor);
    return strFromU8(unzipSync(bytes)["word/document.xml"]!);
  }

  it("carries provenance in the content control's w:tag", async () => {
    const editor = editorWith("cl_456");
    const xmlText = await documentXml(editor);
    expect(xmlText).toContain("scrivr:sourcedBlock:");
    expect(xmlText).toContain("resourceId=cl_456");
    expect(xmlText).toContain("Indemnity clause");
  });

  it("drops the control rather than emitting a w:tag Word would reject", async () => {
    // ST_String caps w:tag/@w:val at 255 characters.
    const editor = editorWith("cl_" + "x".repeat(300));
    const { diagnostics } = await exportDocx(editor);

    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        level: "warning",
        code: "sourced-block-tag-too-long",
        nodeType: "sourcedBlock",
      }),
    );

    // The content survives — only the source link is lost.
    const xmlText = await documentXml(editor);
    expect(xmlText).toContain("Indemnity clause");
    expect(xmlText).not.toContain("scrivr:sourcedBlock:");
  });
});

describe("exportDocx — hyperlinks", () => {
  function editorWithLink(href: string): ServerEditor {
    return new ServerEditor({
      extensions: [StarterKit],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "see " },
              {
                type: "text",
                text: "the terms",
                marks: [{ type: "link", attrs: { href } }],
              },
              { type: "text", text: " for detail" },
            ],
          },
        ],
      },
    });
  }

  async function partsOf(editor: ServerEditor): Promise<Record<string, string>> {
    const bytes = await exportDocxBytes(editor);
    const entries = unzipSync(bytes);
    const out: Record<string, string> = {};
    for (const [path, data] of Object.entries(entries)) out[path] = strFromU8(data);
    return out;
  }

  it("emits a w:hyperlink around the linked runs, with a relationship", async () => {
    const editor = editorWithLink("https://example.com/terms");
    const parts = await partsOf(editor);

    const document = parts["word/document.xml"]!;
    const rels = parts["word/_rels/document.xml.rels"]!;

    const relId = /<w:hyperlink w:r:id="([^"]+)"|<w:hyperlink r:id="([^"]+)"/.exec(document);
    expect(relId).not.toBeNull();
    const id = relId![1] ?? relId![2]!;

    // The link text is inside the hyperlink element, the surrounding text is not.
    expect(document).toMatch(new RegExp(`<w:hyperlink [^>]*${id}[^>]*>.*?the terms.*?</w:hyperlink>`));
    expect(document).toContain("see ");
    expect(document).toContain(" for detail");

    // The relationship exists and points outside the package.
    expect(rels).toContain(`Id="${id}"`);
    expect(rels).toContain("https://example.com/terms");
    expect(rels).toContain('TargetMode="External"');
  });

  it("puts a link over differently formatted text in one w:hyperlink, as Word does", async () => {
    const editor = new ServerEditor({
      extensions: [StarterKit],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "the ", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
              {
                type: "text",
                text: "terms",
                marks: [{ type: "bold" }, { type: "link", attrs: { href: "https://example.com" } }],
              },
            ],
          },
        ],
      },
    });
    const document = (await partsOf(editor))["word/document.xml"]!;

    expect(document.match(/<w:hyperlink /g)).toHaveLength(1);
    expect(document).toMatch(/<w:hyperlink [^>]*>.*?the .*?terms.*?<\/w:hyperlink>/);
  });

  it("no longer warns that the link mark is unsupported", async () => {
    const { diagnostics } = await exportDocx(editorWithLink("https://example.com"));
    expect(
      diagnostics.filter((d) => d.code === "unsupported-mark" && d.markType === "link"),
    ).toEqual([]);
  });

  it("styles the link so a reader recognises it", async () => {
    const parts = await partsOf(editorWithLink("https://example.com"));
    expect(parts["word/styles.xml"]).toContain("Hyperlink");
  });

  it("leaves a link with no href as plain styled text rather than a dangling relationship", async () => {
    const editor = new ServerEditor({
      extensions: [StarterKit],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "bare", marks: [{ type: "link", attrs: { href: "" } }] }],
          },
        ],
      },
    });
    const parts = await partsOf(editor);
    expect(parts["word/document.xml"]).not.toContain("<w:hyperlink");
    expect(parts["word/document.xml"]).toContain("bare");
  });
});


describe("table fill export", () => {
  it.each([
    ["red", "FF0000"],
    ["rebeccapurple", "663399"],
    ["rgba(0,0,0,.5)", "808080"],
    ["#00000080", "7F7F7F"],
    ["rgba(0,0,0,0)", null],
  ])("exports %s as opaque DOCX shading", async (background, fill) => {
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
    editor.setContent({ type: "doc", content: [{ type: "table", attrs: { grid: [100] }, content: [
      { type: "tableRow", content: [{ type: "tableCell", attrs: { background }, content: [{ type: "paragraph" }] }] },
    ] }] });
    const document = readZip(await exportDocxBytes(editor))["word/document.xml"]!;
    if (fill === null) expect(document).not.toContain("<w:shd");
    else expect(document).toContain(`w:fill="${fill}"`);
    editor.destroy();
  });
});

describe("list levels match what the editor draws", () => {
  type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; text?: string };
  const p = (text: string): Json => ({ type: "paragraph", content: [{ type: "text", text }] });
  const item = (text: string, ...more: Json[]): Json => ({ type: "listItem", content: [p(text), ...more] });
  const list = (type: string, ...items: Json[]): Json => ({ type, content: items });

  async function exported(content: Json[]) {
    const editor = new ServerEditor({ content: { type: "doc", content } });
    const files = readZip(await exportDocxBytes(editor));
    editor.destroy();
    return { document: files["word/document.xml"] ?? "", numbering: files["word/numbering.xml"] ?? "" };
  }

  /** The `<w:p>` holding `text`. */
  const paragraphWith = (document: string, text: string) =>
    document.split("<w:p>").find((part) => part.includes(`<w:t>${text}</w:t>`)) ?? "";

  it("numbers nested ordered levels 1. / a. / i., nine levels deep", async () => {
    let nested = item("d4");
    for (const text of ["d3", "d2", "d1"]) nested = item(text, list("orderedList", nested));
    const { document, numbering } = await exported([list("orderedList", nested)]);

    expect(paragraphWith(document, "d4")).toContain('<w:ilvl w:val="3"/>');
    expect(numbering.match(/<w:lvl w:ilvl=/g)).toHaveLength(9);
    expect(numbering).toContain('<w:numFmt w:val="lowerLetter"/>');
    expect(numbering).toContain('<w:numFmt w:val="lowerRoman"/>');
  });

  it("keeps lists nested past the ninth level at the ninth", async () => {
    let nested = item("deepest");
    for (let depth = 0; depth < 10; depth++) nested = item(`d${depth}`, list("bulletList", nested));
    const { document } = await exported([list("bulletList", nested)]);
    expect(paragraphWith(document, "deepest")).toContain('<w:ilvl w:val="8"/>');
  });

  it("cycles bullets •, ◦, ▪ by level", async () => {
    const { numbering } = await exported([list("bulletList", item("a"))]);
    const glyphs = [...numbering.matchAll(/<w:lvlText w:val="([^"]*)"\/>/g)].map((match) => match[1]);
    expect(glyphs.slice(0, 4)).toEqual(["•", "◦", "▪", "•"]);
  });

  it("indents an item's further blocks to its text, unnumbered", async () => {
    const { document } = await exported([
      list("bulletList", item("one", p("more"), list("bulletList", item("child", p("child more"))))),
    ]);
    const more = paragraphWith(document, "more");
    expect(more).not.toContain("<w:numPr>");
    expect(more).toContain('<w:ind w:left="720"/>');
    expect(paragraphWith(document, "child more")).toContain('<w:ind w:left="1440"/>');
  });

  /** The `numId` a paragraph is numbered under. */
  const numIdOf = (paragraph: string) => /<w:numId w:val="(\d+)"\/>/.exec(paragraph)?.[1];

  it("restarts each list in Word, as it does on screen", async () => {
    const { document, numbering } = await exported([
      list("orderedList", item("a1"), item("a2")),
      p("between"),
      list("orderedList", item("b1")),
    ]);
    const [first, second] = [numIdOf(paragraphWith(document, "a1")), numIdOf(paragraphWith(document, "b1"))];
    expect(numIdOf(paragraphWith(document, "a2"))).toBe(first);
    expect(second).not.toBe(first);
    for (const numId of [first, second]) {
      const num = new RegExp(`<w:num w:numId="${numId}">.*?</w:num>`).exec(numbering)?.[0] ?? "";
      expect(num).toContain('<w:startOverride w:val="1"/>');
    }
    // Each its own definition: Word counts every list on one definition
    // together, so a list that resumes after another would count on from it.
    expect(numbering.match(/<w:abstractNum /g)).toHaveLength(2);
  });

  it("starts an ordered list at its order", async () => {
    const { document, numbering } = await exported([{ type: "orderedList", attrs: { order: 3 }, content: [item("c")] }]);
    const numId = numIdOf(paragraphWith(document, "c"));
    const num = new RegExp(`<w:num w:numId="${numId}">.*?</w:num>`).exec(numbering)?.[0] ?? "";
    expect(num).toContain('<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>');
  });

  it("numbers a nested list in its top list's numbering, at its level", async () => {
    const { document } = await exported([list("orderedList", item("top", list("orderedList", item("nested"))))]);
    expect(numIdOf(paragraphWith(document, "nested"))).toBe(numIdOf(paragraphWith(document, "top")));
    expect(paragraphWith(document, "nested")).toContain('<w:ilvl w:val="1"/>');
  });

  /** The order paragraph properties appear in, which the schema fixes (CT_PPrBase). */
  const propertyOrder = (paragraph: string) =>
    [...paragraph.matchAll(/<w:(pStyle|numPr|spacing|ind|jc)\b/g)].map((match) => match[1]);

  it("writes the number before the alignment, in the order the schema requires", async () => {
    const centred = (text: string): Json => ({ type: "paragraph", attrs: { align: "center" }, content: [{ type: "text", text }] });
    const { document } = await exported([
      list("orderedList", { type: "listItem", content: [centred("first"), centred("more")] }),
    ]);
    expect(propertyOrder(paragraphWith(document, "first"))).toEqual(["numPr", "jc"]);
    expect(propertyOrder(paragraphWith(document, "more"))).toEqual(["ind", "jc"]);
  });

  it("indents a table inside an item to the item's text", async () => {
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
    const cell = (text: string): Json => ({ type: "tableCell", content: [p(text)] });
    editor.setContent({ type: "doc", content: [list("bulletList", {
      type: "listItem",
      content: [p("one"), { type: "table", attrs: { grid: [120, 120] }, content: [{ type: "tableRow", content: [cell("a"), cell("b")] }] }],
    })] });
    const document = readZip(await exportDocxBytes(editor))["word/document.xml"] ?? "";
    editor.destroy();
    const tblPr = document.match(/<w:tblPr>.*?<\/w:tblPr>/)?.[0] ?? "";
    expect(tblPr).toMatch(/<w:tblInd (?=[^>]*w:w="720")(?=[^>]*w:type="dxa")[^>]*\/>/);
    const order = [...tblPr.matchAll(/<w:(tblStyle|tblW|jc|tblInd|tblBorders|tblLayout|tblCellMar|tblLook)\b/g)].map((m) => m[1]);
    const schemaOrder = ["tblStyle", "tblW", "jc", "tblInd", "tblBorders", "tblLayout", "tblCellMar", "tblLook"];
    expect(order).toEqual(schemaOrder.filter((name) => order.includes(name)));
  });

  it("fits a table in an item inside the margins: its width and indent add up to the text column", async () => {
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
    const cell = (text: string): Json => ({ type: "tableCell", content: [p(text)] });
    const table: Json = { type: "table", attrs: { grid: [120, 120] }, content: [{ type: "tableRow", content: [cell("a"), cell("b")] }] };
    editor.setContent({ type: "doc", content: [list("bulletList", item("one", list("bulletList", { type: "listItem", content: [p("two"), table] })))] });
    const document = readZip(await exportDocxBytes(editor))["word/document.xml"] ?? "";
    editor.destroy();

    const attr = (element: string, name: string) => Number(element.match(new RegExp(`${name}="(-?\\d+)"`))?.[1]);
    const pgSz = document.match(/<w:pgSz [^>]*\/>/)?.[0] ?? "";
    const pgMar = document.match(/<w:pgMar [^>]*\/>/)?.[0] ?? "";
    const textWidth = attr(pgSz, "w:w") - attr(pgMar, "w:left") - attr(pgMar, "w:right");
    const tblW = document.match(/<w:tblW [^>]*\/>/)?.[0] ?? "";
    const tblInd = document.match(/<w:tblInd [^>]*\/>/)?.[0] ?? "";
    expect(tblW).toContain('w:type="pct"');
    const tableWidth = (attr(tblW, "w:w") / 5000) * textWidth;
    expect(attr(tblInd, "w:w")).toBe(1440);
    expect(tableWidth + attr(tblInd, "w:w")).toBeLessThanOrEqual(textWidth + 2);
    expect(tableWidth + attr(tblInd, "w:w")).toBeGreaterThan(textWidth - 10);
  });

  it("indents a sourced block inside an item to the item's text", async () => {
    const editor = new ServerEditor({
      extensions: [StarterKit, SourcedBlockExtension],
      content: { type: "doc", content: [list("orderedList", { type: "listItem", content: [p("first"), {
        type: "sourcedBlock",
        attrs: { instanceId: "src_1", kind: "clause", resourceId: "r1", versionId: "v1", baseHash: "abc123", baseNormalizer: 1 },
        content: [p("quoted")],
      }] })] },
    });
    const document = readZip(await exportDocxBytes(editor))["word/document.xml"] ?? "";
    editor.destroy();
    expect(paragraphWith(document, "quoted")).toContain('<w:ind w:left="720"/>');
  });

  it.each([
    ["holds nothing else", []],
    ["is followed by a table", [{ type: "table", attrs: { grid: [120] }, content: [{ type: "tableRow", content: [{ type: "tableCell", content: [p("cell")] }] }] }]],
    ["is followed by a nested list", [list("orderedList", item("child"))]],
  ])("numbers an item's floating-image paragraph when it %s, as the editor does", async (_case, after) => {
    const floating: Json = {
      type: "paragraph",
      content: [{ type: "image", attrs: { src: "data:image/png;base64,AA==", width: 40, height: 40, wrapMode: "square" } }],
    };
    const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })] });
    editor.setContent({ type: "doc", content: [list("orderedList", { type: "listItem", content: [floating, ...after] }, item("next"))] });
    const document = readZip(await exportDocxBytes(editor))["word/document.xml"] ?? "";
    editor.destroy();
    const anchorParagraph = document.split("<w:p>").find((part) => part.includes("<w:drawing>")) ?? "";
    expect(anchorParagraph).toContain('<w:ilvl w:val="0"/>');
    expect(paragraphWith(document, "next")).toContain('<w:ilvl w:val="0"/>');
  });
});
