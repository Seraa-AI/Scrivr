/**
 * The document id a `.docx` carries, so a host can match a returning file to
 * its own record before importing it. `exportDocx` writes it as a custom
 * document property (`../customProperties`).
 */

import { CUSTOM_PROPERTIES_PART, decodeXstring, DOCUMENT_ID_PROPERTY, isCustomPropertiesRelationship, usableDocumentId } from "../customProperties";
import { readPackagePart, resolveOpcTarget } from "./opc";
import { DocxImportError } from "./error";
import { attr, childElements, childrenNamed, parseOoxml, stripNamespace, textContent, type OoxmlElement } from "./xml";

const ROOT_RELATIONSHIPS = "_rels/.rels";

/** The value types a custom property holds text in; a number or a date is no id. */
const TEXT_VALUE_TYPES = new Set(["lpwstr", "lpstr", "bstr"]);

/** What a package's custom properties say about its document id. */
export interface DocumentIdReading {
  /** The id, or `null` when there is none or it can't be used. */
  id: string | null;
  /** Why an id the file may hold can't be used; absent when the file has none. */
  unusable?: string;
  /** The names of the other custom properties, which an export does not write again. */
  otherProperties: string[];
  /** The custom properties part these were read from, when there is one. */
  part?: string;
}

/**
 * The document id in `bytes`, or `null` when the file has none or it can't be
 * used. Only the package's relationships and its custom properties are
 * inflated, so a host can call this before deciding to import at all. It
 * never throws over what the properties say: `importDocx` says what was wrong
 * with them.
 *
 * @throws DocxImportError when `bytes` is not a ZIP package, or a part this
 *   reads (the package's relationships, its custom properties) won't inflate.
 */
export function readDocumentId(bytes: Uint8Array): string | null {
  return readDocumentIdFrom((path) => {
    try {
      return readPackagePart(bytes, path);
    } catch {
      throw new DocxImportError("Invalid DOCX: not a ZIP package, or a part it holds is damaged", []);
    }
  }).id;
}

/** What a package's custom properties say about its document id, read part by part; see `readDocumentId`. */
export function readDocumentIdFrom(readText: (path: string) => string | undefined): DocumentIdReading {
  const located = customPropertiesPath(readText);
  if ("unusable" in located) {
    // An export drops the other properties whatever is wrong with the pointer to them.
    const part = CUSTOM_PROPERTIES_PART.path;
    return { id: null, unusable: located.unusable, otherProperties: otherPropertyNames(propertiesIn(readText(part))), part };
  }
  const { path } = located;
  if (path === null) return { id: null, otherProperties: [] };
  const xml = readText(path);
  if (xml === undefined) {
    return { id: null, unusable: `${path}, which would hold it, is not in the package`, otherProperties: [], part: path };
  }
  const root = parseOrNull(xml);
  if (!root || stripNamespace(root.name) !== "Properties") {
    return { id: null, unusable: `${path}, which would hold it, is not readable custom properties`, otherProperties: [], part: path };
  }

  const properties = childrenNamed(root, "property");
  const otherProperties = otherPropertyNames(properties);
  const named = properties.filter((el) => attr(el, "name") === DOCUMENT_ID_PROPERTY);
  const property = named[0];
  if (!property) return { id: null, otherProperties, part: path };
  // Scrivr writes the id once; picking one of several could route the file to the wrong record.
  if (named.length > 1) {
    return { id: null, unusable: `${DOCUMENT_ID_PROPERTY} appears ${named.length} times`, otherProperties, part: path };
  }

  const value = childElements(property)[0];
  // A value holding markup is no string Scrivr wrote; reading its text would give a different id.
  if (!value || !TEXT_VALUE_TYPES.has(stripNamespace(value.name)) || childElements(value).length > 0) {
    return { id: null, unusable: `${DOCUMENT_ID_PROPERTY} holds no plain text`, otherProperties, part: path };
  }
  const usable = usableDocumentId(decodeXstring(textContent(value)));
  if ("problem" in usable) return { id: null, unusable: `${DOCUMENT_ID_PROPERTY} ${usable.problem}`, otherProperties, part: path };
  return { id: usable.id, otherProperties, part: path };
}

/**
 * Where the package's relationships say its custom properties are, `null`
 * when nothing points to any and none at the default path may hold the id.
 * Followed rather than assumed at `docProps/custom.xml`, since a writer may
 * put the part anywhere; an external target is no part of this package. Read
 * from the relationship elements themselves: a map keyed by `Id` keeps only
 * the later of two that share one, and drops one with no `Target`. A damaged
 * pointer makes the id unusable, not absent, since it may have led to
 * Scrivr's id.
 */
function customPropertiesPath(readText: (path: string) => string | undefined): { path: string | null } | { unusable: string } {
  const rootRels = readText(ROOT_RELATIONSHIPS);
  // `undefined`: the package has no relationships part; `null`: it has one that won't parse.
  const root = rootRels === undefined ? undefined : parseOrNull(rootRels);
  if (root === null || (root && stripNamespace(root.name) !== "Relationships")) {
    return { unusable: `${ROOT_RELATIONSHIPS}, which would point to it, is not readable relationships` };
  }
  const rels = root
    ? childrenNamed(root, "Relationship").filter((rel) => isCustomPropertiesRelationship(attr(rel, "Type")) && attr(rel, "TargetMode") !== "External")
    : [];
  // As with an id written twice, reading one of several parts could route the file to the wrong record.
  if (rels.length > 1) return { unusable: `${ROOT_RELATIONSHIPS} points to custom properties ${rels.length} times` };
  const [rel] = rels;
  if (!rel) {
    // Unreferenced custom properties are another writer's business, unless
    // they may hold Scrivr's id: they name it, or won't parse to say.
    return mayHoldDocumentId(readText(CUSTOM_PROPERTIES_PART.path))
      ? { unusable: `${CUSTOM_PROPERTIES_PART.path} is there, but nothing in ${ROOT_RELATIONSHIPS} points to it` }
      : { path: null };
  }
  const target = attr(rel, "Target");
  if (!attr(rel, "Id") || !target) return { unusable: `the relationship to custom properties in ${ROOT_RELATIONSHIPS} has no Id or Target` };
  return { path: resolveOpcTarget("", target) };
}

function mayHoldDocumentId(xml: string | undefined): boolean {
  if (xml === undefined) return false;
  const root = parseOrNull(xml);
  return !root || childrenNamed(root, "property").some((el) => attr(el, "name") === DOCUMENT_ID_PROPERTY);
}

/** The properties in a custom properties part; none when it is missing or won't parse. */
function propertiesIn(xml: string | undefined): OoxmlElement[] {
  const root = parseOrNull(xml);
  return root ? childrenNamed(root, "property") : [];
}

function otherPropertyNames(properties: OoxmlElement[]): string[] {
  return properties.flatMap((el) => {
    const name = attr(el, "name");
    return name !== undefined && name !== DOCUMENT_ID_PROPERTY ? [name] : [];
  });
}

function parseOrNull(xml: string | undefined): OoxmlElement | null {
  if (xml === undefined) return null;
  try {
    return parseOoxml(xml);
  } catch {
    return null;
  }
}
