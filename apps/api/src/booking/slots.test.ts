import { describe, expect, it } from "vitest";
import { computeSlots, zonedTimeToUtc } from "./slots";

const base = {
  bookingWeekdays: [1, 2, 3, 4, 5],
  bookingStartTime: "09:00",
  bookingEndTime: "11:00",
  bookingTimezone: "America/New_York",
  meetingMinutes: 30,
  bookingHorizonDays: 2,
  bookingMinNoticeHours: 0,
};

describe("zonedTimeToUtc", () => {
  it("handles standard and daylight time", () => {
    expect(new Date(zonedTimeToUtc("2027-01-05", "09:00", "America/New_York")).toISOString()).toBe("2027-01-05T14:00:00.000Z");
    expect(new Date(zonedTimeToUtc("2027-07-06", "09:00", "America/New_York")).toISOString()).toBe("2027-07-06T13:00:00.000Z");
  });
  it("handles the day clocks spring forward", () => {
    // 2027-03-14 is the US DST start; 09:00 that day is EDT (UTC-4).
    expect(new Date(zonedTimeToUtc("2027-03-14", "09:00", "America/New_York")).toISOString()).toBe("2027-03-14T13:00:00.000Z");
  });
});

describe("computeSlots", () => {
  // Monday 2027-01-04, 06:00 New York.
  const now = Date.parse("2027-01-04T11:00:00Z");

  it("offers slots on working days within hours", () => {
    const slots = computeSlots(base, now, []);
    // Mon, Tue, Wed x 4 half-hour slots between 09:00 and 11:00.
    expect(slots).toHaveLength(12);
    expect(slots[0]).toBe("2027-01-04T14:00:00.000Z");
  });
  it("removes busy and too-soon slots", () => {
    const busy = [{ start: Date.parse("2027-01-04T14:15:00Z"), end: Date.parse("2027-01-04T15:00:00Z") }];
    const slots = computeSlots({ ...base, bookingHorizonDays: 0 }, now, busy);
    expect(slots).toEqual(["2027-01-04T15:00:00.000Z", "2027-01-04T15:30:00.000Z"]);
    const soon = computeSlots({ ...base, bookingHorizonDays: 0, bookingMinNoticeHours: 4 }, now, []);
    expect(soon).toEqual(["2027-01-04T15:00:00.000Z", "2027-01-04T15:30:00.000Z"]);
  });
  it("skips non-working days", () => {
    const saturday = Date.parse("2027-01-09T11:00:00Z");
    expect(computeSlots({ ...base, bookingHorizonDays: 1 }, saturday, [])).toEqual([]);
  });
});
