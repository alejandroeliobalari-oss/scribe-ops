import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { senior: "usr_senior", north: "usr_north", ana: "usr_ana", other: "usr_other" } as const;
const H = 3_600_000;
const iso = (offsetH: number) => new Date(Date.now() + offsetH * H).toISOString();

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
type Step = { id: string; title: string; kind: string; who: string; selfTick: boolean; signoff: { items: string[]; needed: number } | null };
type Item = { key: string; done: boolean; auto: boolean; who: string };

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A'), ('org_b', 'B')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief'), ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe'), ('usr_ana', 'org_a', 'ana@w.test', 'Ana Lopez', 'scribe'), ('usr_other', 'org_b', 'o@x.test', 'Other', 'senior_chief')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n')`,
    `INSERT INTO people_settings (org_id, signoff_items, signoffs_for_solo) VALUES ('org_a', '["Charting","EHR"]', 2)`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_ana', 'org_a', 'Ana Lopez', 'ana@w.test', 1, 'usr_ana')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_ben', 'org_a', 'Ben Ortiz', 'ben@w.test', 1), ('scr_tr', 'org_a', 'Tia Ray', 'tia@w.test', 1)`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_ana', 'div_n'), ('scr_ben', 'div_n'), ('scr_tr', 'div_n')`,
    // A training shift for Ana with Tia that already ended.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_1', 'org_a', 'prv_1', 'site_1', 'scr_ana', '${iso(-30)}', '${iso(-22)}', 'assigned')`,
    `INSERT INTO training_shifts (shift_id, org_id, trainee_scribe_id, trainer_scribe_id) VALUES ('shf_1', 'org_a', 'scr_ana', 'scr_tr')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("training steps (docs/adr/0057)", () => {
  let pathId = "";
  let steps: Step[] = [];

  it("seeds ScribeAmerica's steps from what Roster did before", async () => {
    const res = await call("north", "GET", "/training-steps");
    expect(res.status).toBe(200);
    expect(res.json).toHaveLength(1);
    const [p] = res.json;
    pathId = p.id;
    steps = p.published.steps;
    expect(p).toMatchObject({ name: "New scribe", isDefault: true, draft: null, published: { number: 1 } });
    expect(steps.map((s) => s.id)).toEqual(["install", "push", "phone", "handbook", "training", "meet_chief", "book_training", "trainer_signoff"]);
    expect(steps.at(-1)!.signoff).toEqual({ items: ["Charting", "EHR"], needed: 2 });
    // Seeding twice keeps one path.
    expect((await call("senior", "GET", "/training-steps")).json).toHaveLength(1);
  });

  it("lets only managers with the settings permission change steps", async () => {
    expect((await call("north", "PUT", `/training-steps/${pathId}/draft`, { steps })).status).toBe(403);
    expect((await call("other", "PUT", `/training-steps/${pathId}/draft`, { steps })).status).toBe(404);
  });

  it("starts a scribe on version 1; the scribe ticks their own steps but not a trainer's", async () => {
    expect((await call("north", "POST", "/onboarding/scribes/scr_ana/first-week", {})).status).toBe(201);
    let mine = (await call("ana", "GET", "/portal/onboarding/first-week")).json;
    expect(mine).toMatchObject({ pathName: "New scribe", versionNumber: 1, worker: { done: 0, total: 6 } });
    // Booking training shifts is done by Roster: Ana has one.
    expect(mine.items.find((i: Item) => i.key === "book_training")).toMatchObject({ done: true, auto: true, who: "manager" });
    expect((await call("ana", "PUT", "/portal/onboarding/first-week", { item: "trainer_signoff" })).status).toBe(403);
    mine = (await call("ana", "PUT", "/portal/onboarding/first-week", { item: "handbook" })).json;
    expect(mine.worker.done).toBe(1);
    // A manager can tick any step for them.
    const byManager = (await call("north", "PUT", "/onboarding/scribes/scr_ana/first-week", { item: "trainer_signoff", done: true })).json;
    expect(byManager.items.find((i: Item) => i.key === "trainer_signoff")).toMatchObject({ done: true, auto: false });
  });

  it("reads the trainer sign-off checklist from the trainee's step", async () => {
    const rows = (await call("north", "GET", "/talent/signoffs?traineeId=scr_ana")).json as { items: { label: string }[] }[];
    expect(rows[0]!.items.map((i) => i.label)).toEqual(["Charting", "EHR"]);
  });

  it("previews a draft, publishes it, and keeps people on the version they started", async () => {
    const next = [
      ...steps.filter((s) => s.id !== "training").map((s) => (s.id === "handbook" ? { ...s, title: "Read the scribe handbook" } : s)),
      { id: "hipaa", title: "HIPAA course", kind: "form_link", who: "worker", link: "https://learn.test/hipaa", dueDay: 3 },
    ];
    const draft = await call("senior", "PUT", `/training-steps/${pathId}/draft`, { steps: next });
    expect(draft.status).toBe(200);
    expect(draft.json).toMatchObject({ number: 2, status: "draft" });
    // A form link must be https.
    expect((await call("senior", "PUT", `/training-steps/${pathId}/draft`, { steps: [{ id: "x", title: "X", kind: "form_link", who: "worker", link: "http://x.test" }] })).status).toBe(400);

    const preview = (await call("north", "GET", `/training-steps/${pathId}/preview`)).json;
    expect(preview.changes).toEqual([
      { id: "handbook", title: "Read the scribe handbook", change: "changed", fields: ["name"] },
      { id: "hipaa", title: "HIPAA course", change: "added", fields: [] },
      { id: "training", title: "See your training shifts", change: "removed", fields: [] },
    ]);
    expect(preview.keepTheirs).toEqual([{ versionNumber: 1, count: 1, names: ["Ana Lopez"] }]);

    expect((await call("north", "POST", `/training-steps/${pathId}/publish`)).status).toBe(403);
    const pub = await call("senior", "POST", `/training-steps/${pathId}/publish`);
    expect(pub.json).toMatchObject({ number: 2, status: "published", publishedByName: "Senior" });

    // Ana keeps version 1 (and her ticks); Ben starts on version 2.
    const ana = (await call("north", "GET", "/onboarding/scribes/scr_ana")).json.firstWeek;
    expect(ana).toMatchObject({ versionNumber: 1, latestNumber: 2 });
    expect(ana.items.map((i: Item) => i.key)).toContain("training");
    expect((await call("north", "POST", "/onboarding/scribes/scr_ben/first-week")).status).toBe(201);
    const ben = (await call("north", "GET", "/onboarding/scribes/scr_ben")).json.firstWeek;
    expect(ben).toMatchObject({ versionNumber: 2, latestNumber: 2 });
    expect(ben.items.find((i: Item) => i.key === "hipaa")).toMatchObject({ label: "HIPAA course", link: "https://learn.test/hipaa", done: false });

    const list = (await call("senior", "GET", "/training-steps")).json[0];
    expect(list.history.map((h: { number: number }) => h.number)).toEqual([1]);
    expect(list.running).toEqual(expect.arrayContaining([{ versionNumber: 1, count: 1 }, { versionNumber: 2, count: 1 }]));
  });

  it("adds a second path as a draft, which can't be started or made default until published", async () => {
    const res = await call("senior", "POST", "/training-steps", { name: "Float scribe" });
    expect(res.status).toBe(201);
    const id = res.json.id;
    expect((await call("senior", "PATCH", `/training-steps/${id}`, { isDefault: true })).status).toBe(409);
    expect((await call("north", "POST", "/onboarding/scribes/scr_tr/first-week", { pathId: id })).status).toBe(409);
    expect((await call("senior", "POST", `/training-steps/${id}/publish`)).status).toBe(200);
    expect((await call("north", "POST", "/onboarding/scribes/scr_tr/first-week", { pathId: id })).status).toBe(201);
    expect((await call("senior", "DELETE", `/training-steps/${pathId}`)).status).toBe(409);
    expect((await call("senior", "DELETE", `/training-steps/${id}`)).status).toBe(200);
  });
});
