/**
 * The document id a `.docx` carries, so a host can match a returning file to
 * its own record before importing it. `exportDocx` writes it as a custom
 * document property (`../customProperties`).
 */

import { decodeXstring, DOCUMENT_ID_PROPERTY } from "../customProperties";
import { readPackagePart, resolveOpcTarget } from "./opc";
import { DocxImportError } from "./error";
import { readRelationshipMap } from "./relationships";
import { attr, childElements, parseOoxml, stripNamespace, textContent, type OoxmlElement } from "./xml";

const ROOT_RELATIONSHIPS = "_rels/.rels";

/** The value types a custom property holds text in; a number or a date is no id. */
const TEXT_VALUE_TYPES = new Set(["lpwstr", "lpstr", "bstr"]);

/** What a package's custom properties say about its document id. */
export interface DocumentIdReading {
  /** The id, or `null` when there is none or it can't be used. */
  id: string | null;
  /**
   * Why an id that is there can't be used — the properties aren't readable,
   * or the id holds a number or nothing. Absent when the file has no id at
   * all, as a file made outside Scrivr has none.
   */
  unusable?: string;
  /** The names of the other custom properties, which an export does not write again. */
  otherProperties: string[];
  /** The custom properties part the package points to, when it points to one. */
  part?: string;
}

/**
 * The document id in `bytes`, or `null` when the file has none — a file made
 * outside Scrivr — or it can't be used. Only the package's relationships and
 * its custom properties are inflated, so a host can call this before deciding
 * to import at all. It never throws over the properties: `importDocx` says
 * what was wrong with them.
 *
 * @throws DocxImportError when `bytes` is not a ZIP package, or a part this
 *   reads is damaged inside it.
 */
export function readDocumentId(bytes: Uint8Array): string | null {
  return readDocumentIdFrom((path) => {
    try {
      return readPackagePart(bytes, path);
    } catch {
      throw new DocxImportError("Invalid DOCX: not a ZIP package", []);
    }
  }).id;
}

/** The document id in a package read part by part; see `readDocumentId`. */
export function readDocumentIdFrom(readText: (path: string) => string | undefined): DocumentIdReading {
  const path = customPropertiesPath(readText(ROOT_RELATIONSHIPS));
  if (path === null) return { id: null, otherProperties: [] };
  const root = parseOrNull(readText(path));
  if (!root || stripNamespace(root.name) !== "Properties") {
    return { id: null, unusable: `${path} is not readable custom properties`, otherProperties: [], part: path };
  }

  const properties = childElements(root).filter((el) => stripNamespace(el.name) === "property");
  const otherProperties = properties.flatMap((el) => {
    const name = attr(el, "name");
    return name !== undefined && name !== DOCUMENT_ID_PROPERTY ? [name] : [];
  });
  const property = properties.find((el) => attr(el, "name") === DOCUMENT_ID_PROPERTY);
  if (!property) return { id: null, otherProperties, part: path };

  const value = childElements(property)[0];
  if (!value || !TEXT_VALUE_TYPES.has(stripNamespace(value.name))) {
    return { id: null, unusable: `${DOCUMENT_ID_PROPERTY} holds no text`, otherProperties, part: path };
  }
  const id = decodeXstring(textContent(value));
  // A blank id routes the file nowhere.
  if (id.trim() === "") return { id: null, unusable: `${DOCUMENT_ID_PROPERTY} is blank`, otherProperties, part: path };
  return { id, otherProperties, part: path };
}

/**
 * Where the package's relationships say its custom properties are. Followed
 * rather than assumed at `docProps/custom.xml`, since a writer may put the
 * part anywhere; an external target is no part of this package.
 */
function customPropertiesPath(rootRels: string | undefined): string | null {
  let rels;
  try {
    rels = readRelationshipMap(rootRels);
  } catch {
    return null;
  }
  const rel = rels.list().find((entry) => entry.type === "customProperties" && entry.targetMode !== "External");
  return rel ? resolveOpcTarget("", rel.target) : null;
}

function parseOrNull(xml: string | undefined): OoxmlElement | null {
  if (xml === undefined) return null;
  try {
    return parseOoxml(xml);
  } catch {
    return null;
  }
}
