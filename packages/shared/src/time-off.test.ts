import { describe, expect, it } from "vitest";
import { addMonths, checkTimeOff, daysInclusive, describePersonalIncentive, timeOffNotice, TimeOffInput } from "./time-off";

describe("addMonths", () => {
  it("adds calendar months", () => expect(addMonths("2026-12-17", 2)).toBe("2027-02-17"));
  it("clamps to the end of a shorter month", () => {
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
    expect(addMonths("2027-12-31", 2)).toBe("2028-02-29");
  });
});

describe("timeOffNotice", () => {
  it("is advance from exactly 2 months out", () => {
    expect(timeOffNotice("2027-02-17", "2026-12-17")).toBe("advance");
    expect(timeOffNotice("2027-03-01", "2026-12-17")).toBe("advance");
  });
  it("is short notice under 2 months, including today (a call-out)", () => {
    expect(timeOffNotice("2027-02-16", "2026-12-17")).toBe("short");
    expect(timeOffNotice("2026-12-17", "2026-12-17")).toBe("short");
  });
});

describe("checkTimeOff", () => {
  const today = "2026-12-17";
  it("accepts up to 29 days", () => {
    expect(daysInclusive("2027-01-01", "2027-01-29")).toBe(29);
    expect(checkTimeOff({ startDate: "2027-01-01", endDate: "2027-01-29" }, today)).toBeNull();
  });
  it("sends 30 days or more to a leave of absence", () => {
    expect(checkTimeOff({ startDate: "2027-01-01", endDate: "2027-01-30" }, today)).toBe("loa_required");
  });
  it("refuses past dates and reversed ranges", () => {
    expect(checkTimeOff({ startDate: "2026-12-16", endDate: "2026-12-18" }, today)).toBe("in_the_past");
    expect(checkTimeOff({ startDate: "2027-01-05", endDate: "2027-01-04" }, today)).toBe("end_before_start");
  });
});

describe("TimeOffInput", () => {
  it("defaults to no coverage details and caps notes", () => {
    expect(TimeOffInput.parse({ startDate: "2027-01-01", endDate: "2027-01-01" }).shifts).toEqual([]);
    expect(() => TimeOffInput.parse({ startDate: "2027-01-01", endDate: "2027-01-01", shifts: [{ shiftId: "s", note: "x".repeat(301) }] })).toThrow();
  });
});

describe("describePersonalIncentive", () => {
  it("says who pays", () => {
    expect(describePersonalIncentive(2000, "Sam")).toMatch(/paid personally by Sam/);
    expect(describePersonalIncentive(null)).toBeNull();
  });
});
