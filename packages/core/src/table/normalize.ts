import { EditorState, Plugin, type Transaction } from "prosemirror-state";
import type { Node, NodeType, Schema } from "prosemirror-model";
import { COLLAB_SYNC_META, NORMALIZATION_META } from "../extensions/built-in/UniqueId";
import { cellGridSpan, cellVMerge, tableGrid } from "./attrs";

/**
 * Document-validity normalisation for tables. Run from
 * `tableIntegrityPlugin.appendTransaction` so structural drift produced by
 * user edits, paste, or collab merges is silently repaired before the next
 * render.
 *
 * Rules applied (fixed-point loop):
 *   - Malformed cell gridSpan (0, -2, 2.7) → the value every reader derives
 *     from it: its floor, and at least 1.
 *   - `vMerge: "continue"` cells with no preceding restart → reset to "none".
 *   - `table.grid` shorter than the widest row → extend with default widths.
 *   - Rows narrower than `table.grid` → pad with empty cells, or one wide
 *     one past `MAX_PADDING_CELLS`.
 *
 * Pure trim/shrink rules are deliberately NOT included — extending the grid
 * to fit content is preferred over discarding cells the user authored.
 *
 * Termination guard: rules iterate up to `MAX_ITERATIONS = 8`. If a malformed
 * input + a buggy repair rule looped forever the plugin's `appendTransaction`
 * would freeze the editor; the cap surfaces the issue via a console warning
 * instead.
 */
const MAX_ITERATIONS = 8;
const DEFAULT_COLUMN_WIDTH = 100;
/**
 * Empty cells one repair may add. Short rows under a very wide one multiply:
 * a small file could ask for millions. A row past this gets one cell as wide
 * as all it lacks, so it still fills the grid.
 */
const MAX_PADDING_CELLS = 10_000;

/**
 * Doc-level wrapper around `normalizeTables`. Returns the same Node
 * reference when no repair was needed (fast path), so callers can detect
 * a no-op cheaply — matches the shape of `sanitizeDocUrls` and
 * `assignBlockIds`, the other ingestion-time helpers.
 *
 * Used by `normalizeDocument` to fold table repair into a single pass
 * without materialising an external `EditorState`. Inside a live editor,
 * prefer `tableIntegrityPlugin()` instead — its incremental
 * `setNodeMarkup` ops cooperate better with history and collab than a
 * whole-doc replacement.
 */
export function normalizeTablesDoc(doc: Node, schema: Schema): Node {
  const state = EditorState.create({ schema, doc });
  const tr = normalizeTables(state);
  return tr ? tr.doc : doc;
}

export function normalizeTables(state: EditorState): Transaction | null {
  let tr = state.tr;
  let prevSteps = tr.steps.length;

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    tr = repairCellAttrs(tr);
    tr = repairBrokenVMerge(tr);
    tr = extendGridToMaxRow(tr);
    tr = padRowsToGrid(tr);

    if (tr.steps.length === prevSteps) break;
    prevSteps = tr.steps.length;

    if (iter === MAX_ITERATIONS - 1) {
      console.warn(
        "[normalizeTables] hit iteration cap (N=8); doc may still be inconsistent",
      );
    }
  }

  return tr.docChanged ? tr : null;
}

// ── Rule 1: store the gridSpan every reader already sees ─────────────────────

function repairCellAttrs(tr: Transaction): Transaction {
  const fixes: Array<{ pos: number; type: NodeType; attrs: Record<string, unknown> }> = [];

  tr.doc.descendants((node, pos) => {
    if (node.type.name !== "tableCell" && node.type.name !== "tableHeader") return true;
    // Writing the coerced value back is what keeps the document saying what
    // the layout, the exporters and the table map all already read.
    const span = cellGridSpan(node);
    if (node.attrs["gridSpan"] !== span) {
      fixes.push({ pos, type: node.type, attrs: { ...node.attrs, gridSpan: span } });
    }
    return true;
  });

  for (const fix of fixes) tr = tr.setNodeMarkup(fix.pos, fix.type, fix.attrs);
  return tr;
}

// ── Rule 2: vMerge "continue" with no preceding restart → reset to "none" ────

function repairBrokenVMerge(tr: Transaction): Transaction {
  const fixes: Array<{ pos: number; type: NodeType; attrs: Record<string, unknown> }> = [];

  tr.doc.descendants((tableNode, tablePos) => {
    if (tableNode.type.name !== "table") return true;

    let prevRowVMerge: Array<"none" | "restart" | "continue"> = [];

    tableNode.forEach((rowNode, rowOffset) => {
      const thisRowVMerge: Array<"none" | "restart" | "continue"> = [];
      let col = 0;

      rowNode.forEach((cellNode, cellOffsetInRow) => {
        const cellPos = tablePos + 1 + rowOffset + 1 + cellOffsetInRow;
        const span = cellGridSpan(cellNode);
        const vMerge = cellVMerge(cellNode);

        if (vMerge === "continue") {
          const above = prevRowVMerge[col];
          const isChainStart = above === "restart" || above === "continue";
          if (!isChainStart) {
            fixes.push({
              pos: cellPos,
              type: cellNode.type,
              attrs: { ...cellNode.attrs, vMerge: "none" },
            });
          }
        }

        for (let c = 0; c < span; c++) thisRowVMerge[col + c] = vMerge;
        col += span;
      });

      prevRowVMerge = thisRowVMerge;
    });

    return false; // don't descend — handled the table's contents above
  });

  for (const fix of fixes) tr = tr.setNodeMarkup(fix.pos, fix.type, fix.attrs);
  return tr;
}

// ── Rule 3: extend table.grid to cover the widest row ────────────────────────

function extendGridToMaxRow(tr: Transaction): Transaction {
  interface GridFix { pos: number; type: NodeType; attrs: Record<string, unknown> }
  const fixes: GridFix[] = [];

  tr.doc.descendants((tableNode, tablePos) => {
    if (tableNode.type.name !== "table") return true;

    const grid = tableGrid(tableNode);
    let maxRowWidth = 0;
    tableNode.forEach((rowNode) => {
      let w = 0;
      rowNode.forEach((cellNode) => { w += cellGridSpan(cellNode); });
      if (w > maxRowWidth) maxRowWidth = w;
    });

    if (grid.length < maxRowWidth) {
      const need = maxRowWidth - grid.length;
      const newGrid = [...grid, ...Array.from({ length: need }, () => DEFAULT_COLUMN_WIDTH)];
      fixes.push({
        pos: tablePos,
        type: tableNode.type,
        attrs: { ...tableNode.attrs, grid: newGrid },
      });
    }

    return false;
  });

  for (const fix of fixes) tr = tr.setNodeMarkup(fix.pos, fix.type, fix.attrs);
  return tr;
}

// ── Rule 4: pad rows narrower than table.grid with empty cells ───────────────

function padRowsToGrid(tr: Transaction): Transaction {
  interface PadFix { rowEndPos: number; cells: Node[] }
  const fixes: PadFix[] = [];
  let added = 0;

  tr.doc.descendants((tableNode, tablePos) => {
    if (tableNode.type.name !== "table") return true;

    const grid = tableGrid(tableNode);
    if (grid.length === 0) return false; // wait for extendGridToMaxRow next pass

    const cellType = tableNode.type.schema.nodes["tableCell"];
    const paragraphType = tableNode.type.schema.nodes["paragraph"];
    if (!cellType || !paragraphType) return false;

    tableNode.forEach((rowNode, rowOffset) => {
      let rowWidth = 0;
      rowNode.forEach((cellNode) => { rowWidth += cellGridSpan(cellNode); });
      if (rowWidth >= grid.length) return;

      const need = grid.length - rowWidth;
      const emptyCell = (gridSpan: number) => cellType.create({ gridSpan, vMerge: "none" }, paragraphType.create());
      const newCells = added + need > MAX_PADDING_CELLS ? [emptyCell(need)] : Array.from({ length: need }, () => emptyCell(1));
      added += newCells.length;
      const rowEndPos = tablePos + 1 + rowOffset + rowNode.nodeSize - 1;
      fixes.push({ rowEndPos, cells: newCells });
    });

    return false;
  });

  // Apply in descending position order so earlier inserts don't shift later positions.
  fixes.sort((a, b) => b.rowEndPos - a.rowEndPos);
  for (const fix of fixes) tr = tr.insert(fix.rowEndPos, fix.cells);
  return tr;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * ProseMirror plugin that runs `normalizeTables` on every transaction whose
 * doc changed. Returned transaction is appended (no separate dispatch needed,
 * no separate undo step generated).
 *
 * Document-validity only — editing-UX guards (cross-cell selection promotion,
 * Tab navigation, Backspace at empty-cell boundaries) live in a separate
 * plugin so the two concerns stay testable in isolation.
 */
export function tableIntegrityPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, _oldState, newState) {
      // Skip if no transaction changed the doc — saves a full descendants walk
      // on selection-only changes (which fire constantly during cursor moves).
      if (!transactions.some((t) => t.docChanged)) return null;
      const tr = normalizeTables(newState);
      if (!tr) return null;
      tr.setMeta(NORMALIZATION_META, true);
      if (transactions.some((t) => t.docChanged && t.getMeta(COLLAB_SYNC_META))) {
        tr.setMeta(COLLAB_SYNC_META, true);
      }
      return tr;
    },
  });
}
