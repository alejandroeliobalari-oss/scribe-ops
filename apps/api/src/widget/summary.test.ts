import { describe, expect, it } from "vitest";
import { WidgetSummary } from "@scribe-ops/shared";
import { buildWidgetSummary, shiftLabel, type SummaryInput, type SummaryShift } from "./summary";

// 2026-12-16 15:00 UTC = 10:00 in New York, 07:00 in Los Angeles.
const now = new Date("2026-12-16T15:00:00.000Z");
const sites = new Map([
  ["ny", { name: "North Clinic", timezone: "America/New_York" }],
  ["la", { name: "West Clinic", timezone: "America/Los_Angeles" }],
]);
const providers = new Map([["p1", "Dr. Lee"], ["p2", "Dr. Patel"]]);
const shift = (id: string, over: Partial<SummaryShift>): SummaryShift => ({
  id,
  siteId: "ny",
  providerId: "p1",
  scribeId: null,
  startsAt: "2026-12-16T18:00:00.000Z",
  endsAt: "2026-12-17T03:00:00.000Z",
  status: "open",
  fillMode: "request",
  ...over,
});
const base = (over: Partial<SummaryInput>): SummaryInput => ({
  role: "admin",
  now,
  shifts: [],
  sites,
  providers,
  pendingRequests: new Map(),
  pendingDropRequests: 0,
  ...over,
});

describe("shiftLabel", () => {
  it("says Today, Tomorrow or the weekday in the Site's timezone", () => {
    expect(shiftLabel("2026-12-16T18:00:00.000Z", "2026-12-17T03:00:00.000Z", "America/New_York", now)).toBe(
      "Today · 1:00 PM – 10:00 PM",
    );
    expect(shiftLabel("2026-12-17T12:00:00.000Z", "2026-12-17T20:00:00.000Z", "America/New_York", now)).toMatch(/^Tomorrow · 7:00 AM/);
    expect(shiftLabel("2026-12-18T12:00:00.000Z", "2026-12-18T20:00:00.000Z", "America/New_York", now)).toMatch(/^Fri, Dec 18 · /);
  });
  it("uses the Site's day, not UTC's", () => {
    // 02:00 UTC on the 17th is still the 16th (6 PM) in Los Angeles.
    expect(shiftLabel("2026-12-17T02:00:00.000Z", "2026-12-17T06:00:00.000Z", "America/Los_Angeles", now)).toMatch(/^Today · 6:00 PM/);
  });
});

describe("buildWidgetSummary (admin)", () => {
  it("counts today's coverage per Site's local day and ignores cancelled Shifts", () => {
    const s = buildWidgetSummary(
      base({
        shifts: [
          shift("a", { status: "assigned", scribeId: "s1" }),
          shift("b", { status: "open" }),
          shift("c", { status: "cancelled" }),
          shift("d", { siteId: "la", status: "assigned", scribeId: "s2", startsAt: "2026-12-17T02:00:00.000Z", endsAt: "2026-12-17T06:00:00.000Z" }),
          shift("e", { status: "assigned", scribeId: "s1", startsAt: "2026-12-17T14:00:00.000Z" }),
          shift("bad", { startsAt: "2026-12-16T13:00.000Z" }),
        ],
      }),
    );
    expect(s.today).toEqual({ total: 3, covered: 2, open: 1 });
    expect(() => WidgetSummary.parse(s)).not.toThrow();
  });

  it("lists only upcoming Open Shifts with pending requests, soonest first, capped at 5", () => {
    const shifts = Array.from({ length: 7 }, (_, i) =>
      shift(`o${i}`, { startsAt: `2026-12-${25 - i}T12:00:00.000Z`, endsAt: `2026-12-${25 - i}T20:00:00.000Z` }),
    );
    shifts.push(shift("past", { startsAt: "2026-12-15T12:00:00.000Z", endsAt: "2026-12-15T20:00:00.000Z" }));
    shifts.push(shift("norequests", { startsAt: "2026-12-16T16:00:00.000Z" }));
    const pendingRequests = new Map(shifts.filter((x) => x.id !== "norequests").map((x) => [x.id, 2]));
    const s = buildWidgetSummary(base({ shifts, pendingRequests, pendingDropRequests: 3 }));
    expect(s.shifts.map((r) => r.id)).toEqual(["o6", "o5", "o4", "o3", "o2"]);
    expect(s.moreShifts).toBe(2);
    expect(s.openShiftsTotal).toBe(8);
    expect(s.pendingDropRequests).toBe(3);
    expect(s.shifts[0]).toMatchObject({ siteName: "North Clinic", providerName: "Dr. Lee", pendingRequests: 2 });
  });
});

describe("buildWidgetSummary (scribe)", () => {
  it("shows Open Shifts at trained Sites and the Scribe's next Shift, without request counts", () => {
    const s = buildWidgetSummary(
      base({
        role: "scribe",
        scribeId: "s1",
        trainedSiteIds: new Set(["ny"]),
        pendingRequests: new Map([["o-ny", 4]]),
        pendingDropRequests: 9,
        shifts: [
          shift("o-ny", {}),
          shift("o-la", { siteId: "la" }),
          shift("mine-later", { status: "assigned", scribeId: "s1", startsAt: "2026-12-19T12:00:00.000Z", endsAt: "2026-12-19T20:00:00.000Z" }),
          shift("mine-next", { status: "assigned", scribeId: "s1", startsAt: "2026-12-17T12:00:00.000Z", endsAt: "2026-12-17T20:00:00.000Z" }),
          shift("someone-else", { status: "assigned", scribeId: "s2" }),
        ],
      }),
    );
    expect(s.today).toBeNull();
    expect(s.shifts.map((r) => [r.id, r.pendingRequests])).toEqual([["o-ny", 0]]);
    expect(s.nextShift?.id).toBe("mine-next");
    expect(s.pendingDropRequests).toBe(0);
    expect(() => WidgetSummary.parse(s)).not.toThrow();
  });
});
