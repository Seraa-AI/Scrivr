/**
 * The document id a `.docx` carries, so a host can match a returning file to
 * its own record before importing it. `exportDocx` writes it as a custom
 * document property (`../customProperties`).
 */

import { unzipSync, strFromU8 } from "fflate";
import { CUSTOM_PROPERTIES_PART, DOCUMENT_ID_PROPERTY } from "../customProperties";
import { resolveOpcTarget } from "./opc";
import { DocxImportError } from "./error";
import { stripNamespace } from "./parser";
import { attr, parseOoxml, textContent, type OoxmlElement } from "./xml";

const ROOT_RELATIONSHIPS = "_rels/.rels";

/** The value types a custom property holds text in; a number or a date is no id. */
const TEXT_VALUE_TYPES = new Set(["lpwstr", "lpstr", "bstr"]);

/**
 * The document id in `bytes`, or `null` when the file has none — a file made
 * outside Scrivr — or its properties can't be read. Only the package's
 * relationships and its custom properties are inflated, so a host can call
 * this before deciding to import at all.
 *
 * @throws DocxImportError when `bytes` is not a ZIP package.
 */
export function readDocumentId(bytes: Uint8Array): string | null {
  return documentIdInPackage((path) => readPart(bytes, path));
}

/** The document id in a package read part by part; see `readDocumentId`. */
export function documentIdInPackage(readText: (path: string) => string | undefined): string | null {
  const path = customPropertiesPath(readText(ROOT_RELATIONSHIPS));
  return path === null ? null : documentIdInCustomProperties(readText(path));
}

/** One part's text, inflating nothing else. */
function readPart(bytes: Uint8Array, path: string): string | undefined {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, { filter: (file) => file.name === path });
  } catch {
    throw new DocxImportError("Invalid DOCX: not a ZIP package", []);
  }
  const data = entries[path];
  return data ? strFromU8(data) : undefined;
}

/** Where the package's relationships say its custom properties are. */
function customPropertiesPath(rootRels: string | undefined): string | null {
  const root = parseOrNull(rootRels);
  if (!root || stripNamespace(root.name) !== "Relationships") return null;
  const rel = elements(root).find(
    (el) =>
      stripNamespace(el.name) === "Relationship" &&
      attr(el, "Type") === CUSTOM_PROPERTIES_PART.relationshipType &&
      attr(el, "TargetMode") !== "External",
  );
  const target = rel ? attr(rel, "Target") : undefined;
  return target ? resolveOpcTarget("", target) : null;
}

/** The id in a custom properties part, held as text; a blank one is no id, since it routes the file nowhere. */
function documentIdInCustomProperties(customXml: string | undefined): string | null {
  const root = parseOrNull(customXml);
  if (!root || stripNamespace(root.name) !== "Properties") return null;
  const property = elements(root).find(
    (el) => stripNamespace(el.name) === "property" && attr(el, "name") === DOCUMENT_ID_PROPERTY,
  );
  const value = property ? elements(property)[0] : undefined;
  if (!value || !TEXT_VALUE_TYPES.has(stripNamespace(value.name))) return null;
  const id = textContent(value);
  return id.trim() === "" ? null : id;
}

/** A part that isn't readable XML holds no id; it never fails the caller. */
function parseOrNull(xml: string | undefined): OoxmlElement | null {
  if (xml === undefined) return null;
  try {
    return parseOoxml(xml);
  } catch {
    return null;
  }
}

/** Child elements, whatever prefix a writer gave them. */
const elements = (el: OoxmlElement): OoxmlElement[] =>
  el.children.filter((child): child is OoxmlElement => typeof child !== "string");
