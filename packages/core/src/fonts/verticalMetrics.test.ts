import { describe, expect, it } from "vitest";
import { readVerticalMetrics } from "./verticalMetrics";

/** A font holding only the two tables a line's height is read from. */
function sfnt(metrics: { unitsPerEm: number; ascender: number; descender: number; lineGap: number }, flavour = 0x00010000): ArrayBuffer {
  const head = new DataView(new ArrayBuffer(54));
  head.setUint16(18, metrics.unitsPerEm);
  const hhea = new DataView(new ArrayBuffer(36));
  hhea.setInt16(4, metrics.ascender);
  hhea.setInt16(6, metrics.descender);
  hhea.setInt16(8, metrics.lineGap);
  const tables: Array<[string, DataView]> = [["head", head], ["hhea", hhea]];
  const out = new DataView(new ArrayBuffer(12 + 16 * tables.length + 54 + 36));
  out.setUint32(0, flavour);
  out.setUint16(4, tables.length);
  let offset = 12 + 16 * tables.length;
  tables.forEach(([tag, data], i) => {
    const record = 12 + 16 * i;
    for (let c = 0; c < 4; c++) out.setUint8(record + c, tag.charCodeAt(c));
    out.setUint32(record + 8, offset);
    out.setUint32(record + 12, data.byteLength);
    new Uint8Array(out.buffer).set(new Uint8Array(data.buffer), offset);
    offset += data.byteLength;
  });
  return out.buffer;
}

/** The same tables as a WOFF, each zlib-compressed. */
async function woff(metrics: Parameters<typeof sfnt>[0]): Promise<ArrayBuffer> {
  const plain = new DataView(sfnt(metrics));
  const tables: Array<{ tag: number; data: Uint8Array }> = [];
  for (let i = 0; i < plain.getUint16(4); i++) {
    const record = 12 + 16 * i;
    const start = plain.getUint32(record + 8);
    tables.push({ tag: plain.getUint32(record), data: new Uint8Array(plain.buffer, start, plain.getUint32(record + 12)) });
  }
  const compressed = await Promise.all(tables.map(async ({ data }) =>
    new Uint8Array(await new Response(new Blob([data.slice()]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer())));
  const size = 44 + 20 * tables.length + compressed.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new DataView(new ArrayBuffer(size));
  out.setUint32(0, 0x774f4646); // wOFF
  out.setUint16(12, tables.length);
  let offset = 44 + 20 * tables.length;
  tables.forEach(({ tag, data }, i) => {
    const record = 44 + 20 * i;
    const body = compressed[i] ?? new Uint8Array();
    out.setUint32(record, tag);
    out.setUint32(record + 4, offset);
    out.setUint32(record + 8, body.byteLength);
    out.setUint32(record + 12, data.byteLength);
    new Uint8Array(out.buffer).set(body, offset);
    offset += body.byteLength;
  });
  return out.buffer;
}

const ARIAL = { unitsPerEm: 2048, ascender: 1854, descender: -434, lineGap: 67 };

describe("a face's vertical metrics, per em, from its hhea table", () => {
  it("reads a TrueType font's ascent, descent and line gap", async () => {
    expect(await readVerticalMetrics(sfnt(ARIAL))).toEqual({ ascent: 1854 / 2048, descent: 434 / 2048, lineGap: 67 / 2048 });
  });

  it("reads an OpenType font's the same way", async () => {
    expect(await readVerticalMetrics(sfnt(ARIAL, 0x4f54544f))).toEqual({ ascent: 1854 / 2048, descent: 434 / 2048, lineGap: 67 / 2048 });
  });

  it("reads a WOFF font's compressed tables", async () => {
    expect(await readVerticalMetrics(await woff(ARIAL))).toEqual({ ascent: 1854 / 2048, descent: 434 / 2048, lineGap: 67 / 2048 });
  });

  it("knows nothing of a WOFF2 font, whose tables need a decoder the platform lacks", async () => {
    const bytes = new DataView(new ArrayBuffer(48));
    bytes.setUint32(0, 0x774f4632); // wOF2
    expect(await readVerticalMetrics(bytes.buffer)).toBeNull();
  });

  it("knows nothing of bytes that are not a font, or a font missing a table", async () => {
    expect(await readVerticalMetrics(new ArrayBuffer(8))).toBeNull();
    expect(await readVerticalMetrics(new TextEncoder().encode("not a font at all, really").buffer)).toBeNull();
  });
});
