import { describe, expect, it } from "vitest";
import { reminderDue } from "./schedule";

describe("reminderDue", () => {
  const tz = "America/New_York";
  const shift = "2027-01-06T13:00:00Z"; // Wed 08:00 New York
  it("is due the day before, from the reminder hour", () => {
    expect(reminderDue(shift, Date.parse("2027-01-05T22:00:00Z"), tz, 17)).toBe(true); // Tue 17:00
    expect(reminderDue(shift, Date.parse("2027-01-05T21:00:00Z"), tz, 17)).toBe(false); // Tue 16:00
  });
  it("is not due on the shift day or two days before", () => {
    expect(reminderDue(shift, Date.parse("2027-01-06T05:00:00Z"), tz, 17)).toBe(false); // Wed 00:00
    expect(reminderDue(shift, Date.parse("2027-01-04T23:00:00Z"), tz, 17)).toBe(false); // Mon 18:00
  });
  it("uses the site's local date, not UTC", () => {
    // Tue 20:00 New York is already Wednesday in UTC.
    expect(reminderDue(shift, Date.parse("2027-01-06T01:00:00Z"), tz, 17)).toBe(true);
  });
});
