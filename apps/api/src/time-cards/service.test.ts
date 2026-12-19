import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testD1 } from "../test/d1";
import type { Bindings } from "../env";
import { correctableShifts, createCorrection, decideCorrection, listCorrections, runTimeCardReminders, saveTimeCardSettings, withdrawCorrection } from "./service";
import { getTimeOffRules } from "../portal/rules";
import { db } from "../db/client";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const noop = () => undefined;
const sam = { orgId: "org_a", userId: "usr_sam", name: "Sam Rivera" };
const chief = { orgId: "org_a", userId: "usr_chief", name: "Chief North" };
// Pay periods (default): every 14 days from Sun 2026-01-04, so 2026-12-06 to 2026-12-19.
const NOW = new Date("2026-12-17T20:00:00Z");

const notes = async (userId: string) =>
  (await t.DB.prepare("SELECT kind, title, body, dedupe_key FROM notifications WHERE user_id = ? ORDER BY created_at, rowid").bind(userId).all<{ kind: string; title: string; body: string; dedupe_key: string }>()).results;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB } as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'c@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief2', 'org_a', 'c2@x.test', 'Chief South', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_s', 'org_a', 'South')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_n')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief2', 'div_s')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_idle', 'org_a', 'Idle', 'idle@w.test', 1)`,
    // This pay period, last period (cutoff passed), and one not yet started.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_now', 'org_a', 'prv_1', 'site_1', 'scr_sam', '2026-12-15T13:00:00.000Z', '2026-12-15T21:00:00.000Z', 'assigned', 'request')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_old', 'org_a', 'prv_1', 'site_1', 'scr_sam', '2026-12-01T13:00:00.000Z', '2026-12-01T21:00:00.000Z', 'assigned', 'request')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_next', 'org_a', 'prv_1', 'site_1', 'scr_sam', '2026-12-18T13:00:00.000Z', '2026-12-18T21:00:00.000Z', 'assigned', 'request')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
}, 60_000);
afterAll(async () => t?.dispose());

describe("time card corrections", () => {
  it("offers past shifts in this and the last two pay periods, marking closed ones", async () => {
    const list = await correctableShifts(db(t.DB), "org_a", "scr_sam", await getTimeOffRules(db(t.DB), "org_a"), NOW);
    expect(list.map((s) => [s.id, s.workDate, s.scheduledStart, s.closed])).toEqual([
      ["shf_now", "2026-12-15", "08:00", false],
      ["shf_old", "2026-12-01", "08:00", true],
    ]);
  });

  it("routes a correction to the division's chief and seniors, not other chiefs", async () => {
    const res = await createCorrection(env, noop, sam, "scr_sam", { shiftId: "shf_now", clockIn: "08:00", clockOut: "17:30", breakMinutes: 30, reason: "stayed_late" }, NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.correction).toMatchObject({ late: false, hours: 9, periodEnd: "2026-12-19", scheduledEnd: "16:00", status: "pending" });
    // Notices are sent in the background: wait for them rather than a fixed pause (slow CI runners).
    await vi.waitFor(async () => expect((await notes("usr_chief")).map((n) => n.kind)).toEqual(["time_card_correction"]), { timeout: 3000 });
    expect((await notes("usr_senior")).map((n) => n.kind)).toEqual(["time_card_correction"]);
    expect(await notes("usr_chief2")).toEqual([]);
    // One open correction per shift.
    const dup = await createCorrection(env, noop, sam, "scr_sam", { shiftId: "shf_now", clockIn: "08:00", clockOut: "17:00", breakMinutes: 0, reason: "other" }, NOW);
    expect(dup).toEqual({ ok: false, error: "already_sent" });
  });

  it("accepts one after the cutoff, flagged late with the Workday note", async () => {
    const res = await createCorrection(env, noop, sam, "scr_sam", { shiftId: "shf_old", clockIn: "07:45", clockOut: "16:00", breakMinutes: 0, reason: "forgot_clock_in" }, NOW);
    expect(res.ok && res.correction.late).toBe(true);
    await vi.waitFor(async () => expect((await notes("usr_chief")).at(-1)!.body).toContain("historical time card correction in Workday"), { timeout: 3000 });
  });

  it("refuses shifts not started yet and other scribes' shifts", async () => {
    expect(await createCorrection(env, noop, sam, "scr_sam", { shiftId: "shf_next", clockIn: "08:00", clockOut: "16:00", breakMinutes: 0, reason: "other" }, NOW)).toEqual({ ok: false, error: "not_started" });
    expect(await createCorrection(env, noop, sam, "scr_idle", { shiftId: "shf_now", clockIn: "08:00", clockOut: "16:00", breakMinutes: 0, reason: "other" }, NOW)).toEqual({ ok: false, error: "unknown_shift" });
  });

  it("lets the chief approve, tells the scribe, and stops a withdraw after", async () => {
    const [c] = await listCorrections(db(t.DB), "org_a", { scribeId: "scr_sam", status: ["pending"], to: "2026-12-15", from: "2026-12-15" });
    const done = await decideCorrection(env, chief, c!.id, "approved", "Thanks");
    expect(done).toMatchObject({ status: "approved", decidedByName: "Chief North", decisionNote: "Thanks" });
    expect((await notes("usr_sam")).map((n) => n.kind)).toEqual(["time_card_decided"]);
    expect(await decideCorrection(env, chief, c!.id, "denied", undefined)).toBeNull();
    expect(await withdrawCorrection(env, "org_a", c!.id, "scr_sam")).toBe(false);
  });

  it("reminds scribes who worked this period 2 days before and on cutoff day, once each", async () => {
    // Thu Dec 17, 3 pm New York: 2 days before Sat Dec 19.
    expect(await runTimeCardReminders(env, NOW)).toBe(1);
    expect(await runTimeCardReminders(env, new Date("2026-12-17T21:00:00Z"))).toBe(0);
    // Before 8 am on cutoff day: nothing yet; after: the "tonight" reminder.
    expect(await runTimeCardReminders(env, new Date("2026-12-19T11:30:00Z"))).toBe(0);
    expect(await runTimeCardReminders(env, new Date("2026-12-19T13:05:00Z"))).toBe(1);
    const titles = (await notes("usr_sam")).filter((n) => n.kind === "time_card_reminder").map((n) => n.title);
    expect(titles).toEqual(["Time card corrections are due Saturday, Dec 19 at 11:59 pm", "Time card corrections are due tonight at 11:59 pm"]);
    // Settings change the days.
    await saveTimeCardSettings(db(t.DB), "org_a", { reminderDaysBefore: [1], reminderHour: 9 });
    expect(await runTimeCardReminders(env, new Date("2026-12-18T15:00:00Z"))).toBe(1);
  });
});
