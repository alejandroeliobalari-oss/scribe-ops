/**
 * "Open in Google Sheets" (MET1): writes an ExportTable to a new spreadsheet in the connected
 * Google account's Drive. Needs the drive.file scope (GOOGLE_SCOPES), which only reaches files
 * Roster itself creates. Values are written RAW, so text that looks like a formula stays text.
 */
import { HTTPException } from "hono/http-exception";
import type { ExportTable, SheetsExportResult } from "@scribe-ops/shared";
import type { Bindings } from "../env";
import { GoogleApiError, GoogleNotConnectedError, googleFetch } from "../google/token";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const TAB = "Data";

function fail(err: unknown): never {
  if (err instanceof GoogleNotConnectedError) throw new HTTPException(409, { res: Response.json({ error: "google_not_connected" }, { status: 409 }) });
  if (err instanceof GoogleApiError) {
    const code =
      err.status === 403 && /SCOPE_INSUFFICIENT|insufficient.*scope/i.test(err.body)
        ? "google_missing_scope"
        : err.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(err.body)
          ? "sheets_api_disabled"
          : "google_error";
    const status = code === "google_error" ? 502 : 422;
    throw new HTTPException(status, { res: Response.json({ error: code }, { status }) });
  }
  throw err;
}

export async function exportToSheets(env: Bindings, orgId: string, table: ExportTable): Promise<SheetsExportResult> {
  try {
    const res = await googleFetch(env, orgId, BASE, {
      method: "POST",
      body: JSON.stringify({
        properties: { title: `Roster · ${table.title}` },
        sheets: [{ properties: { title: TAB, gridProperties: { frozenRowCount: 1 } } }],
      }),
    });
    const created = (await res.json()) as { spreadsheetId: string; spreadsheetUrl: string };
    const values = [table.columns, ...table.rows.map((r) => r.map((v) => (v === null ? "" : v)))];
    await googleFetch(env, orgId, `${BASE}/${created.spreadsheetId}/values/${encodeURIComponent(`${TAB}!A1`)}?valueInputOption=RAW`, {
      method: "PUT",
      body: JSON.stringify({ range: `${TAB}!A1`, majorDimension: "ROWS", values }),
    });
    return { spreadsheetId: created.spreadsheetId, url: created.spreadsheetUrl };
  } catch (err) {
    fail(err);
  }
}
