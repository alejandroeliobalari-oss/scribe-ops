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
const day = (offsetD: number) => new Date(Date.now() + offsetD * 24 * H).toISOString().slice(0, 10);

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const PROVIDER_NEEDS = { id: "provider_needs", kind: "provider_needs", mode: "warn", scope: { kind: "all" }, requirementTypeId: null, trainingPathId: null };
const BLS = (mode: "warn" | "block", scope: unknown = { kind: "all" }) => ({ id: "credential-1", kind: "credential", mode, scope, requirementTypeId: "rt_bls", trainingPathId: null });

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A'), ('org_b', 'B')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief'), ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe'), ('usr_ana', 'org_a', 'ana@w.test', 'Ana Lopez', 'scribe'), ('usr_other', 'org_b', 'o@x.test', 'Other', 'senior_chief')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York'), ('site_2', 'org_a', 'South Clinic', 'America/New_York'), ('site_b', 'org_b', 'B Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id, language) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n', NULL), ('prv_es', 'org_a', 'Dr. Ruiz', 'div_n', 'Spanish')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_ana', 'org_a', 'Ana Lopez', 'ana@w.test', 1, 'usr_ana')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_ben', 'org_a', 'Ben Ortiz', 'ben@w.test', 1)`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_ana', 'div_n'), ('scr_ben', 'div_n')`,
    `INSERT INTO requirement_types (id, org_id, name) VALUES ('rt_bls', 'org_a', 'BLS')`,
    // Ben has a current BLS; Ana has none.
    `INSERT INTO scribe_requirements (id, org_id, scribe_id, type_id, completed_on, expires_on) VALUES ('sr_1', 'org_a', 'scr_ben', 'rt_bls', '${day(-100)}', '${day(300)}')`,
    // Open shifts tomorrow: one First Claim at North Clinic, one at South Clinic, one with a Spanish-speaking provider.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, fill_mode, opened_at) VALUES
      ('shf_open1', 'org_a', 'prv_1', 'site_1', '${iso(30)}', '${iso(38)}', 'open', 'first_claim', '${iso(-1)}'),
      ('shf_open2', 'org_a', 'prv_1', 'site_2', '${iso(54)}', '${iso(62)}', 'open', 'first_claim', '${iso(-1)}'),
      ('shf_es', 'org_a', 'prv_es', 'site_1', '${iso(78)}', '${iso(86)}', 'open', 'first_claim', '${iso(-1)}')`,
    // Ana already holds a shift in three days.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_ana', 'org_a', 'prv_1', 'site_1', 'scr_ana', '${iso(100)}', '${iso(108)}', 'assigned')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

async function publish(rules: unknown[]) {
  const saved = await call("senior", "PUT", "/shift-rules/draft", { rules });
  expect(saved.status).toBe(200);
  const res = await call("senior", "POST", "/shift-rules/publish");
  expect(res.status).toBe(200);
  return res.json;
}

describe("shift rules (docs/adr/0064)", () => {
  it("starts on Roster's defaults: provider language and gender, warn", async () => {
    const res = await call("north", "GET", "/shift-rules");
    expect(res.status).toBe(200);
    expect(res.json.published.number).toBe(0);
    expect(res.json.published.rules).toEqual([PROVIDER_NEEDS]);
    expect(res.json.draft).toBeNull();
    expect(res.json.options.credentials).toEqual([{ id: "rt_bls", name: "BLS" }]);
    expect(res.json.options.sites.map((s: { id: string }) => s.id)).toEqual(["site_1", "site_2"]);
  });

  it("keeps today's behaviour: an unmet provider language blocks the pickup but only warns managers", async () => {
    const pick = await call("ana", "POST", "/portal/pickups/shf_es/claim");
    expect(pick.status).toBe(409);
    expect(pick.json.error).toBe("needs");
    const w = await call("north", "GET", `/shifts/warnings?scribeId=scr_ana&siteId=site_1&startsAt=${iso(78)}&endsAt=${iso(86)}&providerId=prv_es`);
    expect(w.json.map((x: { kind: string }) => x.kind)).toContain("needs");
    const assign = await call("north", "PATCH", "/shifts/shf_es", { scribeId: "scr_ana" });
    expect(assign.status).toBe(200);
    await call("north", "PATCH", "/shifts/shf_es", { scribeId: null });
  });

  it("only managers with the settings permission change rules", async () => {
    expect((await call("north", "PUT", "/shift-rules/draft", { rules: [PROVIDER_NEEDS] })).status).toBe(403);
    expect((await call("ana", "GET", "/shift-rules")).status).toBe(403);
  });

  it("refuses rules that point at another org's things", async () => {
    const res = await call("senior", "PUT", "/shift-rules/draft", { rules: [BLS("warn", { kind: "site", siteId: "site_b" })] });
    expect(res.status).toBe(422);
  });

  it("previews who a new hard block affects before publishing", async () => {
    await call("senior", "PUT", "/shift-rules/draft", { rules: [PROVIDER_NEEDS, BLS("block")] });
    const p = await call("north", "GET", "/shift-rules/preview");
    expect(p.status).toBe(200);
    expect(p.json.changes).toEqual([expect.objectContaining({ ruleId: "credential-1", change: "added" })]);
    expect(p.json.assignedBlockedCount).toBe(1);
    expect(p.json.assignedBlocked[0]).toMatchObject({ shiftId: "shf_ana", scribeName: "Ana Lopez" });
    expect(p.json.peopleKeptOff).toEqual({ count: 1, names: ["Ana Lopez"] });
    const bls = p.json.perRule.find((r: { ruleId: string }) => r.ruleId === "credential-1");
    expect(bls).toMatchObject({ missing: 1, names: ["Ana Lopez"] });
    // Nothing applies until it's published.
    expect((await call("ana", "POST", "/portal/pickups/shf_open1/claim")).status).toBe(200);
    await call("north", "PATCH", "/shifts/shf_open1", { scribeId: null });
  });

  it("a hard block stops pickups and managers alike, and leaves shifts already given", async () => {
    const v = await call("senior", "POST", "/shift-rules/publish");
    expect(v.status).toBe(200);
    expect(v.json.number).toBe(1);
    const pick = await call("ana", "POST", "/portal/pickups/shf_open1/claim");
    expect(pick.status).toBe(409);
    expect(pick.json.error).toBe("rule");
    const assign = await call("north", "PATCH", "/shifts/shf_open1", { scribeId: "scr_ana" });
    expect(assign.status).toBe(409);
    expect(assign.json.error).toBe("rule_block");
    expect(assign.json.message).toContain("No approved BLS on file");
    const created = await call("north", "POST", "/shifts", { providerId: "prv_1", siteId: "site_1", scribeId: "scr_ana", startsAt: iso(200), endsAt: iso(208) });
    expect(created.status).toBe(409);
    // Ben meets it.
    expect((await call("north", "PATCH", "/shifts/shf_open1", { scribeId: "scr_ben" })).status).toBe(200);
    // Ana keeps the shift she already had.
    const held = await t.DB.prepare("SELECT scribe_id FROM shifts WHERE id = 'shf_ana'").first<{ scribe_id: string }>();
    expect(held?.scribe_id).toBe("scr_ana");
  });

  it("Smart Assign rules out people a hard block stops", async () => {
    const res = await call("north", "GET", "/coverage/shifts/shf_open2/candidates");
    expect(res.status).toBe(200);
    const list = Array.isArray(res.json) ? res.json : res.json.candidates;
    const ana = list.find((c: { scribeId: string }) => c.scribeId === "scr_ana");
    const ben = list.find((c: { scribeId: string }) => c.scribeId === "scr_ben");
    expect(ana).toMatchObject({ eligible: false, why: "No approved BLS on file" });
    expect(ben.eligible).toBe(true);
  });

  it("warn mode blocks pickups but lets managers assign with a warning", async () => {
    await publish([PROVIDER_NEEDS, BLS("warn")]);
    const pick = await call("ana", "POST", "/portal/pickups/shf_open2/claim");
    expect(pick.status).toBe(409);
    expect(pick.json.error).toBe("rule");
    const w = await call("north", "GET", `/shifts/warnings?scribeId=scr_ana&siteId=site_2&startsAt=${iso(54)}&endsAt=${iso(62)}&providerId=prv_1`);
    expect(w.json).toContainEqual({ kind: "rule_warn", message: "No approved BLS on file" });
    expect((await call("north", "PATCH", "/shifts/shf_open2", { scribeId: "scr_ana" })).status).toBe(200);
    await call("north", "PATCH", "/shifts/shf_open2", { scribeId: null });
  });

  it("a rule on one site leaves other sites alone; site training and removing provider preferences work", async () => {
    await publish([BLS("block", { kind: "site", siteId: "site_1" }), { id: "site-training-1", kind: "site_training", mode: "warn", scope: { kind: "site", siteId: "site_2" }, requirementTypeId: null, trainingPathId: null }]);
    // South Clinic: no BLS needed, but Ana has no site training there.
    const south = await call("ana", "POST", "/portal/pickups/shf_open2/claim");
    expect(south.status).toBe(409);
    expect(south.json.message).toBe("No site training for South Clinic");
    await t.DB.prepare("INSERT INTO site_trainings (scribe_id, site_id) VALUES ('scr_ana', 'site_2')").run();
    expect((await call("ana", "POST", "/portal/pickups/shf_open2/claim")).status).toBe(200);
    // The provider-preference rule is gone, so the Spanish shift is no longer refused for language (BLS at North still is).
    const es = await call("ana", "POST", "/portal/pickups/shf_es/claim");
    expect(es.json.error).toBe("rule");
    expect(es.json.message).toContain("BLS");
  });

  it("keeps history, and another org never sees these rules", async () => {
    const mine = await call("senior", "GET", "/shift-rules");
    expect(mine.json.history.map((h: { number: number }) => h.number)).toEqual([2, 1]);
    const other = await call("other", "GET", "/shift-rules");
    expect(other.json.published.number).toBe(0);
    expect(other.json.options.credentials.map((c: { id: string }) => c.id)).not.toContain("rt_bls");
  });

  it("discarding a draft goes back to the published rules", async () => {
    await call("senior", "PUT", "/shift-rules/draft", { rules: [] });
    expect((await call("senior", "GET", "/shift-rules")).json.draft.rules).toEqual([]);
    expect((await call("senior", "DELETE", "/shift-rules/draft")).status).toBe(200);
    expect((await call("senior", "GET", "/shift-rules")).json.draft).toBeNull();
    expect((await call("senior", "GET", "/shift-rules/preview")).status).toBe(409);
  });
});
