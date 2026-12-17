/**
 * Customer Data Export (SAA11): every table the org owns, one CSV each, in a zip, for a
 * customer who is leaving (contracts require it). Secrets are left out: sessions, the
 * Google connection's tokens, Booking Link token hashes and Google account ids.
 * Preference documents are listed (names and sizes); their files stay in R2.
 */
import { getTableConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { toCsv, type ExportCell } from "@scribe-ops/shared";
import { schema } from "../db/client";
import { zip } from "./zip";

/** Tables never exported, and columns blanked out of the rest. */
const SKIP_TABLES = new Set(["sessions", "google_connections"]);
const SKIP_COLUMNS: Record<string, string[]> = {
  users: ["google_sub"],
  intro_meetings: ["booking_token_hash"],
};

/** Child tables without org_id: filtered through their parent. */
const VIA_PARENT: Record<string, string> = {
  manager_divisions: "division_id IN (SELECT id FROM divisions WHERE org_id = ?1)",
  provider_sites: "provider_id IN (SELECT id FROM providers WHERE org_id = ?1)",
  site_trainings: "scribe_id IN (SELECT id FROM scribes WHERE org_id = ?1)",
  scribe_divisions: "scribe_id IN (SELECT id FROM scribes WHERE org_id = ?1)",
};

export function exportedTables(): { name: string; where: string; columns: string[] }[] {
  const out: { name: string; where: string; columns: string[] }[] = [];
  for (const value of Object.values(schema)) {
    let cfg: ReturnType<typeof getTableConfig>;
    try {
      cfg = getTableConfig(value as SQLiteTable);
    } catch {
      continue;
    }
    if (!cfg?.name || SKIP_TABLES.has(cfg.name)) continue;
    const cols = cfg.columns.map((c) => c.name).filter((c) => !(SKIP_COLUMNS[cfg.name] ?? []).includes(c));
    const where = cfg.name === "orgs" ? "id = ?1" : cols.includes("org_id") ? "org_id = ?1" : VIA_PARENT[cfg.name];
    if (!where) continue;
    out.push({ name: cfg.name, where, columns: cols });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function customerExport(d1: D1Database, orgId: string, now = new Date()): Promise<Uint8Array> {
  const tables = exportedTables();
  const files: { name: string; data: string }[] = [];
  for (const t of tables) {
    const res = await d1.prepare(`SELECT ${t.columns.map((c) => `"${c}"`).join(", ")} FROM "${t.name}" WHERE ${t.where}`).bind(orgId).all<Record<string, unknown>>();
    const rows = (res.results ?? []).map((r) => t.columns.map((c): ExportCell => {
      const v = r[c];
      return v === null || v === undefined ? null : typeof v === "number" || typeof v === "boolean" ? v : String(v);
    }));
    files.push({ name: `${t.name}.csv`, data: toCsv({ columns: t.columns, rows }) });
  }
  files.unshift({
    name: "README.txt",
    data: [
      "Roster data export",
      `Created ${now.toISOString()}`,
      "",
      "One CSV per table, with every row your organization owns.",
      "Times are UTC (ISO 8601). Money columns ending in _cents are in cents.",
      "Left out on purpose: sign-in sessions, Google connection tokens and booking link secrets.",
      "Preference documents are listed in preference_documents.csv; ask for the files themselves if you need them.",
    ].join("\r\n"),
  });
  return zip(files, now);
}
