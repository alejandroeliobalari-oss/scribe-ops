/**
 * Admin and reliability (round two, workstream 8, docs/adr/0032), against a real local D1 with the
 * demo seed: settings history and revert, access review, manager handover, data health, job
 * heartbeat and the free-plan limits watch.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cronEveryMinutes, jobOverdue, quarterOf, type AccessReviewView, type DataHealthReport, type HandoverPreview, type SettingsChangeView } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { checkMissedJobs, job, jobViews } from "../ops/heartbeat";
import { countUsage, refreshCloudflareUsage, sumCloudflare, usageView } from "../ops/usage";
import { dayOfQuarter, remindAccessReview } from "./access-review";
import { diffRows, matchArea } from "./settings-history";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const TOKEN = "test-token-senior";

async function exec(sql: string) {
  for (const line of sql.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
}

async function call<T = unknown>(method: string, path: string, body?: unknown, token = TOKEN): Promise<{ status: number; json: T }> {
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
  await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(TOKEN), "usr_admin", Date.now() + 86_400_000, Date.now()).run();
  await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex("test-token-chief"), "usr_chief", Date.now() + 86_400_000, Date.now()).run();
}, 120_000);
afterAll(() => t?.dispose());

describe("settings history (ADM4)", () => {
  it("matches settings paths and diffs only real changes", () => {
    expect(matchArea("/api/coverage/settings")?.area.area).toBe("coverage");
    expect(matchArea("/api/flags/attendance")?.filter).toEqual({ flag: "attendance" });
    expect(matchArea("/api/admin-tools/division-settings/div_north")?.filter).toEqual({ divisionId: "div_north" });
    expect(matchArea("/api/shifts/shf_1")).toBeNull();
    const a = { keys: [], ignore: ["updatedAt"] };
    expect(diffRows(a, { orgId: "o", x: 1, updatedAt: "a" }, { orgId: "o", x: 1, updatedAt: "b" })).toEqual([]);
    expect(diffRows(a, null, { orgId: "o", x: 2 })).toEqual([{ field: "x", before: "(default)", after: 2 }]);
  });

  it("records a save with who and what, and puts it back", async () => {
    expect((await call("PUT", "/api/schedule/settings", { weeklyHoursLimit: 40, dailyHoursLimit: null })).status).toBe(200);
    expect((await call("PUT", "/api/schedule/settings", { weeklyHoursLimit: 36, dailyHoursLimit: 10 })).status).toBe(200);
    const { json: history } = await call<SettingsChangeView[]>("GET", "/api/admin-health/settings-history");
    const latest = history[0]!;
    expect(latest.areaLabel).toBe("Schedule");
    expect(latest.changedBy).toBe("Demo Senior Chief");
    expect(latest.fields).toEqual(
      expect.arrayContaining([
        { field: "weeklyHoursLimit", before: 40, after: 36 },
        { field: "dailyHoursLimit", before: null, after: 10 },
      ]),
    );
    expect(latest.canRevert).toBe(true);
    // The first save created the row: it can't be reverted any more, the later change is the latest.
    expect(history[1]?.canRevert).toBe(false);

    expect((await call("POST", `/api/admin-health/settings-history/${latest.id}/revert`)).status).toBe(200);
    const row = await t.DB.prepare("SELECT weekly_hours_limit w, daily_hours_limit d FROM schedule_settings WHERE org_id = 'org_demo'").first<{ w: number; d: number | null }>();
    expect(row).toEqual({ w: 40, d: null });
    const { json: after } = await call<SettingsChangeView[]>("GET", "/api/admin-health/settings-history");
    expect(after[0]!.revertOf).toBe(latest.id);
    expect(after.find((h) => h.id === latest.id)!.revertedBy).toBe("Demo Senior Chief");
    expect((await call("POST", `/api/admin-health/settings-history/${latest.id}/revert`)).status).toBe(409);
  });

  it("refuses to revert when the setting changed again since", async () => {
    await call("PUT", "/api/schedule/settings", { weeklyHoursLimit: 44, dailyHoursLimit: null });
    const { json: h1 } = await call<SettingsChangeView[]>("GET", "/api/admin-health/settings-history");
    const first = h1[0]!;
    // A change outside the settings route (e.g. a script) leaves the history behind.
    await t.DB.prepare("UPDATE schedule_settings SET weekly_hours_limit = 50 WHERE org_id = 'org_demo'").run();
    const r = await call<{ error: string }>("POST", `/api/admin-health/settings-history/${first.id}/revert`);
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("changed_since");
  });

  it("is not recorded for a refused save, and chiefs can't read it", async () => {
    const before = await count("SELECT COUNT(*) n FROM settings_changes");
    expect((await call("PUT", "/api/schedule/settings", { weeklyHoursLimit: 30 }, "test-token-chief")).status).toBe(403);
    expect(await count("SELECT COUNT(*) n FROM settings_changes")).toBe(before);
    expect((await call("GET", "/api/admin-health/settings-history", undefined, "test-token-chief")).status).toBe(403);
  });
});

describe("data health check (LIV2)", () => {
  it("lists what's missing with links to fix it", async () => {
    await exec(`UPDATE providers SET division_id = NULL WHERE id = 'prv_5';\nUPDATE scribes SET phone = NULL WHERE id = 'scr_1';\nUPDATE sites SET address = NULL WHERE id IN (SELECT id FROM sites LIMIT 1);`);
    const { status, json } = await call<DataHealthReport>("GET", "/api/admin-health/data");
    expect(status).toBe(200);
    const group = (k: string) => json.groups.find((g) => g.check === k)!;
    expect(group("provider_no_division").items.map((i) => i.id)).toContain("prv_5");
    expect(group("provider_no_division").items[0]!.href).toMatch(/^\/providers\?id=/);
    expect(group("scribe_no_phone").items.map((i) => i.id)).toContain("scr_1");
    expect(group("site_no_address").count).toBeGreaterThan(0);
    expect(json.total).toBe(json.groups.reduce((n, g) => n + g.count, 0));
  });
});

describe("quarterly access review (ADM2)", () => {
  it("keeps and removes managers, and completes when everyone is decided", async () => {
    const { json: start } = await call<AccessReviewView>("GET", "/api/admin-health/access-review");
    expect(start.quarter).toBe(quarterOf(new Date()));
    expect(start.people.map((p) => p.userId)).toEqual(expect.arrayContaining(["usr_admin", "usr_chief"]));
    expect(start.people.find((p) => p.userId === "usr_chief")!.divisions).toEqual(["North"]);
    expect((await call("POST", "/api/admin-health/access-review", { userId: "usr_admin", decision: "remove" })).status).toBe(403);
    await exec(`INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_old', 'org_demo', 'old@scribeamerica.com', 'Old Chief', 'chief_scribe');\nINSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_old', 'div_south');`);
    await call("POST", "/api/admin-health/access-review", { userId: "usr_admin", decision: "keep" });
    await call("POST", "/api/admin-health/access-review", { userId: "usr_chief", decision: "keep" });
    const { json: done } = await call<AccessReviewView>("POST", "/api/admin-health/access-review", { userId: "usr_old", decision: "remove" });
    expect(done.completedAt).not.toBeNull();
    const old = done.people.find((p) => p.userId === "usr_old")!;
    expect(old.decision).toBe("remove");
    expect(old.divisions).toEqual(["South"]);
    expect(await count("SELECT COUNT(*) n FROM users WHERE id = 'usr_old' AND removed_at IS NOT NULL")).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM manager_divisions WHERE user_id = 'usr_old'")).toBe(0);
  });

  it("reminds on day 1 and day 30 of a quarter only, unless done", async () => {
    expect(dayOfQuarter(new Date("2027-01-01T10:00:00Z"))).toBe(1);
    expect(dayOfQuarter(new Date("2027-04-30T10:00:00Z"))).toBe(30);
    expect(await remindAccessReview(env, new Date("2027-01-05T10:00:00Z"))).toBe(0);
    expect(await remindAccessReview(env, new Date("2027-01-01T10:00:00Z"))).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM notifications WHERE kind = 'access_review_due'")).toBeGreaterThan(0);
  });
});

describe("manager handover (ADM1)", () => {
  it("previews then moves Divisions, open Tasks and rules", async () => {
    await exec(
      [
        `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_new', 'org_demo', 'new@scribeamerica.com', 'New Chief', 'chief_scribe');`,
        `INSERT INTO tasks (id, org_id, title, status, source, created_by) VALUES ('tsk_h1', 'org_demo', 'Follow up', 'open', 'manual', 'usr_chief');`,
        `INSERT INTO tasks (id, org_id, title, status, source, created_by) VALUES ('tsk_h2', 'org_demo', 'Old', 'done', 'manual', 'usr_chief');`,
        `INSERT INTO automation_rules (id, org_id, "trigger", action, target_user_id) VALUES ('rul_h1', 'org_demo', 'call_out', 'notify_user', 'usr_chief');`,
      ].join("\n"),
    );
    const input = { fromUserId: "usr_chief", toUserId: "usr_new", parts: ["divisions", "tasks", "rules", "delegations"] };
    const { json: p } = await call<HandoverPreview>("POST", "/api/admin-health/handovers/preview", input);
    expect(p.divisions.map((x) => x.name)).toEqual(["North"]);
    expect(p.tasks).toBe(1);
    expect(p.rules).toBe(1);
    expect(p.toSeesAll).toBe(false);
    expect((await call("POST", "/api/admin-health/handovers", input)).status).toBe(201);
    expect(await count("SELECT COUNT(*) n FROM manager_divisions WHERE user_id = 'usr_new' AND division_id = 'div_north'")).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM manager_divisions WHERE user_id = 'usr_chief'")).toBe(0);
    expect(await count("SELECT COUNT(*) n FROM tasks WHERE id = 'tsk_h1' AND created_by = 'usr_new'")).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM tasks WHERE id = 'tsk_h2' AND created_by = 'usr_chief'")).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM automation_rules WHERE target_user_id = 'usr_new'")).toBe(1);
    const { json: list } = await call<{ fromName: string; moved: { divisions: number } }[]>("GET", "/api/admin-health/handovers");
    expect(list[0]).toMatchObject({ fromName: "Demo Chief Scribe", moved: { divisions: 1 } });
  });

  it("refuses the same manager on both sides", async () => {
    expect((await call("POST", "/api/admin-health/handovers/preview", { fromUserId: "usr_new", toUserId: "usr_new", parts: ["tasks"] })).status).toBe(400);
  });
});

describe("job heartbeat (OPS1)", () => {
  it("knows how often a cron runs and when a run is overdue", () => {
    expect(cronEveryMinutes("*/5 * * * *")).toBe(5);
    expect(cronEveryMinutes("0 * * * *")).toBe(60);
    expect(cronEveryMinutes("0 7 * * *")).toBe(1440);
    const now = new Date("2026-12-17T12:00:00Z");
    expect(jobOverdue("2026-12-17T11:45:00Z", 5, now)).toBe(false);
    expect(jobOverdue("2026-12-17T11:35:00Z", 5, now)).toBe(true);
    expect(jobOverdue(null, 5, now)).toBe(false);
  });

  it("records runs and failures, and alerts once per outage", async () => {
    await job(env, "0 * * * *", "cron test ok", async () => undefined);
    await job(env, "0 * * * *", "cron test ok", async () => undefined);
    await job(env, "*/5 * * * *", "cron test fails", async () => {
      throw new Error("boom");
    });
    const views = await jobViews(env);
    expect(views.find((j) => j.job === "cron test ok")).toMatchObject({ runs: 2, failures: 0, lastOk: true });
    expect(views.find((j) => j.job === "cron test fails")).toMatchObject({ runs: 1, failures: 1, lastOk: false, lastError: "Error: boom" });
    const later = new Date(Date.now() + 3 * 3600_000);
    expect(await checkMissedJobs(env, later)).toEqual(expect.arrayContaining(["cron test ok", "cron test fails"]));
    const n = await count("SELECT COUNT(*) n FROM notifications WHERE kind = 'job_missed'");
    expect(n).toBeGreaterThan(0);
    await checkMissedJobs(env, later);
    expect(await count("SELECT COUNT(*) n FROM notifications WHERE kind = 'job_missed'")).toBe(n);
  });
});

describe("free-plan limits watch (OPS2)", () => {
  it("counts Gmail sends per day and shows Cloudflare as not connected", async () => {
    const now = new Date("2026-12-17T15:00:00Z");
    await countUsage(env, "org_demo", "gmail_sends", 1700, now);
    const v = await usageView(env, "org_demo", now);
    expect(v.cloudflareConnected).toBe(false);
    const gmail = v.metrics.find((m) => m.metric === "gmail_sends")!;
    expect(gmail).toMatchObject({ value: 1700, warn: true });
    expect(v.metrics.find((m) => m.metric === "d1_rows_read")!.value).toBeNull();
  });

  it("reads account usage from Cloudflare when connected", async () => {
    expect(sumCloudflare({ d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 10, rowsWritten: 2 } }, { sum: { rowsRead: 5 } }], workersInvocationsAdaptive: [{ sum: { requests: 9 } }] })).toEqual({
      d1_rows_read: 15,
      d1_rows_written: 2,
      worker_requests: 9,
    });
    const cf = { ...env, CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "acc" } as Bindings;
    const now = new Date("2026-12-18T15:00:00Z");
    let sent: { query: string; variables: { account: string } } | null = null;
    const fake = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return Response.json({ data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 4_500_000, rowsWritten: 1000 } }], workersInvocationsAdaptive: [{ sum: { requests: 500 } }] }] } } });
    }) as unknown as typeof fetch;
    expect(await refreshCloudflareUsage(cf, now, fake)).toBe(true);
    expect(sent!.variables.account).toBe("acc");
    expect(sent!.query).toContain('date_geq: "2026-12-18"');
    const v = await usageView(cf, "org_demo", now);
    expect(v.metrics.find((m) => m.metric === "d1_rows_read")).toMatchObject({ value: 4_500_000, warn: true });
    expect(v.metrics.find((m) => m.metric === "worker_requests")).toMatchObject({ value: 500, warn: false });

    const failing = (async () => Response.json({ errors: [{ message: "not authorized" }] }, { status: 403 })) as unknown as typeof fetch;
    expect(await refreshCloudflareUsage(cf, now, failing)).toBe(false);
    expect((await usageView(cf, "org_demo", now)).lastCloudflareError).toMatch(/Account Analytics/);
  });
});
