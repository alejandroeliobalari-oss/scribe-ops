import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testD1 } from "../test/d1";
import type { Bindings } from "../env";
import { db } from "../db/client";
import { createLeave, createTimeOff, decideLeave, listTimeOff } from "../time-off/service";
import { clockIn, timesheet } from "../attendance/service";
import { addPayHolidays, closeChecklist, pointsBoard, saveAttendancePolicy, signOff } from "./service";
import { runClockOutNudges } from "./cron";
import { DEFAULT_ATTENDANCE_POLICY } from "@scribe-ops/shared";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const noop = () => undefined;
const sam = { orgId: "org_a", userId: "usr_sam", name: "Sam Rivera" };
const rows = <T,>(sql: string, ...args: unknown[]) =>
  t.DB.prepare(sql)
    .bind(...args)
    .all<T>()
    .then((r) => r.results);
const notes = (userId: string) => rows<{ kind: string; title: string; dedupe_key: string }>("SELECT kind, title, dedupe_key FROM notifications WHERE user_id = ? ORDER BY created_at", userId);

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB } as Bindings;
  const ins = (table: string, cols: string, vals: string) => `INSERT INTO ${table} (${cols}) VALUES (${vals})`;
  const shift = (id: string, start: string, end: string) =>
    ins("shifts", "id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode", `'${id}', 'org_a', 'prv_1', 'site_1', 'scr_sam', '${start}', '${end}', 'assigned', 'request'`);
  for (const sql of [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'c@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_n')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam')`,
    // 8:00 to 16:00 New York on a weekday next month (short notice), for a partial day off.
    shift("shf_partial", "2027-01-05T13:00:00.000Z", "2027-01-05T21:00:00.000Z"),
    // A long leave: two shifts inside it.
    shift("shf_leave1", "2027-02-02T13:00:00.000Z", "2027-02-02T21:00:00.000Z"),
    shift("shf_leave2", "2027-03-02T13:00:00.000Z", "2027-03-02T21:00:00.000Z"),
    // Clock-in tests, pay period 2026-12-06 to 2026-12-19: Saturday Dec 12 and a regular Monday.
    shift("shf_sat", "2026-12-12T13:00:00.000Z", "2026-12-12T21:00:00.000Z"),
    shift("shf_mon", "2026-12-14T13:00:00.000Z", "2026-12-14T21:00:00.000Z"),
  ])
    await t.DB.prepare(sql).run();
}, 60_000);
afterAll(async () => t?.dispose());

describe("partial-day time off (OFF2)", () => {
  it("takes only the overlapping part of the shift and leaves the rest with the scribe", async () => {
    const res = await createTimeOff(env, noop, sam, "scr_sam", { startDate: "2027-01-05", endDate: "2027-01-05", startTime: "12:00", endTime: "16:00", shifts: [], reasonCategory: "appointment" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const pieces = await rows<{ id: string; starts_at: string; ends_at: string; posted_at: string | null; time_off_request_id: string | null }>(
      "SELECT id, starts_at, ends_at, posted_at, time_off_request_id FROM shifts WHERE starts_at LIKE '2027-01-05%' ORDER BY starts_at",
    );
    expect(pieces.map((p) => [p.starts_at, p.ends_at, !!p.time_off_request_id])).toEqual([
      ["2027-01-05T13:00:00.000Z", "2027-01-05T17:00:00.000Z", false],
      ["2027-01-05T17:00:00.000Z", "2027-01-05T21:00:00.000Z", true],
    ]);
    expect(res.shiftIds).toEqual([pieces[1]!.id]);
    const [view] = await listTimeOff(db(t.DB), "org_a", { ids: [res.id] });
    expect(view).toMatchObject({ startTime: "12:00", endTime: "16:00", reasonCategory: null });
    // The Scribe sees their own category.
    const [mine] = await listTimeOff(db(t.DB), "org_a", { ids: [res.id], scribeId: "scr_sam" });
    expect(mine!.reasonCategory).toBe("appointment");
  });
});

describe("leave of absence (OFF4)", () => {
  it("marks shifts pending leave, then opens them once Workday approves", async () => {
    const res = await createLeave(env, noop, sam, "scr_sam", { startDate: "2027-02-01", endDate: "2027-03-15", shifts: [], leave: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.shiftIds.sort()).toEqual(["shf_leave1", "shf_leave2"]);
    const held = await rows<{ scribe_id: string; status: string }>("SELECT scribe_id, status FROM shifts WHERE id IN ('shf_leave1', 'shf_leave2')");
    expect(held.every((s) => s.scribe_id === "scr_sam" && s.status === "assigned")).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect((await notes("usr_chief")).some((n) => n.kind === "leave_requested")).toBe(true);
    const done = await decideLeave(env, noop, "org_a", res.id, true, "usr_chief");
    expect(done?.opened.sort()).toEqual(["shf_leave1", "shf_leave2"]);
    const open = await rows<{ scribe_id: string | null; status: string; coverage_owner_user_id: string }>("SELECT scribe_id, status, coverage_owner_user_id FROM shifts WHERE id = 'shf_leave1'");
    expect(open[0]).toEqual({ scribe_id: null, status: "open", coverage_owner_user_id: "usr_chief" });
    expect(await decideLeave(env, noop, "org_a", res.id, false, "usr_chief")).toBeNull();
  });
});

describe("clock-ins and payroll", () => {
  it("flags an early clock-in when the rule is flag, and blocks it when block", async () => {
    const d = db(t.DB);
    const early = Date.parse("2026-12-14T12:00:00.000Z"); // an hour before, window is 30 minutes
    await expect(clockIn(d, "org_a", "scr_sam", "shf_mon", {}, early)).rejects.toMatchObject({ code: "too_early" });
    await saveAttendancePolicy(d, "org_a", { ...DEFAULT_ATTENDANCE_POLICY, earlyClockIn: "flag" });
    const res = await clockIn(d, "org_a", "scr_sam", "shf_mon", {}, early);
    expect(res.earlyMinutes).toBe(60);
  });

  it("nudges a scribe still clocked in after the shift ended, once", async () => {
    const after = new Date("2026-12-14T21:45:00.000Z");
    expect(await runClockOutNudges(env, after)).toBe(1);
    expect(await runClockOutNudges(env, after)).toBe(0);
    expect((await notes("usr_sam")).filter((n) => n.kind === "clock_out_missing")).toHaveLength(1);
  });

  it("flags holiday and weekend hours on the timesheet", async () => {
    await addPayHolidays(db(t.DB), "org_a", [{ date: "2026-12-14", name: "Test holiday" }]);
    const ts = await timesheet(t.DB, "org_a", { start: "2026-12-06", end: "2026-12-19" }, undefined, Date.parse("2026-12-17T12:00:00Z"));
    const sat = ts.lines.find((l) => l.shiftId === "shf_sat")!;
    const mon = ts.lines.find((l) => l.shiftId === "shf_mon")!;
    expect([sat.weekend, sat.holiday]).toEqual([true, null]);
    expect([mon.weekend, mon.holiday]).toEqual([false, "Test holiday"]);
    expect(ts.totals[0]).toMatchObject({ weekendHours: 8, holidayHours: mon.hours });
  });

  it("lists missing punches per chief and records a sign-off", async () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    const list = await closeChecklist(db(t.DB), "org_a", "2026-12-17", undefined, now);
    expect(list.period).toMatchObject({ start: "2026-12-06", end: "2026-12-19" });
    const chief = list.groups.find((g) => g.userId === "usr_chief")!;
    // Saturday: no clock-in; Monday: clocked in, never out.
    expect(chief).toMatchObject({ missingPunches: 2, divisions: ["North"], signedOffAt: null });
    await signOff(db(t.DB), "org_a", { userId: "usr_chief", name: "Chief North" }, "2026-12-19", true);
    const mine = await closeChecklist(db(t.DB), "org_a", "2026-12-17", "usr_chief", now);
    expect(mine.groups).toHaveLength(1);
    expect(mine.groups[0]!.signedOffBy).toBe("Chief North");
  });

  it("counts attendance points that haven't rolled off", async () => {
    await t.DB.prepare("UPDATE attendance_records SET status = 'late', late_minutes = 20 WHERE shift_id = 'shf_mon'").run();
    const board = await pointsBoard(db(t.DB), "org_a", "2026-12-17", { ...DEFAULT_ATTENDANCE_POLICY, pointsEnabled: true });
    expect(board).toEqual([expect.objectContaining({ scribeId: "scr_sam", total: 0.5 })]);
  });
});
