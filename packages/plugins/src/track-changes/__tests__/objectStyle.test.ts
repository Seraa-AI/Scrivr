/**
 * How a changed object is framed is decided by what the change did; an
 * operation a synced record names that tracking does not know frames nothing.
 */
import { describe, expect, it } from "vitest";
import { objectStyle } from "../TrackChanges";

const alice = { color: "#155e75", dash: [] };

describe("the style an object's change is framed in", () => {
  it("is set for the operations that frame an object", () => {
    for (const operation of ["insert", "move", "delete", "set_attrs"]) {
      expect(objectStyle(operation, alice)).toBeDefined();
    }
  });

  it("is none for an operation tracking does not know, including prototype names", () => {
    for (const operation of ["__proto__", "toString", "constructor", "", "bogus"]) {
      expect(objectStyle(operation, alice)).toBeUndefined();
    }
  });
});
