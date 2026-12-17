import { describe, expect, it } from "vitest";
import {
  COVERAGE_RANGE,
  COVERAGE_RANGE_PRESETS,
  coverageDays,
  coverageRangeWords,
  coverageWindow,
  DEFAULT_COVERAGE_SETTINGS as SET,
  escalationDue,
  homeDivision,
  overFairClaim,
  rankCandidates,
  suggestIncentive,
  weekOf,
  type CandidateFacts,
} from "./coverage";

const base: CandidateFacts = {
  scribeId: "s",
  name: "S",
  blocked: null,
  warnings: [],
  pref: null,
  pairCount: 0,
  trainedAtSite: true,
  onStandby: false,
  weekHours: 0,
  homeDivisionId: null,
  requested: false,
};
const ctx = { providerName: "Dr. Lee", divisionId: "d1" };

describe("rankCandidates", () => {
  it("puts preferred, experienced, trained scribes first and excludes avoid, conflicts and blocks", () => {
    const ranked = rankCandidates(
      [
        { ...base, scribeId: "a", name: "Avoid", pref: "avoid", pairCount: 20 },
        { ...base, scribeId: "b", name: "Busy", warnings: [{ kind: "conflict", message: "Overlaps" }] },
        { ...base, scribeId: "c", name: "Cold", trainedAtSite: false },
        { ...base, scribeId: "p", name: "Pref", pref: "preferred" },
        { ...base, scribeId: "r", name: "Regular", pairCount: 8 },
        { ...base, scribeId: "t", name: "Trainee", blocked: "in_training", pref: "preferred" },
        { ...base, scribeId: "o", name: "Overtime", pairCount: 8, warnings: [{ kind: "overtime_week", message: "42 h" }] },
      ],
      ctx,
    );
    expect(ranked.slice(0, 4).map((c) => c.scribeId)).toEqual(["p", "r", "o", "c"]);
    expect(ranked.slice(4).every((c) => !c.eligible)).toBe(true);
    expect(ranked.find((c) => c.scribeId === "a")!.why).toBe("Do not pair with Dr. Lee");
    expect(ranked.find((c) => c.scribeId === "t")!.why).toBe("In training");
  });

  it("flags scribes from another division and favours the home one", () => {
    const [home, other] = rankCandidates(
      [
        { ...base, scribeId: "x", name: "X", homeDivisionId: "d2" },
        { ...base, scribeId: "y", name: "Y", homeDivisionId: "d1" },
      ],
      ctx,
    );
    expect(home!.scribeId).toBe("y");
    expect(other!.otherDivision).toBe(true);
    expect(home!.otherDivision).toBe(false);
  });

  it("prefers lighter weeks and standby", () => {
    const ranked = rankCandidates(
      [
        { ...base, scribeId: "heavy", name: "H", weekHours: 36 },
        { ...base, scribeId: "light", name: "L", weekHours: 4 },
        { ...base, scribeId: "standby", name: "S", weekHours: 36, onStandby: true },
      ],
      ctx,
    );
    expect(ranked.map((c) => c.scribeId)).toEqual(["standby", "light", "heavy"]);
  });
});

describe("homeDivision", () => {
  it("picks the division with most shifts", () => {
    expect(homeDivision(new Map([["d1", 2], ["d2", 5]]))).toBe("d2");
    expect(homeDivision(new Map())).toBeNull();
  });
});

describe("escalationDue", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const h = (n: number) => new Date(now + n * 3_600_000).toISOString();
  it("waits, then re-announces, then alerts the chief", () => {
    expect(escalationDue({ openedAt: h(-2), startsAt: h(24 * 7) }, now, SET, new Set())).toEqual([]);
    expect(escalationDue({ openedAt: h(-25), startsAt: h(24 * 7) }, now, SET, new Set())).toEqual(["reannounced"]);
    expect(escalationDue({ openedAt: h(-49), startsAt: h(24 * 7) }, now, SET, new Set(["reannounced"]))).toEqual(["chief_alerted"]);
  });
  it("skips the wait when the shift is close, and stops once it started", () => {
    expect(escalationDue({ openedAt: h(-1), startsAt: h(30) }, now, SET, new Set())).toEqual(["reannounced"]);
    expect(escalationDue({ openedAt: h(-1), startsAt: h(10) }, now, SET, new Set())).toEqual(["reannounced", "chief_alerted"]);
    expect(escalationDue({ openedAt: h(-100), startsAt: h(-1) }, now, SET, new Set())).toEqual([]);
  });
});

describe("suggestIncentive", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const at = (n: number) => new Date(now + n * 3_600_000).toISOString();
  const filled = (hours: number, cents: number | null, siteId = "s1") => ({ siteId, startsAt: at(-500), openedAt: at(-600), filledAt: at(-600 + hours), incentiveCents: cents });
  it("says no bonus when similar shifts fill fast on their own", () => {
    const s = suggestIncentive({ siteId: "s1", startsAt: at(100), incentiveCents: null }, [filled(5, null), filled(8, null), filled(10, null)], now);
    expect(s?.cents).toBeNull();
  });
  it("suggests the bonus that worked before", () => {
    const s = suggestIncentive({ siteId: "s1", startsAt: at(48), incentiveCents: null }, [filled(60, null), filled(70, null), filled(80, null), filled(10, 2500), filled(12, 3500)], now);
    expect(s?.cents).toBe(3000);
  });
  it("falls back to a default by lead time, and stays quiet when the bonus is already enough", () => {
    expect(suggestIncentive({ siteId: "s1", startsAt: at(12), incentiveCents: null }, [], now)?.cents).toBe(5000);
    expect(suggestIncentive({ siteId: "s1", startsAt: at(12), incentiveCents: 6000 }, [], now)).toBeNull();
  });
});

describe("Fair First Claim", () => {
  it("caps bonus claims per week", () => {
    const set = { fairClaimLimit: 2, fairClaimBonusOnly: true };
    expect(overFairClaim(set, [{ hadIncentive: true }, { hadIncentive: true }], true)).toBe(true);
    expect(overFairClaim(set, [{ hadIncentive: true }, { hadIncentive: true }], false)).toBe(false);
    expect(overFairClaim(set, [{ hadIncentive: true }, { hadIncentive: false }], true)).toBe(false);
    expect(overFairClaim({ fairClaimLimit: null, fairClaimBonusOnly: false }, [{ hadIncentive: true }], true)).toBe(false);
  });
  it("weeks start on Sunday", () => {
    expect(weekOf("2026-12-17")).toBe("2026-12-13");
    expect(weekOf("2026-12-13")).toBe("2026-12-13");
  });
});

describe("coverage range", () => {
  it("defaults to two weeks when missing or invalid", () => {
    expect(coverageDays(undefined)).toBe(14);
    expect(coverageDays(null)).toBe(14);
    expect(coverageDays("")).toBe(14);
    expect(coverageDays("abc")).toBe(14);
  });
  it("clamps to 1..90 days and rounds", () => {
    expect(coverageDays("0")).toBe(1);
    expect(coverageDays("-5")).toBe(1);
    expect(coverageDays("365")).toBe(90);
    expect(coverageDays("28")).toBe(28);
    expect(coverageDays(10.4)).toBe(10);
  });
  it("describes the range in plain words", () => {
    expect(coverageRangeWords(1)).toBe("the next day");
    expect(coverageRangeWords(7)).toBe("the next week");
    expect(coverageRangeWords(14)).toBe("the next 2 weeks");
    expect(coverageRangeWords(10)).toBe("the next 10 days");
    expect(coverageRangeWords(90)).toBe("the next 3 months");
  });
  it("offers two weeks among the presets", () => {
    expect(COVERAGE_RANGE_PRESETS.map((p) => p.days)).toContain(COVERAGE_RANGE.defaultDays);
  });
});

describe("coverage window", () => {
  const today = "2026-12-17";
  it("looks ahead `days` from today by default", () => {
    expect(coverageWindow({}, today)).toEqual({ from: today, to: "2026-12-31", days: 14 });
    expect(coverageWindow({ days: "7" }, today)).toEqual({ from: today, to: "2026-12-24", days: 7 });
  });
  it("takes a custom range in the past", () => {
    expect(coverageWindow({ from: "2026-11-01", to: "2026-11-30" }, today)).toEqual({ from: "2026-11-01", to: "2026-11-30", days: null });
  });
  it("swaps a backwards range and caps it at 90 days", () => {
    expect(coverageWindow({ from: "2026-11-30", to: "2026-11-01" }, today).from).toBe("2026-11-01");
    expect(coverageWindow({ from: "2026-01-01", to: "2026-12-01" }, today).to).toBe("2026-04-01");
  });
  it("ignores bad dates and falls back to days", () => {
    expect(coverageWindow({ from: "nope", to: "2026-11-30", days: "28" }, today)).toEqual({ from: today, to: "2027-01-14", days: 28 });
  });
});
