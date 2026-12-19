/**
 * Review Queue scope (docs/adr/0054): a Senior Chief Scribe assigned to one Client sees and
 * decides only suggestions about that Client's Scribes; suggestions about another Client's
 * Scribes are hidden and answer 404.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "./d1";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const token = "test-token-review-scope";
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const seed = execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" });
  const extra = [
    `INSERT INTO clients (id, org_id, name) VALUES ('cl_north', 'org_demo', 'North Health');`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cl_south', 'org_demo', 'South Health');`,
    `UPDATE divisions SET client_id = 'cl_north' WHERE id = 'div_north';`,
    `UPDATE divisions SET client_id = 'cl_south' WHERE id = 'div_south';`,
    `INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_admin', 'cl_north');`,
    // scr_1 is in North only, scr_5 in South only (scripts/seed.ts).
    `INSERT INTO suggestions (id, org_id, kind, summary, payload, scribe_id) VALUES ('sug_north', 'org_demo', 'lda_update', 'North change', '{"kind":"lda_update","scribeId":"scr_1","lastDayAvailable":null}', 'scr_1');`,
    `INSERT INTO suggestions (id, org_id, kind, summary, payload, scribe_id) VALUES ('sug_south', 'org_demo', 'lda_update', 'South change', '{"kind":"lda_update","scribeId":"scr_5","lastDayAvailable":null}', 'scr_5');`,
  ].join("\n");
  for (const line of (seed + "\n" + extra).split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
  await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), "usr_admin", Date.now() + 86_400_000, Date.now()).run();
}, 120_000);
afterAll(() => t?.dispose());

async function call(method: string, path: string) {
  const init: RequestInit = { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } };
  if (method === "POST") init.body = "{}";
  const res = await app.fetch(new Request(`http://localhost:8787/api/assistant${path}`, init), env, ctx);
  return { status: res.status, body: await res.text() };
}

describe("Review Queue scope", () => {
  it("lists and counts only the assigned Client's suggestions", async () => {
    const list = await call("GET", "/suggestions");
    expect(list.status).toBe(200);
    expect(list.body).toContain("sug_north");
    expect(list.body).not.toContain("sug_south");
    expect(JSON.parse((await call("GET", "/suggestions/count")).body)).toEqual({ pending: 1 });
  });

  it("refuses to decide another Client's suggestion", async () => {
    expect((await call("POST", "/suggestions/sug_south/reject")).status).toBe(404);
    expect((await call("POST", "/suggestions/sug_south/approve")).status).toBe(404);
    const row = await t.DB.prepare("SELECT status FROM suggestions WHERE id = 'sug_south'").first<{ status: string }>();
    expect(row?.status).toBe("pending");
  });

  it("still decides its own", async () => {
    expect((await call("POST", "/suggestions/sug_north/reject")).status).toBe(200);
  });
});
