import { describe, expect, it } from "vitest";
import {
  blackoutFor,
  effectiveNeeds,
  needsFit,
  describeUnavailable,
  parsePreferences,
  payPeriodOf,
  preferenceFit,
  RecurringUnavailabilityInput,
  unavailableFor,
} from "./portal";
import { timeOffKind } from "./time-off";
import { shiftWarnings } from "./activity";

const NY = "America/New_York";
// Tue Jan 5 2027, 8:00–16:00 New York (13:00–21:00 UTC).
const shift = { startsAt: "2027-01-05T13:00:00Z", endsAt: "2027-01-05T21:00:00Z", siteId: "site_a", siteTimezone: NY };

describe("preferenceFit", () => {
  it("is a full match with nothing stated", () => {
    expect(preferenceFit(parsePreferences(null), shift)).toEqual({ score: 1, misses: [], stated: false });
  });
  it("scores each stated preference", () => {
    const p = parsePreferences({ days: [2], siteIds: ["site_b"], earliestStart: "07:00", latestEnd: "15:00" });
    const fit = preferenceFit(p, shift);
    expect(fit.stated).toBe(true);
    expect(fit.score).toBe(0.5);
    expect(fit.misses).toEqual(["Not a preferred site", "Ends after 15:00"]);
  });
  it("reads unreadable stored JSON as no preference", () => {
    expect(parsePreferences("{not json").days).toEqual([]);
  });
});

describe("payPeriodOf", () => {
  it("finds the 2-week period from an anchor, before and after it", () => {
    expect(payPeriodOf("2026-12-17", "2026-01-04", 14)).toEqual({ start: "2026-12-06", end: "2026-12-19" });
    expect(payPeriodOf("2026-01-04", "2026-01-04", 14)).toEqual({ start: "2026-01-04", end: "2026-01-17" });
    expect(payPeriodOf("2025-12-31", "2026-01-04", 14)).toEqual({ start: "2025-12-21", end: "2026-01-03" });
  });
});

describe("recurring unavailability", () => {
  const tueAfter3 = { weekday: 2, startTime: "15:00", endTime: null };
  it("matches a shift that runs into the window", () => {
    expect(unavailableFor([tueAfter3], { ...shift, timezone: NY })).toEqual(tueAfter3);
    expect(describeUnavailable(tueAfter3)).toBe("Tuesdays after 15:00");
  });
  it("ignores other days and times", () => {
    expect(unavailableFor([{ weekday: 3, startTime: null, endTime: null }], { ...shift, timezone: NY })).toBeNull();
    expect(unavailableFor([{ weekday: 2, startTime: "17:00", endTime: null }], { ...shift, timezone: NY })).toBeNull();
  });
  it("only warns, never blocks", () => {
    const w = shiftWarnings({
      candidate: { id: "s", startsAt: shift.startsAt, endsAt: shift.endsAt, timezone: NY },
      otherShifts: [],
      timeOff: [],
      lastDayAvailable: null,
      limits: { weeklyHoursLimit: 40, dailyHoursLimit: null },
      weeklyUnavailable: [tueAfter3],
    });
    expect(w).toEqual([{ kind: "unavailable", message: "Usually unavailable: Tuesdays after 15:00" }]);
  });
  it("rejects an end before the start", () => {
    expect(RecurringUnavailabilityInput.safeParse({ weekday: 1, startTime: "15:00", endTime: "09:00" }).success).toBe(false);
  });
});

describe("blackoutFor", () => {
  const list = [
    { startDate: "2026-12-24", endDate: "2026-12-26", divisionId: null, label: "Holidays" },
    { startDate: "2027-01-10", endDate: "2027-01-12", divisionId: "div_a", label: "Go-live" },
  ];
  it("applies org-wide blackouts to everyone", () => expect(blackoutFor(list, "2026-12-26", "2026-12-28", [])?.label).toBe("Holidays"));
  it("applies a Division's blackout only to its Providers", () => {
    expect(blackoutFor(list, "2027-01-11", "2027-01-11", ["div_b"])).toBeNull();
    expect(blackoutFor(list, "2027-01-11", "2027-01-11", ["div_a"])?.label).toBe("Go-live");
  });
});

describe("timeOffKind", () => {
  const rules = { advanceNoticeMonths: 2, callOutDays: 1 };
  it("separates call-outs from planned short notice", () => {
    expect(timeOffKind("2026-12-17", "2026-12-17", rules)).toBe("call_out");
    expect(timeOffKind("2026-12-18", "2026-12-17", rules)).toBe("call_out");
    expect(timeOffKind("2026-12-19", "2026-12-17", rules)).toBe("short");
    expect(timeOffKind("2027-02-17", "2026-12-17", rules)).toBe("advance");
  });
  it("follows the configured windows", () => {
    expect(timeOffKind("2026-12-18", "2026-12-17", { advanceNoticeMonths: 1, callOutDays: 0 })).toBe("short");
    expect(timeOffKind("2027-01-17", "2026-12-17", { advanceNoticeMonths: 1, callOutDays: 0 })).toBe("advance");
  });
});

describe("needsFit", () => {
  it("fits when nothing is asked", () => {
    expect(needsFit({}, {})).toEqual({ fits: true, matches: [], misses: [] });
  });
  it("matches language case-insensitively", () => {
    const r = needsFit({ languages: ["spanish"] }, { language: "Spanish" });
    expect(r.fits).toBe(true);
    expect(r.matches).toEqual(["Speaks Spanish"]);
  });
  it("misses language and gender", () => {
    const r = needsFit({ languages: [], gender: "male" }, { language: "Spanish", genderPreference: "female" });
    expect(r.fits).toBe(false);
    expect(r.misses).toEqual(["Provider needs a Spanish speaker", "Provider prefers a female scribe"]);
  });
  it("flags a gender not on file", () => {
    expect(needsFit({}, { genderPreference: "female" }).misses[0]).toContain("not on file");
  });
  it("prefers the shift's own needs", () => {
    expect(effectiveNeeds({ language: null }, { language: "Spanish", genderPreference: "female" })).toEqual({ language: "Spanish", genderPreference: "female" });
    expect(effectiveNeeds({ genderPreference: "male" }, { genderPreference: "female" }).genderPreference).toBe("male");
  });
});
