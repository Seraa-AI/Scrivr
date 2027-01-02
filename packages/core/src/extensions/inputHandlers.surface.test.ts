import { expect, it, vi } from "vitest";
// Through the package barrel on purpose: `tsc` fails here once either type stops being exported.
import { Extension } from "../index";
import type { EditorNavigator, InputHandler } from "../index";
import { createTestEditor } from "../test-utils";
import { StarterKit } from "./StarterKit";

it("an extension's input handler gets the keys no keymap command takes", () => {
  const seen = vi.fn<(nav: EditorNavigator) => void>();
  const handler: InputHandler = (nav) => {
    seen(nav);
    return true;
  };
  const container = document.createElement("div");
  const Keys = Extension.create({ name: "keys", addInputHandlers: () => ({ F8: handler, Enter: handler }) });
  const editor = createTestEditor({ extensions: [StarterKit, Keys] });
  editor.mount(container);
  const press = (key: string) => container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

  press("F8");
  expect(seen).toHaveBeenCalledTimes(1);
  press("Enter");
  expect(seen).toHaveBeenCalledTimes(1);
  editor.destroy();
});
