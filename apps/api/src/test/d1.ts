/**
 * A real, empty local D1 database for integration tests (Miniflare through wrangler's
 * getPlatformProxy), with every migration applied. Each call gets a fresh database.
 */
import { readdirSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";

const MIGRATIONS = join(__dirname, "../../migrations");

export async function testD1(): Promise<{ DB: D1Database; dispose: () => Promise<void> }> {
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
