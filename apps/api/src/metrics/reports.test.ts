import { describe, expect, it } from "vitest";
import {
  computeForecast,
  computeReports,
  computeRoi,
  computeUnfilledRisk,
  headcount,
  monthsBetween,
  orgOffsetMinutes,
  overtimeByShift,
  type ReportShift,
} from "./reports";

const shift = (over: Partial<ReportShift>): ReportShift => ({
  id: "s",
  startsAt: "2027-01-04T13:00:00.000Z",
  endsAt: "2027-01-04T23:00:00.000Z",
  status: "assigned",
  scribeId: "scr_1",
  siteId: "site_a",
  providerId: "prv_1",
  divisionId: "div_1",
  incentiveCents: null,
  openedAt: null,
  filledAt: null,
  ...over,
});
const lookup = {
  scribes: new Map([["scr_1", "Sam"], ["scr_2", "Taylor"]]),
  sites: new Map([["site_a", "North"]]),
  providers: new Map([["prv_1", { name: "Dr. Lin", divisionId: "div_1" }], ["prv_2", { name: "Dr. Ode", divisionId: null }]]),
  divisions: new Map([["div_1", "East"], ["div_2", "West"]]),
};

describe("overtimeByShift", () => {
  it("charges hours past the weekly limit to the shifts that crossed it", () => {
    // Five 10-hour shifts Mon-Fri = 50 h; limit 40 -> the last shift carries 10 h.
    const days = ["04", "05", "06", "07", "08"];
    const list = days.map((d, i) => shift({ id: `s${i}`, startsAt: `2027-01-${d}T13:00:00.000Z`, endsAt: `2027-01-${d}T23:00:00.000Z` }));
    const ot = overtimeByShift(list, 40, -300);
    expect([...ot.entries()]).toEqual([["s4", 10]]);
  });
  it("splits a shift that crosses the limit part way", () => {
    const list = [shift({ id: "a", endsAt: "2027-01-05T01:00:00.000Z" }), shift({ id: "b", startsAt: "2027-01-05T13:00:00.000Z", endsAt: "2027-01-05T23:00:00.000Z" })];
    expect(overtimeByShift(list, 15, -300).get("b")).toBe(7);
  });
});

describe("computeReports", () => {
  const base = {
    range: { from: "2027-01-01", to: "2027-01-31" },
    callOuts: [{ scribeId: "scr_1", shiftId: "c", date: "2027-01-08", siteId: "site_a", divisionId: "div_1" }],
    scribes: [],
    lookup,
    weeklyHoursLimit: 40,
    offsetMin: -300,
    today: "2027-02-10",
  };
  it("compares divisions, lists worst-covered providers first and counts call-outs", () => {
    const r = computeReports({
      ...base,
      shifts: [
        shift({ id: "a", incentiveCents: 2500 }),
        shift({ id: "b", status: "open", scribeId: null }),
        shift({ id: "c", providerId: "prv_2", divisionId: null, status: "open", scribeId: null }),
        shift({ id: "x", status: "cancelled" }),
      ],
    });
    expect(r.divisions.map((d) => [d.name, d.total, d.assigned, d.callOuts, d.incentiveCents])).toEqual([
      ["East", 2, 1, 1, 2500],
      ["West", 0, 0, 0, 0],
      ["No division", 1, 0, 0, 0],
    ]);
    expect(r.providers[0]).toMatchObject({ name: "Dr. Ode", rate: 0 });
    expect(r.callOuts.total).toBe(1);
    expect(r.callOuts.byWeekday[5]).toBe(1); // Friday
    expect(r.callOuts.byScribe[0]).toMatchObject({ name: "Sam", count: 1, shifts: 2 });
    expect(r.spend).toEqual([{ month: "2027-01", overtimeHours: 0, incentiveCents: 2500, incentiveShifts: 1 }]);
  });

  it("counts late and no-show marks by the shift's Division, only inside the range", () => {
    const r = computeReports({
      ...base,
      shifts: [shift({ id: "a" }), shift({ id: "b" })],
      attendance: [
        { shiftId: "a", status: "late" },
        { shiftId: "b", status: "no_show" },
        { shiftId: "gone", status: "no_show" },
      ],
    });
    expect(r.divisions[0]).toMatchObject({ name: "East", late: 1, noShows: 1 });
  });
});

describe("headcount", () => {
  it("counts active scribes at month end, hires and departures", () => {
    const rows = headcount(
      [
        { id: "a", name: "A", startDate: "2026-11-02", createdAt: "2026-11-01T00:00:00Z", lastDayAvailable: "2027-01-15", active: true },
        { id: "b", name: "B", startDate: "2027-01-10", createdAt: "2027-01-01T00:00:00Z", lastDayAvailable: null, active: true },
        { id: "c", name: "C", startDate: null, createdAt: "2026-06-01T00:00:00Z", lastDayAvailable: null, active: false },
      ],
      { from: "2026-12-01", to: "2027-01-31" },
      "2027-02-01",
    );
    expect(rows).toEqual([
      { month: "2026-12", active: 1, hires: 0, departures: 0 },
      { month: "2027-01", active: 1, hires: 1, departures: 1 },
    ]);
  });
});

describe("computeRoi", () => {
  it("adds up minutes saved per month and kind", () => {
    const roi = computeRoi(
      [
        { kind: "announcement", createdAt: "2027-01-02T10:00:00Z" },
        { kind: "announcement", createdAt: "2027-01-20T10:00:00Z" },
        { kind: "shift_reminder", createdAt: "2027-02-01T10:00:00Z" },
      ],
      "2027-02-13",
    );
    expect(roi.since).toBe("2027-01-02");
    expect(roi.totalHours).toBe(0.4); // 23 min
    expect(roi.months.map((m) => [m.month, m.actions])).toEqual([["2027-01", 2], ["2027-02", 1]]);
    expect(roi.byKind.announcement).toEqual({ count: 2, hours: 0.3 });
  });
});

describe("computeForecast", () => {
  it("counts open, departing and time-off shifts once each per week", () => {
    const f = computeForecast({
      today: "2027-01-04",
      weeks: 2,
      offsetMin: -300,
      scribes: [{ id: "scr_1", name: "Sam", lastDayAvailable: "2027-01-08" }, { id: "scr_2", name: "Taylor", lastDayAvailable: null }],
      timeOff: [{ scribeId: "scr_2", startDate: "2027-01-05", endDate: "2027-01-05" }],
      shifts: [
        shift({ id: "a", startsAt: "2027-01-05T13:00:00Z" }),
        shift({ id: "b", startsAt: "2027-01-12T13:00:00Z" }),
        shift({ id: "c", startsAt: "2027-01-05T13:00:00Z", scribeId: "scr_2" }),
        shift({ id: "d", startsAt: "2027-01-06T13:00:00Z", status: "open", scribeId: null }),
      ],
    });
    expect(f.weeks).toEqual([
      { weekStart: "2027-01-04", shifts: 3, open: 1, departing: 0, timeOff: 1, expectedGaps: 2 },
      { weekStart: "2027-01-11", shifts: 1, open: 0, departing: 1, timeOff: 0, expectedGaps: 1 },
    ]);
    expect(f.departures).toEqual([{ scribe: { id: "scr_1", name: "Sam" }, lastDayAvailable: "2027-01-08", shiftsAfter: 1 }]);
  });
});

describe("computeUnfilledRisk", () => {
  it("ranks shifts at sites and weekdays that rarely fill as higher risk", () => {
    const now = Date.parse("2027-02-01T12:00:00Z");
    const past = (i: number, site: string, ok: boolean) =>
      shift({
        id: `h${site}${i}`,
        siteId: site,
        // Fridays in January
        startsAt: `2027-01-${String(1 + 7 * (i % 4)).padStart(2, "0")}T14:00:00Z`,
        openedAt: "2026-12-20T00:00:00Z",
        status: ok ? "assigned" : "open",
        filledAt: ok ? "2026-12-21T00:00:00Z" : null,
      });
    const history = [...Array.from({ length: 8 }, (_, i) => past(i, "bad", i < 1)), ...Array.from({ length: 8 }, (_, i) => past(i, "good", true))];
    const up = (site: string) => shift({ id: `u${site}`, siteId: site, status: "open", scribeId: null, startsAt: "2027-02-12T14:00:00Z", endsAt: "2027-02-12T22:00:00Z" });
    const res = computeUnfilledRisk({ now, history, upcoming: [up("good"), up("bad")], lookup: { sites: new Map([["bad", "South"], ["good", "North"]]), providers: lookup.providers }, offsetMin: -300 });
    expect(res.map((r) => r.site.name)).toEqual(["South", "North"]);
    expect(res[0]!.risk).toBeGreaterThan(res[1]!.risk);
    expect(res[0]!.reasons[0]).toBe("Fridays at South: 1 of 8 open shifts filled");
  });
});

describe("helpers", () => {
  it("lists months and finds a zone offset", () => {
    expect(monthsBetween("2026-11-20", "2027-01-02")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(orgOffsetMinutes("America/New_York", new Date("2027-01-15T12:00:00Z"))).toBe(-300);
  });
});
