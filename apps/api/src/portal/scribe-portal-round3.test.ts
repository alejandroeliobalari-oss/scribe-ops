import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

/**
 * Ideas round three, workstream 8 (docs/adr/0049): For you on Pick up (SCR1), I want more hours
 * (SCR2), end-of-shift check-out (SCR3), directions on shift cards (SCR4) and shout-outs (SCR5).
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { sam: "usr_sam", kim: "usr_kim", chief: "usr_chief", other: "usr_other" } as const;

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
    `INSERT INTO notification_prefs (user_id, org_id, sms_phone) VALUES ('usr_chief', 'org_a', '555-0123')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_other', 'org_a', 'o@x.test', 'Olive Other', 'chief_scribe')`,
    `INSERT INTO sites (id, org_id, name, timezone, address, parking, badge) VALUES ('site_a', 'org_a', 'Central Clinic', 'America/New_York', '1 Main St, Miami FL', 'Garage B', 'Badge at security')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_b', 'org_a', 'Ortho')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_other', 'div_b')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_a', 'org_a', 'ED')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_a')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_a', 'org_a', 'Dr. Lin', 'div_a')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam'), ('scr_kim', 'org_a', 'Taylor Kim', 'kim@w.test', 1, 'usr_kim')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_a'), ('scr_kim', 'div_a')`,
    // Sam's shift started 5 minutes ago; Kim works at the same site at the same time.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_now', 'org_a', 'prv_a', 'site_a', 'scr_sam', '${at(-5)}', '${at(240)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_kim', 'org_a', 'prv_a', 'site_a', 'scr_kim', '${at(-5)}', '${at(240)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_open', 'org_a', 'prv_a', 'site_a', '${at(2 * 24 * 60)}', '${at(2 * 24 * 60 + 480)}', 'open', '${at(0)}')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_b', 'org_a', 'Dr. Bo', 'div_b')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_open_b', 'org_a', 'prv_b', 'site_a', '${at(24 * 60)}', '${at(24 * 60 + 480)}', 'open', '${at(0)}')`,
    // Sam worked with Dr. Lin before (and is now) and has a shift that ended an hour ago.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_past1', 'org_a', 'prv_a', 'site_a', 'scr_sam', '${at(-7 * 24 * 60)}', '${at(-7 * 24 * 60 + 480)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_done', 'org_a', 'prv_a', 'site_a', 'scr_sam', '${at(-540)}', '${at(-60)}', 'assigned')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("scribe portal round three (WS8)", () => {
  it("orders pickups For you, with reasons", async () => {
    const r = await call("sam", "GET", "/portal/pickups");
    const lin = r.json.shifts.find((s: { id: string }) => s.id === "shf_open");
    const bo = r.json.shifts.find((s: { id: string }) => s.id === "shf_open_b");
    expect(lin.forYou.reasons).toContain("Worked with Dr. Lin 3×");
    expect(lin.forYou.score).toBeGreaterThan(bo.forYou.score);
  });

  it("puts the site's address, parking and badge notes on my shifts", async () => {
    const mine = (await call("sam", "GET", "/portal/shifts")).json as { id: string; siteAddress: string; siteParking: string; siteBadge: string }[];
    const s = mine.find((x) => x.id === "shf_now")!;
    expect([s.siteAddress, s.siteParking, s.siteBadge]).toEqual(["1 Main St, Miami FL", "Garage B", "Badge at security"]);
  });

  it("turns more hours on, shows it to the chief who sees me, and off again", async () => {
    expect((await call("sam", "GET", "/portal/extra/more-hours")).json).toBeNull();
    const on = await call("sam", "PUT", "/portal/extra/more-hours", { on: true, maxExtraHours: 8 });
    expect(on.status).toBe(200);
    expect(on.json.maxExtraHours).toBe(8);
    const list = await call("chief", "GET", "/scribe-insights/more-hours");
    expect(list.json.map((s: { name: string }) => s.name)).toEqual(["Sam Rivera"]);
    // A chief of another division doesn't see Sam.
    expect((await call("other", "GET", "/scribe-insights/more-hours")).json).toEqual([]);
    expect((await call("sam", "PUT", "/portal/extra/more-hours", { on: true, from: "2027-02-01", until: "2027-01-01" })).status).toBe(400);
    await call("sam", "PUT", "/portal/extra/more-hours", { on: false });
    expect((await call("chief", "GET", "/scribe-insights/more-hours")).json).toEqual([]);
  });

  it("asks for a check-out after a shift, tells the chief about problems and counts them", async () => {
    const pending = await call("sam", "GET", "/portal/extra/check-outs/pending");
    expect(pending.json.map((p: { shiftId: string }) => p.shiftId)).toEqual(["shf_done"]);
    expect((await call("sam", "POST", "/portal/extra/check-outs/shf_open", { issues: [] })).status).toBe(404);
    expect((await call("sam", "POST", "/portal/extra/check-outs/shf_done", { issues: ["other"] })).status).toBe(400);
    const sent = await call("sam", "POST", "/portal/extra/check-outs/shf_done", { issues: ["ehr_down"], note: "Epic was down until 10" });
    expect(sent.status).toBe(201);
    expect((await call("sam", "POST", "/portal/extra/check-outs/shf_done", { issues: [] })).status).toBe(409);
    expect((await call("sam", "GET", "/portal/extra/check-outs/pending")).json).toEqual([]);
    const bell = await t.DB.prepare("SELECT title FROM notifications WHERE user_id = 'usr_chief' AND kind = 'check_out_issue'").all<{ title: string }>();
    expect(bell.results.map((n) => n.title)).toEqual(["Sam Rivera: EHR was down"]);
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const report = await call("chief", "GET", `/scribe-insights/check-outs?from=${from}&to=${today}`);
    expect(report.json.total).toBe(1);
    expect(report.json.counts.ehr_down).toBe(1);
    expect(report.json.rows[0].note).toBe("Epic was down until 10");
    // Another division's chief doesn't see Dr. Lin's shifts.
    expect((await call("other", "GET", `/scribe-insights/check-outs?from=${from}&to=${today}`)).json.total).toBe(0);
  });

  it("sends a shout-out a colleague sees, and a manager can hide it", async () => {
    expect((await call("sam", "POST", "/portal/extra/shout-outs", { scribeId: "scr_sam", message: "Me!" })).status).toBe(400);
    const sent = await call("sam", "POST", "/portal/extra/shout-outs", { scribeId: "scr_kim", message: "Thanks for Friday!" });
    expect(sent.status).toBe(201);
    const mine = await call("kim", "GET", "/portal/kudos");
    expect(mine.json).toMatchObject([{ fromName: "Sam Rivera", message: "Thanks for Friday!", peer: true }]);
    const onProfile = await call("chief", "GET", "/scribe-insights/shout-outs?scribeId=scr_kim");
    expect(onProfile.json[0]).toMatchObject({ peer: true, hidden: false });
    expect((await call("chief", "POST", `/scribe-insights/shout-outs/${sent.json.id}/hide`)).status).toBe(200);
    expect((await call("kim", "GET", "/portal/kudos")).json).toEqual([]);
    expect((await call("chief", "GET", "/scribe-insights/shout-outs?scribeId=scr_kim")).json[0].hidden).toBe(true);
    // Scribes can't use the managers' routes.
    expect((await call("kim", "GET", "/scribe-insights/shout-outs?scribeId=scr_kim")).status).toBe(403);
  });
});
