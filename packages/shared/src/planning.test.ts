import { describe, expect, it } from "vitest";
import {
  coverageBand,
  describeChange,
  nextMonthRange,
  prePublishCheck,
  providerWorksOn,
  scheduleDiff,
  scheduleHealth,
  suggestPatterns,
  weeksOfYear,
  type CheckShift,
  type HealthPattern,
  type OneOffShift,
  type SnapShift,
} from "./planning";
import { zonedTimeToUtc } from "./schedule";

const TZ = "America/New_York";
const at = (date: string, time: string) => zonedTimeToUtc(date, time, TZ);
const limits = { weeklyHoursLimit: 40, dailyHoursLimit: null };

function draft(id: string, date: string, scribeId: string | null, extra: Partial<CheckShift> = {}): CheckShift {
  return {
    id,
    startsAt: at(date, "08:00"),
    endsAt: at(date, "16:00"),
    timezone: TZ,
    scribeId,
    scribeName: scribeId ? `Scribe ${scribeId}` : null,
    providerId: "p1",
    providerName: "Dr. Lee",
    siteId: "s1",
    siteName: "Main",
    remote: false,
    ...extra,
  };
}

describe("prePublishCheck", () => {
  it("reports double bookings, time off, untrained sites, do-not-pair and closures", () => {
    const a = draft("a", "2027-01-05", "x");
    const b = draft("b", "2027-01-05", "x", { providerId: "p2", providerName: "Dr. Kim" });
    const c = draft("c", "2027-01-06", "y");
    const d = draft("d", "2027-01-07", null);
    const r = prePublishCheck({
      through: "2027-01-31",
      drafts: [a, b, c, d],
      assigned: [a, b, c].map((s) => ({ ...s, scribeId: s.scribeId! })),
      timeOff: new Map([["y", [{ startDate: "2027-01-06", endDate: "2027-01-06" }]]]),
      lastDay: new Map(),
      trained: new Set(["x|s1"]),
      avoid: new Set(["p2|x"]),
      closures: [{ startDate: "2027-01-07", endDate: "2027-01-07", siteId: null, providerId: null }],
      limits,
    });
    expect(r.drafts).toBe(4);
    expect(r.open).toBe(1);
    expect(r.counts.conflict).toBe(2);
    expect(r.counts.time_off).toBe(1);
    expect(r.counts.untrained).toBe(1);
    expect(r.counts.avoid).toBe(1);
    expect(r.counts.closed).toBe(1);
  });

  it("needs no Site Training for a remote Shift", () => {
    const r = prePublishCheck({
      through: "2027-01-31",
      drafts: [draft("a", "2027-01-05", "x", { remote: true })],
      assigned: [],
      timeOff: new Map(),
      lastDay: new Map(),
      trained: new Set(),
      avoid: new Set(),
      closures: [],
      limits,
    });
    expect(r.issues).toEqual([]);
  });
});

describe("scheduleDiff", () => {
  const s = (id: string, date: string, time = "08:00", siteId = "s1"): SnapShift => ({ id, startsAt: at(date, time), endsAt: at(date, "16:00"), siteId, providerId: "p1", tz: TZ });
  const now = at("2027-01-01", "00:00");

  it("finds new, changed and removed Shifts, ignoring past ones", () => {
    const before = [s("old", "2026-12-20"), s("a", "2027-01-05"), s("b", "2027-01-06"), s("c", "2027-01-07")];
    const after = [s("old", "2026-12-20", "09:00"), s("a", "2027-01-05"), s("b", "2027-01-06", "09:00"), s("d", "2027-01-08")];
    const c = scheduleDiff(before, after, now);
    expect(c.added.map((x) => x.id)).toEqual(["d"]);
    expect(c.changed.map((x) => x.after.id)).toEqual(["b"]);
    expect(c.removed.map((x) => x.id)).toEqual(["c"]);
  });

  it("words a notice with only new Shifts", () => {
    const c = scheduleDiff([], [s("a", "2027-01-05"), s("b", "2027-01-06")], now);
    const n = describeChange(c, { through: "2027-01-31", siteName: () => "Main" });
    expect(n.title).toBe("2 new shifts on your schedule through Jan 31");
    expect(n.body).toContain("Tue Jan 5, 8:00 AM–4:00 PM at Main");
  });

  it("words changes and removals", () => {
    const c = scheduleDiff([s("a", "2027-01-05"), s("b", "2027-01-06")], [s("a", "2027-01-05", "10:00", "s2")], now);
    const n = describeChange(c, { through: "2027-01-31", siteName: (id) => (id === "s2" ? "North" : "Main") });
    expect(n.title).toBe("Your schedule changed");
    expect(n.body).toContain("Changed: Tue Jan 5 is now 10:00 AM–4:00 PM at North.");
    expect(n.body).toContain("Removed: Wed Jan 6");
  });
});

describe("scheduleHealth", () => {
  const pattern = (extra: Partial<HealthPattern> = {}): HealthPattern => ({
    id: "pat1",
    providerId: "p1",
    providerName: "Dr. Lee",
    siteId: "s1",
    siteName: "Main",
    scribeId: "x",
    scribeName: "Sam",
    remote: false,
    weekdays: [1, 3],
    startTime: "08:00",
    endTime: "16:00",
    validFrom: "2026-01-01",
    validUntil: null,
    ...extra,
  });

  it("flags a leaving, untrained scribe who is off most of next month", () => {
    const issues = scheduleHealth({
      today: "2026-12-17",
      patterns: [pattern()],
      scribes: new Map([["x", { lastDayAvailable: "2027-02-15", ldaConfirmed: true }]]),
      trained: new Set(),
      timeOff: new Map([["x", [{ startDate: "2027-01-01", endDate: "2027-01-20" }]]]),
      providers: [],
    });
    expect(issues.map((i) => i.kind).sort()).toEqual(["leaving", "time_off", "untrained"]);
  });

  it("is quiet for a healthy schedule and flags Provider dates", () => {
    const issues = scheduleHealth({
      today: "2026-12-17",
      patterns: [pattern()],
      scribes: new Map([["x", { lastDayAvailable: null, ldaConfirmed: false }]]),
      trained: new Set(["x|s1"]),
      timeOff: new Map(),
      providers: [{ id: "p1", name: "Dr. Lee", startDate: null, endDate: "2027-01-10", trainedScribes: 3 }],
    });
    expect(issues.map((i) => i.kind).sort()).toEqual(["past_provider_end", "provider_ending"]);
  });

  it("knows next month", () => {
    expect(nextMonthRange("2026-12-17")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(nextMonthRange("2027-01-31")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });
});

describe("suggestPatterns", () => {
  const one = (id: string, date: string, scribeId: string | null = "x"): OneOffShift => ({
    id,
    providerId: "p1",
    providerName: "Dr. Lee",
    siteId: "s1",
    siteName: "Main",
    scribeId,
    scribeName: scribeId ? "Sam" : null,
    startsAt: at(date, "08:00"),
    endsAt: at(date, "16:00"),
    tz: TZ,
    remote: false,
  });

  it("suggests a weekly regular schedule from 3 weeks in a row", () => {
    const out = suggestPatterns([one("a", "2026-12-01"), one("b", "2026-12-08"), one("c", "2026-12-15", null), one("d", "2026-12-22")], [], "2026-12-17");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ weekday: 2, startTime: "08:00", endTime: "16:00", scribeId: "x", validFrom: "2026-12-22", shiftIds: ["d"] });
  });

  it("skips gaps, covered and dismissed ones", () => {
    const shifts = [one("a", "2026-12-01"), one("b", "2026-12-08"), one("c", "2026-12-22")];
    expect(suggestPatterns(shifts, [], "2026-12-17")).toEqual([]);
    const run = [one("a", "2026-12-01"), one("b", "2026-12-08"), one("c", "2026-12-15")];
    expect(suggestPatterns(run, [{ providerId: "p1", siteId: "s1", weekdays: [2], startTime: "08:00", endTime: "16:00", validUntil: null }], "2026-12-17")).toEqual([]);
    expect(suggestPatterns(run, [], "2026-12-17", new Set(["p1|s1|2|08:00|16:00"]))).toEqual([]);
  });
});

describe("coverage year and provider dates", () => {
  it("lists Monday weeks and bands", () => {
    const w = weeksOfYear(2027);
    expect(w[0]).toBe("2026-12-28");
    expect(w.at(-1)! <= "2027-12-31").toBe(true);
    expect(coverageBand({ total: 10, assigned: 10 })).toBe("full");
    expect(coverageBand({ total: 10, assigned: 9 })).toBe("high");
    expect(coverageBand({ total: 10, assigned: 5 })).toBe("low");
    expect(coverageBand(undefined)).toBe("none");
  });

  it("checks a Provider's working dates", () => {
    expect(providerWorksOn({ startDate: "2027-01-05", endDate: null }, "2027-01-04")).toBe(false);
    expect(providerWorksOn({ startDate: null, endDate: "2027-01-05" }, "2027-01-05")).toBe(true);
    expect(providerWorksOn(undefined, "2027-01-05")).toBe(true);
  });
});
