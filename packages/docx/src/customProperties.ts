/**
 * Where a `.docx` keeps its document id: a custom document property, which
 * desktop Word keeps through editing and saving. Shared by the export that
 * writes it, the import that reads it, and a host's own `onFinalize`
 * packager, which writes it with `customPropertiesPart`.
 */

import { serializeXml, survivesWriting, xml } from "./export/xml";

/** The custom property's name, as Word lists it under File > Properties. */
export const DOCUMENT_ID_PROPERTY = "ScrivrDocumentId";

/**
 * `id` as a document id, or why it can't be one: it must be a non-blank
 * string a file carries and gives back as given. The one rule for an id an
 * export is handed and one an import reads. Checked as a value, not only as a
 * type: a record read from JSON or a database can hand over a number or null.
 */
export function usableDocumentId(id: unknown): { id: string } | { problem: string } {
  if (typeof id !== "string") return { problem: "is not a string" };
  // A blank id routes the file nowhere.
  if (id.trim() === "") return { problem: "is blank" };
  // XML can't hold it, or it's a lone surrogate (an `_xD800_` escape can name one): it wouldn't read back as given.
  if (!survivesWriting(id)) return { problem: "holds a character a .docx cannot store" };
  return { id };
}

// The diagnostic codes the document id is reported under, so an app matches
// on these rather than on copied strings.
/** `importDocx`: the file has an id, but it can't be read, so the file may be the host's, damaged. */
export const DOCUMENT_ID_UNREADABLE = "document-id-unreadable";
/** `importDocx`: the file holds custom properties besides the id, which the next export won't write. */
export const CUSTOM_PROPERTIES_NOT_KEPT = "custom-properties-not-kept";
/** `exportDocx`: an `onFinalize` packager made a file that doesn't carry the id. */
export const DOCUMENT_ID_NOT_WRITTEN = "document-id-not-written";

/** The custom properties part, its content type, and the relationship the package points to it with. */
export const CUSTOM_PROPERTIES_PART = {
  path: "docProps/custom.xml",
  contentType: "application/vnd.openxmlformats-officedocument.custom-properties+xml",
  relationshipType: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties",
} as const;

const STRICT_CUSTOM_PROPERTIES_RELATIONSHIP = "http://purl.oclc.org/ooxml/officeDocument/relationships/customProperties";

/**
 * Whether a relationship `Type` points to custom properties. Strict OOXML,
 * which Word saves as "Strict Open XML Document", names it otherwise.
 */
export function isCustomPropertiesRelationship(type: string | undefined): boolean {
  return type === CUSTOM_PROPERTIES_PART.relationshipType || type === STRICT_CUSTOM_PROPERTIES_RELATIONSHIP;
}

const CUSTOM_PROPERTIES_NS = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties";
const VT_NS = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes";
/** The format id every user-defined custom property carries, as Word writes it. */
const USER_DEFINED_PROPERTIES = "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}";

/** The custom properties part holding a document id, and how a package points to it. */
export interface CustomPropertiesPart {
  /** Where the part goes in the package. */
  path: string;
  /** The part's XML, with the id written as Word reads it. */
  data: string;
  /** The relationship `_rels/.rels` needs, with an `Id` of the packager's choosing. */
  relationship: { type: string; target: string };
  /** The `<Override>` `[Content_Types].xml` needs. Without it Word repairs the file by dropping the part. */
  override: { partName: string; contentType: string };
}

/**
 * The custom properties part an export writes, for a host's own `onFinalize`
 * packager to write `ctx.documentId` where `readDocumentId` finds it, without
 * restating the namespaces, the format id or Word's escaping.
 */
export function customPropertiesPart(documentId: string): CustomPropertiesPart {
  const properties = xml("Properties", { xmlns: CUSTOM_PROPERTIES_NS, "xmlns:vt": VT_NS }, [
    // `pid` 2 is the first a user may define.
    xml("property", { fmtid: USER_DEFINED_PROPERTIES, pid: "2", name: DOCUMENT_ID_PROPERTY }, [
      xml("vt:lpwstr", undefined, [encodeXstring(documentId)]),
    ]),
  ]);
  return {
    path: CUSTOM_PROPERTIES_PART.path,
    data: serializeXml(properties, { declaration: true }),
    relationship: { type: CUSTOM_PROPERTIES_PART.relationshipType, target: CUSTOM_PROPERTIES_PART.path },
    override: { partName: `/${CUSTOM_PROPERTIES_PART.path}`, contentType: CUSTOM_PROPERTIES_PART.contentType },
  };
}

/** OOXML's escape for one character in an `ST_Xstring`: `_x000D_` is a CR. */
const XSTRING_ESCAPE = /_x([0-9A-Fa-f]{4})_/g;

/**
 * `s` as a property's text, which Word reads as an `ST_Xstring`. Word decodes
 * every `_xHHHH_` it finds, so the underscore of one already in `s` is written
 * as `_x005F_`, and it keeps a CR only escaped (measured: a raw one came back
 * `_x000d_`).
 */
function encodeXstring(s: string): string {
  return s.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_").replace(/\r/g, "_x000D_");
}

/** A property's text as Word means it: each `_xHHHH_`, in either case, is the character it names. */
export function decodeXstring(s: string): string {
  return s.replace(XSTRING_ESCAPE, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
