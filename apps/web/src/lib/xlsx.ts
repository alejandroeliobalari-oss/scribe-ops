/**
 * Reads the cells of an Excel workbook (.xlsx) in the browser, with no library: an .xlsx is a
 * zip of XML files, unzipped here with the browser's DecompressionStream. Returns each sheet's
 * cells as text. Dates and times come back as Excel serial numbers (e.g. "46374.375"); the
 * import reads those. Formulas give their last saved value. Old .xls files aren't supported.
 */

export interface WorkbookSheet {
  name: string;
  rows: string[][];
}

const MAX_ROWS = 20_000;
const MAX_COLS = 100;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Files in a zip, by name, read lazily from the central directory. */
function zipEntries(buf: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not_xlsx");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, () => Promise<Uint8Array>>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("not_xlsx");
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    out.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const raw = buf.subarray(start, start + size);
      if (method === 0) return raw;
      if (method === 8) return inflateRaw(raw);
      throw new Error("not_xlsx");
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const xml = async (entries: Map<string, () => Promise<Uint8Array>>, name: string) => {
  const get = entries.get(name);
  return get ? new DOMParser().parseFromString(new TextDecoder().decode(await get()), "application/xml") : null;
};

/** "AB12" -> column index 27. */
function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const byTag = (el: Element | Document, tag: string) => Array.from(el.getElementsByTagNameNS("*", tag));
const textOf = (el: Element) => byTag(el, "t").map((t) => t.textContent ?? "").join("");

export async function readXlsx(file: Blob): Promise<WorkbookSheet[]> {
  const entries = zipEntries(new Uint8Array(await file.arrayBuffer()));
  const workbook = await xml(entries, "xl/workbook.xml");
  if (!workbook) throw new Error("not_xlsx");
  const rels = await xml(entries, "xl/_rels/workbook.xml.rels");
  const targets = new Map(rels ? byTag(rels, "Relationship").map((r) => [r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? ""]) : []);
  const strings = await xml(entries, "xl/sharedStrings.xml");
  const shared = strings ? byTag(strings, "si").map(textOf) : [];

  const sheets: WorkbookSheet[] = [];
  for (const [i, s] of byTag(workbook, "sheet").entries()) {
    const rid = s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? s.getAttribute("r:id") ?? "";
    let target = targets.get(rid) ?? `worksheets/sheet${i + 1}.xml`;
    target = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    const doc = await xml(entries, target);
    if (!doc) continue;
    const rows: string[][] = [];
    for (const row of byTag(doc, "row").slice(0, MAX_ROWS + 1)) {
      const r = Number(row.getAttribute("r") ?? rows.length + 1) - 1;
      const cells: string[] = [];
      for (const c of byTag(row, "c")) {
        const ref = c.getAttribute("r");
        const col = ref ? colIndex(ref) : cells.length;
        if (col >= MAX_COLS) continue;
        const type = c.getAttribute("t");
        const v = byTag(c, "v")[0]?.textContent ?? "";
        cells[col] = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? textOf(c) : type === "b" ? (v === "1" ? "TRUE" : "FALSE") : v;
      }
      rows[r] = Array.from(cells, (x) => x ?? "");
    }
    sheets.push({ name: s.getAttribute("name") ?? `Sheet ${i + 1}`, rows: Array.from(rows, (x) => x ?? []).filter((r) => r.some((c) => c.trim() !== "")) });
  }
  return sheets;
}
