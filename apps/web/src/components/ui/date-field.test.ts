import { describe, expect, it } from "vitest";
import { dateShortcuts, fromYmd, toYmd, weekdayOf } from "./date-field";

describe("date field (FRM13)", () => {
  it("names the weekday", () => {
    expect(weekdayOf("2026-12-18")).toBe("Fri");
    expect(weekdayOf("")).toBe("");
    expect(weekdayOf("2026-12")).toBe("");
  });
  it("round-trips local dates", () => {
    expect(toYmd(fromYmd("2026-03-08")!)).toBe("2026-03-08");
  });
  it("offers Today, Tomorrow and the next Monday", () => {
    // Friday 18 Dec 2026
    const s = dateShortcuts(new Date(2026, 11, 18, 23, 30));
    expect(s.map((c) => c.value)).toEqual(["2026-12-18", "2026-12-19", "2026-12-21"]);
    // On a Monday, Next Monday is a week ahead.
    expect(dateShortcuts(new Date(2026, 11, 21))[2]!.value).toBe("2026-12-28");
    // Across a month end.
    expect(dateShortcuts(new Date(2026, 11, 31))[1]!.value).toBe("2027-01-01");
  });
});
