// @vitest-environment happy-dom
/**
 * What the PDF lane does with a real editor.
 *
 * These drive `exportToPdf` through an actual `Editor` rather than a stand-in,
 * because the thing worth asserting — that the file reproduces the document on
 * screen — is only true if both sides really ran.
 */

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createCanvas } from "@napi-rs/canvas";
import {
  DefaultFontProvider,
  Editor,
  StarterKit,
  TextMeasurer,
  type FontResource,
  type TextMeasureContext,
} from "@scrivr/core";
import { exportToPdf } from "../index";
import { preparePdfLayout } from "../prepareLayout";
import { recordDrawOps } from "./opLog";

// happy-dom ships no 2D context; wire Skia in, as the core setup does.
const contexts = new WeakMap<HTMLCanvasElement, unknown>();
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string) {
  if (id !== "2d") return null;
  let ctx = contexts.get(this);
  if (!ctx) {
    ctx = createCanvas(this.width || 300, this.height || 150).getContext("2d");
    contexts.set(this, ctx);
  }
  return ctx;
  // Asserted because `getContext` is overloaded per context id, and a single
  // implementation cannot satisfy every overload's return type.
} as typeof HTMLCanvasElement.prototype.getContext;

const require_ = createRequire(import.meta.url);
const interBytes = (): ArrayBuffer => {
  const b = readFileSync(require_.resolve("@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf"));
  return new Uint8Array(b).buffer;
};

const face = (overrides: Partial<FontResource> = {}): FontResource => ({
  id: "inter-400",
  family: "Inter",
  weight: 400,
  style: "normal",
  embedding: { allowed: true, source: "caller" },
  bytes: async () => interBytes(),
  ...overrides,
});

/**
 * The napi context is a structural superset of the two members the measurer
 * reads. Adapting through a typed parameter keeps the compiler checking that,
 * where an assertion would stop checking anything.
 */
function measureContext(ctx: {
  font: string;
  measureText: (text: string) => TextMetrics;
}): TextMeasureContext {
  return ctx;
}

/** A measurer that can install a face, which happy-dom's FontFace cannot. */
function installingMeasurer(): TextMeasurer {
  return new TextMeasurer({
    lineHeightMultiplier: 1.2,
    context: measureContext(createCanvas(800, 600).getContext("2d")),
    install: async () => "InstalledFace",
  });
}

const CONTENT = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Retainer and fees payable under this agreement." }],
    },
  ],
};

function editorWith(resource: FontResource) {
  return new Editor({
    extensions: [StarterKit],
    fonts: new DefaultFontProvider({ default: resource }),
    textMeasurer: installingMeasurer(),
    content: CONTENT,
  });
}

/** Let the background font preparation and its relayout finish. */
async function settled(editor: Editor) {
  editor.ensureFullLayout();
  for (let i = 0; i < 60; i++) await Promise.resolve();
  editor.ensureFullLayout();
}

describe("the layout a PDF is painted from", () => {
  it("is the one on screen, when the export resolves to the same faces", async () => {
    // Two engines reading one font file disagree on advance widths by enough
    // to move a line break, so recomputing the geometry produces a different
    // document from the one the user is looking at.
    const editor = editorWith(face());
    await settled(editor);

    const prepared = await preparePdfLayout(editor);
    expect(prepared.layout).toBe(editor.layout);
  }, 30_000);

  it("is laid out again when the export cannot use what the screen resolved", async () => {
    // A licence that forbids embedding is resolved past under the export's
    // constraints, so the geometry on screen belongs to a face the file cannot
    // carry and has to be recomputed from one it can.
    const editor = editorWith(face());
    await settled(editor);

    const licensed = face({
      id: "licensed",
      family: "Licensed",
      embedding: { allowed: false, source: "caller" },
    });
    const editorB = new Editor({
      extensions: [StarterKit],
      fonts: new DefaultFontProvider({ default: licensed, resources: [face()] }),
      textMeasurer: installingMeasurer(),
      content: CONTENT,
    });
    await settled(editorB);

    const prepared = await preparePdfLayout(editorB);
    expect(prepared.layout).not.toBe(editorB.layout);
  }, 30_000);

  it("is laid out again for a document whose every run names its face, while that face installs", async () => {
    // Every paragraph has a base face of its own that no run paints. Laying
    // the document out again must not ask for it.
    const editor = new Editor({
      extensions: [StarterKit],
      fonts: new DefaultFontProvider({ default: face() }),
      textMeasurer: new TextMeasurer({
        context: measureContext(createCanvas(800, 600).getContext("2d")),
        install: () => new Promise<string>(() => {}),
      }),
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Retainer", marks: [{ type: "fontFamily", attrs: { family: "Inter" } }] }] }],
      },
    });
    await settled(editor);

    const prepared = await preparePdfLayout(editor);
    expect(prepared.layout).not.toBe(editor.layout);
    expect(prepared.layout.pages[0]?.blocks[0]?.lines[0]?.spans[0]).toMatchObject({ kind: "text", text: "Retainer" });
  }, 30_000);

  it("reports the faces it could not honour, and exports anyway", async () => {
    const editor = editorWith(face({ id: "app", family: "App Sans" }));
    await settled(editor);

    const onFontShortfall = vi.fn();
    const pdf = await exportToPdf(editor, { onFontShortfall });

    expect(pdf.length).toBeGreaterThan(0);
    expect(onFontShortfall).toHaveBeenCalledWith([
      expect.objectContaining({ resolved: expect.objectContaining({ family: "App Sans" }) }),
    ]);
  }, 30_000);
});

/** Inter with its hhea line gap set, which the real file leaves at 0. */
function interWithLineGap(lineGap: number): ArrayBuffer {
  const bytes = interBytes();
  const view = new DataView(bytes);
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 12 + 16 * i;
    if (view.getUint32(record) === 0x68686561) view.setInt16(view.getUint32(record + 8) + 8, lineGap);
  }
  return bytes;
}

describe("a line laid out again for the PDF", () => {
  it("counts the embedded face's line gap in its single line, as the screen does", async () => {
    // The screen is still waiting on the face, so the export lays the
    // document out again from the face it embeds.
    const laidAgain = async (lineGap: number) => {
      const editor = new Editor({
        extensions: [StarterKit],
        fonts: new DefaultFontProvider({ default: face({ id: `inter-gap-${lineGap}`, bytes: async () => interWithLineGap(lineGap) }) }),
        textMeasurer: new TextMeasurer({
          context: measureContext(createCanvas(800, 600).getContext("2d")),
          install: () => new Promise<string>(() => {}),
        }),
        content: {
          type: "doc",
          content: [{
            type: "paragraph",
            attrs: { lineSpacing: { rule: "auto", value: 1.5 } },
            content: [{ type: "text", text: "Retainer", marks: [{ type: "fontFamily", attrs: { family: "Inter" } }] }],
          }],
        },
      });
      await settled(editor);
      const prepared = await preparePdfLayout(editor);
      expect(prepared.layout).not.toBe(editor.layout);
      const line = prepared.layout.pages[0]?.blocks[0]?.lines[0];
      const size = Number.parseFloat(/(\d+(?:\.\d+)?)px/.exec(line?.spans[0]?.kind === "text" ? line.spans[0].font : "")?.[1] ?? "NaN");
      return { lineHeight: line?.lineHeight ?? Number.NaN, size };
    };
    const without = await laidAgain(0);
    const withGap = await laidAgain(410);
    expect(withGap.lineHeight - without.lineHeight).toBeCloseTo(1.5 * (410 / 2048) * without.size, 6);
  }, 30_000);
});

describe("a weight the inventory does not hold", () => {
  const bold = { type: "text", marks: [{ type: "bold" }], text: "Retainer" };

  it("is drawn by thickening the face, in the file as on the page", async () => {
    // The inventory has one upright regular. The document asks for bold, and
    // nobody owns it — so both lanes thicken what they have rather than one of
    // them quietly setting the heading in body text.
    const editor = new Editor({
      extensions: [StarterKit],
      fonts: new DefaultFontProvider({ default: face() }),
      textMeasurer: installingMeasurer(),
      content: { type: "doc", content: [{ type: "paragraph", content: [bold] }] },
    });
    await settled(editor);

    const ops = await recordDrawOps(() => exportToPdf(editor));
    const state = ops.filter((op) => op.op === "state").map((op) => String(op["value"]));

    // Tr 2 is fill-and-outline; the width is the stroke that stands in for the
    // weight, and Tr 0 puts the page back to filling.
    expect(state.some((value) => value.endsWith("2 Tr"))).toBe(true);
    // The operand matters: `endsWith("w")` would also accept `Tw`, which is
    // word spacing and has nothing to do with a stroke.
    expect(state.some((value) => /^[\d.]+ w$/.test(value))).toBe(true);
    expect(state.some((value) => value.endsWith("0 Tr"))).toBe(true);
  }, 30_000);

  it("leans the run when nothing owns the slant", async () => {
    // The PDF's half of the italic stand-in: a skewed text matrix, which is
    // the same shear the canvas applies and leaves advances alone.
    const editor = new Editor({
      extensions: [StarterKit],
      fonts: new DefaultFontProvider({ default: face() }),
      textMeasurer: installingMeasurer(),
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", marks: [{ type: "italic" }], text: "Retainer" }],
          },
        ],
      },
    });
    await settled(editor);

    const ops = await recordDrawOps(() => exportToPdf(editor));
    const leaned = ops.filter((op) => op.op === "text" && op["ySkew"] !== undefined);

    expect(leaned.length).toBeGreaterThan(0);
    expect(JSON.stringify(leaned[0]?.["ySkew"])).toContain("0.2");
  }, 30_000);

  it("is left alone when the inventory holds the weight", async () => {
    const editor = new Editor({
      extensions: [StarterKit],
      fonts: new DefaultFontProvider({
        default: face(),
        resources: [face({ id: "inter-700", weight: 700 })],
      }),
      textMeasurer: installingMeasurer(),
      content: { type: "doc", content: [{ type: "paragraph", content: [bold] }] },
    });
    await settled(editor);

    const ops = await recordDrawOps(() => exportToPdf(editor));
    const state = ops.filter((op) => op.op === "state").map((op) => String(op["value"]));

    expect(state.some((value) => value.endsWith("Tr"))).toBe(false);
  }, 30_000);
});

/**
 * A PDF is a snapshot. Preparing the faces is asynchronous, and a user can go
 * on typing while it runs, so the export has to keep painting the document it
 * measured rather than picking up whatever the editor holds when the await
 * returns.
 */
describe("the document a PDF is painted from", () => {
  it("is the one measured, not one edited while the fonts loaded", async () => {
    // A licence that forbids embedding forces the typeset-again path, which is
    // the one that reads the document back after preparing.
    const licensed = face({
      id: "licensed",
      family: "Licensed",
      embedding: { allowed: false, source: "caller" },
    });
    const provider = new DefaultFontProvider({ default: licensed, resources: [face()] });

    // The editor prepares fonts during its own layout too, so the edit is armed
    // only for the call the export makes.
    let editor: Editor | undefined;
    let armed = false;
    const prepare = provider.prepare.bind(provider);
    provider.prepare = async (requests, constraints) => {
      await prepare(requests, constraints);
      if (!armed) return;
      armed = false;
      // The edit lands inside the await, naming a face nobody prepared.
      const state = editor!.getState();
      const family = state.schema.marks["fontFamily"]!.create({ family: "Arial" });
      editor!.applyTransaction(
        state.tr.insert(state.doc.content.size - 1, state.schema.text("late", [family])),
      );
    };

    editor = new Editor({
      extensions: [StarterKit],
      fonts: provider,
      textMeasurer: installingMeasurer(),
      content: CONTENT,
    });
    await settled(editor);

    const measured = editor.getState().doc;
    expect(measured.textContent).not.toContain("late");

    armed = true;
    const prepared = await preparePdfLayout(editor);
    // The edit really did land, so the export had something to pick up.
    expect(editor.getState().doc.textContent).toContain("late");

    expect(prepared.layout.pages.length).toBeGreaterThan(0);
    const painted = prepared.layout.pages
      .flatMap((page) => page.blocks)
      .flatMap((block) => block.lines)
      .flatMap((line) => line.spans)
      .map((span) => ("text" in span ? span.text : ""))
      .join("");
    expect(painted).not.toContain("late");
  }, 30_000);
});
