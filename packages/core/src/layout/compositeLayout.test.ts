import { describe, it, expect } from "vitest";
import type { Node } from "prosemirror-model";
import { ServerEditor } from "../ServerEditor";
import { StarterKit } from "../extensions/StarterKit";
import { SourcedBlockExtension } from "../extensions/built-in/SourcedBlock";
import { createMeasurer } from "../test-utils";
import { layoutRegions } from "./compositeLayout";
import { CELL_INSET, tableLayout } from "../table/layout";

const CELL_PADDING_H = CELL_INSET.left;
const CELL_PADDING_V = CELL_INSET.top;

interface CellSpec {
  text?: string;
  paras?: string[];
  gridSpan?: number;
}

function cell(spec: CellSpec) {
  const paras = spec.paras ?? (spec.text !== undefined ? [spec.text] : [""]);
  return {
    type: "tableCell",
    attrs: {
      gridSpan: spec.gridSpan ?? 1,
      vMerge: "none",
      hMerge: "none",
      hAlign: "left",
      vAlign: "top",
      background: null,
      margins: null,
      borders: null,
    },
    content: paras.map((t) =>
      t ? { type: "paragraph", content: [{ type: "text", text: t }] } : { type: "paragraph" },
    ),
  };
}

/** Build a one-row table and return its first row node + absolute row position. */
function rowFixture(grid: number[], cells: CellSpec[]): { row: Node; rowNodePos: number; grid: number[] } {
  const content = {
    type: "doc",
    content: [
      {
        type: "table",
        attrs: { layout: "fixed", grid },
        content: [{ type: "tableRow", content: cells.map(cell) }],
      },
    ],
  };
  const editor = new ServerEditor({ extensions: [StarterKit.configure({ table: true })], content });
  let table: Node | null = null;
  let tablePos = -1;
  editor.getState().doc.descendants((n, p) => {
    if (n.type.name === "table") {
      table = n;
      tablePos = p;
      return false;
    }
    return true;
  });
  if (!table) throw new Error("no table");
  const t: Node = table;
  return { row: t.child(0), rowNodePos: tablePos + 1, grid: t.attrs["grid"] };
}

// availableWidth defaults to the grid sum, so columns scale by 1 and the
// geometry assertions read the raw grid widths. Scaling is covered separately.
const baseCtx = (grid: number[], rowNodePos: number, x = 50, availableWidth?: number) => ({
  x,
  columns: grid,
  availableWidth: availableWidth ?? grid.reduce((s, w) => s + w, 0),
  page: 0,
  rowNodePos,
  measurer: createMeasurer(),
});

/** A table row laid out as the engine lays a composite unit: its cells where the table places them. */
function layoutTableRowCells(row: Node, ctx: ReturnType<typeof baseCtx>) {
  const placements = tableLayout.regions({ node: row, pos: ctx.rowNodePos, data: { columns: ctx.columns } }, ctx.availableWidth);
  return layoutRegions(placements, { x: ctx.x, page: ctx.page, measurer: ctx.measurer, documentScope: {} });
}

describe("composite layout of a table row — geometry", () => {
  it("places cells at cumulative column x offsets with grid-derived widths", () => {
    const { row, rowNodePos, grid } = rowFixture([120, 80], [{ text: "A" }, { text: "B" }]);
    const { regions: cells } = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 50));

    expect(cells).toHaveLength(2);
    expect(cells[0]!.x).toBe(50); // ctx.x + columnX[0]
    expect(cells[0]!.width).toBe(120);
    expect(cells[1]!.x).toBe(50 + 120); // ctx.x + columnX[1]
    expect(cells[1]!.width).toBe(80);
  });

  it("scales columns to fill availableWidth — shrinks a wide grid, stretches a narrow one", () => {
    const { row, rowNodePos, grid } = rowFixture([100, 100, 100], [{ text: "A" }, { text: "B" }, { text: "C" }]);

    // Wide grid (300) shrunk into 150 → each column 50, no overflow past x+150.
    const shrunk = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 0, 150)).regions;
    expect(shrunk.map((c) => c.width)).toEqual([50, 50, 50]);
    const lastRight = shrunk[2]!.x + shrunk[2]!.width;
    expect(lastRight).toBeCloseTo(150, 5);

    // Narrow grid stretched to fill 600 → each column 200.
    const stretched = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 0, 600)).regions;
    expect(stretched.map((c) => c.width)).toEqual([200, 200, 200]);
  });

  it("a gridSpan>1 cell spans the summed column widths", () => {
    const { row, rowNodePos, grid } = rowFixture([100, 100, 100], [{ text: "AB", gridSpan: 2 }, { text: "C" }]);
    const { regions: cells } = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 0));

    expect(cells[0]!.width).toBe(200); // spans columns 0+1
    expect(cells[1]!.x).toBe(200); // third column starts after the span
    expect(cells[1]!.width).toBe(100);
  });

  it("cell x is absolute but cell y is relative to the row top (0)", () => {
    const { row, rowNodePos, grid } = rowFixture([100, 100], [{ text: "A" }, { text: "B" }]);
    const { regions: cells } = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 200));
    expect(cells[0]!.x).toBe(200);
    expect(cells.every((c) => c.y === 0)).toBe(true);
  });

  it("a cell's pos matches its node's absolute document position", () => {
    const { row, rowNodePos, grid } = rowFixture([100, 100], [{ text: "A" }, { text: "B" }]);
    const { regions: cells } = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 0));
    // first cell sits at rowNodePos + 1; second after the first cell's nodeSize.
    expect(cells[0]!.pos).toBe(rowNodePos + 1);
    expect(cells[1]!.pos).toBe(rowNodePos + 1 + row.child(0).nodeSize);
  });
});

describe("composite layout of a table row — height", () => {
  it("row height is driven by content and exceeds padding for a single line", () => {
    const { row, rowNodePos, grid } = rowFixture([100, 100], [{ text: "A" }, { text: "B" }]);
    const { height } = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 0));
    // one line of text plus top+bottom padding.
    expect(height).toBeGreaterThan(2 * CELL_PADDING_V);
  });

  it("row height equals the tallest cell (a multi-paragraph cell makes the row taller)", () => {
    const oneLine = rowFixture([100, 100], [{ text: "A" }, { text: "B" }]);
    const short = layoutTableRowCells(oneLine.row, baseCtx(oneLine.grid, oneLine.rowNodePos, 0)).height;

    const tall = rowFixture(
      [100, 100],
      [{ text: "A" }, { paras: ["line one", "line two", "line three"] }],
    );
    const tallHeight = layoutTableRowCells(tall.row, baseCtx(tall.grid, tall.rowNodePos, 0)).height;

    expect(tallHeight).toBeGreaterThan(short);
    // every cell fills the row height
    const { regions: cells } = layoutTableRowCells(tall.row, baseCtx(tall.grid, tall.rowNodePos, 0));
    expect(cells.every((c) => c.height === tallHeight)).toBe(true);
  });

  it("narrow columns wrap long text onto more lines → taller row", () => {
    const text = "the quick brown fox jumps over the lazy dog again and again";
    const wide = rowFixture([400], [{ text }]);
    const narrow = rowFixture([80], [{ text }]);
    const wideH = layoutTableRowCells(wide.row, baseCtx(wide.grid, wide.rowNodePos, 0)).height;
    const narrowH = layoutTableRowCells(narrow.row, baseCtx(narrow.grid, narrow.rowNodePos, 0)).height;
    expect(narrowH).toBeGreaterThan(wideH);
  });

  it("each cell's child blocks start below the top padding", () => {
    const { row, rowNodePos, grid } = rowFixture([100, 100], [{ text: "A" }, { text: "B" }]);
    const { regions: cells } = layoutTableRowCells(row, baseCtx(grid, rowNodePos, 30));
    const firstBlock = cells[0]!.blocks[0]!;
    expect(firstBlock.y).toBe(CELL_PADDING_V); // relative to row top
    expect(firstBlock.x).toBe(30 + CELL_PADDING_H); // absolute content x
  });
});

describe("composite layout of a table row — layout participation", () => {
  it("lays out a transparent node in a cell as its children, as the body flow does", () => {
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const editor = new ServerEditor({
      extensions: [StarterKit.configure({ table: true }), SourcedBlockExtension],
      content: {
        type: "doc",
        content: [
          {
            type: "table",
            attrs: { layout: "fixed", grid: [200] },
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableCell",
                    content: [
                      {
                        type: "sourcedBlock",
                        attrs: { instanceId: "src_1", kind: "clause", resourceId: "cl_1", versionId: "v1" },
                        content: [paragraph("First"), paragraph("Second")],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const doc = editor.getState().doc;
    const paragraphPositions: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === "paragraph") paragraphPositions.push(pos);
    });

    const rowNodePos = 1;
    const { regions: cells } = layoutTableRowCells(doc.child(0).child(0), baseCtx([200], rowNodePos));

    expect(cells[0]!.blocks.map((block) => block.nodePos)).toEqual(paragraphPositions);
    expect(cells[0]!.blocks.map((block) => block.node.type.name)).toEqual(["paragraph", "paragraph"]);
  });
});

describe("composite layout of a region an extension sizes with no size", () => {
  it("lays it out at no width rather than at NaN", () => {
    const { row, rowNodePos } = rowFixture([100], [{ text: "A" }]);
    const cellNode = row.child(0);
    const bad = Number.NaN;
    const { regions } = layoutRegions(
      [{ node: cellNode, pos: rowNodePos + 1, x: bad, width: bad, inset: { top: bad, right: bad, bottom: bad, left: bad } }],
      { x: 0, page: 1, measurer: createMeasurer(), documentScope: {} },
    );
    expect(regions.map((r) => [r.x, r.width, Number.isFinite(r.height)])).toEqual([[0, 0, true]]);
  });
});
