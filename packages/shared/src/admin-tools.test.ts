import { describe, expect, it } from "vitest";
import { DelegationInput, delegationActive, limitsFor, matchRank, normalizeSearch } from "./admin-tools";

describe("search ranking", () => {
  it("ranks exact, prefix, word and contains matches, ignoring accents and case", () => {
    expect(normalizeSearch(" José ")).toBe("jose");
    expect(matchRank("Sam Rivera", "sam rivera")).toBe(0);
    expect(matchRank("Samantha Lee", "sam")).toBe(1);
    expect(matchRank("Dr. Jordan Patel", "patel")).toBe(2);
    expect(matchRank("Northgate", "gate")).toBe(3);
    expect(matchRank("North", "south")).toBeNull();
    expect(matchRank("Anything", " ")).toBeNull();
  });
});

describe("per-division limits", () => {
  it("uses the Division's own limits where set", () => {
    const org = { weeklyHoursLimit: 40, dailyHoursLimit: null };
    expect(limitsFor(org, undefined)).toEqual(org);
    expect(limitsFor(org, { weeklyHoursLimit: 36, dailyHoursLimit: null })).toEqual({ weeklyHoursLimit: 36, dailyHoursLimit: null });
    expect(limitsFor({ weeklyHoursLimit: 40, dailyHoursLimit: 10 }, { weeklyHoursLimit: null, dailyHoursLimit: 12 })).toEqual({ weeklyHoursLimit: 40, dailyHoursLimit: 12 });
  });
});

describe("cover when away", () => {
  it("is active on its first and last day", () => {
    const d = { startsOn: "2027-01-04", endsOn: "2027-01-08" };
    expect(delegationActive(d, "2027-01-04")).toBe(true);
    expect(delegationActive(d, "2027-01-08")).toBe(true);
    expect(delegationActive(d, "2027-01-09")).toBe(false);
  });
  it("refuses an end before the start", () => {
    expect(DelegationInput.safeParse({ toUserId: "u", startsOn: "2027-01-05", endsOn: "2027-01-04" }).success).toBe(false);
  });
});
