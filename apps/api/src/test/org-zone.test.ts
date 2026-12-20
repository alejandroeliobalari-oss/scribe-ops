/**
 * Each company's time zone (multi-company M2, docs/adr/0068), against a real local D1 with the
 * demo seed (org_demo, Eastern) and a second company on Pacific time: the setting itself, /api/me,
 * and a job that runs "at 7 AM" for each company at its own 7 AM.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Me } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { db } from "../db/client";
import { app } from "../index";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { runNotificationDigest } from "../follow-up/digest";
import { orgTodayOf, orgZone } from "../org-zone";
import { testD1 } from "./d1";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const SENIOR = "tz-token-senior";
const CHIEF = "tz-token-chief";
const WEST = "tz-token-west";

async function exec(sql: string) {
  for (const line of sql.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
}

async function call<T = unknown>(method: string, path: string, body?: unknown, token = SENIOR): Promise<{ status: number; json: T }> {
  const init: RequestInit = { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}

const count = async (sql: string) => ((await t.DB.prepare(sql).first<{ n: number }>())?.n ?? 0);

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  await exec(execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" }));
  // A second company on Pacific time, with one senior manager.
  await exec(
    [
      `INSERT INTO orgs (id, name, timezone) VALUES ('org_west', 'West Coast Staffing', 'America/Los_Angeles');`,
      `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_west', 'org_west', 'pat@west.test', 'Pat West', 'account_manager');`,
    ].join("\n"),
  );
  for (const [token, user] of [[SENIOR, "usr_admin"], [CHIEF, "usr_chief"], [WEST, "usr_west"]] as const) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), user, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(() => t?.dispose());

describe("company time zone (docs/adr/0068)", () => {
  it("existing companies keep Eastern; /api/me carries each company's own zone", async () => {
    expect((await call<Me>("GET", "/api/me")).json.orgTimezone).toBe("America/New_York");
    expect((await call<Me>("GET", "/api/me", undefined, WEST)).json.orgTimezone).toBe("America/Los_Angeles");
  });

  it("gives each company its own today across midnight", async () => {
    // 11:30 pm Pacific on Dec 20 = 2:30 am Eastern on Dec 21.
    const at = new Date("2026-12-21T07:30:00Z");
    expect(await orgTodayOf(db(t.DB), "org_demo", at)).toBe("2026-12-21");
    expect(await orgTodayOf(db(t.DB), "org_west", at)).toBe("2026-12-20");
  });

  it("only managers who may change settings change it, and only to a real zone", async () => {
    expect((await call("PUT", "/api/company/time-zone", { timezone: "America/Chicago" }, CHIEF)).status).toBe(403);
    expect((await call("PUT", "/api/company/time-zone", { timezone: "Mars/Olympus" })).status).toBe(400);
    expect((await call("PUT", "/api/company/time-zone", {})).status).toBe(400);
    expect((await call<{ timezone: string }>("GET", "/api/company/time-zone", undefined, CHIEF)).json.timezone).toBe("America/New_York");
  });

  it("saves a new zone, shows it at once and logs the change; the other company is untouched", async () => {
    const put = await call<{ timezone: string }>("PUT", "/api/company/time-zone", { timezone: "America/Chicago" });
    expect(put.status).toBe(200);
    expect((await call<Me>("GET", "/api/me")).json.orgTimezone).toBe("America/Chicago");
    expect(await orgZone(db(t.DB), "org_west")).toBe("America/Los_Angeles");
    expect(await count("SELECT count(*) AS n FROM activity_log WHERE org_id = 'org_demo' AND action = 'settings.time_zone'")).toBe(1);
    // Back to Eastern for the rest of the file.
    expect((await call("PUT", "/api/company/time-zone", { timezone: "America/New_York" })).status).toBe(200);
  });

  it("new sites start in the company's zone unless one is picked", async () => {
    const west = await call<{ timezone: string }>("POST", "/api/sites", { name: "Coast Clinic" }, WEST);
    expect(west.status).toBe(201);
    expect(west.json.timezone).toBe("America/Los_Angeles");
    const picked = await call<{ timezone: string }>("POST", "/api/sites", { name: "Denver Annex", timezone: "America/Denver" }, WEST);
    expect(picked.json.timezone).toBe("America/Denver");
    expect((await call("POST", "/api/sites", { name: "Nowhere", timezone: "Nope/Nope" }, WEST)).status).toBe(400);
  });

  it("sends the daily email at 7 AM in each company's own zone, across the DST change", async () => {
    await exec(
      [
        `INSERT INTO notification_prefs (user_id, org_id, push, email, sms, digest) VALUES ('usr_admin', 'org_demo', 1, 1, 0, 1) ON CONFLICT(user_id) DO UPDATE SET email = 1, digest = 1;`,
        `INSERT INTO notification_prefs (user_id, org_id, push, email, sms, digest) VALUES ('usr_west', 'org_west', 1, 1, 0, 1);`,
      ].join("\n"),
    );
    const note = async (org: string, user: string, key: string, createdAt: string) => {
      await notify(env, { orgId: org, to: { userIds: [user] }, kind: "pickup_requested", title: "Someone asked for a shift", dedupeKey: key });
      await t.DB.prepare("UPDATE notifications SET created_at = ? WHERE dedupe_key = ?").bind(createdAt, key).run();
    };
    const sentTo = (user: string, day: string) => count(`SELECT count(*) AS n FROM email_outbox WHERE dedupe_key = 'digest:${user}:${day}'`);

    // Winter: 7 AM Eastern = 12:00 UTC, 7 AM Pacific = 15:00 UTC.
    await note("org_demo", "usr_admin", "tz:east:1", "2027-01-11T02:00:00.000Z");
    await note("org_west", "usr_west", "tz:west:1", "2027-01-11T02:00:00.000Z");
    await runNotificationDigest(env, new Date("2027-01-11T12:10:00Z"));
    expect(await sentTo("usr_admin", "2027-01-11")).toBe(1);
    expect(await sentTo("usr_west", "2027-01-11")).toBe(0); // 4 AM in the west
    await runNotificationDigest(env, new Date("2027-01-11T15:10:00Z"));
    expect(await sentTo("usr_west", "2027-01-11")).toBe(1);

    // Summer (after the March 14 change): 7 AM Pacific is 14:00 UTC.
    await note("org_west", "usr_west", "tz:west:2", "2027-03-16T03:00:00.000Z");
    await runNotificationDigest(env, new Date("2027-03-16T15:10:00Z"));
    expect(await sentTo("usr_west", "2027-03-16")).toBe(0); // 8 AM PDT: not the hour
    await runNotificationDigest(env, new Date("2027-03-16T14:10:00Z"));
    expect(await sentTo("usr_west", "2027-03-16")).toBe(1);
  });
});
