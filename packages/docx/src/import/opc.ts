/**
 * Read an OPC (Open Packaging Conventions) ZIP — the format `.docx` uses.
 *
 * Wraps `fflate.unzipSync` so callers see a simple part-by-path API
 * without coupling to fflate's shape.
 */

import { unzipSync, strFromU8 } from "fflate";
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
 * The parts `sourcePart`'s relationships of type `typeUri` point to, in order,
 * as package paths; `""` names the package itself. External targets are left
 * out. `damage` says why a relationship may be missing from them, or `null`:
 * read from the elements themselves, since a map by `Id` drops one with no
 * `Id` or `Target` and keeps only the later of two that share one.
 */
export function relatedParts(
  readText: (path: string) => string | undefined,
  sourcePart: string,
  typeUri: string,
): { parts: string[]; damage: string | null } {
  const path = relationshipsPartOf(sourcePart);
  const xml = readText(path);
  if (xml === undefined) return { parts: [], damage: null };
  const root = parseOoxmlOrNull(xml);
  if (!root || stripNamespace(root.name) !== "Relationships") return { parts: [], damage: `${path} is not readable relationships` };
  const all = childrenNamed(root, "Relationship");
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const rel of all) {
    const id = attr(rel, "Id") ?? "";
    (seen.has(id) ? shared : seen).add(id);
  }
  const parts: string[] = [];
  let damage: string | null = null;
  for (const rel of all.filter((el) => attr(el, "Type") === typeUri)) {
    const id = attr(rel, "Id");
    const target = attr(rel, "Target");
    if (!id || !target) damage ??= `a relationship in ${path} has no Id or Target`;
    else if (shared.has(id)) damage ??= `two relationships in ${path} share the Id ${id}`;
    if (target && attr(rel, "TargetMode") !== "External") parts.push(resolveOpcTarget(sourcePart, target));
  }
  return { parts, damage };
}

/**
 * Each part's content type by its path: its `Override` in
 * `[Content_Types].xml`, else its extension's `Default` (OPC §10.1.2.4).
 */
export function contentTypes(readText: (path: string) => string | undefined): (path: string) => string | undefined {
  const root = parseOoxmlOrNull(readText("[Content_Types].xml"));
  // Part names and extensions match without regard to ASCII case.
  const typesBy = (element: string, key: string) =>
    new Map((root ? childrenNamed(root, element) : []).map((el) => [attr(el, key)?.toLowerCase(), attr(el, "ContentType")]));
  const overrides = typesBy("Override", "PartName");
  const defaults = typesBy("Default", "Extension");
  return (path) => overrides.get(`/${path}`.toLowerCase()) ?? defaults.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

/**
 * One part's text, inflating nothing else: for a reader that needs a small
 * part of a large file, such as its custom properties. `undefined` when the
 * part is missing; throws, as `readDocxPackage` does, when `bytes` is no ZIP.
 */
export function readPackagePart(bytes: Uint8Array, path: string): string | undefined {
  const data = partIn(unzipSync(bytes, { filter: (file) => file.name === path }), path);
  return data ? strFromU8(data) : undefined;
}

/** A path comes from the file, so one such as `constructor` must not find an object's own members. */
const partIn = (entries: Record<string, Uint8Array>, path: string): Uint8Array | undefined =>
  Object.hasOwn(entries, path) ? entries[path] : undefined;

export function readDocxPackage(bytes: Uint8Array): DocxPackageReader {
  const entries = unzipSync(bytes);
  return {
    list() {
      return Object.keys(entries);
    },
    readBytes(path) {
      return partIn(entries, path);
    },
    readText(path) {
      const e = partIn(entries, path);
      return e ? strFromU8(e) : undefined;
    },
  };
}
