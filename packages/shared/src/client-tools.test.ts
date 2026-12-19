import { describe, expect, it } from "vitest";
import { clientRange } from "./client-portal";
import {
  askStatusFromStage,
  buildUpcoming,
  monthlyEmailText,
  monthlyHighlights,
  previousMonth,
  satisfactionAverage,
  satisfactionDue,
  upcomingCell,
  upcomingDays,
  type MonthlyEmailFacts,
} from "./client-tools";

describe("upcoming coverage (CLI1)", () => {
  it("covers today and the next 13 days", () => {
    const days = upcomingDays("2026-12-30");
    expect(days).toHaveLength(14);
    expect([days[0], days[2], days[13]]).toEqual(["2026-12-30", "2027-01-01", "2027-01-12"]);
  });

  it("shows the status that needs the most attention for a day", () => {
    expect(upcomingCell([{ status: "assigned", hasScribe: true }])).toEqual({ status: "covered", shifts: 1 });
    expect(upcomingCell([{ status: "assigned", hasScribe: true }, { status: "open", hasScribe: false }])).toEqual({ status: "filling", shifts: 2 });
    expect(upcomingCell([{ status: "cancelled", hasScribe: false }, { status: "assigned", hasScribe: true }])).toEqual({ status: "covered", shifts: 1 });
    expect(upcomingCell([{ status: "cancelled", hasScribe: false }, { status: "cancelled", hasScribe: false }])).toEqual({ status: "closed", shifts: 2 });
  });

  it("puts providers with days being filled first and counts days", () => {
    const u = buildUpcoming({
      client: { id: "c", name: "UM" },
      days: upcomingDays("2026-12-01", 3),
      facts: [
        { date: "2026-12-01", providerId: "a", status: "assigned", hasScribe: true },
        { date: "2026-12-02", providerId: "b", status: "open", hasScribe: false },
        { date: "2026-12-09", providerId: "a", status: "open", hasScribe: false },
      ],
      providers: new Map([
        ["a", { name: "Dr. Adams", department: null }],
        ["b", { name: "Dr. Brown", department: "ED" }],
      ]),
    });
    expect(u.providers.map((p) => p.name)).toEqual(["Dr. Brown", "Dr. Adams"]);
    expect(u.totals).toEqual({ covered: 1, filling: 1, closed: 0 });
    expect(u.providers[1]!.cells["2026-12-09"]).toBeUndefined();
  });
});

describe("any month as a report (CLI5)", () => {
  it("covers the whole month and compares with the month before", () => {
    expect(clientRange({ preset: "month", month: "2026-02" }, "2026-12-19")).toEqual({ from: "2026-02-01", to: "2026-02-28", previous: { from: "2026-01-01", to: "2026-01-31" } });
  });
  it("stops the current month at today and ignores future months", () => {
    expect(clientRange({ preset: "month", month: "2026-12" }, "2026-12-19")).toMatchObject({ from: "2026-12-01", to: "2026-12-19", previous: { from: "2026-11-01", to: "2026-11-30" } });
    expect(clientRange({ preset: "month", month: "2027-03" }, "2026-12-19").from).toBe("2026-12-01");
  });
});

describe("satisfaction (CLI6)", () => {
  it("asks a week after the welcome, once a quarter", () => {
    expect(satisfactionDue({ welcomedOn: null, answeredQuarters: [], today: "2026-12-19" })).toBeNull();
    expect(satisfactionDue({ welcomedOn: "2026-12-15", answeredQuarters: [], today: "2026-12-19" })).toBeNull();
    expect(satisfactionDue({ welcomedOn: "2026-12-01", answeredQuarters: [], today: "2026-12-19" })).toBe("2026-Q4");
    expect(satisfactionDue({ welcomedOn: "2026-12-01", answeredQuarters: ["2026-Q4"], today: "2026-12-19" })).toBeNull();
    expect(satisfactionDue({ welcomedOn: "2026-12-01", answeredQuarters: ["2026-Q4"], today: "2027-01-02" })).toBe("2027-Q1");
  });
  it("averages answers and ignores skips", () => {
    expect(satisfactionAverage([5, 4, null])).toBe(4.5);
    expect(satisfactionAverage([null])).toBeNull();
  });
});

describe("monthly client email (CLI2)", () => {
  const f: MonthlyEmailFacts = {
    client: "University of Miami",
    month: "2026-11",
    monthLabel: "November 2026",
    hours: 320,
    previousHours: 300,
    covered: 40,
    requested: 42,
    coverage: 40 / 42,
    fillRate: 0.8,
    onTimeRate: null,
    providers: 6,
    topProviders: [{ name: "Dr. Lin", hours: 96 }],
    concernsResolved: 1,
    concernsOpen: 0,
    newProvidersLive: 0,
  };

  it("words computed numbers plainly", () => {
    expect(monthlyHighlights(f)).toEqual([
      "Your providers had 320 hours of scribe support in November 2026, up 7% on the month before.",
      "40 of 42 shifts had a scribe (95% coverage) across 6 providers.",
      "When a scribe couldn't make it, we found someone else 80% of the time.",
      "We resolved 1 concern you raised.",
    ]);
    expect(monthlyHighlights({ ...f, requested: 0 })).toEqual(["No scribe shifts were scheduled for your providers in November 2026."]);
  });

  it("builds the subject and body with a link to the dashboard", () => {
    const e = monthlyEmailText(f, "Highlights.", "https://roster.test");
    expect(e.subject).toBe("University of Miami: your scribe summary for November 2026");
    expect(e.body).toContain("- Shifts covered: 40 of 42 (95%)");
    expect(e.body).toContain("- On-time starts: not measured");
    expect(e.body).toContain("- Dr. Lin: 96 hours");
    expect(e.body).toContain("https://roster.test");
  });

  it("is about last month", () => {
    expect(previousMonth("2026-12-02")).toBe("2026-11");
    expect(previousMonth("2027-01-02")).toBe("2026-12");
  });
});

describe("ask for coverage (CLI3)", () => {
  it("follows the new provider's pipeline stage", () => {
    expect(["requested", "hiring", "training", "live", "cancelled"].map(askStatusFromStage)).toEqual(["received", "in_progress", "in_progress", "done", "declined"]);
  });
});
