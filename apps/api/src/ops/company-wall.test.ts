/**
 * The company wall outside the route sweep (docs/adr/0069): stored files, signed-in rate limits, and
 * a check that no file gains a query on a company table that never mentions the company.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null) }) }));
import { Hono } from "hono";
import { sha256Hex } from "../auth/session";
import { fileOfOrg } from "../credentials/service";
import type { AppEnv, Bindings } from "../env";
import { testD1 } from "../test/d1";
import { unfilteredQueries } from "./org-filter-scan";
import { rateLimitSignedIn } from "./rate-limit";

const BASELINE = join(__dirname, "org-filter-baseline.json");

describe("stored files", () => {
  it("serves a key only to the company it starts with", () => {
    expect(fileOfOrg("org_a/credentials/scr_1/c_1/cpr.pdf", "org_a")).toBe(true);
    expect(fileOfOrg("org_b/credentials/scr_1/c_1/cpr.pdf", "org_a")).toBe(false);
    expect(fileOfOrg("org_ab/credentials/x.pdf", "org_a")).toBe(false);
    expect(fileOfOrg("org_a/../org_b/x.pdf", "org_a")).toBe(false);
    expect(fileOfOrg("org_a/x.pdf", "")).toBe(false);
  });
});

describe("signed-in rate limits", () => {
  let t: Awaited<ReturnType<typeof testD1>>;
  let env: Bindings;
  beforeAll(async () => {
    t = await testD1();
    env = { DB: t.DB } as unknown as Bindings;
    await t.DB.prepare("INSERT INTO orgs (id, name) VALUES ('org_a', 'A'), ('org_b', 'B')").run();
    for (const [id, org] of [["usr_a1", "org_a"], ["usr_a2", "org_a"], ["usr_b1", "org_b"]]) {
      await t.DB.prepare("INSERT INTO users (id, org_id, email, name, role) VALUES (?, ?, ?, ?, 'senior_chief')").bind(id, org, `${id}@x.test`, id).run();
      await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${id}`), id, Date.now() + 86_400_000, Date.now()).run();
    }
  }, 60_000);
  afterAll(() => t?.dispose());

  it("counts per person and per company, and one company's use doesn't stop another", async () => {
    const app = new Hono<AppEnv>().post("/ai", rateLimitSignedIn({ bucket: "u", max: 2, windowSeconds: 3600 }, { bucket: "o", max: 3, windowSeconds: 3600 }), (c) => c.text("ok"));
    const call = async (u: string) => (await app.fetch(new Request("http://x/ai", { method: "POST", headers: { authorization: `Bearer tok-${u}` } }), env)).status;
    expect([await call("usr_a1"), await call("usr_a1"), await call("usr_a1")]).toEqual([200, 200, 429]);
    // a1 used 3 of company A's 3 (the refused one counts too): a2 is stopped by the company limit.
    expect(await call("usr_a2")).toBe(429);
    expect(await call("usr_b1")).toBe(200);
    // Not signed in: left to the route's own check.
    expect((await app.fetch(new Request("http://x/ai", { method: "POST" }), env)).status).toBe(200);
  });
});

describe("queries on company tables", () => {
  it("no file gains a query that never mentions the company", () => {
    const now: Record<string, Record<string, number>> = {};
    for (const u of unfilteredQueries(join(__dirname, ".."))) {
      now[u.file] ??= {};
      now[u.file]![u.table] = (now[u.file]![u.table] ?? 0) + 1;
    }
    // UPDATE_ORG_FILTER_BASELINE=1 rewrites the list (only after checking each new query is safe).
    if (process.env.UPDATE_ORG_FILTER_BASELINE) writeFileSync(BASELINE, JSON.stringify(now, Object.keys(now).sort().concat(...Object.values(now).map((t) => Object.keys(t))).sort(), 2) + "\n");
    const known = JSON.parse(readFileSync(BASELINE, "utf8")) as Record<string, Record<string, number>>;
    const grew: string[] = [];
    for (const [file, tables] of Object.entries(now)) {
      for (const [table, n] of Object.entries(tables)) {
        const was = known[file]?.[table] ?? 0;
        if (n > was) grew.push(`${file}: ${n - was} more ${n - was === 1 ? "query" : "queries"} on ${table} without orgId`);
      }
    }
    expect(grew, "Filter these by orgId (docs/adr/0069). If one is safe (e.g. by an id already checked against the company), say why in a comment and update the list with UPDATE_ORG_FILTER_BASELINE=1.").toEqual([]);
  });
});
