/**
 * Test helper: a D1Database backed by Node's built-in SQLite (node:sqlite), with every
 * migration applied, so import/export code can be tested against the real schema.
 * Only for vitest (Node); never imported by the Worker.
 */

/** Node built-ins, loaded at run time so the Worker's types (no Node types) still check. */
const builtin = <T,>(name: string): T => (globalThis as unknown as { process: { getBuiltinModule(n: string): T } }).process.getBuiltinModule(name);

interface Stmt {
  all(...p: unknown[]): unknown[];
  run(...p: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  setReturnArrays(v: boolean): void;
  columns(): { name: string }[];
}
interface SyncDb {
  prepare(sql: string): Stmt;
  exec(sql: string): void;
  close(): void;
}

const MIGRATIONS = decodeURIComponent(new URL("../../migrations/", (import.meta as unknown as { url: string }).url).pathname);

/** D1's own limits (developers.cloudflare.com/d1/platform/limits), so a query too big for D1 fails here too. */
const MAX_PARAMS = 100;
const MAX_SQL = 100_000;

/** Values as D1 takes them: booleans become 1 or 0, and undefined is refused, not saved as NULL. */
function toSqlite(v: unknown): unknown {
  if (v === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
  return typeof v === "boolean" ? (v ? 1 : 0) : v;
}

/** SQLite errors worded as D1 words them. */
function attempt<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    throw new Error(`D1_ERROR: ${(e as Error).message}`, { cause: e });
  }
}

export function memoryD1(): D1Database {
  const { DatabaseSync } = builtin<{ DatabaseSync: new (path: string) => SyncDb }>("node:sqlite");
  const { readFileSync, readdirSync } = builtin<{ readFileSync(p: string, enc: "utf8"): string; readdirSync(p: string): string[] }>("node:fs");
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    db.exec(readFileSync(`${MIGRATIONS}${f}`, "utf8").replace(/--> statement-breakpoint/g, ""));
  }
  const bound = (sql: string, params: unknown[]) => {
    const p = params.map(toSqlite);
    if (p.length > MAX_PARAMS) throw new Error(`D1_ERROR: too many SQL variables at offset ${sql.length}: SQLITE_ERROR (${p.length}, D1 allows ${MAX_PARAMS})`);
    if (sql.length > MAX_SQL) throw new Error("D1_ERROR: statement too long: SQLITE_TOOBIG");
    const objects = () => attempt(() => db.prepare(sql).all(...p) as Record<string, unknown>[]);
    const runNow = () =>
      attempt(() => {
        const s = db.prepare(sql);
        if (s.columns().length) return { results: s.all(...p), success: true, meta: { changes: 0 } };
        const r = s.run(...p);
        return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      });
    return {
      runNow,
      bind: (...more: unknown[]) => bound(sql, more),
      all: async () => ({ results: objects(), success: true, meta: {} }),
      first: async (col?: string) => {
        const r = objects()[0];
        return r === undefined ? null : col ? r[col] : r;
      },
      raw: async (opts?: { columnNames?: boolean }) =>
        attempt(() => {
          const s = db.prepare(sql);
          s.setReturnArrays(true);
          const rows = s.all(...p);
          return opts?.columnNames ? [s.columns().map((c) => c.name), ...rows] : rows;
        }),
      run: async () => runNow(),
    };
  };
  const api = {
    prepare: (sql: string) => bound(sql, []),
    // No await between BEGIN and COMMIT, so nothing else can land inside the transaction (as on D1).
    batch: async (stmts: { runNow: () => unknown }[]) => {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.runNow());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: async (sql: string) => {
      attempt(() => db.exec(sql));
      return { count: 0, duration: 0 };
    },
    close: () => db.close(),
  };
  return api as unknown as D1Database;
}
