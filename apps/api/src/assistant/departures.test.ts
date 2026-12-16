import { describe, expect, it } from "vitest";
import { buildDepartures } from "./departures";

describe("buildDepartures", () => {
  it("sorts by days left and totals hours, providers and sites per window", () => {
    const shift = (scribeId: string, day: string, hours: number, p: string, s: string) => ({
      scribeId,
      startsAt: `${day}T13:00:00.000Z`,
      endsAt: new Date(Date.parse(`${day}T13:00:00.000Z`) + hours * 3_600_000).toISOString(),
      providerId: p,
      providerName: `Dr. ${p}`,
      siteId: s,
      siteName: `Site ${s}`,
    });
    const out = buildDepartures(
      "2027-01-01",
      [
        { id: "a", name: "Alex", lastDayAvailable: "2027-03-15", ldaConfirmedAt: null },
        { id: "b", name: "Bea", lastDayAvailable: "2027-01-20", ldaConfirmedAt: "2026-12-30T00:00:00Z" },
      ],
      [shift("b", "2027-01-05", 8, "p1", "s1"), shift("b", "2027-01-07", 8, "p2", "s1"), shift("a", "2027-01-06", 12, "p1", "s2")],
    );
    expect(out.scribes.map((s) => s.name)).toEqual(["Bea", "Alex"]);
    expect(out.scribes[0]).toMatchObject({ daysLeft: 19, weeklyHours: 4, providers: [{ id: "p1" }, { id: "p2" }], sites: [{ id: "s1" }] });
    expect(out.within).toEqual({ d30: { scribes: 1, weeklyHours: 4 }, d60: { scribes: 1, weeklyHours: 4 }, d90: { scribes: 2, weeklyHours: 7 } });
  });
});
