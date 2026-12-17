import { describe, expect, it } from "vitest";
import { DEFAULT_REPORT_SPEC, ReportSpec, commitmentState, quarterRange, resolveRange, siteChecklistItems, yearAgo, type ReportSpec as Spec } from "@scribe-ops/shared";
import { buildReport, commitmentFigures, leadTime, reviewTotals, utilisation, workload, type Fact, type Names } from "./compute";

const names: Names = {
  scribes: new Map([["s1", "Sam"], ["s2", "Jo"]]),
  sites: new Map([["north", "North"], ["south", "South"]]),
  providers: new Map([["p1", "Dr. Lee"], ["p2", "Dr. Kim"]]),
  divisions: new Map([["d1", "East"]]),
  clients: new Map([["c1", "Mercy Health"]]),
  clientOfSite: new Map([["north", "c1"]]),
};

const f = (date: string, o: Partial<Fact> = {}): Fact => ({
  date,
  startsAt: `${date}T13:00:00.000Z`,
  endsAt: `${date}T21:00:00.000Z`,
  status: "assigned",
  scribeId: "s1",
  siteId: "north",
  providerId: "p1",
  divisionId: "d1",
  ...o,
});

const spec = (o: Partial<Spec>): Spec => ReportSpec.parse({ ...DEFAULT_REPORT_SPEC, ...o });

describe("report builder", () => {
  const facts = [f("2026-12-01"), f("2026-12-02", { status: "open", scribeId: null }), f("2026-12-03", { siteId: "south", scribeId: "s2" }), f("2026-12-04", { status: "cancelled" })];

  it("groups by site with coverage, hours and a total row", () => {
    const r = buildReport(spec({ groupBy: "site", measures: ["shifts", "covered", "coverage", "hours"] }), "Test", { from: "2026-12-01", to: "2026-12-31" }, facts, names, null);
    expect(r.columns).toEqual(["Site", "Shifts", "Covered", "Coverage %", "Scribe hours"]);
    expect(r.rows).toEqual([
      ["North", 2, 1, 50, 8],
      ["South", 1, 1, 100, 8],
      ["Total", 3, 2, 66.7, 16],
    ]);
  });

  it("groups by client, putting sites without one last", () => {
    const r = buildReport(spec({ groupBy: "client", measures: ["shifts"] }), "T", { from: "2026-12-01", to: "2026-12-31" }, facts, names, null);
    expect(r.rows.map((x) => x[0])).toEqual(["Mercy Health", "No client", "Total"]);
  });

  it("filters to open shifts at one site", () => {
    const r = buildReport(spec({ groupBy: "none", measures: ["shifts"], filters: { divisionIds: [], clientIds: [], siteIds: ["north"], providerIds: [], status: "open" } }), "T", { from: "2026-12-01", to: "2026-12-31" }, facts, names, null);
    expect(r.rows).toEqual([["Total", 1]]);
  });

  it("compares with the same months last year", () => {
    const lastYear = [f("2025-12-05"), f("2025-12-06"), f("2025-11-02")];
    const r = buildReport(spec({ groupBy: "month", measures: ["shifts", "coverage"], compareYearAgo: true }), "T", { from: "2026-11-01", to: "2026-12-31" }, facts, names, {
      range: { from: "2025-11-01", to: "2025-12-31" },
      facts: lastYear,
    });
    expect(r.columns).toEqual(["Month", "Shifts", "Shifts last year", "Shifts change %", "Coverage %", "Coverage % last year", "Coverage % change (points)"]);
    expect(r.rows[0]).toEqual(["2026-11", 0, 1, -100, null, 100, null]);
    expect(r.rows[1]).toEqual(["2026-12", 3, 2, 50, 66.7, 100, -33.3]);
  });

  it("counts call-outs by weekday", () => {
    const r = buildReport(spec({ dataset: "call_outs", groupBy: "weekday", measures: ["call_outs"] }), "T", { from: "2026-12-01", to: "2026-12-31" }, [f("2026-12-07"), f("2026-12-14"), f("2026-12-08")], names, null);
    expect(r.rows).toEqual([["Monday", 2], ["Tuesday", 1], ["Total", 3]]);
  });

  it("refuses measures a dataset doesn't have", () => {
    expect(ReportSpec.safeParse({ ...DEFAULT_REPORT_SPEC, dataset: "call_outs", measures: ["hours"], groupBy: "site" }).success).toBe(false);
  });
});

describe("dates", () => {
  it("resolves rolling ranges", () => {
    expect(resolveRange("last_month", "2026-03-15")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(resolveRange("this_month", "2026-12-17")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(resolveRange("last_quarter", "2026-01-10")).toEqual({ from: "2025-10-01", to: "2025-12-31" });
    expect(quarterRange("2026-Q1")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(yearAgo("2028-02-29")).toBe("2027-02-28");
  });
});

describe("business review totals", () => {
  it("separates coverage from fill rate and finds the median time to fill", () => {
    const t = reviewTotals(
      [
        f("2026-10-01"),
        f("2026-10-02", { openedAt: "2026-09-30T00:00:00Z", filledAt: "2026-09-30T10:00:00Z" }),
        f("2026-10-03", { openedAt: "2026-09-30T00:00:00Z", filledAt: "2026-10-01T06:00:00Z" }),
        f("2026-10-04", { status: "open", scribeId: null, openedAt: "2026-09-30T00:00:00Z" }),
      ],
      2,
    );
    expect(t).toMatchObject({ shifts: 4, covered: 3, coverage: 0.75, openShifts: 3, filledOpenShifts: 2, medianTimeToFillHours: 20, hours: 24, callOuts: 2 });
    expect(t.fillRate).toBeCloseTo(2 / 3);
  });
});

describe("coverage commitments", () => {
  it("is at risk when the month as scheduled is below target", () => {
    expect(commitmentState(90, 10, 8)).toEqual({ state: "at_risk", shortBy: 1 });
    expect(commitmentState(90, 10, 9)).toEqual({ state: "on_track", shortBy: 0 });
    expect(commitmentState(90, 3, 0).state).toBe("on_track");
    expect(commitmentState(90, 0, 0).state).toBe("no_shifts");
  });
  it("reports so far and projected", () => {
    const r = commitmentFigures([f("2026-12-01"), f("2026-12-02", { status: "open", scribeId: null }), f("2026-12-20"), f("2026-12-21")], "2026-12-10T00:00:00Z", 100);
    expect(r).toMatchObject({ shifts: 4, covered: 3, soFar: 0.5, projected: 0.75, state: "at_risk", shortBy: 1 });
  });
});

describe("site checklist", () => {
  it("fills parking and clinic contact from the site's own info", () => {
    const items = siteChecklistItems({ badges: "2026-12-01" }, { parking: true, clinicContact: false });
    expect(items.map((i) => [i.key, i.done, i.auto])).toEqual([
      ["badges", true, false],
      ["parking", true, true],
      ["ehr_access", false, false],
      ["clinic_contact", false, false],
    ]);
  });
});

describe("team metrics", () => {
  it("compares weekly scheduled hours with preferred hours", () => {
    const rows = utilisation(
      [
        { id: "s1", name: "Sam", preferredHours: 32 },
        { id: "s2", name: "Jo", preferredHours: 40 },
        { id: "s3", name: "Al", preferredHours: null },
      ],
      [f("2026-12-01"), f("2026-12-02"), f("2026-12-03"), f("2026-12-04"), f("2026-12-05", { scribeId: "s2" })],
      { from: "2026-12-01", to: "2026-12-07" },
    );
    expect(rows.map((r) => [r.scribe.name, r.scheduledHoursPerWeek, r.band])).toEqual([
      ["Jo", 8, "room"],
      ["Sam", 32, "ok"],
      ["Al", 0, "unknown"],
    ]);
  });

  it("counts approvals, tasks and scheduling per manager", () => {
    const rows = workload(
      [
        { id: "u1", name: "Chief", role: "chief_scribe", divisionIds: ["d1"] },
        { id: "u2", name: "Senior", role: "senior_chief", divisionIds: "all" },
      ],
      [
        { actorUserId: "u1", action: "shift_request.approve" },
        { actorUserId: "u1", action: "coverage.swap_deny" },
        { actorUserId: "u1", action: "task.update" },
        { actorUserId: "u1", action: "shift.update" },
        { actorUserId: "u2", action: "site.update" },
      ],
      [{ divisionId: "d1" }, { divisionId: null }],
      names.divisions,
    );
    expect(rows[0]).toMatchObject({ user: { name: "Chief" }, approvals: 2, tasks: 1, scheduling: 1, total: 4, openGaps: 1, divisions: ["East"] });
    expect(rows[1]).toMatchObject({ total: 0, openGaps: 2, divisions: ["All divisions"] });
  });

  it("measures how far ahead shifts became visible", () => {
    const rows = leadTime(
      [
        { ...f("2026-12-20"), visibleAt: "2026-11-20T13:00:00.000Z" },
        { ...f("2026-12-21"), visibleAt: "2026-12-14T13:00:00.000Z" },
        { ...f("2026-12-22", { divisionId: null }), visibleAt: "2026-12-21T13:00:00.000Z" },
      ],
      [{ divisionId: "d1" }],
      names.divisions,
    );
    expect(rows[0]).toMatchObject({ division: { name: "No division" }, medianDays: 1, shortNotice: 1 });
    expect(rows[1]).toMatchObject({ division: { name: "East" }, shifts: 2, medianDays: 18.5, shortNotice: 1, shortShare: 0.5, callOuts: 1, callOutRate: 50 });
  });
});
