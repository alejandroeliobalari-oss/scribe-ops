import { describe, expect, it } from "vitest";
import { formatDate, formatDateRange, formatRelative, formatTime, formatTimeRange, setTimeStyle } from "./format";

const NOW = new Date(2026, 11, 18, 12, 0);
const nb = (s: string) => s.replace(/\u00a0/g, " ");

describe("one date and time format (LOO8, LOO9)", () => {
  it("writes days, with the year only outside this year", () => {
    expect(formatDate("2026-12-17", "day", NOW)).toBe("Thu, Dec 17");
    expect(formatDate("2027-01-04", "day", NOW)).toBe("Mon, Jan 4, 2027");
    expect(formatDate("2026-12-17", "dayYear", NOW)).toBe("Thu, Dec 17, 2026");
  });
  it("writes ranges", () => {
    expect(formatDateRange("2026-12-14", "2026-12-20")).toBe("Dec 14 to 20, 2026");
    expect(formatDateRange("2026-11-30", "2026-12-06")).toBe("Nov 30 to Dec 6, 2026");
    expect(formatDateRange("2026-12-28", "2027-01-03")).toBe("Dec 28, 2026 to Jan 3, 2027");
  });
  it("writes times in full everywhere, short on chips only when Settings says so (#56)", () => {
    const a = "2026-12-18T14:00:00Z";
    const b = "2026-12-18T23:30:00Z";
    expect(nb(formatTime(a, "America/New_York"))).toBe("9:00 AM");
    expect(nb(formatTimeRange(a, b, "America/New_York"))).toBe("9:00 AM to 6:30 PM");
    expect(nb(formatTimeRange(a, b, "America/New_York", { compact: true }))).toBe("9:00 AM to 6:30 PM");
    setTimeStyle("short_chips");
    expect(nb(formatTimeRange(a, b, "America/New_York", { compact: true }))).toBe("9 AM–6:30 PM");
    expect(nb(formatTimeRange(a, b, "America/New_York"))).toBe("9:00 AM to 6:30 PM");
    setTimeStyle("full");
  });
  it("writes recent moments relatively", () => {
    expect(formatRelative(new Date(NOW.getTime() - 30_000).toISOString(), NOW)).toBe("Just now");
    expect(nb(formatRelative(new Date(NOW.getTime() - 5 * 60_000).toISOString(), NOW))).toBe("5 min ago");
    expect(formatRelative(new Date(2026, 11, 17, 9).toISOString(), NOW)).toBe("Yesterday");
    expect(formatRelative(new Date(2026, 11, 10, 9).toISOString(), NOW)).toBe("Thu, Dec 10");
  });
});
