import { describe, expect, it } from "vitest";
import { dayHeading, formatMetric, groupComingUp, metricChange, myTaskState, openLevel, snapshotValues, sortMyTasks, type ComingUpItem, type MyTaskRow } from "./today-dashboard";

const now = new Date("2026-12-18T17:00:00Z"); // 12:00 PM Eastern
const today = "2026-12-18";

describe("my tasks", () => {
  it("places each task against its deadline", () => {
    expect(myTaskState(null, null, now, today, "America/New_York")).toBe("none");
    expect(myTaskState("2026-12-17", null, now, today, "America/New_York")).toBe("overdue");
    expect(myTaskState(today, "09:00", now, today, "America/New_York")).toBe("overdue");
    expect(myTaskState(today, "15:00", now, today, "America/New_York")).toBe("today");
    expect(myTaskState(today, null, now, today, "America/New_York")).toBe("today");
    expect(myTaskState("2026-12-20", null, now, today, "America/New_York")).toBe("later");
  });

  it("lists overdue first, then due today, later, and no date, oldest first within each", () => {
    const row = (id: string, state: MyTaskRow["state"], dueDate: string | null, createdAt: string): MyTaskRow => ({ id, title: id, dueDate, dueTime: null, createdAt, assignedByName: null, state });
    const sorted = sortMyTasks([
      row("none-new", "none", null, "2026-12-18T10:00:00Z"),
      row("later", "later", "2026-12-21", "2026-12-01T00:00:00Z"),
      row("none-old", "none", null, "2026-12-10T10:00:00Z"),
      row("today", "today", today, "2026-12-18T09:00:00Z"),
      row("overdue", "overdue", "2026-12-16", "2026-12-15T00:00:00Z"),
    ]);
    expect(sorted.map((r) => r.id)).toEqual(["overdue", "today", "later", "none-old", "none-new"]);
  });
});

describe("coming up", () => {
  it("groups by day in date order, payroll first within a day", () => {
    const item = (key: string, date: string, kind: ComingUpItem["kind"]): ComingUpItem => ({ key, date, kind, title: key, detail: null, link: null });
    const groups = groupComingUp([item("b", "2026-12-20", "task"), item("a", "2026-12-19", "requirement"), item("c", "2026-12-20", "pay_cutoff")]);
    expect(groups.map((g) => g.date)).toEqual(["2026-12-19", "2026-12-20"]);
    expect(groups[1]!.items.map((i) => i.kind)).toEqual(["pay_cutoff", "task"]);
  });

  it("names the day", () => {
    expect(dayHeading(today, today)).toBe("Today");
    expect(dayHeading("2026-12-19", today)).toBe("Tomorrow");
    expect(dayHeading("2026-12-21", today)).toBe("Monday");
    expect(dayHeading("2026-12-30", today)).toBe("Dec 30");
  });
});

describe("metrics snapshot", () => {
  it("computes fill rate, call-outs per 100 and unfilled shifts", () => {
    expect(snapshotValues({ total: 200, assigned: 180, callOuts: 9, overtimeHours: 12.34 })).toEqual({ fill_rate: 0.9, call_out_rate: 5, overtime: 12.3, unfilled: 20 });
    expect(snapshotValues({ total: 0, assigned: 0, callOuts: 0, overtimeHours: 0 })).toEqual({ fill_rate: null, call_out_rate: null, overtime: 0, unfilled: 0 });
  });

  it("formats values and says whether the change is good", () => {
    expect(formatMetric(0.934, "pct")).toBe("93%");
    expect(formatMetric(3.25, "per100")).toBe("3.3");
    expect(formatMetric(12, "hours")).toBe("12 h");
    expect(formatMetric(null, "count")).toBe("–");
    expect(metricChange({ value: 0.95, previous: 0.92, unit: "pct", better: "up" })).toEqual({ label: "+3 pts", good: true });
    expect(metricChange({ value: 14, previous: 10, unit: "hours", better: "down" })).toEqual({ label: "+4 h", good: false });
    expect(metricChange({ value: 2, previous: 5, unit: "count", better: "down" })).toEqual({ label: "−3", good: true });
    expect(metricChange({ value: 5, previous: 5, unit: "count", better: "down" })).toBeNull();
    expect(metricChange({ value: 5, previous: null, unit: "count", better: "down" })).toBeNull();
  });
});

describe("open shifts bar", () => {
  it("marks days with some open, and a third or more open", () => {
    expect(openLevel({ date: today, open: 0, total: 5 })).toBe(0);
    expect(openLevel({ date: today, open: 1, total: 6 })).toBe(1);
    expect(openLevel({ date: today, open: 2, total: 6 })).toBe(2);
  });
});
