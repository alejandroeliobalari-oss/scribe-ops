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
}

const MIGRATIONS = decodeURIComponent(new URL("../../migrations/", (import.meta as unknown as { url: string }).url).pathname);

const norm = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);

export function memoryD1(): D1Database {
  const { DatabaseSync } = builtin<{ DatabaseSync: new (path: string) => SyncDb }>("node:sqlite");
  const { readFileSync, readdirSync } = builtin<{ readFileSync(p: string, enc: "utf8"): string; readdirSync(p: string): string[] }>("node:fs");
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    db.exec(readFileSync(`${MIGRATIONS}${f}`, "utf8").replace(/--> statement-breakpoint/g, ""));
  }
  const bound = (sql: string, params: unknown[]) => {
    const p = params.map(norm);
    const objects = () => db.prepare(sql).all(...p) as Record<string, unknown>[];
    return {
      bind: (...more: unknown[]) => bound(sql, more),
      all: async () => ({ results: objects(), success: true, meta: {} }),
      first: async (col?: string) => {
        const r = objects()[0];
        return r === undefined ? null : col ? r[col] : r;
      },
      raw: async () => {
        const s = db.prepare(sql);
        s.setReturnArrays(true);
        return s.all(...p);
      },
      run: async () => {
        const s = db.prepare(sql);
        if (s.columns().length) return { results: s.all(...p), success: true, meta: {} };
        const r = s.run(...p);
        return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
    };
  };
  const api = {
    prepare: (sql: string) => bound(sql, []),
    batch: async (stmts: { run: () => Promise<unknown> }[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
  };
  return api as unknown as D1Database;
}
