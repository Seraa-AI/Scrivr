import type { Schema } from "prosemirror-model";

/**
 * Whether the document attribute `name` was declared `bookkeeping`: it helps
 * an editor work and is no part of what the document says, so no seal holds it
 * and no undo takes it back.
 */
export function isBookkeepingAttr(schema: Schema, name: string): boolean {
  const spec = schema.topNodeType.spec.attrs?.[name];
  return spec !== undefined && "bookkeeping" in spec && spec.bookkeeping === true;
}
