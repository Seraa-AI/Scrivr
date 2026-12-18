/**
 * Read a relationships part — `word/_rels/document.xml.rels`, a header's, or
 * the package's own `_rels/.rels` — and resolve image relationships to
 * media filenames. The `<a:blip r:embed="rId5"/>` inside a drawing
 * references a `<Relationship Id="rId5" Target="media/image1.png"/>`.
 *
 * Hyperlink rels (`Type="...hyperlink"`) are kept too, with their
 * `targetMode`, for the links that point outside the package.
 */

import { parseOoxml, childrenNamed, stripNamespace, attr } from "./xml";

const REL_TYPE_IMAGE_SUFFIX = "/relationships/image";
const REL_TYPE_HYPERLINK_SUFFIX = "/relationships/hyperlink";
const REL_TYPE_HEADER_SUFFIX = "/relationships/header";
const REL_TYPE_FOOTER_SUFFIX = "/relationships/footer";
const REL_TYPE_CUSTOM_PROPERTIES_SUFFIX = "/relationships/custom-properties";

export interface RelationshipEntry {
  id: string;
  type: "image" | "hyperlink" | "header" | "footer" | "customProperties" | "other";
  /** Path inside the package — for images, usually `media/imageN.png`. */
  target: string;
  /** `"External"` for hyperlinks; absent for internal refs. */
  targetMode?: string;
}

export interface RelationshipMap {
  /** Look up a single relationship by Id. */
  get(id: string): RelationshipEntry | undefined;
  /** All entries (for debugging / future link parsing). */
  list(): RelationshipEntry[];
}

export function readRelationshipMap(xml: string | undefined): RelationshipMap {
  if (!xml) return emptyMap();
  const root = parseOoxml(xml);
  // A writer may give the package namespace a prefix; the names are what count.
  if (!root || stripNamespace(root.name) !== "Relationships") return emptyMap();

  const entries = new Map<string, RelationshipEntry>();
  for (const rel of childrenNamed(root, "Relationship")) {
    const id = attr(rel, "Id");
    const type = attr(rel, "Type");
    const target = attr(rel, "Target");
    if (!id || !type || !target) continue;
    entries.set(id, {
      id,
      type: relationshipKind(type),
      target,
      ...(attr(rel, "TargetMode") ? { targetMode: attr(rel, "TargetMode")! } : {}),
    });
  }

  return {
    get(id) { return entries.get(id); },
    list() { return Array.from(entries.values()); },
  };
}

/** What a relationship's `Type` names, by its suffix, so a strict or transitional URI reads the same. */
export function relationshipKind(typeUri: string): RelationshipEntry["type"] {
  if (typeUri.endsWith(REL_TYPE_IMAGE_SUFFIX)) return "image";
  if (typeUri.endsWith(REL_TYPE_HYPERLINK_SUFFIX)) return "hyperlink";
  if (typeUri.endsWith(REL_TYPE_HEADER_SUFFIX)) return "header";
  if (typeUri.endsWith(REL_TYPE_FOOTER_SUFFIX)) return "footer";
  if (typeUri.endsWith(REL_TYPE_CUSTOM_PROPERTIES_SUFFIX)) return "customProperties";
  return "other";
}

function emptyMap(): RelationshipMap {
  return {
    get: () => undefined,
    list: () => [],
  };
}
