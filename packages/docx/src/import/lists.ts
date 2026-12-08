/**
 * List reconstruction — Stage 1.5.
 *
 * DOCX lists are flat: paragraphs sit at the body level with a `numPr`
 * tag that points at a numbering definition. ProseMirror lists are
 * nested: `bulletList > listItem+ > paragraph + block*`. This pass
 * walks the flat `DocxImportModel`, groups consecutive paragraphs with
 * the same `numId`, and nests by `ilvl` so the downstream Stage 2
 * transform sees a tree-shaped list block.
 *
 * Bullet vs ordered comes from `numbering.xml` (see `numbering.ts`). An
 * ordered list carries its numbering and the sequence it counts in: every
 * `numId` on one `abstractNum` counts as one sequence, as Word counts them,
 * so the editor numbers it across whatever lies between. A paragraph of
 * another `numId` ends the run, at any depth: the `ilvl`s of two numberings
 * say nothing about how one nests in the other.
 */

import type {
  DocxBlock,
  DocxImportModel,
  DocxIndent,
  DocxListItem,
  DocxParagraphAttrs,
} from "@scrivr/core";
import { layerIndent } from "./indent";
import type { NumberingResolver } from "./numbering";
import type { ParserDiagnostics } from "./parser";
import type { DocxStyleSheet } from "./styles";

/** What `numbering.xml` and the styles mean for list building. */
export interface ListSources {
  numbering: NumberingResolver;
  styles: DocxStyleSheet;
  diagnostics: ParserDiagnostics;
}

/** What one import's lists share: the numbering, the sequences minted for it, and the `numId`s whose restarts are spent. */
class Sequences {
  private readonly ids = new Map<string, string>();
  private readonly started = new Set<number>();

  constructor(readonly numbering: NumberingResolver) {}

  /** The editor's sequence for an `abstractNum`: minted for this import, so no two documents share one. */
  idOf(abstractNumId: string): string {
    let id = this.ids.get(abstractNumId);
    if (id === undefined) {
      id = `docx-${crypto.randomUUID()}`;
      this.ids.set(abstractNumId, id);
    }
    return id;
  }

  /**
   * Claims `numId`'s restarts for the list asking: true only the first time,
   * as Word restarts at a num's first numbered paragraph and never again.
   */
  claimsRestart(numId: number): boolean {
    if (this.started.has(numId)) return false;
    this.started.add(numId);
    return true;
  }
}

export function reconstructLists(model: DocxImportModel, sources: ListSources): DocxImportModel {
  return { blocks: listsIn(model.blocks, sources, new Sequences(sources.numbering)) };
}

/**
 * `blocks` with their runs of list paragraphs made lists, and those in every
 * table cell and content control too, in document order: a list in a cell
 * counts in its sequence like any other.
 */
function listsIn(blocks: DocxBlock[], sources: ListSources, sequences: Sequences): DocxBlock[] {
  const out: DocxBlock[] = [];
  const resolved = blocks.map((b) => withResolvedNumbering(b, sources));
  let i = 0;
  while (i < resolved.length) {
    const b = resolved[i]!;
    if (isListParagraph(b)) {
      const endIdx = findListEnd(resolved, i, b.attrs.numbering.numId);
      out.push(...buildLists(resolved.slice(i, endIdx), 0, sequences));
      i = endIdx;
      continue;
    }
    if (b.type === "table") {
      const rows = b.rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) => ({ ...cell, content: listsIn(cell.content, sources, sequences) })),
      }));
      out.push({ ...b, rows });
    } else if (b.type === "sdt") {
      out.push({ ...b, content: listsIn(b.content, sources, sequences) });
    } else {
      out.push(b);
    }
    i++;
  }
  return out;
}

interface ListParagraph {
  type: "paragraph";
  attrs: DocxParagraphAttrs & { numbering: { numId: number; ilvl: number } };
  content: DocxBlock extends infer T
    ? T extends { type: "paragraph"; content: infer C }
      ? C
      : never
    : never;
}

function isListParagraph(b: DocxBlock): b is ListParagraph {
  return b.type === "paragraph" && b.attrs.numbering?.numId !== undefined && b.attrs.numbering.ilvl !== undefined;
}

/** The end of the run of list paragraphs numbered by `numId`. */
function findListEnd(blocks: DocxBlock[], start: number, numId: number): number {
  let i = start;
  while (i < blocks.length) {
    const b = blocks[i]!;
    if (!isListParagraph(b) || b.attrs.numbering.numId !== numId) break;
    i++;
  }
  return i;
}

/**
 * Every paragraph of a run, as lists: a list ends where a paragraph sits
 * shallower than the list's own level, and the rest start the next one, so
 * no paragraph is left out.
 */
function buildLists(slice: DocxBlock[], expectedIlvl: number, sequences: Sequences): DocxBlock[] {
  const lists: DocxBlock[] = [];
  let start = 0;
  while (start < slice.length) {
    const built = buildList(slice.slice(start), expectedIlvl, sequences);
    if (!built || built.consumed === 0) {
      // Nothing more makes a list: what is left stays as paragraphs, never lost.
      lists.push(...slice.slice(start).map((b) => (isListParagraph(b) ? unnumbered(b) : b)));
      break;
    }
    lists.push(built.list);
    start += built.consumed;
  }
  return lists;
}

/**
 * A list from a run of one `numId`. It opens at its first paragraph's `ilvl`;
 * `expectedIlvl` is the level its place puts it at, and items Word starts
 * deeper sit that many levels further in (`levelOffset`), rather than under
 * empty items. Paragraphs deeper than the list's level are nested inside the
 * previous item.
 */
function buildList(
  slice: DocxBlock[],
  expectedIlvl: number,
  sequences: Sequences,
): { list: DocxBlock; consumed: number } | null {
  const first = slice[0];
  if (!first || !isListParagraph(first)) return null;
  const { numbering } = sequences;
  const numId = first.attrs.numbering.numId;
  const targetIlvl = Math.max(first.attrs.numbering.ilvl, expectedIlvl);
  const listType = numbering.resolve(numId, targetIlvl);
  const format = numbering.format(numId, targetIlvl);
  const levelOffset = targetIlvl - expectedIlvl;
  const definition = numbering.definition(numId);
  const ordered = listType === "ordered";
  const restartAt = ordered && definition?.restartAt && sequences.claimsRestart(numId) ? definition.restartAt : null;

  const items: DocxListItem[] = [];
  let i = 0;
  while (i < slice.length) {
    const b = slice[i]!;
    if (!isListParagraph(b)) {
      // Defensive — shouldn't happen because findListEnd only returns
      // contiguous list paragraphs. Skip.
      i++;
      continue;
    }
    const ilvl = b.attrs.numbering.ilvl;
    if (ilvl < targetIlvl) break; // outer list resumes
    if (ilvl > targetIlvl) {
      // Deeper than target — collect this nested run, attach to last item.
      const nestedStart = i;
      while (
        i < slice.length &&
        isListParagraph(slice[i]!) &&
        (slice[i] as ListParagraph).attrs.numbering.ilvl > targetIlvl
      ) {
        i++;
      }
      // Nested one level below this list's own level, as the editor draws
      // and exports it, whatever this item's offset.
      // A nested run follows an item at this level: the list's first
      // paragraph sits at its own level, so there always is one.
      items[items.length - 1]?.content.push(...buildLists(slice.slice(nestedStart, i), expectedIlvl + 1, sequences));
      continue;
    }
    // ilvl === targetIlvl — new item.
    items.push(itemOf(b, levelOffset));
    i++;
  }

  const list: DocxBlock = {
    type: "list",
    listType,
    items,
    level: targetIlvl,
    ...(format !== undefined ? { format } : {}),
    // A bullet list keeps its numbering for where it puts each level; only
    // numbers count in a sequence.
    ...(definition ? { numbering: definition.numbering } : {}),
    ...(definition && ordered
      ? {
          sequence: sequences.idOf(definition.abstractNumId),
          // The list's items sit `levelOffset` past it, at their own `ilvl`.
          numberingLevel: expectedIlvl,
          ...(restartAt ? { restartAt } : {}),
        }
      : {}),
  };
  return { list, consumed: i };
}


/**
 * A paragraph with the numbering Word draws it with, or none. Its own
 * `numId` and `ilvl` each win over its style's — Word's built-in heading
 * numbering lives on the style — and a level neither names is the one
 * `numbering.xml` links to the style. Word numbers nothing by `numId` 0 or a
 * `numId` the document does not define.
 */
function withResolvedNumbering(b: DocxBlock, { numbering, styles, diagnostics }: ListSources): DocxBlock {
  if (b.type !== "paragraph") return b;
  // A paragraph naming no style, or one the document lacks, has the default.
  const named = b.attrs.styleId;
  const styleId = named !== undefined && styles.raw(named) ? named : styles.defaultParagraphStyle;
  const own = b.attrs.numbering ?? {};
  const fromStyle: { numId?: number; ilvl?: number } = styleId === undefined ? {} : styles.numbering(styleId);
  const styleIndent = styles.paragraphIndent(styleId);
  const direct = b.attrs.indent ?? {};
  const numId = own.numId ?? fromStyle.numId;
  // Turning numbering off with numId 0 also takes away the indent the style hangs, as in Word.
  if (numId === undefined || numId === 0) return withoutNumbering(b, layerIndent(styleIndent, own.numId === 0 ? NUMBERING_OFF : {}, direct));
  if (!numbering.defines(numId)) {
    diagnostics.dropped("w:numPr", "names numbering the document does not define; Word draws no number");
    return withoutNumbering(b, layerIndent(styleIndent, direct));
  }
  const ilvl = Math.min(own.ilvl ?? fromStyle.ilvl ?? (styleId === undefined ? undefined : numbering.levelOfStyle(numId, styleId)) ?? 0, 8);
  // The level's indent is its list's. Above it sits the paragraph's own, and
  // its style's too when the style is what numbers it. A level sets no right
  // indent, so the style's always reaches the paragraph.
  const styleRight: DocxIndent = styleIndent.right !== undefined ? { right: styleIndent.right } : {};
  const indent = own.numId !== undefined ? layerIndent(styleRight, direct) : layerIndent(styleIndent, direct);
  return { ...b, attrs: { ...b.attrs, numbering: { numId, ilvl }, indent } };
}

/** What `numId` 0 sets: left and first line at the margin. */
const NUMBERING_OFF: DocxIndent = { left: 0, firstLine: 0 };

function withoutNumbering(b: DocxBlock & { type: "paragraph" }, indent: DocxIndent): DocxBlock {
  const attrs: DocxParagraphAttrs = { ...b.attrs, indent };
  delete attrs.numbering;
  return { ...b, attrs };
}

/** A list paragraph no list holds, as a plain paragraph. */
function unnumbered(p: ListParagraph): DocxBlock {
  const { numbering: _numbering, ...attrs } = p.attrs;
  return { type: "paragraph", attrs, content: p.content };
}

/**
 * A list paragraph as the item that holds it: the numbering is the list's,
 * and where its own indent puts its text and hangs its number is the item's.
 * The paragraph keeps only its right indent.
 */
function itemOf(p: ListParagraph, levelOffset: number): DocxListItem {
  const { numbering: _numbering, indent = {}, ...rest } = p.attrs;
  const attrs: DocxParagraphAttrs = { ...rest, ...(indent.right !== undefined ? { indent: { right: indent.right } } : {}) };
  const own = {
    ...(indent.left !== undefined ? { left: indent.left } : {}),
    // 0 - x, not -x: a first line of 0 is a hang of 0, never -0.
    ...(indent.firstLine !== undefined ? { hanging: 0 - indent.firstLine } : {}),
  };
  return {
    content: [{ type: "paragraph", attrs, content: p.content }],
    ...(levelOffset > 0 ? { levelOffset } : {}),
    ...(own.left !== undefined || own.hanging !== undefined ? { ownIndent: own } : {}),
  };
}
