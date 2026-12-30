/**
 * What an import built the document from, noted as it reads: the package's
 * entries it opened, and what the document names that the package does not
 * hold. A signature covers the document only when it covers the first and
 * the second is empty: a part or relationship taken out leaves no entry to
 * find uncovered.
 */

import { partKey, relationshipsPartOf, resolveOpcTarget, type DocxPackageReader } from "./opc";
import { readRelationshipMap, type RelationshipMap } from "./relationships";

export interface DocumentContent {
  /** The package's entries the document was built from. */
  readonly parts: ReadonlySet<string>;
  /** What the document names and the package does not hold, as a message lists it. */
  readonly missing: readonly string[];
}

export class ContentReads {
  private readonly parts = new Set<string>();
  private readonly absent = new Set<string>();
  private readonly unresolved = new Set<string>();
  private readonly named = new Set<string>();

  constructor(private readonly source: DocxPackageReader) {}

  /** The package, with each part read through it noted. */
  readonly pkg: DocxPackageReader = {
    list: () => this.source.list(),
    entryOf: (path) => this.source.entryOf(path),
    readBytes: (path) => {
      this.note(path);
      return this.source.readBytes(path);
    },
    readText: (path) => {
      this.note(path);
      return this.source.readText(path);
    },
  };

  /** `part`'s relationships, with each one asked for and not found noted. */
  relationshipsOf(part: string): RelationshipMap {
    const map = readRelationshipMap(this.pkg.readText(relationshipsPartOf(part)));
    for (const { target, targetMode } of map.list()) {
      if (targetMode !== "External") this.named.add(partKey(resolveOpcTarget(part, target)));
    }
    return {
      list: () => map.list(),
      get: (id) => {
        const found = map.get(id);
        if (!found) this.unresolved.add(`relationship ${id} of ${part}`);
        return found;
      },
    };
  }

  /** What was read so far; later reads do not change it. */
  taken(): DocumentContent {
    // The import asks for optional parts by their usual names: one is missing only when a relationship names it.
    const lost = [...this.absent].filter((path) => this.named.has(partKey(path)));
    return { parts: new Set(this.parts), missing: [...lost, ...this.unresolved] };
  }

  private note(path: string): void {
    const entry = this.source.entryOf(path);
    if (entry === undefined) this.absent.add(path);
    else this.parts.add(entry);
  }
}
