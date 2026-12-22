/**
 * One marked row in every company-owned table, for the tenant isolation test (docs/adr/0069).
 * The seed only fills the directory; this walks the Drizzle schema and adds a row per table for a
 * company, so every one of the ~180 tables has data a route could leak. A table is company-owned
 * when it has org_id, or a foreign key to a company-owned table (e.g. a Shift's child rows).
 * Every id and free-text value carries the company's marker ("mkb_..." for company B), so a leak
 * shows up as the marker in an answer, whatever the table.
 */
import { getTableConfig, SQLiteTable, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as schema from "../db/schema";

export interface FillResult {
  /** Table name -> id of the marked row (its primary key when that is a single text column). */
  ids: Map<string, string>;
  /** Tables that couldn't take a row, with the reason (kept small; the test checks the count). */
  skipped: Map<string, string>;
  /** Company-owned tables found in the schema. */
  owned: string[];
}

type Config = ReturnType<typeof getTableConfig>;

const tables: Config[] = (Object.values(schema) as unknown[])
  .filter((v): v is SQLiteTable => v instanceof SQLiteTable)
  .map((t) => getTableConfig(t));

/** Tables that are not any company's data: sign-in plumbing and whole-app ops. */
const GLOBAL = new Set(["orgs", "sessions", "oauth_states", "rate_limits", "job_runs", "job_org_cursors", "auth_handoffs", "staff_sessions", "invite_codes", "invite_code_uses", "owner_log"]);

function fks(t: Config) {
  return t.foreignKeys.map((fk) => {
    const r = fk.reference();
    return { columns: r.columns.map((c) => c.name), table: getTableConfig(r.foreignTable).name, foreignColumns: r.foreignColumns.map((c) => c.name) };
  });
}

/** Company-owned tables, parents before children. */
export function ownedTables(): Config[] {
  const byName = new Map(tables.map((t) => [t.name, t]));
  const owned = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tables) {
      if (owned.has(t.name) || GLOBAL.has(t.name)) continue;
      const has = t.columns.some((c) => c.name === "org_id") || fks(t).some((f) => f.table !== t.name && owned.has(f.table) && t.columns.find((c) => c.name === f.columns[0])?.notNull);
      if (has) owned.add(t.name), (grew = true);
    }
  }
  const out: Config[] = [];
  const seen = new Set<string>();
  const visit = (name: string, path: Set<string>) => {
    if (seen.has(name) || path.has(name) || !owned.has(name)) return;
    path.add(name);
    for (const f of fks(byName.get(name)!)) visit(f.table, path);
    seen.add(name);
    out.push(byName.get(name)!);
  };
  for (const n of owned) visit(n, new Set());
  return out;
}

const DATE_TIME = /(At|_at)$/;
const DATE = /(On|_on|Date|_date|Day|_day|From|_from|Until|_until|start|end|Start|End|week|Week|_to)$/;
const TIME = /(Time|_time|Hour|_hour)$/;
const MONTH = /(month|Month)$/;

function value(col: SQLiteColumn, table: string, mark: string, now: Date): unknown {
  const kind = col.columnType;
  if (kind === "SQLiteBoolean") return 0;
  if (kind === "SQLiteTimestamp") return now.getTime();
  if (kind === "SQLiteInteger" || kind === "SQLiteBaseInteger" || kind === "SQLiteBigInt") return 1;
  if (kind === "SQLiteReal" || kind.startsWith("SQLiteNumeric")) return 1;
  if (kind === "SQLiteTextJson" || kind === "SQLiteBlobJson") return col.notNull ? "[]" : null;
  if (kind === "SQLiteBlobBuffer") return null;
  const enums = (col as unknown as { enumValues?: string[] }).enumValues;
  if (enums?.length) return enums[0];
  const n = col.name;
  if (DATE_TIME.test(n)) return now.toISOString();
  if (MONTH.test(n)) return now.toISOString().slice(0, 7);
  if (TIME.test(n)) return "09:00";
  if (DATE.test(n)) return now.toISOString().slice(0, 10);
  if (/email/.test(n)) return `${mark}_${table}_${n}@marker.test`;
  if (/(timezone|time_zone)$/.test(n)) return "America/New_York";
  if (/phone/.test(n)) return "+15555550100";
  if (/(color|colour)$/.test(n)) return "teal";
  if (/(url|link)$/.test(n)) return `https://example.test/${mark}_${table}`;
  return `${mark}_${table}_${n}`;
}

/**
 * Adds one marked row per company-owned table for `orgId`. `mark` must be unique to the company
 * (e.g. "mkb"); ids come out as `${mark}_${table}`.
 */
export async function fillCompany(DB: D1Database, orgId: string, mark: string, now = new Date()): Promise<FillResult> {
  const ids = new Map<string, string>();
  const skipped = new Map<string, string>();
  const owned = ownedTables();
  for (const t of owned) {
    const row: Record<string, unknown> = {};
    const tFks = fks(t);
    let missingParent: string | null = null;
    for (const col of t.columns) {
      const n = col.name;
      if (n === "org_id") {
        row[n] = orgId;
        continue;
      }
      const fk = tFks.find((f) => f.columns.includes(n));
      if (fk) {
        const parent = fk.table === "orgs" ? orgId : fk.table === t.name ? null : ids.get(fk.table) ?? null;
        if (parent === null && col.notNull) missingParent = fk.table;
        // A foreign key to a non-id column (rare) gets the parent's marker, which may not match: then the insert reports it.
        row[n] = parent;
        continue;
      }
      if (col.primary && (col.columnType === "SQLiteText")) {
        row[n] = `${mark}_${t.name}`;
        continue;
      }
      if (col.hasDefault && !col.primary) continue;
      const v = value(col, t.name, mark, now);
      // Optional columns get only marked text: an optional date such as deleted_at or archived_at would hide the row.
      if (!col.notNull && !(typeof v === "string" && v.startsWith(mark))) continue;
      row[n] = v;
    }
    if (missingParent) {
      skipped.set(t.name, `no row in ${missingParent}`);
      continue;
    }
    const cols = Object.keys(row);
    const sql = `INSERT INTO "${t.name}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
    try {
      await DB.prepare(sql).bind(...cols.map((c) => row[c] as string | number | null)).run();
      const pk = t.columns.find((c) => c.primary);
      ids.set(t.name, pk && typeof row[pk.name] === "string" ? (row[pk.name] as string) : `${mark}_${t.name}`);
    } catch (err) {
      skipped.set(t.name, String((err as Error).message).slice(0, 160));
    }
  }
  return { ids, skipped, owned: owned.map((t) => t.name) };
}
