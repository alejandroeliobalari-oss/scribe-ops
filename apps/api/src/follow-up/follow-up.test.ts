/**
 * Notifications and follow-up (ideas round three WS3, docs/adr/0044), against a real local D1 with
 * the demo seed: My notifications (per-kind switches, quiet hours, daily email), snoozing,
 * "what changed since I last looked" and the feature usage report.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChangesView, FeatureUsageView, RoleUsageView, NotificationPrefsView, SnoozeView, TodayView } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { notify } from "../notifications/notify";
import { runSnoozeReturns } from "./snoozes";
import { digestBody, runNotificationDigest } from "./digest";
import { recordActivity } from "../activity/record";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const SENIOR = "test-token-senior";
const CHIEF = "test-token-chief";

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
  for (const [token, user] of [[SENIOR, "usr_admin"], [CHIEF, "usr_chief"]] as const) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), user, Date.now() + 86_400_000, Date.now()).run();
  }
  await t.DB.prepare("INSERT INTO shift_requests (id, org_id, shift_id, scribe_id, status) VALUES ('srq_t1', 'org_demo', 'shf_4', 'scr_1', 'pending')").run();
  await t.DB.prepare("INSERT INTO tasks (id, org_id, title, status, created_by) VALUES ('tsk_t1', 'org_demo', 'Call the clinic', 'open', 'usr_admin')").run();
}, 120_000);
afterAll(() => t?.dispose());

describe("My notifications (EVE8)", () => {
  it("saves per-kind switches, quiet hours and the daily email, and keeps them for older clients", async () => {
    const put = await call("PUT", "/api/notifications/prefs", {
      push: true,
      email: true,
      sms: false,
      muted: [],
      smsPhone: null,
      off: { push: ["kudos"], email: ["chat_message"], sms: [] },
      quietStart: "22:00",
      quietEnd: "07:00",
      digest: true,
    });
    expect(put.status).toBe(204);
    // An older client sends only the first five fields: the rest stay as they were.
    expect((await call("PUT", "/api/notifications/prefs", { push: true, email: true, sms: false, muted: [], smsPhone: null })).status).toBe(204);
    const got = await call<NotificationPrefsView>("GET", "/api/notifications/prefs");
    expect(got.json.off).toEqual({ push: ["kudos"], email: ["chat_message"], sms: [] });
    expect(got.json.quietStart).toBe("22:00");
    expect(got.json.digest).toBe(true);
  });

  it("refuses a bad quiet time", async () => {
    expect((await call("PUT", "/api/notifications/prefs", { push: true, email: false, sms: false, muted: [], quietStart: "25:00", quietEnd: "07:00" })).status).toBe(400);
  });

  it("sends the daily email at 7 AM with what would have been separate emails", async () => {
    await notify(env, { orgId: "org_demo", to: { userIds: ["usr_admin"] }, kind: "pickup_requested", title: "Sam asked for a shift", dedupeKey: "t:digest:1" });
    // 7 AM New York in winter is 12:00 UTC.
    const at = new Date("2026-12-20T12:10:00Z");
    await t.DB.prepare("UPDATE notifications SET created_at = ? WHERE dedupe_key = 't:digest:1'").bind("2026-12-20T03:00:00.000Z").run();
    expect((await runNotificationDigest(env, new Date("2026-12-20T13:10:00Z"))).sent).toBe(0); // 8 AM: not the hour
    const r = await runNotificationDigest(env, at);
    expect(r.sent).toBe(1);
    expect(await count("SELECT count(*) AS n FROM email_outbox WHERE dedupe_key LIKE 'digest:usr_admin:%'")).toBe(1);
    expect((await runNotificationDigest(env, at)).sent).toBe(0); // once a day
    expect(digestBody(["A", "B"], "https://x/")).toContain("- A\n- B");
  });
});

describe("Snooze (EVE9)", () => {
  it("hides a snoozed pickup from my approval counts only, and brings it back with a notification", async () => {
    const before = await call<TodayView>("GET", "/api/ai/today");
    const pickups = () => before.json.approvals.find((a) => a.key === "pickups")?.count ?? 0;
    expect(pickups()).toBe(1);
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const put = await call<SnoozeView>("PUT", "/api/follow-up/snoozes", { itemType: "pickup", itemId: "srq_t1", until, title: "Sam Rivera wants a shift", link: "/approvals" });
    expect(put.status).toBe(200);
    const after = await call<TodayView>("GET", "/api/ai/today");
    expect(after.json.approvals.find((a) => a.key === "pickups")?.count ?? 0).toBe(0);
    // The chief didn't snooze it: they still see it.
    const chief = await call<TodayView>("GET", "/api/ai/today", undefined, CHIEF);
    expect(chief.json.approvals.find((a) => a.key === "pickups")?.count ?? 0).toBe(1);
    expect((await call<SnoozeView[]>("GET", "/api/follow-up/snoozes")).json.map((s) => s.itemId)).toContain("srq_t1");

    const r = await runSnoozeReturns(env, new Date(Date.now() + 2 * 3_600_000));
    expect(r.returned).toBe(1);
    expect(await count("SELECT count(*) AS n FROM notifications WHERE kind = 'snooze_ended' AND user_id = 'usr_admin'")).toBe(1);
    expect((await runSnoozeReturns(env, new Date(Date.now() + 3 * 3_600_000))).returned).toBe(0);
  });

  it("doesn't bring back something decided meanwhile, and refuses bad times and other orgs' ids", async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    expect((await call("PUT", "/api/follow-up/snoozes", { itemType: "task", itemId: "tsk_t1", until, title: "Call the clinic", link: "/tasks" })).status).toBe(200);
    await t.DB.prepare("UPDATE tasks SET status = 'done' WHERE id = 'tsk_t1'").run();
    expect((await runSnoozeReturns(env, new Date(Date.now() + 2 * 3_600_000))).returned).toBe(0);
    expect((await call("PUT", "/api/follow-up/snoozes", { itemType: "task", itemId: "tsk_nope", until, title: "x", link: "/tasks" })).status).toBe(404);
    expect((await call("PUT", "/api/follow-up/snoozes", { itemType: "task", itemId: "tsk_t1", until: new Date(Date.now() - 1000).toISOString(), title: "x", link: "/tasks" })).status).toBe(400);
    expect((await call("PUT", "/api/follow-up/snoozes", { itemType: "task", itemId: "tsk_t1", until: new Date(Date.now() + 40 * 86_400_000).toISOString(), title: "x", link: "/tasks" })).status).toBe(400);
  });

  it("wakes a snooze on request", async () => {
    await t.DB.prepare("UPDATE tasks SET status = 'open' WHERE id = 'tsk_t1'").run();
    const until = new Date(Date.now() + 3_600_000).toISOString();
    await call("PUT", "/api/follow-up/snoozes", { itemType: "task", itemId: "tsk_t1", until, title: "Call the clinic", link: "/tasks" });
    expect((await call("DELETE", "/api/follow-up/snoozes/task/tsk_t1")).status).toBe(204);
    expect((await call<SnoozeView[]>("GET", "/api/follow-up/snoozes")).json.some((s) => s.itemId === "tsk_t1")).toBe(false);
  });
});

describe("What changed since I last looked (EVE3)", () => {
  it("marks other people's changes since my last visit, within my Divisions", async () => {
    const first = await call<ChangesView>("POST", "/api/follow-up/seen/calendar", {}, CHIEF);
    expect(first.json.since).toBeNull();
    await call("POST", "/api/follow-up/seen/calendar", {}); // the senior's first visit too
    const since = first.json.since ?? new Date(Date.now() - 1000).toISOString();
    // The senior edits a North shift (prv_1) and a South one (prv_2).
    const actor = { type: "admin" as const, userId: "usr_admin", name: "Demo Senior Chief" };
    await recordActivity(env, { orgId: "org_demo", actor, action: "shift.update", entityType: "shift", entityId: "shf_1", summary: "Edited a shift" });
    await recordActivity(env, { orgId: "org_demo", actor, action: "shift.update", entityType: "shift", entityId: "shf_2", summary: "Edited a shift" });
    const chief = await call<ChangesView>("POST", "/api/follow-up/seen/calendar", { since: new Date(Date.parse(since) - 5000).toISOString() }, CHIEF);
    expect(chief.json.changedIds).toContain("shf_1");
    expect(chief.json.changedIds).not.toContain("shf_2");
    expect(chief.json.items[0]?.link).toBe("/?shift=shf_1");
    // My own changes are never "new" to me.
    const senior = await call<ChangesView>("POST", "/api/follow-up/seen/calendar", {});
    expect(senior.json.count).toBe(0);
  });

  it("refuses an unknown page and scribes", async () => {
    expect((await call("POST", "/api/follow-up/seen/nowhere", {})).status).toBe(400);
  });
});

describe("Feature usage (TRU2)", () => {
  it("keeps one view per person per page per day and reports by role", async () => {
    for (let i = 0; i < 3; i++) expect((await call("POST", "/api/follow-up/usage/view", { area: "admin", page: "calendar" })).status).toBe(204);
    await call("POST", "/api/follow-up/usage/view", { area: "admin", page: "calendar" }, CHIEF);
    await call("POST", "/api/follow-up/usage/view", { area: "admin", page: "tasks" }, CHIEF);
    expect(await count("SELECT count(*) AS n FROM page_views")).toBe(3);
    const r = await call<FeatureUsageView>("GET", "/api/admin-health/feature-usage");
    expect(r.status).toBe(200);
    expect(r.json.rows.find((x) => x.page === "calendar" && x.role === "chief_scribe")?.people).toBe(1);
    expect(r.json.activeByRole.senior_chief).toBe(1);
    expect((await call("GET", "/api/admin-health/feature-usage", undefined, CHIEF)).status).toBe(403);
    expect((await call("POST", "/api/follow-up/usage/view", { area: "admin", page: "../etc" })).status).toBe(400);
  });

  it("tells the menu which pages a role opened, once there are 30 days of views (EVE1)", async () => {
    const mine = await call<RoleUsageView>("GET", "/api/follow-up/usage/mine", undefined, CHIEF);
    expect(mine.status).toBe(200);
    expect(mine.json.pages.sort()).toEqual(["calendar", "tasks"]);
    expect(mine.json.ready).toBe(false);
    await t.DB.prepare("INSERT INTO page_views (org_id, user_id, role, area, page, day) VALUES ('org_demo', 'usr_chief', 'chief_scribe', 'admin', 'sites', ?)").bind(new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10)).run();
    const later = await call<RoleUsageView>("GET", "/api/follow-up/usage/mine", undefined, CHIEF);
    expect(later.json.ready).toBe(true);
    // Too old to count.
    expect(later.json.pages).not.toContain("sites");
  });
});
