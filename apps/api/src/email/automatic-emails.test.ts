import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined }));
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../test/d1";
import type { Bindings } from "../env";
import { runProviderOpenNotices, sendProviderNotice } from "./notices";
import { sendScribeChangeEmails } from "./shift-changes";
import { saveEmailSettings, DEFAULT_EMAIL_SETTINGS } from "./settings";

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

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "https://roster.test", API_URL: "https://api.roster.test" } as Bindings;
  for (const r of [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Ale', 'senior_chief')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, email, team_emails) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'lin@clinic.test', '["office@clinic.test","MA@clinic.test"]')`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, active) VALUES ('scr_ana', 'org_a', 'Ana Cruz', 'ana@w.test', 'ana@home.test', 1)`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, active) VALUES ('scr_bo', 'org_a', 'Bo Kim', 'bo@w.test', 'bo@home.test', 1)`,
  ])
    await t.DB.prepare(r).run();
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await saveEmailSettings(env, "org_a", DEFAULT_EMAIL_SETTINGS);
});

describe("Provider Notices", () => {
  it("tells the provider and their team as soon as a shift opens, however far ahead, with the reason", async () => {
    await shift("shf_far", 60, null, "time_off");
    expect(await sendProviderNotice(env, "org_a", "shf_far", NOW)).toBe("needs_manual");
    const mails = await sent("shf_far");
    expect(mails.map((m) => m.toEmail)).toEqual(["lin@clinic.test", "office@clinic.test", "ma@clinic.test"]);
    expect(mails.every((m) => m.key === "provider_unfilled")).toBe(true);
    expect(mails[0]!.body).toContain("because of the scheduled scribe's time off");
    // A second event for the same opening doesn't send it again, even after the dedupe window.
    expect(await sendProviderNotice(env, "org_a", "shf_far", NOW + 3_600_000)).toBe("already_told");
  });

  it("sends 'coverage found' when a shift they were told about gets a scribe", async () => {
    await setScribe("shf_far", "scr_ana");
    await sendProviderNotice(env, "org_a", "shf_far", NOW + 2 * DAY);
    const mails = (await sent("shf_far")).slice(3);
    expect(mails.map((m) => m.key)).toEqual(["provider_coverage_found", "provider_coverage_found", "provider_coverage_found"]);
    expect(mails[0]!.body).toContain("Ana Cruz will be your scribe");
  });

  it("sends the plain scribe update when the provider wasn't told the shift was open", async () => {
    await shift("shf_swap", 5, "scr_bo");
    await sendProviderNotice(env, "org_a", "shf_swap", NOW);
    expect((await sent("shf_swap")).map((m) => m.key)).toEqual(["provider_notice", "provider_notice", "provider_notice"]);
  });

  it("leaves the team out when team copies are off", async () => {
    await saveEmailSettings(env, "org_a", { ...DEFAULT_EMAIL_SETTINGS, providerTeamCopiesOn: false });
    await shift("shf_solo", 5, null);
    await sendProviderNotice(env, "org_a", "shf_solo", NOW);
    expect((await sent("shf_solo")).map((m) => m.toEmail)).toEqual(["lin@clinic.test"]);
  });

  it("with 'N days before' timing, waits and lets the hourly run send it", async () => {
    await saveEmailSettings(env, "org_a", { ...DEFAULT_EMAIL_SETTINGS, openNoticeTiming: "days_before", openNoticeDays: 14, providerTeamCopiesOn: false });
    await shift("shf_wait", 40, null);
    expect(await sendProviderNotice(env, "org_a", "shf_wait", NOW)).toBe("not_yet");
    await runProviderOpenNotices(env, NOW);
    expect(await sent("shf_wait")).toEqual([]);
    await runProviderOpenNotices(env, NOW + 27 * DAY);
    expect((await sent("shf_wait")).map((m) => m.key)).toEqual(["provider_unfilled"]);
    await runProviderOpenNotices(env, NOW + 27 * DAY + 3_600_000);
    expect(await sent("shf_wait")).toHaveLength(1);
  });

  it("sends one 'still looking' note when a shift is still open close to the day", async () => {
    await saveEmailSettings(env, "org_a", { ...DEFAULT_EMAIL_SETTINGS, stillOpenReminderOn: true, stillOpenReminderDays: 7, providerTeamCopiesOn: false });
    await shift("shf_still", 30, null, "call_out");
    await sendProviderNotice(env, "org_a", "shf_still", NOW);
    await runProviderOpenNotices(env, NOW + 10 * DAY);
    expect(await sent("shf_still")).toHaveLength(1);
    await runProviderOpenNotices(env, NOW + 24 * DAY);
    await runProviderOpenNotices(env, NOW + 25 * DAY);
    const mails = await sent("shf_still");
    expect(mails.map((m) => m.key)).toEqual(["provider_unfilled", "provider_still_open"]);
    expect(mails[1]!.body).toContain("(a scribe call-out)");
    // Then filled: coverage found.
    await setScribe("shf_still", "scr_bo");
    await sendProviderNotice(env, "org_a", "shf_still", NOW + 26 * DAY);
    expect((await sent("shf_still")).at(-1)!.key).toBe("provider_coverage_found");
  });
});

describe("Scribe emails when a manager changes a shift", () => {
  it("confirms to the scribe put on it and tells the one taken off they're not needed", async () => {
    await shift("shf_re", 3, "scr_bo");
    const res = await sendScribeChangeEmails(env, "org_a", { shiftId: "shf_re", fromScribeId: "scr_ana", toScribeId: "scr_bo" }, NOW);
    expect(res).toEqual(["assigned:needs_manual", "released:needs_manual"]);
    const mails = await sent("shf_re");
    expect(mails.map((m) => [m.toEmail, m.key])).toEqual([
      ["bo@home.test", "assigned_confirmation"],
      ["ana@home.test", "scribe_released"],
    ]);
    expect(mails[1]!.body).toContain("Hi Ana,");
  });

  it("tells a scribe whose time off opened the shift", async () => {
    await shift("shf_off", 45, null, "time_off");
    expect(await sendScribeChangeEmails(env, "org_a", { shiftId: "shf_off", fromScribeId: "scr_ana", toScribeId: null }, NOW)).toEqual(["released:needs_manual"]);
  });

  it("leaves portal pickups to the pickup emails, and skips shifts too far ahead", async () => {
    await shift("shf_pick", 3, "scr_bo");
    expect(await sendScribeChangeEmails(env, "org_a", { shiftId: "shf_pick", fromScribeId: null, toScribeId: "scr_bo", via: "pickup" }, NOW)).toEqual(["pickup"]);
    await shift("shf_later", 200, "scr_bo");
    expect(await sendScribeChangeEmails(env, "org_a", { shiftId: "shf_later", fromScribeId: null, toScribeId: "scr_bo" }, NOW)).toEqual(["too_far_ahead"]);
  });

  it("respects the switches", async () => {
    await saveEmailSettings(env, "org_a", { ...DEFAULT_EMAIL_SETTINGS, assignEmailsOn: false });
    await shift("shf_sw", 4, "scr_ana");
    expect(await sendScribeChangeEmails(env, "org_a", { shiftId: "shf_sw", fromScribeId: "scr_bo", toScribeId: "scr_ana" }, NOW)).toEqual(["released:needs_manual"]);
  });
});
