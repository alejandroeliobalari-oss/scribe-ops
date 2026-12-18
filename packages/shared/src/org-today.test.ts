import { describe, expect, it } from "vitest";
import { orgHour, orgToday, orgZoneNote } from "./org-today";

describe("orgToday (TDY3)", () => {
  it("uses the organization's zone, not the device's: 11:30 pm Eastern is still that day", () => {
    // 11:30 pm Eastern on Dec 17 is 04:30 UTC on Dec 18.
    expect(orgToday(new Date("2026-12-18T04:30:00Z"))).toBe("2026-12-17");
    expect(orgHour(new Date("2026-12-18T04:30:00Z"))).toBe(23);
  });
  it("turns over at midnight Eastern", () => {
    expect(orgToday(new Date("2026-12-18T05:00:00Z"))).toBe("2026-12-18");
  });
  it("only notes the zone when the device's differs", () => {
    expect(orgZoneNote("America/New_York")).toBeNull();
    expect(orgZoneNote("America/Los_Angeles", new Date("2026-12-18T12:00:00Z"))).toMatch(/Eastern time \(EST\)/);
  });
});
