import { describe, expect, it } from "vitest";
import {
  BulkScribeEdit,
  ChartAuditInput,
  QAA_ITEMS,
  QaaCounts,
  monthlyReview,
  monthlyReviewTable,
  weeklyReview,
  weeklyReviewTable,
  qaaByCategory,
  qaaTotal,
  cleanupDue,
  coachingDue,
  hiringNeed,
  matrixState,
  mondayOfIso,
  patternWeeklyHours,
  qualitySummary,
  retentionCohorts,
  suggestSoloFrom,
  trainerFit,
  validScore,
  type HiringPattern,
} from "./talent";

const pattern = (over: Partial<HiringPattern> = {}): HiringPattern => ({
  divisionId: "div_n",
  weekdays: [1, 2, 3, 4],
  repeat: "weekly",
  everyWeeks: 1,
  monthWeeks: [],
  startTime: "08:00",
  endTime: "16:00",
  scribeId: "scr_1",
  validFrom: "2026-01-01",
  validUntil: null,
  ...over,
});

describe("patternWeeklyHours", () => {
  it("counts weekdays, every N weeks, monthly and overnight", () => {
    expect(patternWeeklyHours(pattern())).toBe(32);
    expect(patternWeeklyHours(pattern({ everyWeeks: 2 }))).toBe(16);
    expect(patternWeeklyHours(pattern({ repeat: "monthly", weekdays: [1], monthWeeks: [1, 3] }))).toBeCloseTo((8 * 2 * 12) / 52);
    expect(patternWeeklyHours(pattern({ weekdays: [5], startTime: "22:00", endTime: "06:00" }))).toBe(8);
  });
});

describe("hiringNeed", () => {
  const base = {
    today: "2027-01-06",
    weeks: 8,
    divisions: [{ id: "div_n", name: "North" }],
    settings: { trainingWeeks: 3, recruitingWeeks: 4, hoursPerScribe: 32 },
  };
  it("turns a departing regular scribe into a hire with dates working back from the gap", () => {
    const [north] = hiringNeed({ ...base, patterns: [pattern()], scribes: [{ id: "scr_1", divisionIds: ["div_n"], lastDayAvailable: "2027-02-05", soloFrom: null, onboarding: false }] });
    expect(north!.weeks[0]!.hiresNeeded).toBe(0);
    expect(north!.hires).toBe(1);
    expect(north!.departures).toBe(1);
    expect(north!.plan[0]).toEqual({ n: 1, soloBy: "2027-02-08", startBy: "2027-01-18", offerBy: "2026-12-21", late: true });
  });
  it("counts trainees going solo against the gap", () => {
    const [north] = hiringNeed({
      ...base,
      patterns: [pattern({ scribeId: null })],
      scribes: [{ id: "scr_t", divisionIds: ["div_n"], lastDayAvailable: null, soloFrom: "2027-01-20", onboarding: true }],
    });
    expect(north!.weeks[0]!.hiresNeeded).toBe(1);
    expect(north!.weeks[2]!.traineesReady).toBe(1);
    expect(north!.weeks[2]!.hiresNeeded).toBe(0);
    expect(north!.hires).toBe(1);
  });
  it("adds a No division row for unowned schedules and open hours", () => {
    const rows = hiringNeed({ ...base, patterns: [pattern({ divisionId: null, scribeId: null })], scribes: [], openHours: [{ divisionId: "div_n", weekStart: "2027-01-04", hours: 40 }] });
    expect(rows.map((r) => r.name)).toEqual(["North", "No division"]);
    expect(rows[0]!.weeks[0]!.hiresNeeded).toBe(2);
    expect(rows[1]!.hires).toBe(1);
  });
  it("ignores schedules that ended", () => {
    const [north] = hiringNeed({ ...base, patterns: [pattern({ scribeId: null, validUntil: "2026-12-31" })], scribes: [] });
    expect(north!.hires).toBe(0);
  });
});

describe("chart quality", () => {
  it("validates scores per scale", () => {
    expect(validScore(92.5, "percent")).toBe(true);
    expect(validScore(4, "points")).toBe(true);
    expect(validScore(4.5, "points")).toBe(false);
    expect(validScore(0, "points")).toBe(false);
    expect(validScore(6, "points")).toBe(false);
  });
  it("summarises average, latest, trend and target", () => {
    const s = qualitySummary(
      [
        { auditedOn: "2026-12-10", score: 80 },
        { auditedOn: "2026-11-10", score: 82 },
        { auditedOn: "2026-10-10", score: 84 },
        { auditedOn: "2026-06-10", score: 95 },
        { auditedOn: "2026-05-10", score: 96 },
      ],
      90,
      "2026-12-17",
    );
    expect(s).toMatchObject({ count: 5, latest: 80, latestOn: "2026-12-10", trend: "down", belowTarget: true });
    expect(s.average).toBe(82);
    expect(qualitySummary([], 90, "2026-12-17").average).toBeNull();
  });
  it("refuses patient information in audit notes", () => {
    expect(ChartAuditInput.safeParse({ scribeId: "scr_1", auditedOn: "2026-12-10", score: 90, charts: 5, note: "MRN 12345678 missing ROS" }).success).toBe(false);
    expect(ChartAuditInput.safeParse({ scribeId: "scr_1", auditedOn: "2026-12-10", score: 90, charts: 5, note: "Missed ROS twice; good HPI" }).success).toBe(true);
  });
});

describe("trainer sign-off", () => {
  const full = (workDate: string) => ({ workDate, items: [{ checked: true }, { checked: true }], signedAt: "x" });
  it("suggests the day after the last fully signed shift once enough are done", () => {
    expect(suggestSoloFrom([full("2027-01-04"), full("2027-01-05")], 3, null, "2027-01-06")).toBeNull();
    expect(suggestSoloFrom([full("2027-01-04"), full("2027-01-05"), { ...full("2027-01-06"), items: [{ checked: true }, { checked: false }] }], 2, null, "2027-01-06")).toBe("2027-01-06");
    expect(suggestSoloFrom([full("2027-01-04"), full("2027-01-07"), full("2027-01-08")], 3, "2027-02-01", "2027-01-08")).toBe("2027-01-09");
  });
  it("doesn't suggest when solo already started or matches", () => {
    expect(suggestSoloFrom([full("2027-01-04")], 1, "2027-01-02", "2027-01-08")).toBeNull();
    expect(suggestSoloFrom([full("2027-01-04")], 1, "2027-01-05", "2027-01-04")).toBeNull();
  });
});

describe("trainerFit", () => {
  it("warns when full or on a day they don't train", () => {
    expect(trainerFit({ maxTrainees: 1, days: [], traineeIds: ["a"] }, "a", [1])).toEqual({ ok: true });
    expect(trainerFit({ maxTrainees: 1, days: [], traineeIds: ["a"] }, "b", [1])).toEqual({ ok: false, reason: "already training 1 of 1" });
    expect(trainerFit({ maxTrainees: 2, days: [1, 2], traineeIds: [] }, "b", [2, 5])).toEqual({ ok: false, reason: "doesn't train on Fri" });
  });
});

describe("matrixState", () => {
  it("picks the strongest fact", () => {
    expect(matrixState({ avoid: true, recent: 3, upcoming: 0 })).toBe("avoid");
    expect(matrixState({ trained: true, recent: 2, upcoming: 0 })).toBe("worked");
    expect(matrixState({ trained: true, recent: 0, upcoming: 0 })).toBe("trained");
    expect(matrixState({ preferred: true, recent: 0, upcoming: 0 })).toBe("preferred");
    expect(matrixState({ recent: 0, upcoming: 1 })).toBe("never");
  });
});

describe("coachingDue", () => {
  it("buckets follow-ups", () => {
    expect(coachingDue("2027-01-01", "open", "2027-01-05")).toBe("overdue");
    expect(coachingDue("2027-01-05", "open", "2027-01-05")).toBe("today");
    expect(coachingDue("2027-01-10", "open", "2027-01-05")).toBe("soon");
    expect(coachingDue("2027-02-10", "open", "2027-01-05")).toBe("later");
    expect(coachingDue("2027-01-01", "met", "2027-01-05")).toBeNull();
  });
});

describe("retentionCohorts", () => {
  it("counts who stayed past 90 and 180 days, only once the milestone has passed", () => {
    const h = (startDate: string, leftOn: string | null, inactive = false, trainerName: string | null = "Ana") => ({ scribeId: startDate, startDate, leftOn, inactive, trainerName, siteName: "Mercy" });
    const r = retentionCohorts([h("2026-03-02", null), h("2026-03-20", "2026-05-01"), h("2026-03-25", null, true, null), h("2026-11-02", null)], "2026-12-17");
    const march = r.byMonth.find((m) => m.key === "2026-03")!;
    expect(march).toMatchObject({ hires: 3, eligible90: 3, kept90: 1, rate90: 33, eligible180: 3, kept180: 1 });
    const nov = r.byMonth.find((m) => m.key === "2026-11")!;
    expect(nov).toMatchObject({ hires: 1, eligible90: 0, rate90: null });
    expect(r.byTrainer.map((t) => t.label)).toEqual(["Ana", "Not recorded"]);
    expect(r.bySite[0]).toMatchObject({ label: "Mercy", hires: 4 });
  });
});

describe("bulk edit and cleanup", () => {
  it("needs at least one change", () => {
    expect(BulkScribeEdit.safeParse({ scribeIds: ["a"] }).success).toBe(false);
    expect(BulkScribeEdit.safeParse({ scribeIds: ["a"], addSkill: "ED" }).success).toBe(true);
  });
  it("cleans up only after the set months, and only when something is left", () => {
    const s = { lastDayAvailable: "2026-06-01", phone: "555", personalEmail: null, active: false };
    expect(cleanupDue(s, 6, "2026-11-30")).toBe(false);
    expect(cleanupDue(s, 6, "2026-12-01")).toBe(true);
    expect(cleanupDue({ ...s, phone: null }, 6, "2027-01-01")).toBe(false);
    expect(cleanupDue({ ...s, lastDayAvailable: null }, 6, "2027-01-01")).toBe(false);
  });
  it("mondayOfIso", () => {
    expect(mondayOfIso("2027-01-10")).toBe("2027-01-04");
    expect(mondayOfIso("2027-01-04")).toBe("2027-01-04");
  });
});

describe("QAA Evals and the Monthly Review", () => {
  it("lists the 22 sheet items in three categories and totals counts", () => {
    expect(QAA_ITEMS).toHaveLength(22);
    expect(QAA_ITEMS.filter((i) => i.category === "tjc").map((i) => i.n)).toEqual([11, 12, 13, 14, 15, 16, 17, 18]);
    expect(qaaTotal({ hipaa_breach: 1, spelling_grammar: 3 })).toBe(4);
    expect(qaaByCategory({ hipaa_breach: 1, spelling_grammar: 3, incomplete_exam: 2 })).toEqual({ completeness: 2, tjc: 1, professionalism: 3 });
    expect(QaaCounts.safeParse({ made_up: 1 }).success).toBe(false);
    expect(ChartAuditInput.parse({ scribeId: "s", auditedOn: "2026-12-01", charts: 10 }).counts).toEqual({});
  });

  it("counts staffing and QAA numbers per Division", () => {
    const r = monthlyReview({
      month: "2026-11",
      today: "2026-12-17",
      divisions: [
        { id: "d1", name: "Division 1" },
        { id: "d2", name: "Division 2" },
      ],
      shifts: [
        { divisionId: "d1", status: "assigned" },
        { divisionId: "d1", status: "assigned" },
        { divisionId: "d1", status: "assigned" },
        { divisionId: "d1", status: "open" },
        { divisionId: "d1", status: "cancelled" },
        { divisionId: "d2", status: "open" },
      ],
      scribes: [
        { id: "a", divisionIds: ["d1"], active: true, startDate: "2025-01-01", soloFrom: null, lastDayAvailable: null },
        { id: "b", divisionIds: ["d1"], active: true, startDate: "2026-11-10", soloFrom: "2026-12-05", lastDayAvailable: null },
        { id: "c", divisionIds: ["d1", "d2"], active: false, startDate: "2024-01-01", soloFrom: null, lastDayAvailable: "2026-12-20" },
        { id: "d", divisionIds: ["d2"], active: false, startDate: "2024-01-01", soloFrom: null, lastDayAvailable: "2026-10-01" },
        { id: "e", divisionIds: ["d2"], active: true, startDate: "2026-12-10", soloFrom: null, lastDayAvailable: null },
      ],
      evals: [
        { scribeId: "a", auditedOn: "2026-11-05", charts: 10, counts: {} },
        { scribeId: "a", auditedOn: "2026-11-20", charts: 5, counts: { hipaa_breach: 1 } },
        { scribeId: "c", auditedOn: "2026-11-15", charts: 8, counts: { spelling_grammar: 2 } },
        { scribeId: "c", auditedOn: "2026-12-01", charts: 99, counts: { spelling_grammar: 9 } },
      ],
    });
    expect(r.asOf).toBe("2026-11-30");
    const [d1, d2, total] = r.columns;
    expect(d1!.values).toEqual({ shifts: 4, openShifts: 1, coveragePct: 75, trained: 2, inTraining: 1, leaving: 1, chartsReviewed: 23, scribesEvaluated: 2, scribesWithDeficiencies: 2 });
    expect(d1!.infractions).toEqual({ completeness: 0, tjc: 1, professionalism: 2 });
    expect(d2!.values).toMatchObject({ shifts: 1, openShifts: 1, coveragePct: 0, trained: 1, inTraining: 0, leaving: 1, chartsReviewed: 8 });
    expect(total!.id).toBe("total");
    expect(total!.values).toMatchObject({ shifts: 5, openShifts: 2, trained: 2, inTraining: 1, leaving: 1, chartsReviewed: 23, scribesEvaluated: 2 });
    expect(monthlyReviewTable(r).rows[2]).toEqual(["% scribe coverage", "75", "0", "60"]);
  });

  it("counts from today in the current month", () => {
    const r = monthlyReview({ month: "2026-12", today: "2026-12-17", divisions: [{ id: "d1", name: "D1" }], shifts: [], scribes: [], evals: [] });
    expect(r.asOf).toBe("2026-12-17");
    expect(r.columns.map((c) => c.id)).toEqual(["d1"]);
    expect(r.columns[0]!.values.coveragePct).toBeNull();
  });
});

describe("Weekly Review", () => {
  it("counts expected, worked and open Shifts per Division", () => {
    const s = (providerId: string, date: string, status: "assigned" | "open" | "cancelled", noShow = false) => ({ providerId, divisionId: providerId === "p3" ? "d2" : "d1", date, status, noShow });
    const r = weeklyReview({
      weekStart: "2026-12-16",
      today: "2026-12-17",
      divisions: [
        { id: "d1", name: "Division 1" },
        { id: "d2", name: "Division 2" },
      ],
      providers: [
        { id: "p1", name: "Dr. A" },
        { id: "p2", name: "Dr. B" },
        { id: "p3", name: "Dr. C" },
      ],
      shifts: [
        s("p1", "2026-12-14", "assigned"),
        s("p1", "2026-12-15", "assigned", true),
        s("p1", "2026-12-16", "open"),
        s("p2", "2026-12-17", "open"),
        s("p2", "2026-12-18", "open"),
        s("p2", "2026-12-19", "cancelled"),
        s("p3", "2026-12-15", "assigned"),
        s("p1", "2026-12-22", "open"),
        s("p1", "2026-12-28", "open"),
      ],
      providersWithScribe: ["p1"],
      scribes: [{ id: "a", divisionIds: ["d1"], active: true, startDate: null, soloFrom: "2026-12-20", lastDayAvailable: null }],
      needToHire: { d1: 2 },
    });
    expect(r.weekStart).toBe("2026-12-14");
    const [d1, d2, total] = r.columns;
    expect(d1!.values).toEqual({ expectedAll: 5, expectedAssigned: 3, worked: 1, staffingPct: 20, openNextWeek: 1, trained: 0, inTraining: 1, needToHire: 2 });
    expect(d1!.openProviders.map((l) => [l.name, l.dates.length])).toEqual([["Dr. B", 2], ["Dr. A", 1]]);
    expect(d1!.openNext.map((l) => l.name)).toEqual(["Dr. A"]);
    expect(d2!.values.staffingPct).toBe(100);
    expect(total!.values).toMatchObject({ expectedAll: 6, worked: 2, needToHire: 2 });
    expect(weeklyReviewTable(r).rows[8]![1]).toBe("Dr. B (2); Dr. A (1)");
  });
});
