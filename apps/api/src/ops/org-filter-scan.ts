/**
 * Finds database queries on company-owned tables that don't mention the company (docs/adr/0069).
 * Read by ops/company-wall.test.ts, which fails when a file gains one. A heuristic, not a parser:
 * a query is `.from(t)`, `.update(t)` or `.delete(t)` up to the end of its statement, and it counts as
 * filtered when that text names orgId / org_id (a join through a filtered table does too).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import * as schema from "../db/schema";

/** Roster staff's own records that only point at a company (docs/adr/0071): no company reads them, so nothing to wall off. */
const STAFF_TABLES = new Set(["inviteCodeUses", "ownerLog"]);

/** Schema export name -> whether its table has org_id. */
const ORG_TABLES = new Map<string, boolean>(
  (Object.entries(schema) as [string, unknown][])
    .filter((e): e is [string, SQLiteTable] => e[1] instanceof SQLiteTable)
    .filter(([name]) => !STAFF_TABLES.has(name))
    .map(([name, t]) => [name, getTableConfig(t).columns.some((c) => c.name === "org_id")]),
);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "test" ? [] : files(p);
    return n.endsWith(".ts") && !n.endsWith(".test.ts") && !n.endsWith(".d.ts") ? [p] : [];
  });
}

/** Local names for schema tables in one file: `schema.x`, `const { x, y: z } = schema`, `const t = schema.x`. */
function aliases(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of ORG_TABLES.keys()) out.set(`schema.${name}`, name);
  for (const m of src.matchAll(/const\s*\{([^}]*)\}\s*=\s*schema\s*;/g)) {
    for (const part of m[1]!.split(",")) {
      const [from, to] = part.split(":").map((x) => x.trim());
      if (from && ORG_TABLES.has(from)) out.set(to || from, from);
    }
  }
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*schema\.(\w+)\s*;/g)) if (ORG_TABLES.has(m[2]!)) out.set(m[1]!, m[2]!);
  // Named imports straight from the schema module.
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"[./]*db\/schema"/g)) {
    for (const part of m[1]!.split(",")) {
      const [from, to] = part.replace(/^type\s+/, "").split(/\s+as\s+/).map((x) => x.trim());
      if (from && ORG_TABLES.has(from)) out.set(to || from, from);
    }
  }
  return out;
}

export interface Unfiltered {
  file: string;
  table: string;
  line: number;
}

export function unfilteredQueries(root: string): Unfiltered[] {
  const out: Unfiltered[] = [];
  for (const f of files(root)) {
    const src = readFileSync(f, "utf8");
    const names = aliases(src);
    for (const m of src.matchAll(/\.(from|update|delete|insert)\(\s*([\w.]+)\s*\)/g)) {
      const table = names.get(m[2]!);
      if (!table || !ORG_TABLES.get(table) || m[1] === "insert") continue;
      // The statement: back to the start of the chain, forward to its end.
      const start = Math.max(src.lastIndexOf(";", m.index), src.lastIndexOf("{\n", m.index), 0);
      const endAt = src.indexOf(";", m.index);
      const stmt = src.slice(start, endAt < 0 ? undefined : endAt);
      if (/orgId|org_id|\bscoped\(/.test(stmt)) continue;
      out.push({ file: relative(root, f), table, line: src.slice(0, m.index).split("\n").length });
    }
  }
  return out;
}
