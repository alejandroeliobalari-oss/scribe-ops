/**
 * An empty database for integration tests, with every migration applied. Each call gets a fresh one.
 *
 * Normally this is Node's built-in SQLite with D1's interface (import/memory-d1.ts): the same SQL
 * engine as D1, without the 10 ms per query that wrangler's getPlatformProxy costs. Set
 * ROSTER_TEST_D1=workerd to run on local D1 itself (Miniflare); the nightly "Real D1" workflow does.
 */
import { readdirSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryD1 } from "../import/memory-d1";

const MIGRATIONS = join(__dirname, "../../migrations");

export async function testD1(): Promise<{ DB: D1Database; dispose: () => Promise<void> }> {
  if (process.env.ROSTER_TEST_D1 !== "workerd") {
    const DB = memoryD1();
    return { DB, dispose: async () => (DB as unknown as { close(): void }).close() };
  }
  const { getPlatformProxy } = await import("wrangler");
  const persistTo = mkdtempSync(join(tmpdir(), "roster-d1-"));
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(__dirname, "../../wrangler.jsonc"),
    persist: { path: persistTo },
    remoteBindings: false,
  });
  const DB = proxy.env.DB;
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    const stmts = readFileSync(join(MIGRATIONS, f), "utf8").split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await DB.prepare(s).run();
  }
  return { DB, dispose: () => proxy.dispose() };
}
