/**
 * A face's vertical metrics, per em, from its `hhea` table: what a line of it
 * is made of. Word's single line is ascent + descent + line gap, the font's
 * own line spacing; canvas measurement reports the first two and never the gap.
 */
export interface VerticalMetrics {
  ascent: number;
  /** Below the baseline, positive. */
  descent: number;
  lineGap: number;
}

/** Metrics per em at a size: the same face's, in px. */
export function verticalMetricsAt(metrics: VerticalMetrics, px: number): VerticalMetrics {
  return { ascent: metrics.ascent * px, descent: metrics.descent * px, lineGap: metrics.lineGap * px };
}

const SFNT_TRUETYPE = 0x00010000;
const SFNT_TRUE = 0x74727565; // "true", Apple's TrueType tag
const SFNT_OPENTYPE = 0x4f54544f; // "OTTO"
const WOFF = 0x774f4646; // "wOFF"
const HEAD = 0x68656164;
const HHEA = 0x68686561;

/**
 * The vertical metrics of a TrueType, OpenType or WOFF font, or null for bytes
 * this cannot read: WOFF2, whose tables need a Brotli decoder the platform
 * does not have, or anything that is not a font.
 */
export async function readVerticalMetrics(bytes: ArrayBuffer): Promise<VerticalMetrics | null> {
  try {
    const view = new DataView(bytes);
    const flavour = view.getUint32(0);
    const tables =
      flavour === WOFF ? await woffTables(view)
      : flavour === SFNT_TRUETYPE || flavour === SFNT_TRUE || flavour === SFNT_OPENTYPE ? sfntTables(view)
      : null;
    const head = tables?.get(HEAD);
    const hhea = tables?.get(HHEA);
    if (!head || !hhea) return null;
    const unitsPerEm = head.getUint16(18);
    if (unitsPerEm === 0) return null;
    return {
      ascent: hhea.getInt16(4) / unitsPerEm,
      descent: -hhea.getInt16(6) / unitsPerEm,
      lineGap: hhea.getInt16(8) / unitsPerEm,
    };
  } catch {
    // A truncated or malformed font reads past its end: it has no metrics to give.
    return null;
  }
}

/** The `head` and `hhea` tables of a plain sfnt. */
function sfntTables(view: DataView): Map<number, DataView> {
  const tables = new Map<number, DataView>();
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 12 + 16 * i;
    const tag = view.getUint32(record);
    if (tag !== HEAD && tag !== HHEA) continue;
    tables.set(tag, new DataView(view.buffer, view.byteOffset + view.getUint32(record + 8), view.getUint32(record + 12)));
  }
  return tables;
}

/** The `head` and `hhea` tables of a WOFF, each inflated where it was compressed. */
async function woffTables(view: DataView): Promise<Map<number, DataView>> {
  const tables = new Map<number, DataView>();
  for (let i = 0; i < view.getUint16(12); i++) {
    const record = 44 + 20 * i;
    const tag = view.getUint32(record);
    if (tag !== HEAD && tag !== HHEA) continue;
    const offset = view.getUint32(record + 4);
    const stored = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    const data = new Uint8Array(view.buffer, view.byteOffset + offset, stored);
    // A table WOFF stores at its own length is uncompressed.
    const table = stored < length ? await inflate(data) : data.slice().buffer;
    tables.set(tag, new DataView(table));
  }
  return tables;
}

async function inflate(data: Uint8Array): Promise<ArrayBuffer> {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Response(stream).arrayBuffer();
}
