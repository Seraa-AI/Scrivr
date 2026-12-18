/**
 * Read an OPC (Open Packaging Conventions) ZIP — the format `.docx` uses.
 *
 * Wraps `fflate.unzipSync` so callers see a simple part-by-path API
 * without coupling to fflate's shape.
 */

import { unzipSync, strFromU8 } from "fflate";
import { readRelationshipMap, type RelationshipMap } from "./relationships";
import { attr, childrenNamed, parseOoxmlOrNull, stripNamespace } from "./xml";

export interface DocxPackageReader {
  /** All entry paths in the archive, in ZIP order. */
  list(): string[];
  /** Raw bytes for a part, or `undefined` if missing. */
  readBytes(path: string): Uint8Array | undefined;
  /** UTF-8 text for a part, or `undefined` if missing. */
  readText(path: string): string | undefined;
}

/**
 * Resolve an OPC relationship `Target` to an absolute package path, relative
 * to the source part that owns the relationship. Targets are relative to the
 * *part's directory*, not the package root — so an image referenced from
 * `word/header1.xml` and one from `word/document.xml` both resolve
 * `media/image1.png` against `word/`, while `../customXml/item1.xml` and a
 * package-absolute `/word/media/x.png` also land correctly.
 *
 * External targets (`http:`, `mailto:`, …) are returned unchanged — the caller
 * checks `targetMode === "External"` before pathing.
 */
export function resolveOpcTarget(sourcePartPath: string, target: string): string {
  if (target.startsWith("/")) return target.replace(/^\/+/, "");
  const slash = sourcePartPath.lastIndexOf("/");
  const segments = slash >= 0 ? sourcePartPath.slice(0, slash).split("/") : [];
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (segments.length > 0) segments.pop();
      continue;
    }
    segments.push(seg);
  }
  return segments.join("/");
}

/** Where a part's relationships are stored; `""` names the package itself. */
export function relationshipsPartOf(partPath: string): string {
  if (partPath === "") return "_rels/.rels";
  const slash = partPath.lastIndexOf("/");
  return `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
}

/**
 * The parts `sourcePart`'s relationships of type `typeUri` point to, in order, as
 * package paths; `""` names the package itself. External targets are left
 * out, and relationships that are missing or not readable XML give none.
 */
export function relatedParts(
  readText: (path: string) => string | undefined,
  sourcePart: string,
  typeUri: string,
): string[] {
  // Only unreadable XML gives none; a package that can't be read at all is the caller's to report.
  const xml = readText(relationshipsPartOf(sourcePart));
  let rels: RelationshipMap;
  try {
    rels = readRelationshipMap(xml);
  } catch {
    return [];
  }
  return rels.list()
    .filter((rel) => rel.typeUri === typeUri && rel.targetMode !== "External")
    .map((rel) => resolveOpcTarget(sourcePart, rel.target));
}

/**
 * Why `sourcePart`'s relationships of type `typeUri` can't all be followed,
 * or `undefined` when they can. Read from the elements themselves, which
 * `relatedParts` can't show: a relationships part that won't parse gives it
 * none, one with no `Id` or `Target` is dropped there, and one sharing its
 * `Id` with another is replaced by the later one.
 */
export function relationshipDamage(
  readText: (path: string) => string | undefined,
  sourcePart: string,
  typeUri: string,
): string | undefined {
  const path = relationshipsPartOf(sourcePart);
  const xml = readText(path);
  const root = parseOoxmlOrNull(xml);
  if (xml !== undefined && (!root || stripNamespace(root.name) !== "Relationships")) return `${path} is not readable relationships`;
  if (!root) return undefined;
  const all = childrenNamed(root, "Relationship");
  const ids = all.map((rel) => attr(rel, "Id"));
  for (const rel of all.filter((el) => attr(el, "Type") === typeUri)) {
    const id = attr(rel, "Id");
    if (!id || !attr(rel, "Target")) return `a relationship in ${path} has no Id or Target`;
    if (ids.filter((other) => other === id).length > 1) return `two relationships in ${path} share the Id ${id}`;
  }
  return undefined;
}

/**
 * One part's text, inflating nothing else: for a reader that needs a small
 * part of a large file, such as its custom properties. `undefined` when the
 * part is missing; throws, as `readDocxPackage` does, when `bytes` is no ZIP.
 */
export function readPackagePart(bytes: Uint8Array, path: string): string | undefined {
  const data = unzipSync(bytes, { filter: (file) => file.name === path })[path];
  return data ? strFromU8(data) : undefined;
}

export function readDocxPackage(bytes: Uint8Array): DocxPackageReader {
  const entries = unzipSync(bytes);
  return {
    list() {
      return Object.keys(entries);
    },
    readBytes(path) {
      return entries[path];
    },
    readText(path) {
      const e = entries[path];
      return e ? strFromU8(e) : undefined;
    },
  };
}
