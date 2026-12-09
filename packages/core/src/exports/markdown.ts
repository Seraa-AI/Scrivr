/**
 * Markdown serialization that knows the document it writes from. A rule sees
 * one node; one that needs the rest of the document — a list's numbers, which
 * count across lists — reads it here.
 */
import { MarkdownSerializer, type MarkdownSerializerState } from "prosemirror-markdown";
import { Node } from "prosemirror-model";

export class DocumentMarkdownSerializer extends MarkdownSerializer {
  /**
   * `document` is the one `content` comes from, when `content` is not it: a
   * block wrapped to be written on its own. Defaults to `content`.
   */
  override serialize(content: Node, options: { tightLists?: boolean; document?: Node } = {}): string {
    const { document = content, ...rest } = options;
    const withDocument = Object.assign({ document }, rest);
    return super.serialize(content, withDocument);
  }
}

/** The document a rule is writing from, or null when the serializer was not told. */
export function markdownDocumentOf(state: MarkdownSerializerState): Node | null {
  const document: unknown = Reflect.get(state.options, "document");
  return document instanceof Node ? document : null;
}
