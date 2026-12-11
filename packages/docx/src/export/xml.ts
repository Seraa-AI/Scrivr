/**
 * XML serializer for DOCX export.
 *
 * The `xml()` builder + `XmlNode`/`XmlAttrs`/`XmlChild` types live in
 * `@scrivr/core` so built-in extensions can construct nodes without a
 * runtime dependency on this package. The serializer (and its escape
 * helpers) live here because only the export pipeline emits actual XML.
 *
 * Determinism is load-bearing: golden-test diffs against produced
 * `document.xml` must be stable, so attributes are emitted in alphabetical
 * order regardless of insertion order.
 */

import type { XmlNode, XmlAttrs, XmlChild } from "@scrivr/core";

// Re-export the builder + types from core for backward compat — existing
// callers using `import { xml } from "@scrivr/docx"` still resolve.
export { xml } from "@scrivr/core";
export type { XmlAttrs, XmlChild } from "@scrivr/core";

export interface SerializeOptions {
  /** Prefix output with `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`. */
  declaration?: boolean;
}

/** Serialize an `XmlNode` tree to a compact, deterministic XML string. */
export function serializeXml(root: XmlNode, options: SerializeOptions = {}): string {
  const body = serializeNode(root);
  return options.declaration
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`
    : body;
}

function serializeNode(node: XmlNode): string {
  const attrs = serializeAttrs(node.attributes);
  const hasChildren = node.children && node.children.length > 0;

  if (!hasChildren) {
    return `<${node.name}${attrs}/>`;
  }

  const inner = node.children!.map(serializeChild).join("");
  return `<${node.name}${attrs}>${inner}</${node.name}>`;
}

function serializeChild(child: XmlChild): string {
  return typeof child === "string" ? escapeText(child) : serializeNode(child);
}

function serializeAttrs(attrs: XmlAttrs | undefined): string {
  if (!attrs) return "";
  const keys = Object.keys(attrs).sort();
  if (keys.length === 0) return "";
  return keys
    .map((k) => ` ${k}="${escapeAttr(attrs[k] ?? "")}"`)
    .join("");
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\t": "&#9;",
  "\n": "&#10;",
  "\r": "&#13;",
};

const escapeChar = (ch: string) => ESCAPES[ch] ?? ch;

/** Not allowed in XML, not even as a reference: one makes the file unreadable. */
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** A surrogate without its pair: written as UTF-8, it becomes U+FFFD. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Whether `s` reads back from a written file exactly as given: the
 * serializer drops what XML cannot hold, and UTF-8 replaces a lone surrogate.
 */
export function survivesWriting(s: string): boolean {
  // A fresh copy: `ILLEGAL` is global, so its own `.test` would carry `lastIndex` from call to call.
  return !new RegExp(ILLEGAL.source).test(s) && !LONE_SURROGATE.test(s);
}

// A reader turns a raw CR in text into LF, and a raw tab or line end in an
// attribute into a space.
function escapeText(s: string): string {
  return s.replace(ILLEGAL, "").replace(/[&<>\r]/g, escapeChar);
}

function escapeAttr(s: string): string {
  return s.replace(ILLEGAL, "").replace(/[&<>"\t\n\r]/g, escapeChar);
}
