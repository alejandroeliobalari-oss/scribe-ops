import { describe, expect, it } from "vitest";
import { clock12, deadlineChip, deadlineReminder, durationLabel, taskAge, taskDeadline } from "./task-age";

const now = new Date("2026-12-18T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

const NY = "America/New_York";

describe("task age", () => {
  it("reads as a short running time", () => {
    expect(durationLabel(12 * 60_000)).toBe("12 min");
    expect(durationLabel(5.5 * 3_600_000)).toBe("5 h");
    expect(durationLabel(27 * 3_600_000)).toBe("1 day 3 h");
    expect(durationLabel(48 * 3_600_000)).toBe("2 days");
    expect(durationLabel(100 * 3_600_000)).toBe("4 days");
    expect(durationLabel(-5)).toBe("0 min");
  });
  it("warns at 24 and 48 hours", () => {
    expect(taskAge(ago(23.9), now).level).toBe(0);
    expect(taskAge(ago(24), now)).toMatchObject({ level: 1, label: "Open 1 day" });
    expect(taskAge(ago(47), now).level).toBe(1);
    expect(taskAge(ago(48), now)).toMatchObject({ level: 2, label: "Open 2 days" });
  });
  it("holds the warning while the task is due later", () => {
    expect(taskAge(ago(50), now, "2026-12-20", "2026-12-18").level).toBe(0);
    expect(taskAge(ago(50), now, "2026-12-18", "2026-12-18").level).toBe(2);
  });
});

describe("task deadlines", () => {
  // 2026-12-18 12:00 UTC = 7:00 AM Eastern.
  const today = "2026-12-18";
  it("ends a date-only deadline at the end of the day, Eastern", () => {
    expect(new Date(taskDeadline("2026-12-18", null, "America/New_York")).toISOString()).toBe("2026-12-19T04:59:59.999Z");
    expect(new Date(taskDeadline("2026-12-18", "15:00", "America/New_York")).toISOString()).toBe("2026-12-18T20:00:00.000Z");
  });
  it("labels the chip", () => {
    expect(clock12("15:00")).toBe("3:00\u00a0PM");
    expect(clock12("00:30")).toBe("12:30\u00a0AM");
    expect(deadlineChip("2026-12-18", null, now, today, NY)).toEqual({ label: "Due today", level: 1 });
    expect(deadlineChip("2026-12-18", "09:00", now, today, NY)).toEqual({ label: "Due 9:00\u00a0AM · in 2 h", level: 1 });
    expect(deadlineChip("2026-12-18", "06:00", now, today, NY)).toEqual({ label: "Overdue 1 h", level: 2 });
    expect(deadlineChip("2026-12-16", null, now, today, NY)).toEqual({ label: "Overdue 2 days", level: 2 });
    expect(deadlineChip("2026-12-17", null, now, today, NY)).toEqual({ label: "Overdue 1 day", level: 2 });
    expect(deadlineChip("2026-12-19", "06:00", now, today, NY)).toEqual({ label: "Due tomorrow 6:00\u00a0AM", level: 1 });
    expect(deadlineChip("2026-12-19", null, now, today, NY).level).toBe(0);
    expect(deadlineChip("2026-12-22", null, now, today, NY).label).toBe("Due Tuesday");
  });
  it("picks the reminder", () => {
    expect(deadlineReminder("2026-12-18", "09:00", now, today, 7, NY)).toBe(1);
    expect(deadlineReminder("2026-12-18", "10:00", now, today, 7, NY)).toBe(0);
    expect(deadlineReminder("2026-12-18", "06:00", now, today, 7, NY)).toBe(2);
    expect(deadlineReminder("2026-12-16", null, now, today, 7, NY)).toBe(0);
    expect(deadlineReminder("2026-12-17", null, now, today, 7, NY)).toBe(2);
    expect(deadlineReminder("2026-12-18", null, now, today, 7, NY)).toBe(0);
    expect(deadlineReminder("2026-12-18", null, now, today, 8, NY)).toBe(1);
  });
});
