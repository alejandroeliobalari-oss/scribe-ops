import { describe, expect, it } from "vitest";
import { DEFAULT_SCHEDULE_SETTINGS, shiftWarnings, sundayOf, UnavailabilityInput, type WarningShift } from "./activity";

const tz = "America/New_York";
// 2026-12-14 is a Monday. 13:00Z = 8:00 in New York.
const shift = (id: string, day: string, startH = 13, len = 8): WarningShift => ({
  id,
  startsAt: `${day}T${String(startH).padStart(2, "0")}:00:00.000Z`,
  endsAt: new Date(Date.parse(`${day}T${String(startH).padStart(2, "0")}:00:00.000Z`) + len * 3_600_000).toISOString(),
  timezone: tz,
});
const base = { unavailability: [], lastDayAvailable: null, limits: DEFAULT_SCHEDULE_SETTINGS };

describe("shiftWarnings", () => {
  it("is quiet for a normal week", () => {
    const others = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"].map((d, i) => shift(`s${i}`, d));
    expect(shiftWarnings({ ...base, candidate: shift("c", "2026-12-18"), otherShifts: others })).toEqual([]);
  });

  it("flags an overlapping shift as a conflict", () => {
    const w = shiftWarnings({ ...base, candidate: shift("c", "2026-12-14", 15), otherShifts: [{ ...shift("a", "2026-12-14"), label: "Dr. Lee" }] });
    expect(w.map((x) => x.kind)).toEqual(["conflict"]);
    expect(w[0]!.message).toContain("Dr. Lee");
  });

  it("ignores the candidate itself and back-to-back shifts", () => {
    const c = shift("c", "2026-12-14");
    expect(shiftWarnings({ ...base, candidate: c, otherShifts: [c, shift("b", "2026-12-14", 21, 2)] })).toEqual([]);
  });

  it("warns past the weekly limit, counting Sunday to Saturday", () => {
    const others = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((d, i) => shift(`s${i}`, d));
    const sat = shiftWarnings({ ...base, candidate: shift("c", "2026-12-19"), otherShifts: others });
    expect(sat.map((x) => x.kind)).toEqual(["overtime_week"]);
    expect(sat[0]!.message).toBe("48 hours that week (limit 40)");
    // The next Sunday starts a new week.
    expect(shiftWarnings({ ...base, candidate: shift("c", "2026-12-20"), otherShifts: others })).toEqual([]);
  });

  it("warns past a daily limit when one is set", () => {
    const w = shiftWarnings({
      ...base,
      limits: { weeklyHoursLimit: 40, dailyHoursLimit: 10 },
      candidate: shift("c", "2026-12-14", 21, 4),
      otherShifts: [shift("a", "2026-12-14")],
    });
    expect(w.map((x) => x.kind)).toEqual(["overtime_day"]);
  });

  it("warns on Unavailability and after the Last Day Available, by local date", () => {
    // 03:00Z on the 15th is still the 14th in New York.
    const c = shift("c", "2026-12-15", 3, 2);
    const w = shiftWarnings({ ...base, candidate: c, otherShifts: [], unavailability: [{ startDate: "2026-12-14", endDate: "2026-12-14" }], lastDayAvailable: "2026-12-13" });
    expect(w.map((x) => x.kind)).toEqual(["unavailable", "after_last_day"]);
  });
});

describe("sundayOf / UnavailabilityInput", () => {
  it("finds the Sunday", () => {
    expect(sundayOf("2026-12-17")).toBe("2026-12-13");
    expect(sundayOf("2026-12-13")).toBe("2026-12-13");
  });
  it("rejects an end before the start", () => {
    expect(UnavailabilityInput.safeParse({ startDate: "2026-12-20", endDate: "2026-12-19" }).success).toBe(false);
    expect(UnavailabilityInput.safeParse({ startDate: "2026-12-20", endDate: "2026-12-20" }).success).toBe(true);
  });
});

import { describeIncentive, formatIncentive } from "./domain";
import { shiftPerks } from "./open-shifts";
describe("Shift Incentive and Precharted", () => {
  it("formats bonuses", () => {
    expect(formatIncentive(5000)).toBe("$50");
    expect(formatIncentive(1250)).toBe("$12.50");
    expect(describeIncentive({ incentiveCents: 5000, incentiveNote: "per hour" })).toBe("+$50 bonus (per hour)");
    expect(describeIncentive({ incentiveCents: null })).toBeNull();
  });
  it("adds perks to one-line shift descriptions", () => {
    expect(shiftPerks({ incentiveCents: 5000, precharted: true })).toBe(" · 💵 +$50 bonus · precharted");
    expect(shiftPerks({ incentiveCents: null, precharted: false })).toBe("");
  });
});
