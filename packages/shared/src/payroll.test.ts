import { describe, expect, it } from "vitest";
import {
  advanceRemindersDue,
  DEFAULT_ATTENDANCE_POLICY,
  earlyClockIn,
  isWeekend,
  lastAdvanceDay,
  scribePoints,
  usFederalHolidays,
} from "./payroll";
import { addMonths, checkTimeOff, describeTimes, partialOverlap } from "./time-off";

describe("lastAdvanceDay (OFF3)", () => {
  it("is the latest day still at least N months ahead", () => {
    expect(lastAdvanceDay("2027-11-25", 2)).toBe("2027-09-25");
    expect(addMonths(lastAdvanceDay("2027-03-31", 1), 1) <= "2027-03-31").toBe(true);
    expect(lastAdvanceDay("2027-03-31", 1)).toBe("2027-02-28");
  });
  it("sends a reminder from leadDays before the deadline until the deadline", () => {
    const busy = [{ key: "holiday:x", kind: "holiday" as const, label: "Thanksgiving", startDate: "2027-11-25", endDate: "2027-11-25" }];
    expect(advanceRemindersDue(busy, "2027-09-17", 2, 7)).toEqual([]);
    expect(advanceRemindersDue(busy, "2027-09-18", 2, 7)[0]?.askBy).toBe("2027-09-25");
    expect(advanceRemindersDue(busy, "2027-09-25", 2, 7)).toHaveLength(1);
    expect(advanceRemindersDue(busy, "2027-09-26", 2, 7)).toEqual([]);
    expect(advanceRemindersDue(busy, "2027-09-20", 2, 0)).toEqual([]);
  });
});

describe("early clock-in guard (TIM7)", () => {
  const start = "2026-12-21T14:00:00.000Z";
  const at = (min: number) => Date.parse(start) - min * 60_000;
  it("allows inside the window without a flag", () => {
    expect(earlyClockIn(start, at(20), 30, "block")).toEqual({ ok: true, flagged: false, minutesEarly: 20 });
  });
  it("blocks or flags earlier clock-ins", () => {
    expect(earlyClockIn(start, at(45), 30, "block").ok).toBe(false);
    expect(earlyClockIn(start, at(45), 30, "flag")).toEqual({ ok: true, flagged: true, minutesEarly: 45 });
    expect(earlyClockIn(start, at(300), 30, "flag").ok).toBe(false);
  });
});

describe("holidays and weekends (TIM4)", () => {
  it("knows weekends", () => {
    expect(isWeekend("2026-12-19")).toBe(true);
    expect(isWeekend("2026-12-21")).toBe(false);
  });
  it("lists US federal holidays", () => {
    const h = Object.fromEntries(usFederalHolidays(2027).map((x) => [x.name, x.date]));
    expect(h["Thanksgiving"]).toBe("2027-11-25");
    expect(h["Memorial Day"]).toBe("2027-05-31");
    expect(h["Martin Luther King Jr. Day"]).toBe("2027-01-18");
    expect(h["Labor Day"]).toBe("2027-09-06");
  });
});

describe("attendance points (TIM5)", () => {
  it("adds points still counting and rolls old ones off", () => {
    const p = { ...DEFAULT_ATTENDANCE_POLICY, pointsEnabled: true, pointsAlertAt: 3 };
    const s = scribePoints(
      { scribeId: "s", scribeName: "Sam" },
      [
        { kind: "late", date: "2026-11-01", label: "" },
        { kind: "no_show", date: "2026-10-01", label: "" },
        { kind: "call_out", date: "2025-11-01", label: "" },
      ],
      p,
      "2026-12-17",
    );
    expect(s.total).toBe(2.5);
    expect(s.lines.map((l) => l.kind)).toEqual(["late", "no_show"]);
    expect(s.lines[0]!.rollsOffOn).toBe("2027-11-01");
    expect(s.overLimit).toBe(false);
  });
});

describe("partial-day time off (OFF2)", () => {
  it("checks times", () => {
    expect(checkTimeOff({ startDate: "2027-01-05", endDate: "2027-01-06", startTime: "09:00", endTime: "12:00" }, "2027-01-01")).toBe("partial_needs_one_day");
    expect(checkTimeOff({ startDate: "2027-01-05", endDate: "2027-01-05", startTime: "12:00", endTime: "09:00" }, "2027-01-01")).toBe("bad_times");
    expect(checkTimeOff({ startDate: "2027-01-05", endDate: "2027-01-05", startTime: "09:00", endTime: "12:00" }, "2027-01-01")).toBeNull();
  });
  it("accepts leaves of 30+ days only as leaves", () => {
    expect(checkTimeOff({ startDate: "2027-01-01", endDate: "2027-02-15" }, "2026-12-17")).toBe("loa_required");
    expect(checkTimeOff({ startDate: "2027-01-01", endDate: "2027-02-15", leave: true }, "2026-12-17")).toBeNull();
    expect(checkTimeOff({ startDate: "2027-01-01", endDate: "2027-01-05", leave: true }, "2026-12-17")).toBe("not_a_leave");
  });
  it("finds the overlap", () => {
    const shift = { startsAt: "2027-01-05T14:00:00.000Z", endsAt: "2027-01-05T22:00:00.000Z" };
    expect(partialOverlap(shift, { startsAt: "2027-01-05T12:00:00.000Z", endsAt: "2027-01-05T17:00:00.000Z" })).toEqual({
      startsAt: "2027-01-05T14:00:00.000Z",
      endsAt: "2027-01-05T17:00:00.000Z",
      whole: false,
    });
    expect(partialOverlap(shift, { startsAt: "2027-01-05T22:00:00.000Z", endsAt: "2027-01-05T23:00:00.000Z" })).toBeNull();
    expect(describeTimes("09:00", "12:30")).toBe("9:00 to 12:30");
  });
});
