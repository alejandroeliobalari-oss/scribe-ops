/**
 * Exports (workstream 2: Humanity cutover and data export). Every download in Roster goes
 * through these: a list page builds an ExportTable and calls the web helper
 * (apps/web/src/lib/export.ts), or asks the API for a named dataset.
 */
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const month = z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM");

export type ExportCell = string | number | boolean | null;

/** One table to download as CSV or open as a new Google Sheet. */
export const ExportTable = z.object({
  title: z.string().trim().min(1).max(120),
  columns: z.array(z.string().max(120)).min(1).max(60),
  rows: z.array(z.array(z.union([z.string().max(5000), z.number(), z.boolean(), z.null()]))).max(20_000),
});
export type ExportTable = z.infer<typeof ExportTable>;

/** Named datasets the API builds, scoped to what the signed-in manager may see. */
export const EXPORT_DATASETS = ["shifts", "scribes", "providers", "sites", "time_off", "hours_by_scribe"] as const;
export const ExportDataset = z.enum(EXPORT_DATASETS);
export type ExportDataset = z.infer<typeof ExportDataset>;

export const EXPORT_DATASET_LABELS: Record<ExportDataset, string> = {
  shifts: "Shifts",
  scribes: "Scribes",
  providers: "Providers",
  sites: "Sites",
  time_off: "Approved time off",
  hours_by_scribe: "Hours by scribe",
};

/** from/to bound Shifts and hours; month picks the Time Off month. Ignored by datasets that don't use them. */
export const ExportParams = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  month: month.optional(),
});
export type ExportParams = z.infer<typeof ExportParams>;

export interface SheetsExportResult {
  spreadsheetId: string;
  url: string;
}

/**
 * A cell as CSV text. Text starting with = + - @ (or a tab/CR) is prefixed with ' so
 * Excel and Sheets never run it as a formula (CSV injection).
 */
export function csvCell(v: ExportCell): string {
  if (v === null) return "";
  let s = typeof v === "string" ? v : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with a header row and CRLF line ends. */
export function toCsv(table: Pick<ExportTable, "columns" | "rows">): string {
  return [table.columns, ...table.rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** A safe file name from a title, e.g. "Shifts 2026-12" -> "shifts-2026-12". */
export function exportFileName(title: string, ext = "csv"): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "export";
  return `${base}.${ext}`;
}

/**
 * Parses CSV text (RFC 4180: quoted fields, doubled quotes, CRLF or LF, a leading BOM).
 * Blank lines are dropped. Used for Humanity exports.
 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}
