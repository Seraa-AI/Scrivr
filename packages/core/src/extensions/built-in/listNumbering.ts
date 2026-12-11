/**
 * How ordered lists are numbered: Word's counters, as measured in Word.
 *
 * A list is structure. Its `numbering` says how numbers look, and its
 * `sequence` says which items count together: lists that share a sequence
 * share one count, wherever they sit in the document. A list without a
 * sequence counts on its own, in the built-in look of its depth.
 */
import type { Node } from "prosemirror-model";
import { nodeLayout } from "../../layout/BlockRegistry";
import { listKind } from "../../model/lists";
import { opensHidden } from "../../model/hiddenParagraph";
import { boundedIndent } from "../../model/textblockIndent";
import {
  boundedStart,
  formatNumber,
  isNumberFormat,
  itemLevelOffset,
  LIST_LEVEL_COUNT,
  LIST_MARKER_HANGING,
  listLevel,
  listStart,
  nestedListLevel,
  type NumberFormat,
} from "./listLevels";

/** How one level of a sequence draws its number. Lengths in px at 96 DPI. */
export interface ListLevelNumbering {
  readonly format: NumberFormat;
  /** Word's `lvlText`: `%1` … `%9` stand for each level's current number. */
  readonly text: string;
  /** Every number in `text` is written in decimal (Word's `isLgl`). */
  readonly legal: boolean;
  readonly start: number;
  /**
   * When the level starts over, as Word's `w:lvlRestart` says it. Absent:
   * after any shallower item. 0: never. r: after an item at a level below r,
   * levels counted from 0 — so Word draws no number at a level whose r is its
   * own level or more.
   */
  readonly restart?: number;
  readonly indent?: { readonly left: number; readonly hanging: number };
  /**
   * A Word format or text this level draws approximately, kept to be written
   * back: a bullet's glyph with the font that gives it its shape.
   */
  readonly source?: { readonly format: string; readonly text: string; readonly font?: string };
}

/**
 * How a sequence's numbers look, by level (0–8): what an ordered list's
 * `numbering` holds and `setListNumbering` takes. A null level is one the
 * numbering does not define, which draws no number, as in Word.
 */
export interface ListNumbering {
  readonly levels: readonly (ListLevelNumbering | null)[];
}

/** One numbered item, as the document's counters leave it. */
export interface ResolvedListItem {
  /** The sequence it counts in. A list that counts on its own has a name for this reading only. */
  readonly sequence: string;
  readonly level: number;
  /** The count at each level up to the item's own. */
  readonly path: readonly number[];
  /** What is drawn before the item: "" where Word draws nothing. */
  readonly marker: string;
  /** Where the item's text starts, from the content edge, and how far its marker hangs before it. */
  readonly indent: { readonly left: number; readonly hanging: number };
  /** An item that opens with a hidden paragraph: it counts, but draws no bullet or number. */
  readonly hidden: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isLength = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/**
 * What an item sets for itself in place of its level's indent, in px: Word's
 * direct indent on a numbered paragraph. A negative `hanging` sets the number
 * in past the text's edge.
 */
export interface ItemIndent {
  readonly left?: number;
  readonly hanging?: number;
}

/** The indent an item sets for itself; each length it leaves unset is its level's. */
export function itemIndent(item: Node): ItemIndent {
  const indent = item.attrs["ownIndent"];
  if (!isRecord(indent)) return {};
  const { left, hanging } = indent;
  return {
    ...(isLength(left) ? { left: boundedIndent(left) } : {}),
    ...(isLength(hanging) ? { hanging: boundedIndent(hanging) } : {}),
  };
}

/** Word caps a level's text at 255 characters; a longer one is not a level. */
const MAX_LEVEL_TEXT = 255;

function levelNumberingOf(value: unknown): ListLevelNumbering | null {
  if (!isRecord(value)) return null;
  const { format, text, legal, start, restart, indent, source } = value;
  if (!isNumberFormat(format) || typeof text !== "string" || text.length > MAX_LEVEL_TEXT || !isCount(start)) return null;
  return {
    format,
    text,
    legal: legal === true,
    start: boundedStart(start),
    ...(isCount(restart) ? { restart } : {}),
    ...(isRecord(indent) && isLength(indent["left"]) && isLength(indent["hanging"])
      ? { indent: { left: indent["left"], hanging: indent["hanging"] } }
      : {}),
    ...(isRecord(source) && typeof source["format"] === "string" && typeof source["text"] === "string"
      ? {
          source: {
            format: source["format"],
            text: source["text"],
            ...(typeof source["font"] === "string" ? { font: source["font"] } : {}),
          },
        }
      : {}),
  };
}

/** A list's numbering definition, or null where it has none or it is malformed. */
export function listNumberingOf(list: Node): ListNumbering | null {
  return numberingFrom(list.attrs["numbering"]);
}

/** A numbering definition as far as `numbering` is one: a malformed level is null, and anything else no definition. */
export function numberingFrom(numbering: unknown): ListNumbering | null {
  if (!isRecord(numbering) || !Array.isArray(numbering["levels"])) return null;
  const levels: unknown[] = numbering["levels"];
  return { levels: levels.slice(0, LIST_LEVEL_COUNT).map(levelNumberingOf) };
}

/** The sequence a list counts in, or null where it counts on its own. */
export function listSequenceOf(list: Node): string | null {
  const sequence: unknown = list.attrs["sequence"];
  return typeof sequence === "string" && sequence.length > 0 ? sequence : null;
}

/** The sequence level a list's own items sit at. */
export function numberingLevelOf(list: Node): number {
  const level: unknown = list.attrs["numberingLevel"];
  return isCount(level) ? Math.min(level, LIST_LEVEL_COUNT - 1) : 0;
}

/** The numbers a list restarts its sequence at, by level, before its first item. */
export function restartAtOf(list: Node): ReadonlyMap<number, number> {
  return restartsFrom(list.attrs["restartAt"]);
}

/** Restarts by level as far as `restartAt` holds them. */
function restartsFrom(restartAt: unknown): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  if (!Array.isArray(restartAt)) return out;
  restartAt.slice(0, LIST_LEVEL_COUNT).forEach((value: unknown, level) => {
    if (isCount(value)) out.set(level, boundedStart(value));
  });
  return out;
}

/** Restarts by level, as the list attribute holds them: null where a level has none. */
function restartArray(restarts: ReadonlyMap<number, number>): (number | null)[] | null {
  if (restarts.size === 0) return null;
  return Array.from({ length: Math.max(...restarts.keys()) + 1 }, (_, level) => restarts.get(level) ?? null);
}

/** A sequence id longer than this is not one Scrivr minted. */
const MAX_SEQUENCE_LENGTH = 128;

/** How an `<ol>` carries its numbering through the clipboard. */
export function numberingDomAttrs(list: Node): Record<string, string> {
  const sequence = listSequenceOf(list);
  const numbering = listNumberingOf(list);
  const restarts = restartArray(restartAtOf(list));
  const level: unknown = list.attrs["numberingLevel"];
  return {
    ...(sequence !== null ? { "data-sequence": sequence } : {}),
    ...(numbering ? { "data-numbering": JSON.stringify(numbering) } : {}),
    ...(isCount(level) ? { "data-numbering-level": String(level) } : {}),
    ...(restarts ? { "data-restart-at": JSON.stringify(restarts) } : {}),
  };
}

/** An `<ol>`'s numbering, as far as what a page wrote is well formed. */
export function numberingAttrsFromDom(el: HTMLElement): Record<string, unknown> {
  const json = (name: string): unknown => {
    const raw = el.getAttribute(name);
    if (raw === null) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const sequence = el.getAttribute("data-sequence");
  const level = Number(el.getAttribute("data-numbering-level") ?? NaN);
  return {
    sequence: sequence && sequence.length <= MAX_SEQUENCE_LENGTH ? sequence : null,
    numbering: numberingFrom(json("data-numbering")),
    numberingLevel: isCount(level) ? Math.min(level, LIST_LEVEL_COUNT - 1) : null,
    restartAt: restartArray(restartsFrom(json("data-restart-at"))),
  };
}

/** The built-in look of a level, numbered from 1, or from `start` at `startLevel`. */
function builtInLevel(level: number, startLevel: number, start: number): ListLevelNumbering {
  return { format: listLevel(level).ordered.format, text: `%${level + 1}.`, legal: false, start: level === startLevel ? start : 1 };
}

/** A level a numbering does not define: Word draws no number there. */
const UNDEFINED_LEVEL: ListLevelNumbering = { format: "decimal", text: "", legal: false, start: 1 };

/** The running count of one sequence. */
class SequenceState {
  /** The count at each level; undefined where the level has not counted since it last started over. */
  private readonly counts: (number | undefined)[] = [];
  /** Starts a list set for levels that have not counted since. */
  private readonly startOverrides = new Map<number, number>();

  constructor(
    readonly id: string,
    readonly definition: ListNumbering | null,
    /** Where there is no definition: the built-in look, started at `start` at `startLevel`. */
    private readonly builtIn: { startLevel: number; start: number },
    /**
     * A sequence lists share, as Word's: counting an item counts each
     * shallower level not counted yet, at its start, and lists nested in its
     * items count on in it. A list without a sequence counts only its own items.
     */
    readonly named: boolean,
  ) {}

  levelAt(level: number): ListLevelNumbering {
    if (!this.definition) return builtInLevel(level, this.builtIn.startLevel, this.builtIn.start);
    return this.definition.levels[level] ?? UNDEFINED_LEVEL;
  }

  restartAt(starts: ReadonlyMap<number, number>): void {
    for (const [level, start] of starts) {
      this.counts[level] = undefined;
      this.startOverrides.set(level, start);
    }
  }

  /** Counts an item at `level`; returns the count at each level up to it. */
  count(level: number): number[] {
    for (let deeper = level + 1; deeper < LIST_LEVEL_COUNT; deeper++) {
      if (this.restartsAfter(deeper, level)) this.counts[deeper] = undefined;
    }
    if (this.named) {
      for (let shallower = 0; shallower < level; shallower++) this.counts[shallower] ??= this.startOf(shallower);
    }
    const current = this.counts[level];
    this.counts[level] = current === undefined ? this.startOf(level) : current + 1;
    return Array.from({ length: level + 1 }, (_, k) => this.counts[k] ?? this.levelAt(k).start);
  }

  private startOf(level: number): number {
    const override = this.startOverrides.get(level);
    this.startOverrides.delete(level);
    return override ?? this.levelAt(level).start;
  }

  private restartsAfter(level: number, countedLevel: number): boolean {
    const restart = this.levelAt(level).restart;
    if (restart === undefined) return true;
    return restart !== 0 && countedLevel < restart;
  }
}

/** A level whose restart names itself or a deeper level: Word draws no number there. */
function drawsNoNumber(level: number, numbering: ListLevelNumbering): boolean {
  return numbering.restart !== undefined && numbering.restart !== 0 && numbering.restart >= level;
}

function markerOf(state: SequenceState, level: number, path: readonly number[]): string {
  const own = state.levelAt(level);
  if (drawsNoNumber(level, own)) return "";
  return own.text.replace(/%([1-9])/g, (_, digit: string) => {
    const referenced = Number(digit) - 1;
    const count = path[referenced] ?? state.levelAt(referenced).start;
    return formatNumber(own.legal ? "decimal" : state.levelAt(referenced).format, count);
  });
}

/** What a numbered item hands down to the lists nested in it. */
interface ParentItem {
  /** The structural level of the list the item is in. */
  readonly listLevel: number;
  /** The item's sequence and level, where lists nested in it continue that sequence. */
  readonly continues: { readonly state: SequenceState; readonly level: number } | null;
}

/** How an ordered list counts in a sequence lists share. */
export interface ListCount {
  readonly sequence: string;
  /** The sequence level its own items sit at. */
  readonly level: number;
  /** The sequence's numbering: its first list's. */
  readonly numbering: ListNumbering | null;
}

interface DocumentNumbering {
  readonly items: ReadonlyMap<number, ResolvedListItem>;
  readonly lists: ReadonlyMap<number, ListCount>;
  /** Where each ordered list is, for a writer that is handed the list alone. */
  readonly positions: ReadonlyMap<Node, number>;
}

const numberedDocuments = new WeakMap<Node, DocumentNumbering>();

function numberingOfDocument(doc: Node): DocumentNumbering {
  let numbered = numberedDocuments.get(doc);
  if (!numbered) {
    numbered = numberDocument(doc);
    numberedDocuments.set(doc, numbered);
  }
  return numbered;
}

/**
 * Every numbered item in `doc`, by its position, numbered as Word numbers it.
 * A pure function of the document, worked out once per document: canvas,
 * PDF and every export read it.
 */
export function resolveListNumbering(doc: Node): ReadonlyMap<number, ResolvedListItem> {
  return numberingOfDocument(doc).items;
}

/**
 * How the ordered list at `listPos` counts: in its own sequence, or in the
 * one of the item it is nested in. Null for a list that counts on its own.
 */
export function listCountAt(doc: Node, listPos: number): ListCount | null {
  return numberingOfDocument(doc).lists.get(listPos) ?? null;
}

/**
 * Where the ordered list `list` is in `doc`, or null when it is not there. A
 * list the document holds twice, as one node, is found where it comes first.
 */
export function orderedListPosition(doc: Node, list: Node): number | null {
  return numberingOfDocument(doc).positions.get(list) ?? null;
}

function numberDocument(doc: Node): DocumentNumbering {
  const resolved = new Map<number, ResolvedListItem>();
  const lists = new Map<number, ListCount>();
  const positions = new Map<Node, number>();
  const sequences = new Map<string, SequenceState>();
  let ownCounts = 0;

  const sequenceFor = (list: Node, structuralLevel: number, holder: ParentItem | null) => {
    const id = listSequenceOf(list);
    if (id !== null) {
      let state = sequences.get(id);
      if (!state) {
        state = new SequenceState(id, listNumberingOf(list), { startLevel: 0, start: 1 }, true);
        sequences.set(id, state);
      }
      return { state, level: numberingLevelOf(list) };
    }
    if (holder?.continues) return { state: holder.continues.state, level: holder.continues.level + 1 };
    const builtIn = { startLevel: structuralLevel, start: listStart(list) };
    return { state: new SequenceState(`list:${ownCounts++}`, null, builtIn, false), level: structuralLevel };
  };

  const walk = (parent: Node, start: number, holder: ParentItem | null): void => {
    parent.forEach((child, offset) => {
      const pos = start + offset;
      const kind = listKind(child);
      if (kind === null) {
        // Each region of a composite (a table's cell) is laid out on its own,
        // its lists nested in nothing, as layout lays them out.
        if (!child.isTextblock && !child.isLeaf) walk(child, pos + 1, nodeLayout(child.type).kind === "composite" ? null : holder);
        return;
      }
      const structuralLevel = nestedListLevel(holder ? holder.listLevel : null);
      if (kind === "bullet") {
        child.forEach((item, itemOffset) => walk(item, pos + 1 + itemOffset + 1, { listLevel: structuralLevel, continues: null }));
        return;
      }
      const { state, level: listLevelInSequence } = sequenceFor(child, structuralLevel, holder);
      state.restartAt(restartAtOf(child));
      if (!positions.has(child)) positions.set(child, pos);
      if (state.named) lists.set(pos, { sequence: state.id, level: listLevelInSequence, numbering: state.definition });
      child.forEach((item, itemOffset) => {
        const itemPos = pos + 1 + itemOffset;
        const offsetInList = itemLevelOffset(item);
        const level = Math.min(listLevelInSequence + offsetInList, LIST_LEVEL_COUNT - 1);
        const path = state.count(level);
        const hidden = opensHidden(item);
        const numbering = state.levelAt(level);
        resolved.set(itemPos, {
          sequence: state.id,
          level,
          path,
          marker: hidden ? "" : markerOf(state, level, path),
          indent: numbering.indent ?? {
            left: listLevel(Math.min(structuralLevel + offsetInList, LIST_LEVEL_COUNT - 1)).textIndent,
            hanging: LIST_MARKER_HANGING,
          },
          hidden,
        });
        walk(item, itemPos + 1, { listLevel: structuralLevel, continues: state.named ? { state, level } : null });
      });
    });
  };

  walk(doc, 0, null);
  return { items: resolved, lists, positions };
}
