/**
 * The export helper every page uses for downloads (workstream 2). Two sources:
 * - a named dataset the API builds and scopes (shifts, scribes, providers, sites, time off, hours);
 * - any table a page already has on screen (ExportTable), built in the browser.
 * Each can be saved as CSV or opened as a new Google Sheet in the connected Google account.
 * Pages normally use <ExportButton /> from features/export instead of calling these directly.
 */
import { exportFileName, toCsv, type ExportDataset, type ExportParams, type ExportTable, type SheetsExportResult } from "@scribe-ops/shared";
import { API_URL, ApiError, post } from "@/lib/api";

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const query = (params: ExportParams = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]));
  return q.size ? `?${q}` : "";
};

/** Downloads a table built in the browser as CSV (with a BOM so Excel reads accents right). */
export function downloadTable(table: ExportTable) {
  saveBlob(new Blob(["\uFEFF", toCsv(table)], { type: "text/csv;charset=utf-8" }), exportFileName(table.title));
}

/** Downloads a file the API builds (CSV dataset or the full data zip), keeping the name the API gives it. */
export async function downloadFromApi(path: string, fallbackName: string) {
  const res = await fetch(`${API_URL}${path}`, { credentials: "include" });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  const name = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? fallbackName;
  saveBlob(await res.blob(), name);
}

export function downloadDataset(dataset: ExportDataset, params?: ExportParams) {
  return downloadFromApi(`/api/export/${dataset}${query(params)}`, `${dataset}.csv`);
}

export function datasetToSheets(dataset: ExportDataset, params?: ExportParams) {
  return post<SheetsExportResult>(`/api/export/${dataset}/sheets${query(params)}`);
}

export function tableToSheets(table: ExportTable) {
  return post<SheetsExportResult>("/api/export/sheets", table);
}

export function downloadCustomerData() {
  return downloadFromApi("/api/export/customer.zip", "roster-data.zip");
}

/** Plain words for export failures. */
export function exportErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const code = (e.body as { error?: string } | null)?.error;
    switch (code) {
      case "google_not_connected":
        return "Connect your Google account in Settings to open exports in Google Sheets. CSV downloads work without it.";
      case "google_missing_scope":
        return "Google hasn't allowed Roster to create spreadsheets yet. Reconnect Google in Settings, then try again.";
      case "sheets_api_disabled":
        return "The Google Sheets API isn't turned on for Roster's Google Cloud project.";
      case "google_error":
        return "Google didn't answer. Try again in a minute.";
      case "forbidden":
      case "not_found":
        return "You don't have access to that export.";
    }
    return `The export didn't work (error ${e.status}). Try again.`;
  }
  return "Something went wrong. Check your connection and try again.";
}
