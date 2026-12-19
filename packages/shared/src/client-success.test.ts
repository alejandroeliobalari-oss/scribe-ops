import { describe, expect, it } from "vitest";
import { HEALTH_WEIGHTS, byAttention, clientHealth, concernDays, concernOverdue, dateReminderDue, healthStatus, pipelineSlow, type HealthInputs } from "./client-success";

const fine: HealthInputs = {
  coverage: 0.97,
  targetPct: 95,
  shifts30: 100,
  callOuts30: 2,
  shortNoticeCancellations30: 1,
  medianTimeToFillHours: 10,
  openConcerns: 0,
  overdueConcerns: 0,
  staffingRisks: 0,
  satisfaction: null,
};

describe("client health score", () => {
  it("is 100 and green with no reasons when everything is fine", () => {
    expect(clientHealth(fine)).toEqual({ score: 100, status: "green", reasons: [] });
  });

  it("takes points off for each problem and lists the biggest first", () => {
    const h = clientHealth({ ...fine, coverage: 0.85, openConcerns: 2, overdueConcerns: 1, callOuts30: 10 });
    // Coverage 10 points under target = half of 25; concerns 2*5 + 1*10 = 20, capped at 15; call-outs 10/100 = whole 15.
    expect(h.reasons.map((r) => [r.factor, r.points])).toEqual([
      ["callOuts", 15],
      ["concerns", 15],
      ["coverage", 12.5],
    ]);
    expect(h.score).toBe(58);
    expect(h.status).toBe("red");
    expect(h.reasons[1]!.text).toBe("2 open concerns, 1 overdue.");
  });

  it("caps each factor at its weight", () => {
    const h = clientHealth({ ...fine, coverage: 0, staffingRisks: 30 });
    expect(h.reasons.find((r) => r.factor === "coverage")!.points).toBe(HEALTH_WEIGHTS.coverage);
    expect(h.reasons.find((r) => r.factor === "staffing")!.points).toBe(HEALTH_WEIGHTS.staffing);
  });

  it("counts client satisfaction once clients answer (CLI6)", () => {
    expect(clientHealth({ ...fine, satisfaction: null }).score).toBe(100);
    expect(clientHealth({ ...fine, satisfaction: 4.5 }).score).toBe(100);
    const h = clientHealth({ ...fine, satisfaction: 2.5 });
    expect(h.score).toBe(100 - HEALTH_WEIGHTS.satisfaction);
    expect(h.reasons[0]!.text).toBe("Client satisfaction averages 2.5 out of 5.");
  });

  it("weights add up to 100", () => {
    expect(Object.values(HEALTH_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("has nothing to say about shifts that don't exist yet", () => {
    expect(clientHealth({ ...fine, coverage: null, shifts30: 0, medianTimeToFillHours: null }).score).toBe(100);
  });

  it("bands the score", () => {
    expect([healthStatus(80), healthStatus(79), healthStatus(60), healthStatus(59)]).toEqual(["green", "amber", "amber", "red"]);
  });

  it("sorts clients most worrying first", () => {
    const rows = [
      { name: "B", health: clientHealth(fine) },
      { name: "A", health: clientHealth({ ...fine, openConcerns: 3 }) },
      { name: "C", health: clientHealth(fine) },
    ];
    expect(byAttention(rows).map((r) => r.name)).toEqual(["A", "B", "C"]);
  });
});

describe("concerns, pipeline and dates", () => {
  it("counts a concern overdue only while it isn't resolved", () => {
    expect(concernOverdue({ status: "open", dueOn: "2026-12-10" }, "2026-12-19")).toBe(true);
    expect(concernOverdue({ status: "resolved", dueOn: "2026-12-10" }, "2026-12-19")).toBe(false);
    expect(concernOverdue({ status: "open", dueOn: null }, "2026-12-19")).toBe(false);
    expect(concernDays({ raisedOn: "2026-12-01", resolvedOn: "2026-12-05" }, "2026-12-19")).toBe(4);
    expect(concernDays({ raisedOn: "2026-12-01", resolvedOn: null }, "2026-12-19")).toBe(18);
  });

  it("flags a slow pipeline stage", () => {
    expect(pipelineSlow("requested", 8)).toBe(true);
    expect(pipelineSlow("hiring", 21)).toBe(false);
    expect(pipelineSlow("live", 400)).toBe(false);
  });

  it("reminds 60 and 14 days ahead", () => {
    expect(dateReminderDue("2027-02-17", "2026-12-19")).toBe(60);
    expect(dateReminderDue("2027-02-18", "2026-12-19")).toBe(null);
    expect(dateReminderDue("2027-01-02", "2026-12-19")).toBe(14);
    expect(dateReminderDue("2026-12-18", "2026-12-19")).toBe(null);
    expect(dateReminderDue(null, "2026-12-19")).toBe(null);
  });
});
