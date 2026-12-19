import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TUNABLES } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { db } from "../db/client";
import { getTunables } from "./service";

/** Settings values that used to be fixed in code (docs/adr/0052). */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { sam: "usr_sam", chief: "usr_chief", scribe: "usr_scribe", other: "usr_other" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : null };
}

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  for (const r of [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A'), ('org_b', 'B')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam', 'account_manager'), ('usr_chief', 'org_a', 'c@x.test', 'Chief', 'chief_scribe'), ('usr_scribe', 'org_a', 's@x.test', 'Scribe', 'scribe'), ('usr_other', 'org_b', 'o@x.test', 'Other', 'account_manager')`,
  ])
    await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("settings values (docs/adr/0052)", () => {
  it("starts at the defaults, readable by any manager, not by scribes", async () => {
    expect((await call("chief", "GET", "/tunables")).json).toEqual(DEFAULT_TUNABLES);
    expect((await call("scribe", "GET", "/tunables")).status).toBe(403);
  });

  it("saves a change for the org only, with the settings permission", async () => {
    expect((await call("chief", "PUT", "/tunables", { "portal.shoutOutsPerDay": 3 })).status).toBe(403);
    const saved = await call("sam", "PUT", "/tunables", { "portal.shoutOutsPerDay": 3, "health.weight.coverage": 30, "time.style": "short_chips" });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ "portal.shoutOutsPerDay": 3, "health.weight.coverage": 30, "time.style": "short_chips" });
    expect((await getTunables(db(t.DB), "org_a"))["portal.shoutOutsPerDay"]).toBe(3);
    expect((await getTunables(db(t.DB), "org_b"))["portal.shoutOutsPerDay"]).toBe(5);
  });

  it("clamps numbers, refuses unknown keys, bad choices and values that disagree", async () => {
    expect((await call("sam", "PUT", "/tunables", { "portal.nearMiles": 9999, "portal.fairlyNearMiles": 9999 })).json).toMatchObject({ "portal.nearMiles": 200, "portal.fairlyNearMiles": 300 });
    expect((await call("sam", "PUT", "/tunables", { "made.up": 1 })).status).toBe(400);
    expect((await call("sam", "PUT", "/tunables", { "time.style": "tiny" })).status).toBe(400);
    const clash = await call("sam", "PUT", "/tunables", { "health.amber": 90 });
    expect(clash.status).toBe(400);
    expect(clash.json.message).toMatch(/Needs a look/);
    expect((await call("sam", "PUT", "/tunables", { "portal.nearMiles": 10, "portal.fairlyNearMiles": 5 })).status).toBe(400);
  });

  it("drops the stored row when a value goes back to its default, and records history", async () => {
    await call("sam", "PUT", "/tunables", { "portal.shoutOutsPerDay": 5 });
    const rows = await t.DB.prepare("SELECT key FROM org_tunables WHERE org_id = 'org_a' AND key = 'portal.shoutOutsPerDay'").all();
    expect(rows.results).toHaveLength(0);
    const history = await t.DB.prepare("SELECT count(*) AS n FROM settings_changes WHERE org_id = 'org_a' AND area = 'tunables'").first<{ n: number }>();
    expect(Number(history?.n)).toBeGreaterThan(0);
  });
});
