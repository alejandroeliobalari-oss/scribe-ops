import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EmailRuleInput } from "@scribe-ops/shared";
import { testD1 } from "../test/d1";
import type { Bindings } from "../env";
import { handleShiftChange, listRules, runDaysBeforeRules, runQueuedEmailRules, testRule } from "./rules";
import { getSystemTemplate } from "./templates";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const DAY = 86_400_000;
const NOW = Date.parse("2027-03-01T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const run = (sql: string, ...args: unknown[]) => t.DB.prepare(sql).bind(...args).run();
const shift = (id: string, inDays: number, scribe: string | null, reason: string | null = null) =>
  run(
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, open_reason, open_reason_source) VALUES (?, 'org_a', 'prv_1', 'site_1', ?, ?, ?, ?, ?, ?)`,
    id,
    scribe,
    iso(NOW + inDays * DAY),
    iso(NOW + inDays * DAY + 8 * 3_600_000),
    scribe ? "assigned" : "open",
    reason,
    reason ? "manager" : null,
  );
const setScribe = (id: string, scribe: string | null) => run(`UPDATE shifts SET scribe_id = ?, status = ? WHERE id = ?`, scribe, scribe ? "assigned" : "open", id);
const sent = async (shiftId: string) =>
  (
    await t.DB.prepare(
      `SELECT o.to_email AS toEmail, t.system_key AS key, o.subject, o.body FROM email_outbox o LEFT JOIN email_templates t ON t.id = o.template_id WHERE o.subject_id = ? ORDER BY o.created_at, o.rowid`,
    )
      .bind(shiftId)
      .all<{ toEmail: string; key: string; subject: string; body: string }>()
  ).results;
const starter = async (key: string) => (await listRules(env, "org_a")).find((r) => r.starterKey === key)!;
const setRule = (id: string, set: Record<string, unknown>) =>
  run(`UPDATE email_rules SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...Object.values(set).map((v) => (typeof v === "object" && v !== null ? JSON.stringify(v) : v)), id);
const change = (shiftId: string, fromScribeId: string | null, toScribeId: string | null, at: number, via?: "pickup") =>
  handleShiftChange(env, "org_a", { shiftId, fromScribeId, toScribeId, via: via ?? null }, at);
const team = ["lin@clinic.test", "office@clinic.test", "ma@clinic.test"];

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "https://roster.test", API_URL: "https://api.roster.test" } as Bindings;
  for (const r of [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Ale', 'senior_chief')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'chief@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_n')`,
    `INSERT INTO providers (id, org_id, name, email, division_id, team_emails) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'lin@clinic.test', 'div_n', '["office@clinic.test","ma@clinic.test"]')`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, active) VALUES ('scr_ana', 'org_a', 'Ana Cruz', 'ana@w.test', 'ana@home.test', 1)`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, active) VALUES ('scr_bo', 'org_a', 'Bo Kim', 'bo@w.test', 'bo@home.test', 1)`,
  ])
    await t.DB.prepare(r).run();
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  // Fresh starter rules for each test.
  await run("DELETE FROM email_rules");
  await run("UPDATE email_settings SET rules_seeded_at = NULL");
});

describe("Starter rules (the emails Roster sent before)", () => {
  it("tells the provider and their team as soon as a shift opens, however far ahead, with the reason", async () => {
    await shift("shf_far", 60, null, "time_off");
    expect(await change("shf_far", "scr_ana", null, NOW)).toBeGreaterThan(0);
    const mails = await sent("shf_far");
    expect(mails.filter((m) => m.key === "provider_unfilled").map((m) => m.toEmail)).toEqual(team);
    expect(mails.find((m) => m.key === "provider_unfilled")!.body).toContain("because of the scheduled scribe's time off");
    // The scribe whose time off it was hears they're not needed (it's within 90 days).
    expect(mails.filter((m) => m.key === "scribe_released").map((m) => m.toEmail)).toEqual(["ana@home.test"]);
    // The same change heard twice (scribe_changed + shift.opened) sends nothing new.
    await handleShiftChange(env, "org_a", { shiftId: "shf_far", fromScribeId: null, toScribeId: null, openedOnly: true }, NOW + 1000);
    expect(await sent("shf_far")).toHaveLength(mails.length);
  });

  it("sends coverage found, not the plain update, when a shift the provider was told about gets a scribe", async () => {
    await shift("shf_cov", 20, null, "call_out");
    await change("shf_cov", "scr_bo", null, NOW);
    await handleShiftChange(env, "org_a", { shiftId: "shf_cov", fromScribeId: null, toScribeId: null, openedOnly: true }, NOW);
    await setScribe("shf_cov", "scr_ana");
    await change("shf_cov", null, "scr_ana", NOW + DAY, "pickup");
    const keys = (await sent("shf_cov")).map((m) => `${m.key}:${m.toEmail}`);
    expect(keys).toContain("provider_coverage_found:lin@clinic.test");
    expect(keys).toContain("pickup_confirmation:ana@home.test");
    expect(keys.some((k) => k.startsWith("provider_notice:"))).toBe(false);
    expect(keys.some((k) => k.startsWith("assigned_confirmation:"))).toBe(false);
    expect((await sent("shf_cov")).find((m) => m.key === "provider_coverage_found")!.body).toContain("Ana Cruz will be your scribe");
  });

  it("swaps send the plain update to the provider, assigned to the new scribe and released to the old one", async () => {
    await shift("shf_swap", 5, "scr_bo");
    await change("shf_swap", "scr_ana", "scr_bo", NOW);
    const got = (await sent("shf_swap")).map((m) => `${m.key}:${m.toEmail}`).sort();
    expect(got).toEqual(
      [...team.map((e) => `provider_notice:${e}`), "assigned_confirmation:bo@home.test", "scribe_released:ana@home.test"].sort(),
    );
  });

  it("a pickup of a posted shift tells the poster it was taken, not that they were released", async () => {
    await shift("shf_post", 5, "scr_bo");
    await change("shf_post", "scr_ana", "scr_bo", NOW, "pickup");
    const got = (await sent("shf_post")).filter((m) => !m.key.startsWith("provider")).map((m) => `${m.key}:${m.toEmail}`).sort();
    expect(got).toEqual(["pickup_confirmation:bo@home.test", "posted_shift_taken:ana@home.test"]);
  });

  it("skips scribe emails for shifts more than 90 days away", async () => {
    await shift("shf_later", 200, "scr_bo");
    await change("shf_later", null, "scr_bo", NOW);
    expect((await sent("shf_later")).some((m) => m.toEmail === "bo@home.test")).toBe(false);
  });

  it("still looking: off by default; when on, once, only if the provider was told before the window", async () => {
    await shift("shf_still", 30, null, "call_out");
    await change("shf_still", "scr_bo", null, NOW);
    await runDaysBeforeRules(env, NOW + 24 * DAY);
    expect((await sent("shf_still")).some((m) => m.key === "provider_still_open")).toBe(false);
    await setRule((await starter("provider_still_open")).id, { enabled: 1 });
    await runDaysBeforeRules(env, NOW + 10 * DAY);
    expect((await sent("shf_still")).some((m) => m.key === "provider_still_open")).toBe(false);
    await runDaysBeforeRules(env, NOW + 24 * DAY);
    await runDaysBeforeRules(env, NOW + 25 * DAY);
    const still = (await sent("shf_still")).filter((m) => m.key === "provider_still_open");
    expect(still.map((m) => m.toEmail)).toEqual(team);
    expect(still[0]!.body).toContain("(a scribe call-out)");
  });
});

describe("Rules people make", () => {
  it("a days-before rule for open shifts replaces 'right away', and conditions narrow it", async () => {
    await setRule((await starter("provider_unfilled")).id, { trigger: "days_before", days_before: 14, shift_state: "open", conditions: { openReasons: ["time_off"] } });
    await shift("shf_wait", 40, null, "time_off");
    await shift("shf_other", 10, null, "departure");
    await change("shf_wait", "scr_bo", null, NOW);
    expect((await sent("shf_wait")).filter((m) => m.key === "provider_unfilled")).toEqual([]);
    await runDaysBeforeRules(env, NOW);
    expect((await sent("shf_other")).filter((m) => m.key === "provider_unfilled")).toEqual([]);
    await runDaysBeforeRules(env, NOW + 27 * DAY);
    expect((await sent("shf_wait")).filter((m) => m.key === "provider_unfilled")).toHaveLength(3);
    await runDaysBeforeRules(env, NOW + 27 * DAY + 3_600_000);
    expect((await sent("shf_wait")).filter((m) => m.key === "provider_unfilled")).toHaveLength(3);
  });

  it("a delayed rule waits and only sends if the shift is still the same", async () => {
    const tpl = await getSystemTemplate(env, "org_a", "provider_unfilled");
    await listRules(env, "org_a");
    await run("UPDATE email_rules SET enabled = 0");
    await run(
      `INSERT INTO email_rules (id, org_id, name, trigger, template_id, recipients, extra_emails, delay_hours, conditions) VALUES ('erl_wait', 'org_a', 'Tell the regional manager', 'shift_opened', ?, '["chiefs"]', '["boss@region.test"]', 2, '{}')`,
      tpl.id,
    );
    await shift("shf_d1", 3, null);
    await shift("shf_d2", 3, null);
    await change("shf_d1", "scr_ana", null, NOW);
    await change("shf_d2", "scr_ana", null, NOW);
    expect(await sent("shf_d1")).toEqual([]);
    await setScribe("shf_d2", "scr_bo"); // covered before the delay ran out
    await runQueuedEmailRules(env, NOW + 3_600_000);
    expect(await sent("shf_d1")).toEqual([]);
    await runQueuedEmailRules(env, NOW + 2 * 3_600_000 + 5 * 60_000);
    expect((await sent("shf_d1")).map((m) => m.toEmail)).toEqual(["chief@x.test", "boss@region.test"]);
    expect(await sent("shf_d2")).toEqual([]);
  });

  it("Test rule shows who would get what, or why not, without sending", async () => {
    await shift("shf_test", 4, "scr_bo", "time_off");
    const rule = (await starter("provider_coverage_found")) as unknown as Record<string, unknown>;
    const res = await testRule(env, "org_a", EmailRuleInput.parse(rule), "shf_test", NOW);
    expect(res!.matches).toBe(false);
    expect(res!.blockedBy).toContain("The provider wasn't emailed that it's open.");
    expect(res!.emails.map((e) => e.to)).toEqual(team);
    const assigned = await testRule(env, "org_a", EmailRuleInput.parse(await starter("assigned_confirmation")), "shf_test", NOW);
    expect(assigned!.matches).toBe(true);
    expect(assigned!.emails[0]!.subject).toContain("You're scheduled for");
    expect(await sent("shf_test")).toEqual([]);
  });
});
