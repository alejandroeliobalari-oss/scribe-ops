import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { addDays, dateIn } from "../assistant/util";
import { runClientSuccessDaily } from "./service";

/**
 * Senior Account Manager tools (docs/adr/0045): University of Miami (UM) and Jackson Health (JH).
 * The Senior Chief looks after JH only; the Chief runs a UM Division.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { client: "usr_client", am: "usr_am", senior: "usr_senior", chief: "usr_chief" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, text, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : null };
}
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const today = dateIn(new Date(), "America/New_York");

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami'), ('cli_jh', 'org_a', 'Jackson Health')`,
    `INSERT INTO users (id, org_id, email, name, role, client_id) VALUES ('usr_client', 'org_a', 'pm@um.test', 'Practice Manager', 'client', 'cli_um')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_am', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'c@x.test', 'Chief', 'chief_scribe')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_um', 'org_a', 'UM Hospital', 'America/New_York'), ('site_jh', 'org_a', 'Jackson Main', 'America/New_York')`,
    `INSERT INTO client_sites (site_id, client_id, org_id) VALUES ('site_um', 'cli_um', 'org_a'), ('site_jh', 'cli_jh', 'org_a')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_um', 'org_a', 'UM Cardiology', 'cli_um'), ('div_jh', 'org_a', 'JH Hospitalists', 'cli_jh')`,
    `INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_senior', 'cli_jh')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_um')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_lin', 'org_a', 'Dr. Lin', 'div_um'), ('prv_jh', 'org_a', 'Dr. Patel', 'div_jh')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, last_day_available) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, '${addDays(today, 30)}')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, solo_from) VALUES ('scr_tia', 'org_a', 'Tia Trainee', 'tia@w.test', 1, '${addDays(today, 10)}')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_um'), ('scr_tia', 'div_um')`,
    `INSERT INTO weekly_patterns (id, org_id, provider_id, site_id, scribe_id, weekdays, start_time, end_time, valid_from) VALUES ('wp_1', 'org_a', 'prv_lin', 'site_um', 'scr_sam', '[1]', '08:00', '16:00', '2026-01-01')`,
    // UM: one covered past shift, one past shift left open (opened 60 hours before), one ahead.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_1', 'org_a', 'prv_lin', 'site_um', 'scr_sam', '${ago(30)}', '${ago(22)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_2', 'org_a', 'prv_lin', 'site_um', '${ago(28)}', '${ago(20)}', 'open', '${ago(90)}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_3', 'org_a', 'prv_lin', 'site_um', 'scr_sam', '${ago(-50)}', '${ago(-58)}', 'assigned')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("all-clients overview and health", () => {
  it("shows the account manager every client, most worrying first, with reasons", async () => {
    const r = await call("am", "GET", "/client-success/overview");
    expect(r.status).toBe(200);
    expect(r.json.clients.map((c: { name: string }) => c.name)).toEqual(["University of Miami", "Jackson Health"]);
    const um = r.json.clients[0];
    expect(um.targetPct).toBe(95);
    expect(um.hasCommitment).toBe(false);
    expect(um.months).toHaveLength(6);
    expect(um.health.status).not.toBe("green");
    expect(um.health.reasons.map((x: { factor: string }) => x.factor)).toEqual(expect.arrayContaining(["coverage", "staffing"]));
    expect(r.json.clients[1].health).toEqual({ score: 100, status: "green", reasons: [] });
  });

  it("keeps a Senior Chief to their own clients and a client login out", async () => {
    const senior = await call("senior", "GET", "/client-success/overview");
    expect(senior.json.clients.map((c: { name: string }) => c.name)).toEqual(["Jackson Health"]);
    expect((await call("senior", "GET", "/client-success/clients/cli_um")).status).toBe(404);
    expect((await call("client", "GET", "/client-success/overview")).status).toBe(403);
    expect((await call("client", "GET", "/client-success/clients/cli_um")).status).toBe(403);
  });

  it("lists staffing risks: one scribe, leaving and in training", async () => {
    const r = await call("am", "GET", "/client-success/clients/cli_um");
    expect(r.status).toBe(200);
    expect(r.json.risks.map((x: { kind: string }) => x.kind)).toEqual(["leaving", "one_scribe", "trainee"]);
    expect(r.json.risks[1].text).toBe("Only Sam Rivera has worked with Dr. Lin. Train a backup.");
    expect(r.json.providers.map((p: { name: string }) => p.name)).toEqual(["Dr. Lin"]);
  });
});

describe("concerns", () => {
  let id = "";
  it("logs a concern owned by whoever logs it, due in a week", async () => {
    const r = await call("am", "POST", "/client-success/clients/cli_um/concerns", { title: "Scribe arrived late twice", raisedOn: today, providerId: "prv_lin" });
    expect(r.status).toBe(201);
    id = r.json.id;
    const d = await call("am", "GET", "/client-success/clients/cli_um");
    expect(d.json.concerns[0]).toMatchObject({ title: "Scribe arrived late twice", owner: { name: "Alex Manager" }, provider: { name: "Dr. Lin" }, dueOn: addDays(today, 7), status: "open", overdue: false });
  });

  it("refuses an owner who doesn't look after the client, and patient information", async () => {
    expect((await call("am", "POST", "/client-success/clients/cli_um/concerns", { title: "x", raisedOn: today, ownerId: "usr_senior" })).status).toBe(400);
    expect((await call("am", "POST", "/client-success/clients/cli_um/concerns", { title: "Patient MRN 12345678 complained", raisedOn: today })).status).toBe(422);
  });

  it("resolves with a date and shows open ones in the business review pack", async () => {
    await call("am", "POST", "/client-success/clients/cli_um/concerns", { title: "Wants more Monday coverage", raisedOn: today });
    expect((await call("am", "PATCH", `/client-success/clients/cli_um/concerns/${id}`, { status: "resolved", resolution: "Talked to the scribe" })).status).toBe(200);
    const d = await call("am", "GET", "/client-success/clients/cli_um");
    const resolved = d.json.concerns.find((c: { id: string }) => c.id === id);
    expect(resolved).toMatchObject({ status: "resolved", resolvedOn: today, days: 0 });
    const q = `${today.slice(0, 4)}-Q${Math.ceil(Number(today.slice(5, 7)) / 3)}`;
    const pack = await call("am", "GET", `/client-reports/clients/cli_um/review?quarter=${q}`);
    expect(pack.json.concerns.map((c: { title: string }) => c.title)).toEqual(["Wants more Monday coverage"]);
  });

  it("lets a client login raise one and read back only what is shared", async () => {
    const r = await call("client", "POST", "/client-success/mine/concerns", { title: "Coverage gaps on Fridays", raisedOn: today });
    expect(r.status).toBe(201);
    const d = await call("am", "GET", "/client-success/clients/cli_um");
    const fromClient = d.json.concerns.find((c: { id: string }) => c.id === r.json.id);
    expect(fromClient).toMatchObject({ source: "client", owner: { name: "Alex Manager" } });
    await call("am", "PATCH", `/client-success/clients/cli_um/concerns/${r.json.id}`, { status: "resolved", resolution: "Internal: Sam swapped", sharedResolution: "Fridays are covered from next week." });
    const mine = await call("client", "GET", "/client-success/mine/concerns");
    expect(mine.json).toEqual([{ id: r.json.id, title: "Coverage gaps on Fridays", raisedOn: today, status: "resolved", sharedResolution: "Fridays are covered from next week." }]);
    expect(mine.text).not.toContain("Internal");
    const bell = await t.DB.prepare("SELECT title FROM notifications WHERE user_id = 'usr_am' AND kind = 'client_followup'").all();
    expect(bell.results.map((n) => n.title)).toContain("University of Miami raised a concern");
  });

  it("tells the owner once when a concern goes overdue", async () => {
    await t.DB.prepare(`INSERT INTO client_concerns (id, org_id, client_id, title, raised_on, owner_id, due_on) VALUES ('ccn_old', 'org_a', 'cli_jh', 'Old one', '${addDays(today, -20)}', 'usr_senior', '${addDays(today, -2)}')`).run();
    await runClientSuccessDaily(env);
    await runClientSuccessDaily(env);
    const rows = await t.DB.prepare("SELECT title FROM notifications WHERE user_id = 'usr_senior' AND kind = 'client_followup'").all();
    expect(rows.results.map((n) => n.title)).toEqual(["Jackson Health concern is overdue"]);
  });
});

describe("meetings, pipeline and dates", () => {
  it("adds a follow-up Task for the account manager when a chief logs a meeting", async () => {
    const r = await call("chief", "POST", "/client-success/clients/cli_um/meetings", { metOn: today, kind: "call", notes: "Asked about the new clinic", followUpOn: addDays(today, 3), followUp: "send the plan" });
    expect(r.status).toBe(201);
    const task = await t.DB.prepare("SELECT title, due_date, assigned_to FROM tasks WHERE id = ?").bind(r.json.taskId).first();
    expect(task).toEqual({ title: "Follow up with University of Miami: send the plan", due_date: addDays(today, 3), assigned_to: "usr_am" });
  });

  it("moves a provider through the pipeline and needs the real provider to go live", async () => {
    expect((await call("chief", "POST", "/client-success/clients/cli_um/pipeline", { providerName: "Dr. New" })).status).toBe(403);
    const r = await call("am", "POST", "/client-success/clients/cli_um/pipeline", { providerName: "Dr. New", specialty: "Cardiology", siteId: "site_um" });
    expect(r.status).toBe(201);
    expect((await call("am", "PATCH", `/client-success/clients/cli_um/pipeline/${r.json.id}`, { stage: "live" })).status).toBe(400);
    expect((await call("am", "PATCH", `/client-success/clients/cli_um/pipeline/${r.json.id}`, { stage: "hiring" })).status).toBe(200);
    const d = await call("am", "GET", "/client-success/clients/cli_um");
    expect(d.json.pipeline[0]).toMatchObject({ providerName: "Dr. New", stage: "hiring", stageDates: { requested: today, hiring: today }, daysInStage: 0, site: { name: "UM Hospital" } });
  });

  it("reminds about a renewal 14 days ahead, once", async () => {
    expect((await call("am", "PUT", "/client-success/clients/cli_jh/dates", { renewalOn: addDays(today, 10), nextReviewOn: null })).status).toBe(200);
    await runClientSuccessDaily(env);
    await runClientSuccessDaily(env);
    const rows = await t.DB.prepare("SELECT title FROM notifications WHERE user_id = 'usr_am' AND title LIKE '%renewal%'").all();
    expect(rows.results).toEqual([{ title: `Jackson Health's contract renewal is on ${addDays(today, 10)}` }]);
  });
});
