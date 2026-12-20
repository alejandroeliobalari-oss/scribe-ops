import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { previousMonth, quarterOf } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { addDays, dateIn } from "../assistant/util";
import { runClientMonthlyEmails, wordHighlights } from "./service";

/**
 * Client tools (docs/adr/0046): University of Miami (UM) has a client login; Jackson Health (JH)
 * is another client behind the wall. The Senior Chief looks after JH only.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { client: "usr_client", jh: "usr_jh", am: "usr_am", senior: "usr_senior" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, text, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : null };
}
const today = dateIn(new Date(), "America/New_York");
/** Noon UTC `n` days from today: the same local day in Miami. */
const at = (n: number, h = 14) => `${addDays(today, n)}T${String(h).padStart(2, "0")}:00:00.000Z`;
const lastMonth = previousMonth(today);

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami'), ('cli_jh', 'org_a', 'Jackson Health')`,
    `INSERT INTO users (id, org_id, email, name, role, client_id) VALUES ('usr_client', 'org_a', 'pm@um.test', 'Pat Practice', 'client', 'cli_um'), ('usr_client2', 'org_a', 'quiet@um.test', 'Quinn Quiet', 'client', 'cli_um'), ('usr_jh', 'org_a', 'pm@jh.test', 'Jo Jackson', 'client', 'cli_jh')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_am', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager'), ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_um', 'org_a', 'UM Hospital', 'America/New_York'), ('site_jh', 'org_a', 'Jackson Main', 'America/New_York')`,
    `INSERT INTO client_sites (site_id, client_id, org_id) VALUES ('site_um', 'cli_um', 'org_a'), ('site_jh', 'cli_jh', 'org_a')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_um', 'org_a', 'UM Cardiology', 'cli_um'), ('div_jh', 'org_a', 'JH Hospitalists', 'cli_jh')`,
    `INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_senior', 'cli_jh')`,
    `INSERT INTO providers (id, org_id, name, division_id, specialty) VALUES ('prv_lin', 'org_a', 'Dr. Lin', 'div_um', 'Cardiology'), ('prv_ray', 'org_a', 'Dr. Ray', 'div_um', NULL), ('prv_jh', 'org_a', 'Dr. Patel', 'div_jh', NULL)`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1)`,
    // Next two weeks: Dr. Lin covered tomorrow, Dr. Ray being filled in 2 days and closed in 3; JH's own shift.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_1', 'org_a', 'prv_lin', 'site_um', 'scr_sam', '${at(1)}', '${at(1, 20)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_2', 'org_a', 'prv_ray', 'site_um', '${at(2)}', '${at(2, 20)}', 'open', '${at(-1)}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, cancel_reason) VALUES ('shf_3', 'org_a', 'prv_ray', 'site_um', '${at(3)}', '${at(3, 20)}', 'cancelled', 'provider_cancelled')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_jh', 'org_a', 'prv_jh', 'site_jh', 'scr_sam', '${at(1)}', '${at(1, 20)}', 'assigned')`,
    // Draft shifts never show to clients.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, draft) VALUES ('shf_draft', 'org_a', 'prv_lin', 'site_um', '${at(4)}', '${at(4, 20)}', 'open', 1)`,
    // Last month: one covered shift for the monthly email.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_lm', 'org_a', 'prv_lin', 'site_um', 'scr_sam', '${lastMonth}-10T13:00:00.000Z', '${lastMonth}-10T21:00:00.000Z', 'assigned')`,
    `INSERT INTO client_login_prefs (user_id, org_id, monthly_email) VALUES ('usr_client2', 'org_a', 0)`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("welcome (ONB6)", () => {
  it("shows the welcome once and keeps the monthly email choice", async () => {
    expect((await call("client", "GET", "/client-tools/mine/home")).json).toEqual({ welcomed: false, monthlyEmail: true, satisfactionDue: null });
    expect((await call("client", "POST", "/client-tools/mine/welcome", { monthlyEmail: false })).status).toBe(200);
    expect((await call("client", "GET", "/client-tools/mine/home")).json).toMatchObject({ welcomed: true, monthlyEmail: false });
    await call("client", "PUT", "/client-tools/mine/monthly-email", { on: true });
    expect((await call("client", "GET", "/client-tools/mine/home")).json).toMatchObject({ welcomed: true, monthlyEmail: true });
  });

  it("is only for client logins", async () => {
    expect((await call("am", "GET", "/client-tools/mine/home")).status).toBe(403);
    expect((await call("client", "GET", "/client-tools/clients/cli_um/asks")).status).toBe(403);
  });
});

describe("next two weeks (CLI1)", () => {
  it("shows covered, being filled and closed per provider, never a scribe", async () => {
    const r = await call("client", "GET", "/client-tools/mine/upcoming");
    expect(r.status).toBe(200);
    expect(r.json.days).toHaveLength(14);
    expect(r.json.providers.map((p: { name: string }) => p.name)).toEqual(["Dr. Ray", "Dr. Lin"]);
    const [ray, lin] = r.json.providers;
    expect(lin.cells[addDays(today, 1)]).toEqual({ status: "covered", shifts: 1 });
    expect(ray.cells[addDays(today, 2)]).toEqual({ status: "filling", shifts: 1 });
    expect(ray.cells[addDays(today, 3)]).toEqual({ status: "closed", shifts: 1 });
    expect(lin.cells[addDays(today, 4)]).toBeUndefined();
    expect(r.json.totals).toEqual({ covered: 1, filling: 1, closed: 1 });
    expect(r.text).not.toContain("Sam Rivera");
    expect(r.text).not.toContain("scr_sam");
    expect(r.text).not.toContain("Dr. Patel");
  });

  it("lets managers preview it inside their client scope only", async () => {
    expect((await call("am", "GET", "/client-tools/clients/cli_um/upcoming")).json.totals.covered).toBe(1);
    expect((await call("senior", "GET", "/client-tools/clients/cli_um/upcoming")).status).toBe(404);
    expect((await call("senior", "GET", "/client-tools/clients/cli_jh/upcoming")).status).toBe(200);
  });
});

describe("ask for coverage (CLI3)", () => {
  it("adds a new provider to the pipeline and a task for the account manager", async () => {
    const r = await call("client", "POST", "/client-tools/mine/asks", { kind: "new_provider", providerName: "Dr. New", specialty: "Neurology", siteId: "site_um", fromDate: addDays(today, 20), notes: "Starts in January" });
    expect(r.status).toBe(201);
    const asks = (await call("client", "GET", "/client-tools/mine/asks")).json;
    expect(asks[0]).toMatchObject({ what: "Dr. New (Neurology)", status: "received", pipelineStage: "Requested", site: "UM Hospital", askedBy: "Pat Practice" });
    expect(asks[0].taskId).toBeUndefined();
    const detail = (await call("am", "GET", "/client-success/clients/cli_um")).json;
    expect(detail.pipeline[0]).toMatchObject({ providerName: "Dr. New", stage: "requested", source: "client" });
    const task = await t.DB.prepare("SELECT title, assigned_to FROM tasks WHERE title LIKE '%Dr. New%'").first<{ title: string; assigned_to: string }>();
    expect(task).toMatchObject({ assigned_to: "usr_am" });
  });

  it("follows the pipeline until a manager sets the status by hand", async () => {
    const pipe = (await call("am", "GET", "/client-success/clients/cli_um")).json.pipeline[0];
    await call("am", "PATCH", `/client-success/clients/cli_um/pipeline/${pipe.id}`, { stage: "hiring" });
    let ask = (await call("client", "GET", "/client-tools/mine/asks")).json[0];
    expect(ask).toMatchObject({ status: "in_progress", pipelineStage: "Hiring" });
    expect((await call("am", "PATCH", `/client-tools/clients/cli_um/asks/${ask.id}`, { status: "done", statusNote: "Scribe starts Monday." })).status).toBe(200);
    ask = (await call("client", "GET", "/client-tools/mine/asks")).json[0];
    expect(ask).toMatchObject({ status: "done", statusNote: "Scribe starts Monday." });
  });

  it("asks for an extra day only with the client's own providers", async () => {
    expect((await call("client", "POST", "/client-tools/mine/asks", { kind: "extra_day", providerId: "prv_jh", fromDate: addDays(today, 5) })).status).toBe(400);
    expect((await call("client", "POST", "/client-tools/mine/asks", { kind: "extra_day", fromDate: addDays(today, 5) })).status).toBe(400);
    expect((await call("client", "POST", "/client-tools/mine/asks", { kind: "extra_day", providerId: "prv_lin", fromDate: addDays(today, 5) })).status).toBe(201);
    expect((await call("jh", "GET", "/client-tools/mine/asks")).json).toEqual([]);
    const picks = (await call("client", "GET", "/client-tools/mine/picks")).json;
    expect(picks.providers.map((p: { name: string }) => p.name)).toEqual(["Dr. Lin", "Dr. Ray"]);
    expect(picks.sites).toEqual([{ id: "site_um", name: "UM Hospital" }]);
  });
});

describe("client satisfaction (CLI6)", () => {
  it("waits a week after the welcome, asks once a quarter and feeds health", async () => {
    expect((await call("client", "GET", "/client-tools/mine/home")).json.satisfactionDue).toBeNull();
    await t.DB.prepare("UPDATE client_login_prefs SET welcomed_at = ? WHERE user_id = 'usr_client'").bind(`${addDays(today, -10)}T12:00:00.000Z`).run();
    expect((await call("client", "GET", "/client-tools/mine/home")).json.satisfactionDue).toBe(quarterOf(today));
    expect((await call("client", "POST", "/client-tools/mine/satisfaction", { score: 2, comment: "Gaps on Mondays" })).status).toBe(200);
    // A second answer the same quarter is ignored.
    await call("client", "POST", "/client-tools/mine/satisfaction", { score: 5 });
    expect((await call("client", "GET", "/client-tools/mine/home")).json.satisfactionDue).toBeNull();
    const sum = (await call("am", "GET", "/client-tools/clients/cli_um/satisfaction")).json;
    expect(sum).toMatchObject({ average: 2, answers: 1 });
    expect(sum.recent[0]).toMatchObject({ score: 2, comment: "Gaps on Mondays", by: "Pat Practice" });
    const um = (await call("am", "GET", "/client-success/overview")).json.clients.find((c: { id: string }) => c.id === "cli_um");
    expect(um.health.reasons.map((x: { factor: string }) => x.factor)).toContain("satisfaction");
    const told = await t.DB.prepare("SELECT title FROM notifications WHERE user_id = 'usr_am' AND title LIKE '%rated%'").first<{ title: string }>();
    expect(told?.title).toBe("University of Miami rated scribe support 2 out of 5");
  });

  it("can be skipped, which counts as no answer", async () => {
    await t.DB.prepare("INSERT INTO client_login_prefs (user_id, org_id, welcomed_at) VALUES ('usr_jh', 'org_a', ?)").bind(`${addDays(today, -30)}T12:00:00.000Z`).run();
    await call("jh", "POST", "/client-tools/mine/satisfaction", { score: null });
    expect((await call("jh", "GET", "/client-tools/mine/home")).json.satisfactionDue).toBeNull();
    expect((await call("am", "GET", "/client-tools/clients/cli_jh/satisfaction")).json).toMatchObject({ average: null, answers: 0 });
  });
});

describe("monthly client email (CLI2)", () => {
  it("drafts last month with computed numbers, edits and sends to logins who want it", async () => {
    const r = await call("am", "POST", "/client-tools/clients/cli_um/email/draft", {});
    expect(r.status).toBe(201);
    let detail = (await call("am", "GET", "/client-tools/clients/cli_um/email")).json;
    expect(detail.autoSend).toBe(false);
    expect(detail.recipients).toEqual([
      { name: "Pat Practice", email: "pm@um.test", on: true },
      { name: "Quinn Quiet", email: "quiet@um.test", on: false },
    ]);
    const draft = detail.emails[0];
    expect(draft).toMatchObject({ month: lastMonth, status: "draft", byAi: false });
    expect(draft.subject).toContain("University of Miami: your scribe summary for");
    expect(draft.body).toContain("8 hours of scribe support");
    expect(draft.body).toContain("Dr. Lin: 8 hours");
    expect(draft.body).not.toContain("Sam Rivera");

    expect((await call("am", "PATCH", `/client-tools/clients/cli_um/email/${draft.id}`, { subject: "Your November summary", body: `${draft.body}\n\nThanks, Alex` })).status).toBe(200);
    const sent = await call("am", "POST", `/client-tools/clients/cli_um/email/${draft.id}/send`);
    // Google isn't connected in tests: the email waits in the outbox to be sent by hand.
    expect(sent.json).toEqual({ sent: 0, queued: 1 });
    detail = (await call("am", "GET", "/client-tools/clients/cli_um/email")).json;
    expect(detail.emails[0]).toMatchObject({ status: "sent", sentTo: 1, subject: "Your November summary", sentBy: "Alex Manager" });
    const out = await t.DB.prepare("SELECT to_email, kind FROM email_outbox WHERE kind = 'client_monthly'").all<{ to_email: string }>();
    expect(out.results.map((x) => x.to_email)).toEqual(["pm@um.test"]);
    // A sent email can't be edited.
    expect((await call("am", "PATCH", `/client-tools/clients/cli_um/email/${draft.id}`, { subject: "x", body: "y" })).status).toBe(404);
  });

  it("keeps managers to their client scope and the switch to directory editors", async () => {
    expect((await call("senior", "GET", "/client-tools/clients/cli_um/email")).status).toBe(404);
    expect((await call("senior", "PUT", "/client-tools/clients/cli_um/email/settings", { autoSend: true })).status).toBe(404);
    expect((await call("am", "PUT", "/client-tools/clients/cli_jh/email/settings", { autoSend: true })).status).toBe(200);
  });

  it("drafts on the 2nd only, and sends right away for clients set to skip review", async () => {
    const [y, m] = today.split("-").map(Number) as [number, number];
    const second = new Date(Date.UTC(y, m - 1, 2, 12));
    expect(await runClientMonthlyEmails(env, new Date(Date.UTC(y, m - 1, 3, 12)))).toBe(0);
    // UM already has last month's email; JH gets one, sent without review.
    expect(await runClientMonthlyEmails(env, second)).toBe(1);
    const jh = (await call("am", "GET", "/client-tools/clients/cli_jh/email")).json;
    expect(jh.emails[0]).toMatchObject({ month: previousMonth(dateIn(second, "America/New_York")), status: "sent", sentBy: "Sent automatically" });
    expect(await runClientMonthlyEmails(env, second)).toBe(0);
  });

  it("falls back to plain words when the AI writes a number it wasn't given", async () => {
    const facts = { client: "UM", month: "2026-11", monthLabel: "November 2026", hours: 8, previousHours: 0, covered: 1, requested: 1, coverage: 1, fillRate: null, onTimeRate: null, providers: 1, topProviders: [], concernsResolved: 0, concernsOpen: 0, newProvidersLive: 0 };
    const liar = { run: async () => ({ response: "Your providers enjoyed 4000 hours of scribe support in November 2026, a wonderful month for the whole team at UM." }) };
    expect(await wordHighlights(liar, facts)).toMatchObject({ byAi: false });
    const honest = { run: async () => ({ response: "In November 2026 your providers had 8 hours of scribe support, and every one of the 1 shifts had a scribe, so coverage was 100%." }) };
    expect(await wordHighlights(honest, facts)).toMatchObject({ byAi: true });
  });
});
