import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

/**
 * UI round 3, W9 (scribe portal): the small API additions behind the redesign. Undo a clock-in
 * within a minute (PRT4), who else works at the site that day (POR16), the chief's number for a
 * call-out (PRT12), clocked times on time card rows (PRT10) and miles from home on Pick up (PRT7).
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { sam: "usr_sam", kim: "usr_kim" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'c@x.test', 'Casey Chief', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_kim', 'org_a', 'kim@x.test', 'Taylor Kim', 'scribe')`,
    `INSERT INTO notification_prefs (user_id, org_id, sms_phone, share_phone) VALUES ('usr_chief', 'org_a', '555-0123', 1)`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_a', 'org_a', 'Central Clinic', 'America/New_York')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_a', 'org_a', 'ED')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_a')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_a', 'org_a', 'Dr. Lin', 'div_a')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam'), ('scr_kim', 'org_a', 'Taylor Kim', 'kim@w.test', 1, 'usr_kim')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_a')`,
    // Sam's shift started 5 minutes ago; Kim works at the same site at the same time.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_now', 'org_a', 'prv_a', 'site_a', 'scr_sam', '${at(-5)}', '${at(240)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_kim', 'org_a', 'prv_a', 'site_a', 'scr_kim', '${at(-5)}', '${at(240)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_open', 'org_a', 'prv_a', 'site_a', '${at(2 * 24 * 60)}', '${at(2 * 24 * 60 + 480)}', 'open', '${at(0)}')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("portal round 3 additions", () => {
  it("names who else works at the same site that day", async () => {
    const mine = (await call("sam", "GET", "/portal/shifts")).json as { id: string; coworkers: string[] }[];
    expect(mine.find((s) => s.id === "shf_now")?.coworkers).toEqual(["Taylor Kim"]);
  });

  it("gives the chief's name and text number for a call-out", async () => {
    const r = await call("sam", "GET", "/portal/on-file");
    expect(r.status).toBe(200);
    expect(r.json.chiefContacts).toEqual([{ name: "Casey Chief", phone: "555-0123" }]);
  });

  it("keeps the chief's number private unless they chose to share it", async () => {
    await env.DB.prepare("UPDATE notification_prefs SET share_phone = 0 WHERE user_id = 'usr_chief'").run();
    const r = await call("sam", "GET", "/portal/on-file");
    expect(r.json.chiefContacts).toEqual([{ name: "Casey Chief", phone: null }]);
  });

  it("has no distance from home until a ZIP is saved", async () => {
    const r = await call("sam", "GET", "/portal/pickups");
    expect(r.json.shifts.find((s: { id: string }) => s.id === "shf_open")?.commuteMiles ?? null).toBeNull();
  });

  it("takes back a clock-in within a minute, then shows clocked times on the time card", async () => {
    const clock = await call("sam", "POST", "/portal/clock/shifts/shf_now/in", {});
    expect(clock.status).toBe(200);
    const undo = await call("sam", "POST", "/portal/clock/shifts/shf_now/undo");
    expect(undo.status).toBe(200);
    expect((await call("sam", "POST", "/portal/clock/shifts/shf_now/undo")).json.error).toBe("not_in");
    // Clocked in again: the time card row carries the clocked time.
    expect((await call("sam", "POST", "/portal/clock/shifts/shf_now/in", {})).status).toBe(200);
    const cards = await call("sam", "GET", "/portal/time-cards");
    const row = cards.json.shifts.find((s: { id: string }) => s.id === "shf_now");
    expect(row?.clockIn).toMatch(/^\d{2}:\d{2}$/);
    expect(row?.clockOut).toBeNull();
  });
});
