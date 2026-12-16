/**
 * Google Sheets API v4 reads as the Admin (scope spreadsheets.readonly, added to GOOGLE_SCOPES).
 * The app never writes to a Sheet.
 */
import { HTTPException } from "hono/http-exception";
import type { SheetTab } from "@scribe-ops/shared";
import type { Bindings } from "../env";
import { GoogleApiError, GoogleNotConnectedError, googleFetch } from "../google/token";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
/** Rows read per tab, header included. A roster beyond this is almost certainly the wrong tab. */
export const MAX_SHEET_ROWS = 5000;

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  tabs: SheetTab[];
}

/** Maps Google failures to API errors the web app explains (see features/sheets). */
function fail(err: unknown): never {
  if (err instanceof GoogleNotConnectedError) throw new HTTPException(409, { res: Response.json({ error: "google_not_connected", message: err.message }, { status: 409 }) });
  if (err instanceof GoogleApiError) {
    const body = err.body;
    const code =
      err.status === 404
        ? "sheet_not_found"
        : err.status === 403 && /SCOPE_INSUFFICIENT|insufficient.*scope/i.test(body)
          ? "google_missing_scope"
          : err.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(body)
            ? "sheets_api_disabled"
            : err.status === 403
              ? "sheet_no_access"
              : err.status === 400 && /Unable to parse range/i.test(body)
                ? "sheet_tab_not_found"
                : "google_error";
    const status = code === "google_error" ? 502 : 422;
    throw new HTTPException(status, { res: Response.json({ error: code }, { status }) });
  }
  throw err;
}

export async function getSpreadsheet(env: Bindings, orgId: string, spreadsheetId: string): Promise<SpreadsheetMeta> {
  const fields = "spreadsheetId,properties.title,sheets.properties(sheetId,title,index,sheetType,gridProperties.rowCount)";
  try {
    const res = await googleFetch(env, orgId, `${BASE}/${encodeURIComponent(spreadsheetId)}?fields=${encodeURIComponent(fields)}`);
    const json = (await res.json()) as {
      spreadsheetId: string;
      properties: { title: string };
      sheets?: { properties: { sheetId: number; title: string; index: number; sheetType?: string; gridProperties?: { rowCount?: number } } }[];
    };
    const tabs = (json.sheets ?? [])
      .map((s) => s.properties)
      .filter((p) => (p.sheetType ?? "GRID") === "GRID")
      .sort((a, b) => a.index - b.index)
      .map((p) => ({ sheetId: p.sheetId, title: p.title, rowCount: p.gridProperties?.rowCount ?? 0 }));
    return { spreadsheetId: json.spreadsheetId, title: json.properties.title, tabs };
  } catch (err) {
    fail(err);
  }
}

/** A1 range for a whole tab: the title quoted, with ' doubled. */
export function tabRange(title: string, rows = MAX_SHEET_ROWS): string {
  return `'${title.replace(/'/g, "''")}'!1:${rows}`;
}

/** All cell values of a tab as displayed in Sheets (formatted strings), row-major. */
export async function getTabValues(env: Bindings, orgId: string, spreadsheetId: string, sheetId: number): Promise<{ title: string; values: string[][]; spreadsheetTitle: string }> {
  // Resolve the tab by gid each time, so renaming a tab doesn't break the source.
  const meta = await getSpreadsheet(env, orgId, spreadsheetId);
  const tab = meta.tabs.find((t) => t.sheetId === sheetId);
  if (!tab) throw new HTTPException(422, { res: Response.json({ error: "sheet_tab_not_found" }, { status: 422 }) });
  const qs = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "FORMATTED_VALUE" });
  try {
    const res = await googleFetch(env, orgId, `${BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(tabRange(tab.title))}?${qs}`);
    const json = (await res.json()) as { values?: unknown[][] };
    return { title: tab.title, spreadsheetTitle: meta.title, values: (json.values ?? []).map((row) => row.map((v) => (v == null ? "" : String(v)))) };
  } catch (err) {
    fail(err);
  }
}
