// @vitest-environment happy-dom
/**
 * The `importDocxFromFile` command hands its result back, so a host that
 * imports through the toolbar still gets the file's id and field values.
 * Driven through the real import.
 */
import { describe, expect, it } from "vitest";
import { ServerEditor, StarterKit } from "@scrivr/core";
import { DocxImport, exportDocx } from "../index";
import type { DocxImportExtensionOptions, DocxImportResult, ImportDocxCallOptions } from "../index";

const editorWith = (extension: typeof DocxImport, text: string) =>
  new ServerEditor({
    extensions: [StarterKit, extension],
    content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
  });

/** Answer the file picker the command opened with `bytes`. */
function pickFile(bytes: Uint8Array): void {
  const input = document.querySelector("input[type=file]");
  if (!(input instanceof HTMLInputElement)) throw new Error("no file picker opened");
  Object.defineProperty(input, "files", { value: [new File([new Uint8Array(bytes)], "returned.docx")] });
  input.dispatchEvent(new Event("change"));
}

async function exportedWithId(documentId: string): Promise<Uint8Array> {
  return (await exportDocx(editorWith(DocxImport, "Signed copy."), { documentId })).bytes;
}

describe("the importDocxFromFile command hands its result back", () => {
  it("with the file's id, after the document is applied", async () => {
    const bytes = await exportedWithId("AGR-1");
    const editor = editorWith(DocxImport, "Draft.");

    const result = new Promise<DocxImportResult>((onImported) => {
      const options: ImportDocxCallOptions = { onImported };
      editor.commands["importDocxFromFile"]?.(options);
    });
    pickFile(bytes);

    expect((await result).documentId).toBe("AGR-1");
    expect(editor.getState().doc.textContent).toBe("Signed copy.");
  });

  it("to the extension's own handler, for the toolbar button", async () => {
    const bytes = await exportedWithId("AGR-2");

    const result = new Promise<DocxImportResult>((onImported) => {
      const options: DocxImportExtensionOptions = { onImported };
      editorWith(DocxImport.configure(options), "Draft.").commands["importDocxFromFile"]?.();
    });
    pickFile(bytes);

    expect((await result).documentId).toBe("AGR-2");
  });
});
