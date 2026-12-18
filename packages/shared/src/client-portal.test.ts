import { describe, expect, it } from "vitest";
import { buildClientDashboard, clientRange, clientTotals, mondayOf, type ClientShiftFact } from "./client-portal";

const f = (o: Partial<ClientShiftFact> & { date: string }): ClientShiftFact => ({
  startsAt: `${o.date}T13:00:00.000Z`,
  endsAt: `${o.date}T21:00:00.000Z`,
  status: "assigned",
  scribeId: "s1",
  providerId: "p1",
  siteId: "site1",
  divisionId: "d1",
  openedAt: null,
  attendance: null,
  ...o,
});

describe("clientRange", () => {
  it("never runs past today and gives a previous period of the same length", () => {
    const r = clientRange({ preset: "this_month" }, "2026-12-18");
    expect(r).toEqual({ from: "2026-12-01", to: "2026-12-18", previous: { from: "2026-11-13", to: "2026-11-30" } });
  });
  it("last month is the whole calendar month", () => {
    expect(clientRange({ preset: "last_month" }, "2026-03-10")).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
  });
  it("last 3 months starts on the first of the month two months back", () => {
    expect(clientRange({ preset: "last_3_months" }, "2026-01-15")).toMatchObject({ from: "2025-11-01", to: "2026-01-15" });
  });
  it("custom ranges are clamped to today", () => {
    expect(clientRange({ preset: "custom", from: "2026-12-01", to: "2027-01-31" }, "2026-12-18")).toMatchObject({ from: "2026-12-01", to: "2026-12-18" });
  });
});

describe("clientTotals", () => {
  it("counts hours, coverage, fill rate and on-time starts; cancelled shifts don't count", () => {
    const facts = [
      f({ date: "2026-12-01", attendance: "present" }),
      f({ date: "2026-12-01", providerId: "p2", scribeId: "s2", attendance: "late" }),
      f({ date: "2026-12-02", status: "open", scribeId: null, openedAt: "x" }),
      f({ date: "2026-12-03", openedAt: "x", attendance: "excused" }),
      f({ date: "2026-12-04", status: "cancelled", scribeId: null }),
    ];
    const t = clientTotals(facts, { from: "2026-12-01", to: "2026-12-14" });
    expect(t.hours).toBe(24);
    expect(t.covered).toBe(3);
    expect(t.requested).toBe(4);
    expect(t.coverage).toBe(0.75);
    expect(t.openedShifts).toBe(2);
    expect(t.fillRate).toBe(0.5);
    expect(t.onTimeRate).toBe(0.5);
    expect(t.onTimeBase).toBe(2);
    expect(t.providers).toBe(2);
    expect(t.scribes).toBe(2);
    expect(t.hoursPerWeek).toBe(12);
    expect(t.clinicDays).toBe(2);
    expect(t.hoursPerClinicDay).toBe(12);
  });
  it("has no rates when there is nothing to measure", () => {
    const t = clientTotals([], { from: "2026-12-01", to: "2026-12-07" });
    expect(t).toMatchObject({ hours: 0, coverage: null, fillRate: null, onTimeRate: null, hoursPerClinicDay: null });
  });
});

describe("buildClientDashboard", () => {
  const names = {
    providers: new Map([
      ["p1", { name: "Dr. Ada", department: "Cardiology" }],
      ["p2", { name: "Dr. Bo", department: null }],
    ]),
    sites: new Map([["site1", "Main"]]),
    divisions: new Map([["d1", "North"]]),
  };
  const d = buildClientDashboard({
    client: { id: "c1", name: "UM" },
    range: { from: "2026-11-30", to: "2026-12-13" },
    previousRange: { from: "2026-11-16", to: "2026-11-29" },
    today: "2026-12-13",
    facts: [f({ date: "2026-11-30" }), f({ date: "2026-12-01" }), f({ date: "2026-12-07", providerId: "p2", divisionId: null }), f({ date: "2026-12-08", status: "open", scribeId: null })],
    previousFacts: [f({ date: "2026-11-20" })],
    names,
  });

  it("ranks providers by scribe hours with their share", () => {
    expect(d.byProvider.map((p) => [p.name, p.hours, p.department, p.division])).toEqual([
      ["Dr. Ada", 16, "Cardiology", "North"],
      ["Dr. Bo", 8, null, null],
    ]);
    expect(d.byProvider[0]!.share).toBeCloseTo(2 / 3);
    expect(d.byProvider[0]!.coverage).toBeCloseTo(2 / 3);
  });
  it("groups divisions and departments, naming the gaps", () => {
    expect(d.byDivision.map((x) => x.name)).toEqual(["North", "No division"]);
    expect(d.byDepartment.map((x) => x.name)).toEqual(["Cardiology", "Not set"]);
  });
  it("gives a point for every day, week and month in the range", () => {
    expect(d.series.day).toHaveLength(14);
    expect(d.series.week.map((w) => w.key)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(d.series.month.map((m) => [m.key, m.hours])).toEqual([["2026-11", 8], ["2026-12", 16]]);
    expect(d.months.map((m) => m.label)).toEqual(["Nov 2026", "Dec 2026"]);
  });
  it("averages weekdays over how often each weekday occurs", () => {
    const mon = d.byWeekday.find((w) => w.label === "Mon")!;
    expect(mon.avgHours).toBe(8);
    expect(d.byWeekday[0]!.label).toBe("Mon");
  });
  it("compares with the previous period", () => {
    expect(d.previous.hours).toBe(8);
  });
  it("weeks start on Monday", () => {
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
  });
});
