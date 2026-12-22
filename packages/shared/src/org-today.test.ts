import { describe, expect, it } from "vitest";
import { orgHour, orgToday, orgZoneNote } from "./org-today";
import { isTimeZone, tzLabel } from "./time-zone";

const NY = "America/New_York";
const LA = "America/Los_Angeles";

describe("orgToday (TDY3, per company M2)", () => {
  it("uses the company's zone, not the device's: 11:30 pm Eastern is still that day", () => {
    // 11:30 pm Eastern on Dec 17 is 04:30 UTC on Dec 18.
    expect(orgToday(NY, new Date("2026-12-18T04:30:00Z"))).toBe("2026-12-17");
    expect(orgHour(NY, new Date("2026-12-18T04:30:00Z"))).toBe(23);
  });
  it("turns over at midnight Eastern", () => {
    expect(orgToday(NY, new Date("2026-12-18T05:00:00Z"))).toBe("2026-12-18");
  });
  it("a Pacific company and an Eastern company see different days across midnight", () => {
    // 1 am Eastern Dec 18 = 10 pm Pacific Dec 17.
    const at = new Date("2026-12-18T06:00:00Z");
    expect(orgToday(NY, at)).toBe("2026-12-18");
    expect(orgToday(LA, at)).toBe("2026-12-17");
    expect(orgHour(NY, at)).toBe(1);
    expect(orgHour(LA, at)).toBe(22);
  });
  it("keeps the local hour right across the spring-forward and fall-back changes", () => {
    // 2027-03-14: clocks go forward. 7 am Pacific is 14:00 UTC (PDT), the day before it was 15:00 UTC (PST).
    expect(orgHour(LA, new Date("2027-03-13T15:00:00Z"))).toBe(7);
    expect(orgHour(LA, new Date("2027-03-14T14:00:00Z"))).toBe(7);
    // 2027-11-07: clocks go back. 7 am Eastern is 12:00 UTC (EST), the day before 11:00 UTC (EDT).
    expect(orgHour(NY, new Date("2027-11-06T11:00:00Z"))).toBe(7);
    expect(orgHour(NY, new Date("2027-11-07T12:00:00Z"))).toBe(7);
  });
  it("only notes the zone when the device's differs, naming the company's zone", () => {
    expect(orgZoneNote(NY, NY)).toBeNull();
    expect(orgZoneNote(LA, NY, new Date("2026-12-18T12:00:00Z"))).toMatch(/Eastern time \(EST\)/);
    expect(orgZoneNote(NY, LA, new Date("2026-12-18T12:00:00Z"))).toMatch(/Pacific time \(PST\)/);
  });
});

describe("isTimeZone", () => {
  it("accepts real IANA zones and refuses anything else", () => {
    expect(isTimeZone("America/Chicago")).toBe(true);
    expect(isTimeZone("Europe/London")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(isTimeZone("'; drop table orgs")).toBe(false);
  });
  it("labels US zones plainly", () => {
    expect(tzLabel(LA)).toBe("Pacific time");
    expect(tzLabel("Europe/London")).toBe("Europe/London");
  });
});
