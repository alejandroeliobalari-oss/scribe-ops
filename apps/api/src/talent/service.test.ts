import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { runTalentDaily, runTalentHourly } from "./cron";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { senior: "usr_senior", north: "usr_north", ana: "usr_ana", sam: "usr_sam", limited: "usr_limited" } as const;
const H = 3_600_000;
const iso = (offsetH: number) => new Date(Date.now() + offsetH * H).toISOString();

async function call(who: keyof typeof WHO | null, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { ...(who ? { authorization: `Bearer tok-${who}` } : {}), "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const one = async <T,>(sql: string, ...binds: unknown[]) => (await t.DB.prepare(sql).bind(...binds).first<T>())!;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_ana', 'org_a', 'ana@x.test', 'Ana Trainer', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North'), ('div_s', 'org_a', 'South')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_limited', 'org_a', 'l@x.test', 'Limited Senior', 'senior_chief')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_n', 'org_a', 'North Health'), ('cli_s', 'org_a', 'South Health')`,
    `UPDATE divisions SET client_id = 'cli_n' WHERE id = 'div_n'`,
    `UPDATE divisions SET client_id = 'cli_s' WHERE id = 'div_s'`,
    `INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_limited', 'cli_s')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id, share_token_hash) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n', '${"x".repeat(64)}')`,
    `INSERT INTO scribes (id, org_id, name, work_email, phone, personal_email, active, user_id, start_date) VALUES ('scr_ana', 'org_a', 'Ana Trainer', 'ana@w.test', '555-1', 'ana@home.test', 1, 'usr_ana', '2025-01-06')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id, start_date, solo_from) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam', '2026-12-01', '2099-01-01')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_kim', 'org_a', 'Taylor Kim', 'kim@w.test', 1)`,
    `INSERT INTO scribes (id, org_id, name, work_email, phone, personal_email, active, last_day_available, lda_confirmed_at, start_date) VALUES ('scr_gone', 'org_a', 'Gone Person', 'gone@w.test', '555-9', 'gone@home.test', 0, '2025-01-10', '2025-01-01', '2024-06-03')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_ana', 'div_n'), ('scr_sam', 'div_n'), ('scr_kim', 'div_s')`,
    // Ana's shift with Dr. Lin, and Sam's Training Shift on it, both over.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_a', 'org_a', 'prv_1', 'site_1', 'scr_ana', '${iso(-10)}', '${iso(-2)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_t', 'org_a', 'prv_1', 'site_1', 'scr_sam', '${iso(-10)}', '${iso(-2)}', 'assigned')`,
    `INSERT INTO training_shifts (shift_id, org_id, trainee_scribe_id, trainer_scribe_id, trainer_shift_id, kind) VALUES ('shf_t', 'org_a', 'scr_sam', 'scr_ana', 'shf_a', 'shadow')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("chart quality (PEO3)", () => {
  it("logs scores on the org's scale and refuses patient information", async () => {
    expect((await call("north", "POST", "/talent/audits", { scribeId: "scr_sam", auditedOn: "2026-12-10", score: 84, charts: 10, counts: { hipaa_breach: 1, spelling_grammar: 2 }, note: "Missed ROS twice" })).status).toBe(201);
    expect((await call("north", "POST", "/talent/audits", { scribeId: "scr_sam", auditedOn: "2026-12-10", score: 84, charts: 10, note: "DOB 03/04/1962 wrong" })).status).toBe(422);
    await call("senior", "PUT", "/talent/settings", { qualityScale: "points" });
    expect((await call("north", "POST", "/talent/audits", { scribeId: "scr_sam", auditedOn: "2026-12-11", score: 4.5, charts: 5 })).status).toBe(400);
    await call("senior", "PUT", "/talent/settings", { qualityScale: "percent", qualityTarget: 90 });
    const q = await call("north", "GET", "/talent/scribes/scr_sam/quality");
    expect(q.json.summary).toMatchObject({ count: 1, average: 84, belowTarget: true });
    expect((await call("sam", "GET", "/talent/quality")).status).toBe(403);
    expect(q.json.audits[0]).toMatchObject({ charts: 10, deficiencies: 3, counts: { hipaa_breach: 1 } });
    // A QAA Eval needs no score.
    expect((await call("north", "POST", "/talent/audits", { scribeId: "scr_ana", auditedOn: "2026-12-12", charts: 6 })).status).toBe(201);
  });
});

describe("division review", () => {
  it("counts the month's QAA Evals and staff per Division, scoped for chiefs", async () => {
    const m = await call("senior", "GET", "/talent/review/monthly?month=2026-12");
    const north = m.json.columns.find((c: { id: string }) => c.id === "div_n");
    expect(north.values).toMatchObject({ chartsReviewed: 16, scribesEvaluated: 2, scribesWithDeficiencies: 1 });
    expect(m.json.columns.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(["div_n", "div_s", "total"]));
    const chief = await call("north", "GET", "/talent/review/monthly?month=2026-12");
    expect(chief.json.columns.map((c: { id: string }) => c.id)).toEqual(["div_n"]);
    const w = await call("north", "GET", "/talent/review/weekly");
    expect(w.json.columns[0].id).toBe("div_n");
    expect(w.json.columns[0].values).toHaveProperty("needToHire");
    expect((await call("sam", "GET", "/talent/review/weekly")).status).toBe(403);
    // A Senior Chief limited to South Health's Client sees only its Division.
    const limited = await call("limited", "GET", "/talent/review/monthly?month=2026-12");
    expect(limited.json.columns.map((c: { id: string }) => c.id)).toEqual(["div_s"]);
  });
});

describe("provider rates their scribe (PEO4)", () => {
  it("lists this week's scribes by first name and saves one rating per week", async () => {
    const token = "provider-link-token-0123456789";
    await t.DB.prepare("UPDATE providers SET share_token_hash = ? WHERE id = 'prv_1'").bind(await sha256Hex(token)).run();
    expect((await call(null, "GET", "/public/ratings/not-a-real-token-at-all")).status).toBe(404);
    const list = await call(null, "GET", `/public/ratings/${token}`);
    expect(list.json.map((x: { firstName: string }) => x.firstName).sort()).toEqual(["Ana", "Sam"]);
    expect(JSON.stringify(list.json)).not.toContain("scr_");
    const ana = list.json.find((x: { firstName: string }) => x.firstName === "Ana");
    expect((await call(null, "POST", `/public/ratings/${token}`, { ref: ana.ref, rating: 4 })).status).toBe(200);
    expect((await call(null, "POST", `/public/ratings/${token}`, { ref: ana.ref, rating: 5 })).status).toBe(200);
    expect((await call(null, "POST", `/public/ratings/${token}`, { ref: "nope", rating: 5 })).status).toBe(404);
    expect(await one<{ n: number; r: number }>("SELECT count(*) AS n, max(rating) AS r FROM provider_scribe_ratings WHERE scribe_id = 'scr_ana'")).toEqual({ n: 1, r: 5 });
  });
});

describe("trainer sign-off and capacity (PEO5, PEO6)", () => {
  it("nudges the trainer, who signs off in the portal; Solo From is suggested", async () => {
    await runTalentHourly(env);
    expect(await one<{ kind: string }>("SELECT kind FROM notifications WHERE user_id = 'usr_ana'")).toMatchObject({ kind: "training_signoff" });
    const mine = await call("ana", "GET", "/portal/training");
    expect(mine.json.toSign).toHaveLength(1);
    expect((await call("sam", "PUT", "/portal/training/shf_t", { checked: [0] })).status).toBe(404);
    // How many full sign-offs are needed lives on the path's sign-off step (docs/adr/0057).
    const [path] = (await call("senior", "GET", "/training-steps")).json;
    const steps = path.published.steps.map((x: { signoff: { items: string[] } | null }) => (x.signoff ? { ...x, signoff: { ...x.signoff, needed: 1 } } : x));
    expect((await call("senior", "PUT", `/training-steps/${path.id}/draft`, { steps })).status).toBe(200);
    expect((await call("senior", "POST", `/training-steps/${path.id}/publish`)).status).toBe(200);
    expect((await call("ana", "PUT", "/portal/training/shf_t", { checked: [0, 1, 2, 3, 4], note: "Great with the EHR" })).status).toBe(200);
    const trainees = await call("north", "GET", "/talent/trainees");
    expect(trainees.json[0]).toMatchObject({ scribeId: "scr_sam", complete: 1 });
    expect(trainees.json[0].suggestedSoloFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await call("north", "PUT", "/talent/trainees/scr_sam/solo-from", { soloFrom: trainees.json[0].suggestedSoloFrom })).status).toBe(200);
  });
  it("chiefs set trainers only in their divisions", async () => {
    expect((await call("north", "PUT", "/talent/trainers", { scribeId: "scr_ana", maxTrainees: 1, days: [1, 2] })).status).toBe(200);
    expect((await call("north", "PUT", "/talent/trainers", { scribeId: "scr_kim", maxTrainees: 1, days: [] })).status).toBe(403);
    const list = await call("north", "GET", "/talent/trainers");
    expect(list.json[0]).toMatchObject({ scribeId: "scr_ana", maxTrainees: 1, days: [1, 2] });
  });
});

describe("coaching (PEO8)", () => {
  it("reminds the owner when a follow-up is due", async () => {
    const res = await call("north", "POST", "/talent/coaching", { scribeId: "scr_sam", goal: "Close charts within 24 hours", followUpOn: "2026-01-01" });
    expect(res.status).toBe(201);
    await runTalentDaily(env);
    expect(await one<{ title: string }>("SELECT title FROM notifications WHERE user_id = 'usr_north' AND kind = 'people_followup'")).toMatchObject({ title: "Coaching follow-up with Sam Rivera" });
    expect((await call("north", "PATCH", `/talent/coaching/${res.json.id}`, { status: "met", outcome: "All charts closed same day" })).status).toBe(200);
    expect((await call("north", "GET", "/talent/coaching?open=1")).json).toHaveLength(0);
  });
});

describe("bulk edit (ADM5)", () => {
  it("chiefs change their own scribes, skip others, and can't move divisions", async () => {
    const res = await call("north", "POST", "/talent/bulk", { scribeIds: ["scr_sam", "scr_kim"], addSkill: "ED" });
    expect(res.json).toMatchObject({ changed: 1, skipped: [{ scribeId: "scr_kim", name: "Taylor Kim" }] });
    expect((await call("north", "POST", "/talent/bulk", { scribeIds: ["scr_sam"], addDivisionId: "div_s" })).status).toBe(403);
    expect((await call("senior", "POST", "/talent/bulk", { scribeIds: ["scr_sam", "scr_kim"], addDivisionId: "div_s", status: "probation_on" })).json.changed).toBe(2);
    expect(await one<{ n: number }>("SELECT count(*) AS n FROM scribe_divisions WHERE division_id = 'div_s'")).toEqual({ n: 2 });
    expect(await one<{ p: number; r: string }>("SELECT on_probation AS p, probation_review_on AS r FROM scribes WHERE id = 'scr_kim'")).toMatchObject({ p: 1 });
  });
});

describe("departed data cleanup (ADM6)", () => {
  it("the daily job removed phone and personal email and kept the record", async () => {
    expect(await one("SELECT phone, personal_email, name FROM scribes WHERE id = 'scr_gone'")).toEqual({ phone: null, personal_email: null, name: "Gone Person" });
    expect(await one("SELECT phone FROM scribes WHERE id = 'scr_ana'")).toEqual({ phone: "555-1" });
    const prev = await call("senior", "GET", "/talent/cleanup");
    expect(prev.json.done[0]).toMatchObject({ scribeId: "scr_gone" });
    expect(prev.json.due).toHaveLength(0);
  });
});

describe("reports (PEO2, PEO7, PEO9)", () => {
  it("answer for managers", async () => {
    expect((await call("north", "GET", "/talent/hiring?weeks=8")).json.divisions.map((d: { name: string }) => d.name)).toEqual(["North", "South"]);
    const m = await call("north", "GET", "/talent/matrix?kind=providers");
    expect(m.json.rows.find((r: { scribeId: string }) => r.scribeId === "scr_ana").cells.prv_1.recent).toBe(1);
    const c = await call("senior", "GET", "/talent/cohorts");
    expect(c.status).toBe(200);
    expect(c.json.byTrainer.some((r: { label: string }) => r.label === "Ana Trainer")).toBe(true);
  });
});
