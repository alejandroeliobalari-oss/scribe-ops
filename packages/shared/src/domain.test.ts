import { describe, expect, it } from "vitest";
import { ShiftInput, WeeklyPatternInput, DomainEvent } from "./index";

describe("domain schemas", () => {
  it("defaults fill mode to request", () => {
    const s = ShiftInput.parse({
      providerId: "p1", siteId: "s1", scribeId: null,
      startsAt: "2027-01-04T08:00:00-05:00", endsAt: "2027-01-04T17:00:00-05:00",
    });
    expect(s.fillMode).toBe("request");
  });
  it("accepts a shift with no notes, sent as null by the New shift form", () => {
    const r = ShiftInput.safeParse({
      providerId: "p1", siteId: "s1", scribeId: null, notes: null,
      startsAt: "2027-01-04T08:00:00-05:00", endsAt: "2027-01-04T17:00:00-05:00",
    });
    expect(r.success).toBe(true);
  });
  it("rejects a weekly pattern with no weekdays", () => {
    const r = WeeklyPatternInput.safeParse({
      providerId: "p1", siteId: "s1", weekdays: [], startTime: "08:00", endTime: "17:00",
      scribeId: null, validFrom: "2027-01-01", validUntil: null,
    });
    expect(r.success).toBe(false);
  });
  it("parses domain events", () => {
    expect(DomainEvent.parse({ type: "shift.opened", shiftId: "x" }).type).toBe("shift.opened");
  });
});
