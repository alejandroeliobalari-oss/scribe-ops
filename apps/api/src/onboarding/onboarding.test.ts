import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { senior: "usr_senior", north: "usr_north", south: "usr_south", ana: "usr_ana" } as const;
const H = 3_600_000;
const iso = (offsetH: number) => new Date(Date.now() + offsetH * H).toISOString();

async function call(who: keyof typeof WHO | null, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { ...(who ? { authorization: `Bearer tok-${who}` } : {}), "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const all = async <T,>(sql: string, ...binds: unknown[]) => (await t.DB.prepare(sql).bind(...binds).all<T>()).results;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_south', 'org_a', 'so@x.test', 'Chief South', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_ana', 'org_a', 'ana@w.test', 'Ana Lopez', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North'), ('div_s', 'org_a', 'South')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n'), ('usr_south', 'div_s')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York'), ('site_2', 'org_a', 'South Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n')`,
    `INSERT INTO provider_sites (provider_id, site_id) VALUES ('prv_1', 'site_1')`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, active, user_id) VALUES ('scr_ana', 'org_a', 'Ana Lopez', 'ana@w.test', 'ana@home.test', 1, 'usr_ana')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_ben', 'org_a', 'Ben Ortiz', 'ben@w.test', 1), ('scr_cy', 'org_a', 'Cy Diaz', 'cy@w.test', 1)`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_ana', 'div_n'), ('scr_ben', 'div_n'), ('scr_cy', 'div_s')`,
    // Ana trains new hires on Dr. Lin's clinic tomorrow.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_t', 'org_a', 'prv_1', 'site_1', 'scr_ana', '${iso(20)}', '${iso(28)}', 'assigned')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("new hire in one step (ONB3)", () => {
  let runId = "";
  let scribeId = "";
  it("adds the scribe, Division, sites, training shifts, emails and checklist in one call", async () => {
    const res = await call("senior", "POST", "/onboarding/new-hire", {
      name: "Dana Reyes",
      workEmail: "Dana@w.test",
      personalEmail: "dana@home.test",
      divisionIds: ["div_n"],
      trainingSiteIds: ["site_1"],
      trainerScribeId: "scr_ana",
      trainerShiftIds: ["shf_t"],
    });
    expect(res.status).toBe(201);
    runId = res.json.id;
    scribeId = res.json.subjectId;
    const by = Object.fromEntries(res.json.steps.map((s: { key: string; status: string }) => [s.key, s.status]));
    // Gmail isn't connected in tests: both emails are ready to send by hand.
    expect(by).toEqual({ scribe: "done", divisions: "done", training_sites: "done", training_shifts: "done", booking_link: "needs_manual", invite: "needs_manual", checklist: "done" });
    const [s] = await all<{ work_email: string; solo_from: string | null; portal_invite_count: number }>("SELECT work_email, solo_from, portal_invite_count FROM scribes WHERE id = ?", scribeId);
    expect(s).toMatchObject({ work_email: "dana@w.test", portal_invite_count: 1 });
    // In training until after the last training shift.
    expect(s!.solo_from).not.toBeNull();
    expect(await all("SELECT * FROM training_shifts WHERE trainee_scribe_id = ?", scribeId)).toHaveLength(1);
    expect(await all("SELECT * FROM scribe_divisions WHERE scribe_id = ?", scribeId)).toHaveLength(1);
    expect(await all("SELECT * FROM first_week_checklists WHERE scribe_id = ?", scribeId)).toHaveLength(1);
  });
  it("refuses a duplicate work email and a chief without edit_directory", async () => {
    expect((await call("senior", "POST", "/onboarding/new-hire", { name: "Again", workEmail: "dana@w.test" })).status).toBe(409);
    expect((await call("north", "POST", "/onboarding/new-hire", { name: "X", workEmail: "x@w.test" })).status).toBe(403);
  });
  it("retries a failed step on its own", async () => {
    const res = await call("senior", "POST", `/onboarding/runs/${runId}/retry/invite`);
    expect(res.status).toBe(200);
    expect(res.json.steps.find((s: { key: string }) => s.key === "invite").status).toBe("needs_manual");
    const [s] = await all<{ portal_invite_count: number }>("SELECT portal_invite_count FROM scribes WHERE id = ?", scribeId);
    expect(s!.portal_invite_count).toBe(2);
    expect((await call("north", "POST", `/onboarding/runs/${runId}/retry/invite`)).status).toBe(403);
  });
  it("shows the run to managers who can see the scribe", async () => {
    expect((await call("north", "GET", "/onboarding/runs?kind=new_hire")).json.map((r: { id: string }) => r.id)).toContain(runId);
    expect((await call("south", "GET", "/onboarding/runs?kind=new_hire")).json).toEqual([]);
  });
});

describe("first-week checklist (ONB4)", () => {
  it("lets a manager start one and the scribe tick items; Roster ticks what it can tell", async () => {
    expect((await call("south", "POST", "/onboarding/scribes/scr_ana/first-week")).status).toBe(404);
    expect((await call("north", "POST", "/onboarding/scribes/scr_ana/first-week")).status).toBe(201);
    let mine = (await call("ana", "GET", "/portal/onboarding/first-week")).json;
    expect(mine.done).toBe(0);
    await call("ana", "POST", "/portal/onboarding/installed");
    mine = (await call("ana", "PUT", "/portal/onboarding/first-week", { item: "handbook" })).json;
    expect(mine.items.find((i: { key: string }) => i.key === "install")).toMatchObject({ done: true, auto: true });
    expect(mine.items.find((i: { key: string }) => i.key === "handbook")).toMatchObject({ done: true, auto: false });
    expect(mine.done).toBe(2);
    for (const item of ["push", "phone", "training", "meet_chief"]) mine = (await call("ana", "PUT", "/portal/onboarding/first-week", { item })).json;
    expect(mine.completedAt).not.toBeNull();
    const profile = (await call("north", "GET", "/onboarding/scribes/scr_ana")).json;
    expect(profile.firstWeek.done).toBe(6);
    expect(profile.invite).toMatchObject({ signedIn: true, installed: true });
  });
});

describe("portal invite campaign (SEC2)", () => {
  it("lists only scribes the manager can see, and sends to those not signed in", async () => {
    const north = (await call("north", "GET", "/onboarding/invites")).json as { name: string; signedIn: boolean }[];
    expect(north.map((r) => r.name)).not.toContain("Cy Diaz");
    const sent = (await call("north", "POST", "/onboarding/invites/send", { onlyNotInvited: true })).json;
    // Ben only: Ana signed in and Dana was invited by the new hire flow.
    expect(sent.manual.map((m: { name: string }) => m.name)).toEqual(["Ben Ortiz"]);
    expect(sent.manual[0].composeUrl).toContain("mail.google.com");
    const [cy] = await all<{ portal_invited_at: string | null }>("SELECT portal_invited_at FROM scribes WHERE id = 'scr_cy'");
    expect(cy!.portal_invited_at).toBeNull();
    // A chief can't invite outside their Divisions.
    expect((await call("north", "POST", "/onboarding/invites/send", { scribeIds: ["scr_cy"] })).json.manual).toEqual([]);
  });
});

describe("confirm my details (TRU1)", () => {
  it("asks until confirmed, saves changes, and shows managers who is overdue", async () => {
    expect((await call("ana", "GET", "/portal/onboarding/details")).json.due).toBe(true);
    const res = await call("ana", "POST", "/portal/onboarding/details/confirm", { phone: "555-0101", emergencyContactName: "Rosa Lopez", emergencyContactPhone: "555-0102" });
    expect(res.json).toMatchObject({ due: false, phone: "555-0101", emergencyContactName: "Rosa Lopez" });
    // One tap when nothing changed.
    expect((await call("ana", "POST", "/portal/onboarding/details/confirm", {})).json.phone).toBe("555-0101");
    const rows = (await call("north", "GET", "/onboarding/details")).json;
    expect(rows.find((r: { name: string }) => r.name === "Ana Lopez")).toMatchObject({ overdue: false, hasEmergencyContact: true });
    await t.DB.prepare("UPDATE scribes SET details_confirmed_at = ? WHERE id = 'scr_ana'").bind(iso(-24 * 200)).run();
    expect((await call("ana", "GET", "/portal/onboarding/details")).json.due).toBe(true);
  });
});

describe("new chief setup (ONB5)", () => {
  it("adds the sign-in, links the scribe record, adds starter views and rules", async () => {
    const res = await call("senior", "POST", "/onboarding/new-chief", { name: "Ana Lopez", email: "ana.chief@x.test", divisionIds: ["div_n"], scribeId: "scr_ana" });
    expect(res.status).toBe(201);
    const by = Object.fromEntries(res.json.steps.map((s: { key: string; status: string }) => [s.key, s.status]));
    expect(by).toEqual({ account: "done", scribe_link: "done", saved_views: "done", task_rules: "done", welcome: "needs_manual" });
    const userId = res.json.subjectId;
    expect(await all("SELECT * FROM saved_views WHERE user_id = ?", userId)).toHaveLength(2);
    expect(await all("SELECT * FROM task_rules WHERE owner_user_id = ?", userId)).toHaveLength(3);
    const [u] = await all<{ role: string; scribe_record_id: string }>("SELECT role, scribe_record_id FROM users WHERE id = ?", userId);
    expect(u).toEqual({ role: "chief_scribe", scribe_record_id: "scr_ana" });
    expect((await call("senior", "GET", "/onboarding/scribes/scr_ana")).json.managerAccount).toMatchObject({ name: "Ana Lopez", role: "chief_scribe" });
  });
  it("refuses a scribe's work email and chiefs without the team permission", async () => {
    expect((await call("senior", "POST", "/onboarding/new-chief", { name: "Ben", email: "ben@w.test", divisionIds: ["div_n"] })).status).toBe(409);
    expect((await call("north", "POST", "/onboarding/new-chief", { name: "Q", email: "q@x.test", divisionIds: ["div_n"] })).status).toBe(403);
  });
});
