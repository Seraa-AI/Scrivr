/**
 * The document id a `.docx` carries, so a host can match a returning file to
 * its own record before importing it. `exportDocx` writes it as a custom
 * document property (`../customProperties`).
 */

import { CUSTOM_PROPERTIES_PART, decodeXstring, DOCUMENT_ID_PROPERTY, usableDocumentId } from "../customProperties";
import { readPackagePart, relatedParts } from "./opc";
import { DocxImportError } from "./error";
import { attr, childElements, childrenNamed, parseOoxmlOrNull, stripNamespace, textContent } from "./xml";

const ROOT_RELATIONSHIPS = "_rels/.rels";

/** The value types a custom property holds text in; a number or a date is no id. */
const TEXT_VALUE_TYPES = new Set(["lpwstr", "lpstr", "bstr"]);

/** What a package's custom properties say about its document id. */
export interface DocumentIdReading {
  /** The id, or `null` when there is none or it can't be used. */
  id: string | null;
  /**
   * Why the id can't be read: the relationships that point to it, or the
   * properties that hold it, aren't readable; the package points to custom
   * properties more than once, or names the id more than once; or it holds a
   * number, markup instead of plain text, nothing, or a character a .docx
   * cannot store.
   * Absent when the file has no id at all, as a file made outside Scrivr has none.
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
 * to import at all. It never throws over what the properties say:
 * `importDocx` says what was wrong with them.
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
  const damaged = unreadableRootRelationships(readText(ROOT_RELATIONSHIPS));
  if (damaged !== undefined) return { id: null, unusable: damaged, otherProperties: [] };
  // Followed rather than assumed at `docProps/custom.xml`: a writer may put the part anywhere.
  const paths = relatedParts(readText, "", CUSTOM_PROPERTIES_PART.relationshipType);
  // As with an id written twice, reading one of several parts could route the file to the wrong record.
  if (paths.length > 1) return { id: null, unusable: `${ROOT_RELATIONSHIPS} points to custom properties ${paths.length} times`, otherProperties: [] };
  const [path] = paths;
  if (path === undefined) return { id: null, otherProperties: [] };
  const root = parseOoxmlOrNull(readText(path));
  if (!root || stripNamespace(root.name) !== "Properties") {
    return { id: null, unusable: `${path}, which would hold it, is not readable custom properties`, otherProperties: [], part: path };
  }

  const properties = childrenNamed(root, "property");
  const otherProperties = properties.flatMap((el) => {
    const name = attr(el, "name");
    return name !== undefined && name !== DOCUMENT_ID_PROPERTY ? [name] : [];
  });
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
 * Why the package's own relationships can't be followed, when they are there
 * but don't parse as relationships (empty, not XML, another root): they may
 * have pointed to Scrivr's id, so it is unusable, not absent. `relatedParts`
 * reads such a part as pointing nowhere; only a missing part means no id.
 */
function unreadableRootRelationships(rootRels: string | undefined): string | undefined {
  if (rootRels === undefined) return undefined;
  const root = parseOoxmlOrNull(rootRels);
  if (root && stripNamespace(root.name) === "Relationships") return undefined;
  return `${ROOT_RELATIONSHIPS}, which would point to it, is not readable relationships`;
}
