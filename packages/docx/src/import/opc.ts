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
  /** The entry that holds the part named `path`, or `undefined` if none does. */
  entryOf(path: string): string | undefined;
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
    new Map((root ? childrenNamed(root, element) : []).map((el) => [partKey(attr(el, key) ?? ""), attr(el, "ContentType")]));
  const overrides = typesBy("Override", "PartName");
  const defaults = typesBy("Default", "Extension");
  return (path) => overrides.get(partKey(`/${path}`)) ?? defaults.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

/**
 * One part's text, inflating nothing else: for a reader that needs a small
 * part of a large file, such as its custom properties. `undefined` when the
 * part is missing; throws, as `readDocxPackage` does, when `bytes` is no ZIP.
 */
export function readPackagePart(bytes: Uint8Array, path: string): string | undefined {
  const entries = unzipSync(bytes, { filter: (file) => partKey(file.name) === partKey(path) });
  const entry = entryLookup(entries)(path);
  return entry === undefined ? undefined : strFromU8(entries[entry]!);
}

/** What two names for one part share: part names compare without ASCII case, escaped or not (OPC §9.1.1). */
export function partKey(path: string): string {
  return unescaped(path).toLowerCase();
}

function unescaped(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Finds the entry that holds a part. The import and the signature check both
 * look parts up here: were one to find a part the other can't, content could
 * go missing from a document whose signature still holds.
 */
function entryLookup(entries: Record<string, Uint8Array>): (path: string) => string | undefined {
  const byKey = new Map(Object.keys(entries).map((entry) => [partKey(entry), entry]));
  // Own entries only: a path comes from the file, and `constructor` must not find an object's own members.
  return (path) => [path, unescaped(path)].find((name) => Object.hasOwn(entries, name)) ?? byKey.get(partKey(path));
}

export function readDocxPackage(bytes: Uint8Array): DocxPackageReader {
  const entries = unzipSync(bytes);
  const entryOf = entryLookup(entries);
  const readBytes = (path: string): Uint8Array | undefined => {
    const entry = entryOf(path);
    return entry === undefined ? undefined : entries[entry];
  };
  return {
    list() {
      return Object.keys(entries);
    },
    entryOf,
    readBytes,
    readText(path) {
      const e = readBytes(path);
      return e ? strFromU8(e) : undefined;
    },
  };
}
