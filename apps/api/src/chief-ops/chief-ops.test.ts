import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
// Channels (push, email, text) are tested elsewhere; here only the bell rows matter.
vi.mock("../notifications/channels", () => ({ fanOut: async () => undefined }));
import { testD1 } from "../test/d1";
import { db } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { notify, withCovers } from "../notifications/notify";
import { setOnCall, onCallNow } from "./on-call";
import { setBackup, setDaysOff, coveringAsBackup } from "./backup";
import { runOnCallEscalation, runTomorrowRiskCheck } from "./cron";
import { risksOn } from "./risks";
import { confirmShifts, portalConfirmations, unconfirmedSoon } from "./confirmations";
import { callList, recordOutcome } from "./call-list";

// Monday Jan 4, 2027 in New York (UTC-5).
const at = (local: string) => new Date(`${local}-05:00`);
const chief = (userId: string): SessionUser => ({ userId, orgId: "org_a", email: `${userId}@w.test`, name: userId, role: "chief_scribe", permissions: ["schedule"], roleId: "chief_scribe", roleName: "Chief Scribe", scribeId: null, divisionIds: ["div_1"], clientIds: null });

describe("chief daily operations", () => {
  let t: Awaited<ReturnType<typeof testD1>>;
  let env: Bindings;
  beforeAll(async () => {
    t = await testD1();
    env = { DB: t.DB } as Bindings;
    for (const sql of [
      `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
      `INSERT INTO divisions (id, org_id, name) VALUES ('div_1', 'org_a', 'North')`,
      `INSERT INTO users (id, org_id, email, name, role) VALUES ('u_chief', 'org_a', 'c@w.test', 'Casey Chief', 'chief_scribe')`,
      `INSERT INTO users (id, org_id, email, name, role) VALUES ('u_oncall', 'org_a', 'o@w.test', 'Olive Oncall', 'chief_scribe')`,
      `INSERT INTO users (id, org_id, email, name, role) VALUES ('u_sen', 'org_a', 's@w.test', 'Sage Senior', 'senior_chief')`,
      `INSERT INTO users (id, org_id, email, name, role) VALUES ('u_sam', 'org_a', 'sam@w.test', 'Sam Scribe', 'scribe')`,
      `INSERT INTO manager_divisions (user_id, division_id) VALUES ('u_chief', 'div_1'), ('u_oncall', 'div_1')`,
      `INSERT INTO notification_prefs (user_id, org_id, sms_phone) VALUES ('u_oncall', 'org_a', '+1 555 0100')`,
      `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
      `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_1'), ('prv_new', 'org_a', 'Dr. New', 'div_1')`,
      `INSERT INTO scribes (id, org_id, user_id, name, work_email, phone, active) VALUES ('scr_sam', 'org_a', 'u_sam', 'Sam Scribe', 'sam@w.test', '555-0101', 1)`,
      `INSERT INTO scribes (id, org_id, name, work_email, phone, active) VALUES ('scr_drew', 'org_a', 'Drew Doe', 'drew@w.test', '555-0102', 1)`,
      // Tuesday Jan 5: Sam with Dr. Lin (Sam has worked 10 before), an open one with a brand-new provider.
      `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_tue', 'org_a', 'prv_1', 'site_1', 'scr_sam', '2027-01-05T13:00:00.000Z', '2027-01-05T21:00:00.000Z', 'assigned', 'request')`,
      `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_open', 'org_a', 'prv_new', 'site_1', NULL, '2027-01-05T14:00:00.000Z', '2027-01-05T18:00:00.000Z', 'open', 'request')`,
      ...Array.from(
        { length: 10 },
        (_, i) =>
          `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_past${i}', 'org_a', 'prv_1', 'site_1', 'scr_sam', '2026-12-${String(i + 10).padStart(2, "0")}T13:00:00.000Z', '2026-12-${String(i + 10).padStart(2, "0")}T21:00:00.000Z', 'assigned', 'request')`,
      ),
    ])
      await t.DB.prepare(sql).run();
  }, 60_000);
  afterAll(() => t.dispose?.());
  afterEach(() => vi.useRealTimers());

  const bell = (key: string) =>
    t.DB.prepare("SELECT user_id AS userId, urgent, body FROM notifications WHERE dedupe_key = ? ORDER BY user_id").bind(key).all<{ userId: string; urgent: number; body: string }>().then((r) => r.results);

  it("sends off-hours urgent notices to the on-call chief first, and the rest quietly", async () => {
    const d = db(t.DB);
    expect(await setOnCall(d, chief("u_chief"), { dates: ["2027-01-04"], divisionIds: ["div_1"], userId: "u_oncall" })).toEqual({ ok: true, changed: 1 });
    // A chief can't put someone on call for a division that isn't theirs.
    expect(await setOnCall(d, chief("u_chief"), { dates: ["2027-01-04"], divisionIds: ["div_x"], userId: "u_oncall" })).toEqual({ ok: false, error: "not_your_division" });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2027-01-04T21:00:00"));
    const now = await onCallNow(d, chief("u_chief"));
    expect(now).toMatchObject({ offHours: true, date: "2027-01-04", rows: [{ divisionId: "div_1", name: "Olive Oncall", phone: "+1 555 0100" }] });

    await notify(env, { orgId: "org_a", to: { managersOfShift: "shf_tue" }, kind: "call_out", title: "Sam is calling out", body: "Tue.", urgent: true, dedupeKey: "test:night" });
    expect(await bell("test:night")).toEqual([
      { userId: "u_chief", urgent: 0, body: "Tue. Olive Oncall is on call and was told first." },
      { userId: "u_oncall", urgent: 1, body: "Tue." },
      { userId: "u_sen", urgent: 0, body: "Tue. Olive Oncall is on call and was told first." },
    ]);

    // In office hours everyone hears at once, as before.
    vi.setSystemTime(at("2027-01-05T10:00:00"));
    await notify(env, { orgId: "org_a", to: { managersOfShift: "shf_tue" }, kind: "call_out", title: "Sam is calling out", urgent: true, dedupeKey: "test:day" });
    expect((await bell("test:day")).map((r) => [r.userId, r.urgent])).toEqual([
      ["u_chief", 1],
      ["u_oncall", 1],
      ["u_sen", 1],
    ]);
  });

  it("escalates an off-hours call-out the on-call chief hasn't answered", async () => {
    await t.DB.prepare(
      `INSERT INTO call_outs (id, org_id, scribe_id, shift_id, date, status, created_at) VALUES ('cot_1', 'org_a', 'scr_sam', 'shf_tue', '2027-01-05', 'awaiting_chief', '${at("2027-01-04T22:00:00").toISOString()}')`,
    ).run();
    // 10 minutes later: still the on-call chief's.
    expect(await runOnCallEscalation(env, at("2027-01-04T22:10:00"))).toBe(0);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2027-01-04T22:20:00"));
    expect(await runOnCallEscalation(env, at("2027-01-04T22:20:00"))).toBe(2);
    expect((await bell("callout:cot_1:on-call-escalated")).map((r) => [r.userId, r.urgent])).toEqual([
      ["u_chief", 1],
      ["u_sen", 1],
    ]);
    // Once only.
    expect(await runOnCallEscalation(env, at("2027-01-04T22:25:00"))).toBe(0);
  });

  it("hands a chief's day off to their backup automatically", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2027-01-06T09:00:00"));
    const d = db(t.DB);
    expect(await setBackup(d, chief("u_chief"), "u_chief", "u_chief")).toEqual({ ok: false, error: "same_person" });
    expect(await setBackup(d, chief("u_chief"), "u_oncall", "u_sen")).toEqual({ ok: false, error: "forbidden" });
    expect(await setBackup(d, chief("u_chief"), "u_chief", "u_oncall")).toEqual({ ok: true });
    expect(await withCovers(env, "org_a", ["u_chief"])).toEqual(["u_chief"]);
    await setDaysOff(d, chief("u_chief"), "u_chief", ["2027-01-06"], true);
    expect(await withCovers(env, "org_a", ["u_chief"])).toEqual(["u_chief", "u_oncall"]);
    expect(await coveringAsBackup(d, "org_a", "u_oncall", "2027-01-06")).toEqual([{ userId: "u_chief", name: "Casey Chief" }]);
    expect(await coveringAsBackup(d, "org_a", "u_oncall", "2027-01-07")).toEqual([]);
  });

  it("finds tomorrow's risks and sends each chief the list at 3 pm", async () => {
    const d = db(t.DB);
    const r = await risksOn(d, "org_a", "2027-01-05", "all", at("2027-01-04T15:00:00"));
    expect(r.shifts.map((s) => [s.id, s.risks])).toEqual([
      ["shf_open", ["open", "first_day"]],
      ["shf_tue", ["unconfirmed"]],
    ]);
    expect(await runTomorrowRiskCheck(env, at("2027-01-04T14:00:00"))).toBe(0);
    expect(await runTomorrowRiskCheck(env, at("2027-01-04T15:00:00"))).toBe(2);
    const sent = await t.DB.prepare("SELECT user_id AS userId, title, body FROM notifications WHERE kind = 'tomorrow_risks' ORDER BY user_id").all();
    expect(sent.results).toEqual([
      { userId: "u_chief", title: "Tomorrow: 2 shifts to check", body: "1 still open, 1 not confirmed, 1 provider's first day." },
      { userId: "u_oncall", title: "Tomorrow: 2 shifts to check", body: "1 still open, 1 not confirmed, 1 provider's first day." },
    ]);
  });

  it("lets scribes confirm, and shows the rest on Coverage", async () => {
    const d = db(t.DB);
    const now = at("2027-01-04T10:00:00");
    expect((await unconfirmedSoon(d, "org_a", "all", now)).map((u) => u.id)).toEqual(["shf_tue"]);
    expect((await portalConfirmations(d, "org_a", "scr_sam", now)).shifts).toMatchObject([{ id: "shf_tue", confirmedAt: null }]);
    // Someone else's shift can't be confirmed.
    expect(await confirmShifts(d, "org_a", "scr_drew", ["shf_tue"], "portal", now)).toBe(0);
    expect(await confirmShifts(d, "org_a", "scr_sam", undefined, "notification", now)).toBe(1);
    expect(await unconfirmedSoon(d, "org_a", "all", now)).toEqual([]);
    expect((await risksOn(d, "org_a", "2027-01-05", "all", now)).shifts.find((s) => s.id === "shf_tue")!.risks).toEqual([]);
    // Reassigned: it needs confirming again.
    await t.DB.prepare("UPDATE shifts SET scribe_id = 'scr_drew' WHERE id = 'shf_tue'").run();
    expect((await unconfirmedSoon(d, "org_a", "all", now)).map((u) => u.scribeName)).toEqual(["Drew Doe"]);
    await t.DB.prepare("UPDATE shifts SET scribe_id = 'scr_sam' WHERE id = 'shf_tue'").run();
  });

  it("keeps a call list with outcomes on the shift", async () => {
    const d = db(t.DB);
    const list = await callList(env, "org_a", "shf_open");
    expect(list?.entries.map((e) => e.name)).toContain("Drew Doe");
    expect(await recordOutcome(d, "org_a", "shf_open", { scribeId: "scr_drew", outcome: "no_answer" }, "u_chief")).toBe("Drew Doe");
    await recordOutcome(d, "org_a", "shf_open", { scribeId: "scr_drew", outcome: "said_yes" }, "u_chief");
    const again = await callList(env, "org_a", "shf_open");
    expect(again?.entries.find((e) => e.scribeId === "scr_drew")?.last).toMatchObject({ outcome: "said_yes", byName: "Casey Chief" });
    expect(await recordOutcome(d, "org_b", "shf_open", { scribeId: "scr_drew", outcome: "declined" }, "u_chief")).toBeNull();
  });
});
