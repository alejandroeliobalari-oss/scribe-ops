import { describe, expect, it } from "vitest";
import { checkCorrection, correctedHours, cutoffAt, reminderDue, TimeCardCorrectionInput } from "./time-cards";

describe("time card corrections", () => {
  it("closes the pay period at 11:59 pm local, through the end of that minute", () => {
    expect(cutoffAt("2026-12-19", "America/New_York")).toBe("2026-12-20T04:59:59.999Z");
    expect(cutoffAt("2026-07-11", "America/New_York")).toBe("2026-07-12T03:59:59.999Z");
  });
  it("counts paid hours, overnight and after a break", () => {
    expect(correctedHours("08:00", "16:30", 30)).toBe(8);
    expect(correctedHours("19:00", "03:00")).toBe(8);
    expect(checkCorrection({ clockIn: "08:00", clockOut: "09:00", breakMinutes: 60 })).toBe("break_too_long");
    expect(checkCorrection({ clockIn: "08:00", clockOut: "07:00" })).toBe("too_long");
  });
  it("is due on the configured days once the hour has passed", () => {
    const s = { reminderDaysBefore: [2, 0], reminderHour: 8 };
    expect(reminderDue("2026-12-17", 8, "2026-12-19", s)).toBe(2);
    expect(reminderDue("2026-12-17", 7, "2026-12-19", s)).toBeNull();
    expect(reminderDue("2026-12-18", 12, "2026-12-19", s)).toBeNull();
    expect(reminderDue("2026-12-19", 9, "2026-12-19", s)).toBe(0);
  });
  it("refuses patient information in the note", () => {
    const base = { shiftId: "shf", clockIn: "08:00", clockOut: "16:00", reason: "other" as const };
    expect(TimeCardCorrectionInput.safeParse({ ...base, note: "Stayed for a late patient" }).success).toBe(true);
    expect(TimeCardCorrectionInput.safeParse({ ...base, note: "MRN 12345678 took long" }).success).toBe(false);
  });
});
