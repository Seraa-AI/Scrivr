// @vitest-environment happy-dom
/**
 * The `exportDocx` command hands its result back, so a toolbar export makes a
 * file whose id the host knows. Driven through the real export: the assertion
 * is on the file the browser downloads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerEditor, StarterKit } from "@scrivr/core";
import { DocxExport, readDocumentId } from "../index";
import type { DocxExportExtensionOptions, DocxExportResult, ExportDocxCallOptions } from "../index";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const editorWith = (extension: typeof DocxExport) =>
  new ServerEditor({
    extensions: [StarterKit, extension],
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Agreement." }] }] },
  });

describe("the exportDocx command hands its result back", () => {
  let downloads: Blob[];
  beforeEach(() => {
    downloads = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      if (blob instanceof Blob) downloads.push(blob);
      return "blob:scrivr-test";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  /** The bytes of the one file the command downloaded. */
  async function downloaded(): Promise<Uint8Array> {
    expect(downloads).toHaveLength(1);
    return new Uint8Array(await downloads[0]!.arrayBuffer());
  }

  it("with the id it made, which the downloaded file carries", async () => {
    const result = await new Promise<DocxExportResult>((onExported) => {
      editorWith(DocxExport).commands["exportDocx"]?.({ onExported });
    });

    expect(result.documentId).toMatch(UUID);
    expect(readDocumentId(await downloaded())).toBe(result.documentId);
  });

  it("with the host's id, which the downloaded file carries", async () => {
    const result = await new Promise<DocxExportResult>((onExported) => {
      editorWith(DocxExport).commands["exportDocx"]?.({ documentId: "AGR-1", onExported });
    });

    expect(result.documentId).toBe("AGR-1");
    expect(readDocumentId(await downloaded())).toBe("AGR-1");
  });

  it("reports a handler that throws as the handler's failure, not the export's", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let handled!: () => void;
    const thrown = new Promise<void>((resolve) => (handled = resolve));

    editorWith(DocxExport).commands["exportDocx"]?.({
      onExported: () => {
        handled();
        throw new Error("host bug");
      },
    });
    await thrown;
    await Promise.resolve();

    expect(await downloaded()).toBeInstanceOf(Uint8Array);
    expect(errors).toHaveBeenCalledWith("[DocxExport] onExported threw:", expect.any(Error));
    expect(errors).not.toHaveBeenCalledWith("[DocxExport] export failed:", expect.anything());
  });

  it("to the extension's own handler, for the toolbar button", async () => {
    const result = await new Promise<DocxExportResult>((onExported) => {
      editorWith(DocxExport.configure({ onExported })).commands["exportDocx"]?.();
    });

    expect(readDocumentId(await downloaded())).toBe(result.documentId);
  });
});

describe("the toolbar button exports under the host's id", () => {
  let downloads: Blob[];
  beforeEach(() => {
    downloads = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      if (blob instanceof Blob) downloads.push(blob);
      return "blob:scrivr-test";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  /**
   * Click the export button an editor with `extension` shows, as a toolbar
   * does: `runCommand` with the item's command and its own args.
   */
  function clickExport(extension: typeof DocxExport): void {
    const item = extension.resolve().toolbarItems.find((i) => i.command === "exportDocx");
    if (!item) throw new Error("DocxExport shows no export button");
    expect(editorWith(extension).runCommand(item.command, item.args)).toBe(true);
  }

  it("carries the id the host gives the extension", async () => {
    const result = await new Promise<DocxExportResult>((onExported) => {
      const options: DocxExportExtensionOptions = { documentId: () => "AGR-1", onExported };
      clickExport(DocxExport.configure(options));
    });

    expect(result.documentId).toBe("AGR-1");
    expect(readDocumentId(new Uint8Array(await downloads[0]!.arrayBuffer()))).toBe("AGR-1");
  });

  it("asks for the id at each export, so it follows the document the editor holds", async () => {
    let current = "AGR-1";
    const ids: (string | null)[] = [];
    const editor = editorWith(DocxExport.configure({ documentId: () => current }));

    for (const next of ["AGR-1", "AGR-2"]) {
      current = next;
      ids.push((await new Promise<DocxExportResult>((onExported) => editor.commands["exportDocx"]?.({ onExported }))).documentId);
    }

    expect(ids).toEqual(["AGR-1", "AGR-2"]);
  });

  it("makes one when the host has none yet", async () => {
    const result = await new Promise<DocxExportResult>((onExported) => {
      clickExport(DocxExport.configure({ documentId: () => undefined, onExported }));
    });

    expect(result.documentId).toMatch(UUID);
  });

  it("refuses a call's null id rather than swap in the extension's", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const onExported = vi.fn();
    const failed = new Promise<void>((resolve) => errors.mockImplementation(() => resolve()));
    // A host's untyped record that lost its id.
    const options: ExportDocxCallOptions = JSON.parse('{ "documentId": null }');

    editorWith(DocxExport.configure({ documentId: () => "AGR-1", onExported })).commands["exportDocx"]?.(options);
    await failed;

    expect(errors).toHaveBeenCalledWith("[DocxExport] export failed:", expect.any(Error));
    expect(onExported).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
  });

  it("reports a host's id function that throws as a failed export, not a throw from the click", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = new Promise<void>((resolve) => errors.mockImplementation(() => resolve()));
    const extension = DocxExport.configure({
      documentId: () => {
        throw new Error("no record loaded");
      },
    });

    expect(() => clickExport(extension)).not.toThrow();
    await failed;

    expect(errors).toHaveBeenCalledWith("[DocxExport] export failed:", expect.any(Error));
    expect(downloads).toHaveLength(0);
  });

  it("gives way to a call's own id", async () => {
    const result = await new Promise<DocxExportResult>((onExported) => {
      editorWith(DocxExport.configure({ documentId: () => "AGR-1" })).commands["exportDocx"]?.({ documentId: "AGR-9", onExported });
    });

    expect(result.documentId).toBe("AGR-9");
  });
});
