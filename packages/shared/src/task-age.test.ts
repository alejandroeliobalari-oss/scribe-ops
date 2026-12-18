import { describe, expect, it } from "vitest";
import { durationLabel, taskAge } from "./task-age";

const now = new Date("2026-12-18T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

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
