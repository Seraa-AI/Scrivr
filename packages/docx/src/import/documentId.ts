/**
 * The document id a `.docx` carries, so a host can match a returning file to
 * its own record before importing it. Written by `exportDocx` as a custom
 * document property: desktop Word and LibreOffice keep one through editing
 * and saving.
 */

import { unzipSync, strFromU8 } from "fflate";
import { resolveOpcTarget } from "./opc";
import { DocxImportError } from "./error";
import { attr, findChildren, parseOoxml, textContent, type OoxmlElement } from "./xml";

/** The custom property's name, as Word lists it under File > Properties. */
export const DOCUMENT_ID_PROPERTY = "ScrivrDocumentId";

/** Where an export writes the custom properties, and how the package points to them. */
export const CUSTOM_PROPERTIES_PART = {
  path: "docProps/custom.xml",
  contentType: "application/vnd.openxmlformats-officedocument.custom-properties+xml",
  relationshipType: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties",
} as const;

const ROOT_RELATIONSHIPS = "_rels/.rels";

/**
 * The document id in `bytes`, or `null` when the file has none — a file made
 * outside Scrivr — or its properties can't be read. Only the package's
 * relationships and its custom properties are inflated, so a host can call
 * this before deciding to import at all.
 *
 * @throws DocxImportError when `bytes` is not a ZIP package.
 */
export function readDocumentId(bytes: Uint8Array): string | null {
  return documentIdOf((path) => readPart(bytes, path));
}

/** The document id in a package read part by part; see `readDocumentId`. */
export function documentIdOf(readText: (path: string) => string | undefined): string | null {
  const path = customPropertiesPath(readText(ROOT_RELATIONSHIPS));
  return path === null ? null : documentIdIn(readText(path));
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
  if (!root || localName(root) !== "Relationships") return null;
  const rel = findChildren(root, "Relationship").find(
    (el) => attr(el, "Type") === CUSTOM_PROPERTIES_PART.relationshipType && attr(el, "TargetMode") !== "External",
  );
  const target = rel ? attr(rel, "Target") : undefined;
  return target ? resolveOpcTarget("", target) : null;
}

/**
 * The id in a custom properties part. Any value type Word stores text in is
 * read; a blank one is no id, since it routes the file nowhere.
 */
function documentIdIn(customXml: string | undefined): string | null {
  const root = parseOrNull(customXml);
  if (!root || localName(root) !== "Properties") return null;
  const property = elements(root).find(
    (el) => localName(el) === "property" && attr(el, "name") === DOCUMENT_ID_PROPERTY,
  );
  const value = property ? elements(property)[0] : undefined;
  const id = value ? textContent(value) : "";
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

const localName = (el: OoxmlElement): string => el.name.slice(el.name.indexOf(":") + 1);
