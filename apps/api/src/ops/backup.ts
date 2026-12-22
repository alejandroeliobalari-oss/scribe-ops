/**
 * Database backups (SEC1, docs/adr/0016, restore steps in docs/runbooks/restore.md).
 *
 * - Nightly (with the 07:00 UTC cron): every table as SQL, gzipped, to R2 under backups/,
 *   kept KEEP_DAYS days. Uses the BACKUPS bucket, else DOCS under _backups/, else records
 *   "no_storage" (D1 Time Travel still allows restoring the last days).
 * - Download (Settings > Security): one org's rows only, as SQL, so a backup never hands one
 *   org another org's data (SAA7). Sessions and Google tokens are left out.
 *
 * The file restores into a fresh database that has had the migrations applied:
 * `wrangler d1 execute <db> --remote --file backup.sql`.
 */
import { desc, eq, lt } from "drizzle-orm";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";

export const KEEP_DAYS = 30;
/** Never copied: migration bookkeeping, Cloudflare internals and short-lived counters. */
const SKIP_TABLES = new Set(["d1_migrations", "rate_limits", "chat_search_keys"]);
/** The chat search index (docs/adr/0062) and its FTS5 inner tables: rebuilt by triggers on restore. */
const isSearchIndex = (name: string) => name === "chat_messages_fts" || name.startsWith("chat_messages_fts_");
/**
 * Left out of an org's download: secrets that only matter on the server (sign-ins, Google tokens,
 * one-time codes, support sessions) and Roster staff's own records about the company (docs/adr/0071).
 */
export const SECRET_TABLES = new Set(["sessions", "google_connections", "rule_inboxes", "auth_handoffs", "support_sessions", "staff_sessions", "invite_codes", "invite_code_uses", "owner_log"]);

type Value = string | number | bigint | null | ArrayBuffer | number[] | Uint8Array;

export function sqlValue(v: Value | boolean | undefined): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "string") return `'${v.replace(/'/g, "''")}'`;
  const bytes = v instanceof ArrayBuffer ? new Uint8Array(v) : Uint8Array.from(v as ArrayLike<number>);
  return `X'${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}'`;
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

export async function listTables(d1: D1Database): Promise<string[]> {
  const { results } = await d1
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name")
    .all<{ name: string }>();
  return results.map((r) => r.name).filter((n) => !SKIP_TABLES.has(n) && !isSearchIndex(n));
}

async function columnsOf(d1: D1Database, table: string): Promise<string[]> {
  const { results } = await d1.prepare(`PRAGMA table_info(${ident(table)})`).all<{ name: string }>();
  return results.map((r) => r.name);
}

/** How to pick one org's rows from a table, or null when the table can't be tied to an org. */
async function orgFilter(d1: D1Database, table: string, cols: Map<string, string[]>): Promise<{ where: string; binds: number } | null> {
  if (table === "orgs") return { where: `"id" = ?1`, binds: 1 };
  if (cols.get(table)?.includes("org_id")) return { where: `"org_id" = ?1`, binds: 1 };
  // A child table (e.g. manager_divisions): follow its foreign keys to a parent that has org_id.
  const { results } = await d1.prepare(`PRAGMA foreign_key_list(${ident(table)})`).all<{ table: string; from: string; to: string }>();
  for (const fk of results) {
    if (cols.get(fk.table)?.includes("org_id")) {
      return { where: `${ident(fk.from)} IN (SELECT ${ident(fk.to || "id")} FROM ${ident(fk.table)} WHERE "org_id" = ?1)`, binds: 1 };
    }
  }
  return null;
}

export interface Dump {
  sql: string;
  tables: number;
  rows: number;
}

/** The database (or one org's part of it) as SQL statements. */
export async function dumpDatabase(d1: D1Database, opts: { orgId?: string; now?: Date } = {}): Promise<Dump> {
  const tables = await parentsFirst(d1, await listTables(d1));
  const cols = new Map<string, string[]>();
  for (const t of tables) cols.set(t, await columnsOf(d1, t));
  const deletes: string[] = [];
  const inserts: string[] = [];
  let rows = 0;
  let count = 0;
  for (const t of tables) {
    let stmt = d1.prepare(`SELECT * FROM ${ident(t)}`);
    if (opts.orgId) {
      if (SECRET_TABLES.has(t)) continue;
      const f = await orgFilter(d1, t, cols);
      if (!f) continue;
      stmt = d1.prepare(`SELECT * FROM ${ident(t)} WHERE ${f.where}`).bind(opts.orgId);
    }
    const raw = await stmt.raw<Value[]>({ columnNames: true });
    const [names, ...data] = raw as unknown as [string[], ...Value[][]];
    count++;
    if (!opts.orgId) deletes.push(`DELETE FROM ${ident(t)};`);
    if (!data.length) continue;
    const colList = (names ?? cols.get(t) ?? []).map(ident).join(", ");
    for (const r of data) inserts.push(`INSERT INTO ${ident(t)} (${colList}) VALUES (${r.map(sqlValue).join(", ")});`);
    rows += data.length;
  }
  const header = [
    `-- Roster backup ${(opts.now ?? new Date()).toISOString()}${opts.orgId ? ` (org ${opts.orgId} only)` : ""}`,
    "-- Restore into a database with the migrations applied: wrangler d1 execute <db> --remote --file <this file>",
    "PRAGMA defer_foreign_keys = on;",
  ];
  // Every DELETE (children first) before any INSERT (parents first), so foreign keys hold even
  // where the restore doesn't defer them, and ON DELETE CASCADE can't remove restored rows.
  return { sql: [...header, ...deletes.reverse(), ...inserts, ""].join("\n"), tables: count, rows };
}

/** Tables ordered so each comes after the tables its foreign keys point to. */
async function parentsFirst(d1: D1Database, tables: string[]): Promise<string[]> {
  const deps = new Map<string, Set<string>>();
  for (const t of tables) {
    const { results } = await d1.prepare(`PRAGMA foreign_key_list(${ident(t)})`).all<{ table: string }>();
    deps.set(t, new Set(results.map((r) => r.table).filter((p) => p !== t && tables.includes(p))));
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string, path: Set<string>) => {
    if (seen.has(t) || path.has(t)) return;
    path.add(t);
    for (const p of deps.get(t) ?? []) visit(p, path);
    seen.add(t);
    out.push(t);
  };
  for (const t of tables) visit(t, new Set());
  return out;
}

export async function gzip(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
}

function storage(env: Bindings): { bucket: R2Bucket; prefix: string } | null {
  if (env.BACKUPS) return { bucket: env.BACKUPS, prefix: "backups/" };
  const docs = (env as { DOCS?: R2Bucket }).DOCS;
  return docs ? { bucket: docs, prefix: "_backups/" } : null;
}

export const hasBackupStorage = (env: Bindings) => storage(env) !== null;

/** Runs one backup and records it in backup_runs. Never throws; the run row says what happened. */
export async function runBackup(env: Bindings, trigger: "nightly" | "manual", now = new Date()): Promise<typeof schema.backupRuns.$inferSelect> {
  const d = db(env.DB);
  const id = newId("bak");
  const store = storage(env);
  await d.insert(schema.backupRuns).values({ id, trigger, status: store ? "running" : "no_storage", startedAt: now.toISOString(), finishedAt: store ? null : now.toISOString() });
  if (store) {
    try {
      const dump = await dumpDatabase(env.DB, { now });
      const body = await gzip(dump.sql);
      const key = `${store.prefix}${now.toISOString().replace(/[:.]/g, "-")}.sql.gz`;
      await store.bucket.put(key, body, { httpMetadata: { contentType: "application/sql", contentEncoding: "gzip" }, customMetadata: { tables: String(dump.tables), rows: String(dump.rows) } });
      await d
        .update(schema.backupRuns)
        .set({ status: "ok", objectKey: key, sizeBytes: body.byteLength, tables: dump.tables, rows: dump.rows, finishedAt: new Date().toISOString() })
        .where(eq(schema.backupRuns.id, id));
      await pruneBackups(store.bucket, store.prefix, now);
    } catch (err) {
      await d
        .update(schema.backupRuns)
        .set({ status: "failed", error: String((err as Error)?.message ?? err).slice(0, 300), finishedAt: new Date().toISOString() })
        .where(eq(schema.backupRuns.id, id));
      throw err;
    }
  }
  // Keep the run history as long as the files.
  const cutoff = new Date(now.getTime() - (KEEP_DAYS + 1) * 86_400_000).toISOString();
  await d.delete(schema.backupRuns).where(lt(schema.backupRuns.startedAt, cutoff));
  return (await d.select().from(schema.backupRuns).where(eq(schema.backupRuns.id, id)).get())!;
}

export async function pruneBackups(bucket: R2Bucket, prefix: string, now: Date): Promise<number> {
  const cutoff = now.getTime() - KEEP_DAYS * 86_400_000;
  let removed = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    const old = page.objects.filter((o) => o.uploaded.getTime() < cutoff).map((o) => o.key);
    if (old.length) {
      await bucket.delete(old);
      removed += old.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return removed;
}

export async function recentRuns(env: Bindings, limit = 10) {
  return db(env.DB).select().from(schema.backupRuns).orderBy(desc(schema.backupRuns.startedAt)).limit(limit);
}
