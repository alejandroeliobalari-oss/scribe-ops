import { describe, expect, it } from "vitest";
import { computeMetrics, median, weekStart, type ShiftFact } from "./compute";

const names = {
  scribes: new Map([["scr_1", "Sam"], ["scr_2", "Taylor"]]),
  sites: new Map([["site_a", "North"], ["site_b", "Central"]]),
  providers: new Map([["prv_1", "Dr. Lin"]]),
};
const shift = (over: Partial<ShiftFact>): ShiftFact => ({
  id: "s",
  startsAt: "2027-01-04T13:00:00.000Z",
  endsAt: "2027-01-04T21:00:00.000Z",
  status: "assigned",
  scribeId: "scr_1",
  siteId: "site_a",
  providerId: "prv_1",
  openedAt: null,
  filledAt: null,
  ...over,
});
const range = { from: "2027-01-01", to: "2027-01-31" };

describe("computeMetrics", () => {
  it("computes fill rate, ignoring cancelled and out-of-range shifts", () => {
    const m = computeMetrics(
      range,
      [
        shift({ id: "a" }),
        shift({ id: "b", status: "open", scribeId: null }),
        shift({ id: "c", status: "cancelled" }),
        shift({ id: "d", startsAt: "2027-02-01T13:00:00.000Z", endsAt: "2027-02-01T21:00:00.000Z" }),
      ],
      [],
      names,
    );
    expect(m.shifts).toEqual({ total: 2, assigned: 1, open: 1, fillRate: 0.5 });
    expect(m.unfilled.map((u) => u.id)).toEqual(["b"]);
    expect(m.unfilled[0]!.site.name).toBe("North");
  });

  it("returns a null fill rate with no shifts", () => {
    expect(computeMetrics(range, [], [], names).shifts.fillRate).toBeNull();
  });

  it("sums hours per scribe and per site, biggest first", () => {
    const m = computeMetrics(
      range,
      [
        shift({ id: "a" }),
        shift({ id: "b", scribeId: "scr_2", siteId: "site_b", endsAt: "2027-01-04T15:30:00.000Z" }),
        shift({ id: "c", startsAt: "2027-01-05T13:00:00.000Z", endsAt: "2027-01-05T17:00:00.000Z" }),
      ],
      [],
      names,
    );
    expect(m.hoursByScribe).toEqual([
      { id: "scr_1", name: "Sam", hours: 12, shifts: 2 },
      { id: "scr_2", name: "Taylor", hours: 2.5, shifts: 1 },
    ]);
    expect(m.hoursBySite.map((r) => r.name)).toEqual(["North", "Central"]);
  });

  it("measures time to fill from opened to filled", () => {
    const m = computeMetrics(
      range,
      [
        shift({ id: "a", openedAt: "2027-01-01T00:00:00.000Z", filledAt: "2027-01-01T02:00:00.000Z" }),
        shift({ id: "b", openedAt: "2027-01-01T00:00:00.000Z", filledAt: "2027-01-01T10:00:00.000Z" }),
        shift({ id: "c", openedAt: "2027-01-01T00:00:00.000Z", filledAt: "2027-01-01T03:00:00.000Z" }),
        shift({ id: "d", status: "open", scribeId: null, openedAt: "2027-01-01T00:00:00.000Z" }),
      ],
      [],
      names,
    );
    expect(m.timeToFill).toEqual({ filled: 3, medianHours: 3, averageHours: 5 });
  });

  it("counts automations and estimates hours saved", () => {
    const m = computeMetrics(range, [], ["announcement", "announcement", "provider_notice", "shift_reminder"], names);
    expect(m.automation.total).toBe(4);
    expect(m.automation.byKind.announcement).toBe(2);
    expect(m.automation.byKind.lda_request).toBe(0);
    // 10 + 10 + 5 + 3 = 28 minutes
    expect(m.automation.estimatedHoursSaved).toBe(0.5);
  });

  it("groups weekly fill rate by Monday", () => {
    const m = computeMetrics(
      range,
      [
        shift({ id: "a", startsAt: "2027-01-03T13:00:00.000Z" }), // Sunday -> week of Dec 28
        shift({ id: "b", startsAt: "2027-01-04T13:00:00.000Z", status: "open", scribeId: null }),
      ],
      [],
      names,
    );
    expect(m.weekly).toEqual([
      { weekStart: "2026-12-28", total: 1, assigned: 1 },
      { weekStart: "2027-01-04", total: 1, assigned: 0 },
    ]);
  });
});

describe("helpers", () => {
  it("weekStart returns Monday", () => {
    expect(weekStart("2027-01-06T10:00:00Z")).toBe("2027-01-04");
    expect(weekStart("2027-01-04")).toBe("2027-01-04");
  });
  it("median handles even and odd lengths", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});
