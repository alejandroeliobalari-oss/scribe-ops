import { describe, expect, it } from "vitest";
import {
  attendanceState,
  buildTimesheet,
  canClockIn,
  distanceMeters,
  reconcile,
  statusForClockIn,
  timeCodeForShift,
  timesheetRows,
  timesheetTotals,
  type TimeCode,
  type TimesheetInput,
} from "./attendance";
import { addMonthsIso, expiryFor, isStalled, missingSkills, preferenceUpdated, requirementState, retentionRisk } from "./people";

const line = (o: Partial<TimesheetInput>): TimesheetInput => ({
  shiftId: "s1",
  timeCode: "Clinic",
  workdayCode: "REG",
  scribeId: "a",
  scribeName: "Ana",
  employeeId: "E1",
  providerName: "Dr. P",
  siteName: "North",
  timezone: "America/New_York",
  date: "2026-12-14",
  startsAt: "2026-12-14T13:00:00.000Z",
  endsAt: "2026-12-14T21:00:00.000Z",
  clockInAt: null,
  clockOutAt: null,
  status: null,
  manager: false,
  lateMinutes: 0,
  correctedHours: null,
  correctedIn: null,
  correctedOut: null,
  ...o,
});

describe("clock in", () => {
  it("measures distance in meters", () => {
    expect(distanceMeters({ lat: 40.7128, lng: -74.006 }, { lat: 40.7128, lng: -74.006 })).toBe(0);
    const d = distanceMeters({ lat: 40.7128, lng: -74.006 }, { lat: 40.7228, lng: -74.006 });
    expect(d).toBeGreaterThan(1100);
    expect(d).toBeLessThan(1120);
  });
  it("is late only past the grace minutes", () => {
    expect(statusForClockIn("2026-12-14T13:00:00Z", "2026-12-14T13:05:00Z", 5)).toEqual({ status: "present", lateMinutes: 0 });
    expect(statusForClockIn("2026-12-14T13:00:00Z", "2026-12-14T13:12:30Z", 5)).toEqual({ status: "late", lateMinutes: 12 });
  });
  it("opens the clock earlyMinutes before the start until the end", () => {
    const s = { startsAt: "2026-12-14T13:00:00Z", endsAt: "2026-12-14T21:00:00Z" };
    expect(canClockIn(s, Date.parse("2026-12-14T12:29:00Z"), 30)).toBe(false);
    expect(canClockIn(s, Date.parse("2026-12-14T12:30:00Z"), 30)).toBe(true);
    expect(canClockIn(s, Date.parse("2026-12-14T21:00:00Z"), 30)).toBe(false);
  });
  it("derives Not clocked in only after the missing window", () => {
    const s = { startsAt: "2026-12-14T13:00:00Z", endsAt: "2026-12-14T21:00:00Z" };
    expect(attendanceState(s, null, Date.parse("2026-12-14T13:20:00Z"), 30)).toBe("upcoming");
    expect(attendanceState(s, null, Date.parse("2026-12-14T13:31:00Z"), 30)).toBe("missing");
    expect(attendanceState(s, { status: "late", clockInAt: "2026-12-14T13:20:00Z", clockOutAt: null }, Date.parse("2026-12-14T15:00:00Z"), 30)).toBe("working");
    expect(attendanceState(s, { status: "no_show", clockInAt: null, clockOutAt: null }, Date.parse("2026-12-14T15:00:00Z"), 30)).toBe("no_show");
  });
});

describe("time codes", () => {
  const code = (o: Partial<TimeCode>): TimeCode => ({ id: "c", name: "Clinic", workdayCode: null, kind: "shift", forTraining: false, checkLocation: true, providerIds: [], active: true, ...o });
  it("picks the provider-specific code first, and training codes for training shifts", () => {
    const codes = [code({ id: "gen" }), code({ id: "p1", providerIds: ["p1"] }), code({ id: "tr", forTraining: true }), code({ id: "meet", kind: "free" })];
    expect(timeCodeForShift(codes, "p1", false)?.id).toBe("p1");
    expect(timeCodeForShift(codes, "p2", false)?.id).toBe("gen");
    expect(timeCodeForShift(codes, "p2", true)?.id).toBe("tr");
  });
});

describe("timesheet", () => {
  it("trusts a correction over the clock, the clock over the schedule; no-shows pay nothing", () => {
    const lines = buildTimesheet(
      [
        line({ shiftId: "a", clockInAt: "2026-12-14T13:00:00Z", clockOutAt: "2026-12-14T20:30:00Z" }),
        line({ shiftId: "b", date: "2026-12-15", startsAt: "2026-12-15T13:00:00Z", endsAt: "2026-12-15T21:00:00Z", correctedHours: 9, clockInAt: "2026-12-15T13:00:00Z", clockOutAt: "2026-12-15T15:00:00Z" }),
        line({ shiftId: "c", date: "2026-12-16", startsAt: "2026-12-16T13:00:00Z", endsAt: "2026-12-16T21:00:00Z" }),
        line({ shiftId: "d", date: "2026-12-17", startsAt: "2026-12-17T13:00:00Z", endsAt: "2026-12-17T21:00:00Z", status: "no_show" }),
      ],
      40,
    );
    expect(lines.map((l) => [l.shiftId, l.hours, l.source])).toEqual([
      ["a", 7.5, "clock"],
      ["b", 9, "correction"],
      ["c", 8, "scheduled"],
      ["d", 0, "none"],
    ]);
    expect(lines[0]!.differenceMinutes).toBe(-30);
  });
  it("puts weekly hours past the limit into overtime, in order worked", () => {
    const days = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
    const lines = buildTimesheet(
      days.map((d, i) => line({ shiftId: `s${i}`, date: d, startsAt: `${d}T13:00:00.000Z`, endsAt: `${d}T21:00:00.000Z` })),
      40,
    );
    expect(lines.map((l) => l.overtimeHours)).toEqual([0, 0, 0, 0, 0, 8]);
    expect(timesheetTotals(lines)[0]).toMatchObject({ hours: 48, overtimeHours: 8, unclocked: 6 });
  });
  it("starts a new overtime week on Sunday", () => {
    const lines = buildTimesheet(
      [
        line({ shiftId: "sat", date: "2026-12-19", startsAt: "2026-12-19T00:00:00.000Z", endsAt: "2026-12-19T23:00:00.000Z" }),
        line({ shiftId: "sun", date: "2026-12-20", startsAt: "2026-12-20T00:00:00.000Z", endsAt: "2026-12-20T23:00:00.000Z" }),
      ],
      20,
    );
    expect(lines.map((l) => l.overtimeHours)).toEqual([3, 3]);
  });
  it("writes payroll rows in site-local time with the time code", () => {
    const [row] = timesheetRows(buildTimesheet([line({ clockInAt: "2026-12-14T13:04:00Z", clockOutAt: "2026-12-14T21:00:00Z" })], 40));
    expect(row!.slice(0, 11)).toEqual(["Ana", "E1", "2026-12-14", "North", "Dr. P", "Clinic", "REG", "08:00", "16:00", "08:04", "16:00"]);
  });
  it("lists unclocked shifts, big differences and clock-ins with no shift for review", () => {
    const lines = buildTimesheet(
      [
        line({ shiftId: "ok", clockInAt: "2026-12-14T13:05:00Z", clockOutAt: "2026-12-14T21:00:00Z" }),
        line({ shiftId: "far", date: "2026-12-15", startsAt: "2026-12-15T13:00:00Z", endsAt: "2026-12-15T21:00:00Z", clockInAt: "2026-12-15T13:00:00Z", clockOutAt: "2026-12-15T23:00:00Z" }),
        line({ shiftId: "none", date: "2026-12-16", startsAt: "2026-12-16T13:00:00Z", endsAt: "2026-12-16T21:00:00Z" }),
        line({ shiftId: "free:x", date: "2026-12-16", startsAt: "2026-12-16T22:00:00Z", endsAt: "2026-12-16T23:00:00Z", clockInAt: "2026-12-16T22:00:00Z", clockOutAt: "2026-12-16T23:00:00Z" }),
      ],
      40,
    );
    expect(reconcile(lines, 30).map((l) => l.shiftId)).toEqual(["far", "none", "free:x"]);
  });
});

describe("people rules", () => {
  it("adds months, clamping to the month's end", () => {
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(expiryFor("2026-03-01", 12)).toBe("2027-03-01");
    expect(expiryFor("2026-03-01", null)).toBeNull();
  });
  it("says when a requirement is missing, expiring or expired", () => {
    expect(requirementState(null, 30, "2026-12-17")).toBe("missing");
    expect(requirementState({ completedOn: "2025-01-01", expiresOn: null }, 30, "2026-12-17")).toBe("ok");
    expect(requirementState({ completedOn: "2026-01-01", expiresOn: "2027-01-10" }, 30, "2026-12-17")).toBe("expiring");
    expect(requirementState({ completedOn: "2025-01-01", expiresOn: "2026-12-01" }, 30, "2026-12-17")).toBe("expired");
  });
  it("flags hours dropping and drops rising", () => {
    expect(retentionRisk({ recentHours: 40, priorHours: 160, recentDrops: 3, priorDrops: 0 }).level).toBe("high");
    expect(retentionRisk({ recentHours: 75, priorHours: 160, recentDrops: 0, priorDrops: 0 }).level).toBe("none");
    expect(retentionRisk({ recentHours: 10, priorHours: 20, recentDrops: 1, priorDrops: 0 }).level).toBe("none");
  });
  it("flags a stalled onboarding stage, never Solo", () => {
    expect(isStalled("paperwork", "2026-11-01T00:00:00Z", "2026-12-17", 14)).toBe(true);
    expect(isStalled("solo", "2026-11-01T00:00:00Z", "2026-12-17", 14)).toBe(false);
  });
  it("finds skills a scribe lacks, ignoring case", () => expect(missingSkills(["ED", "Ortho"], ["ed"])).toEqual(["Ortho"]));
  it("marks a preference sheet updated since the last shift with the provider", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(preferenceUpdated("2026-12-10T00:00:00Z", "2026-12-08T21:00:00Z", now)).toBe(true);
    expect(preferenceUpdated("2026-12-01T00:00:00Z", "2026-12-08T21:00:00Z", now)).toBe(false);
    expect(preferenceUpdated("2026-11-01T00:00:00Z", null, now)).toBe(false);
  });
});
