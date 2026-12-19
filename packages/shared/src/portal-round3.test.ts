import { describe, expect, it } from "vitest";
import {
  CheckOutInput,
  MoreHoursInput,
  ShoutOutInput,
  byForYou,
  countIssues,
  directionsUrl,
  forYou,
  moreHoursLabel,
  wantsMoreHoursOn,
  type ForYouFacts,
} from "./portal-round3";
import { rankCandidates, type CandidateFacts } from "./coverage";

const base: ForYouFacts = {
  followedProvider: false,
  followedSite: false,
  pastWithProvider: 0,
  providerName: "Dr. Ruiz",
  preferenceFit: null,
  commuteMiles: null,
  heldForMe: false,
  conflict: false,
};

describe("forYou (SCR1)", () => {
  it("gives nothing when nothing matches", () => {
    expect(forYou(base)).toEqual({ score: 0, reasons: [] });
  });

  it("ranks a followed provider I know, near home, above a plain shift, with reasons best first", () => {
    const r = forYou({ ...base, followedProvider: true, pastWithProvider: 4, commuteMiles: 6.4, preferenceFit: 1 });
    expect(r.reasons).toEqual(["You follow this provider", "Fits your days and hours", "Worked with Dr. Ruiz 4×"]);
    expect(r.score).toBeGreaterThan(forYou({ ...base, commuteMiles: 6 }).score);
  });

  it("caps past work and keeps at most three reasons", () => {
    const r = forYou({ ...base, heldForMe: true, followedSite: true, pastWithProvider: 40, preferenceFit: 1, commuteMiles: 3 });
    expect(r.reasons).toHaveLength(3);
    expect(r.reasons[0]).toBe("Held for you");
    expect(forYou({ ...base, pastWithProvider: 40 }).score).toBe(30);
  });

  it("sinks a clash without showing it as a reason", () => {
    const r = forYou({ ...base, followedProvider: true, conflict: true });
    expect(r.score).toBeLessThan(0);
    expect(r.reasons).toEqual(["You follow this provider"]);
  });

  it("orders by score, then soonest", () => {
    const a = { startsAt: "2026-12-20T13:00:00Z", forYou: { score: 10, reasons: [] } };
    const b = { startsAt: "2026-12-21T13:00:00Z", forYou: { score: 40, reasons: [] } };
    const c = { startsAt: "2026-12-19T13:00:00Z", forYou: { score: 10, reasons: [] } };
    expect([a, b, c].sort(byForYou)).toEqual([b, c, a]);
  });
});

describe("more hours (SCR2)", () => {
  const m = { from: "2026-12-20", until: "2026-12-31", maxExtraHours: 8, since: "2026-12-19T00:00:00Z" };
  it("covers dates inside the range only", () => {
    expect(wantsMoreHoursOn(m, "2026-12-19")).toBe(false);
    expect(wantsMoreHoursOn(m, "2026-12-20")).toBe(true);
    expect(wantsMoreHoursOn(m, "2027-01-01")).toBe(false);
    expect(wantsMoreHoursOn({ ...m, from: null, until: null }, "2030-01-01")).toBe(true);
    expect(wantsMoreHoursOn(null, "2026-12-20")).toBe(false);
  });
  it("labels the wish for managers", () => {
    expect(moreHoursLabel(m)).toBe("Wants more hours Dec 20 to Dec 31 (up to 8 h a week extra)");
    expect(moreHoursLabel({ ...m, from: null, until: null, maxExtraHours: null })).toBe("Wants more hours");
  });
  it("refuses an end before the start", () => {
    expect(MoreHoursInput.safeParse({ on: true, from: "2026-12-31", until: "2026-12-01" }).success).toBe(false);
    expect(MoreHoursInput.parse({ on: false })).toEqual({ on: false, from: null, until: null, maxExtraHours: null });
  });

  const facts = (id: string, wants: boolean, overtime = false): CandidateFacts => ({
    scribeId: id,
    name: id,
    blocked: null,
    warnings: overtime ? [{ kind: "overtime_week", message: "Over 40 h" }] : [],
    pref: null,
    pairCount: 0,
    trainedAtSite: true,
    onStandby: false,
    weekHours: 0,
    homeDivisionId: null,
    requested: false,
    wantsMoreHours: wants,
  });
  it("puts Scribes who want more hours first in Smart Assign, unless it means overtime", () => {
    const ranked = rankCandidates([facts("Ann", false), facts("Bea", true)], { providerName: "Dr. Ruiz", divisionId: null });
    expect(ranked.map((c) => c.name)).toEqual(["Bea", "Ann"]);
    expect(ranked[0]!.wantsMoreHours).toBe(true);
    expect(ranked[0]!.reasons).toContain("Wants more hours");
    const ot = rankCandidates([facts("Bea", true, true)], { providerName: "Dr. Ruiz", divisionId: null });
    expect(ot[0]!.reasons).not.toContain("Wants more hours");
  });
});

describe("check-out (SCR3)", () => {
  it("accepts all good, and needs a note for something else", () => {
    expect(CheckOutInput.parse({}).issues).toEqual([]);
    expect(CheckOutInput.safeParse({ issues: ["other"] }).success).toBe(false);
    expect(CheckOutInput.safeParse({ issues: ["other"], note: "Clinic moved rooms" }).success).toBe(true);
    expect(CheckOutInput.safeParse({ issues: ["lunch"] }).success).toBe(false);
  });
  it("refuses patient information in the note", () => {
    expect(CheckOutInput.safeParse({ issues: ["ehr_down"], note: "Patient MRN 12345678 chart wouldn't load" }).success).toBe(false);
  });
  it("counts issues", () => {
    expect(countIssues([{ issues: ["ehr_down", "provider_late"] }, { issues: ["ehr_down"] }, { issues: [] }])).toEqual({
      provider_late: 1,
      ehr_down: 2,
      left_early: 0,
      other: 0,
    });
  });
});

describe("directions (SCR4)", () => {
  it("opens Google Maps on Android and Apple Maps on iPhone", () => {
    const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
    expect(directionsUrl("1 Main St, Miami FL", android)).toBe("https://www.google.com/maps/dir/?api=1&destination=1%20Main%20St%2C%20Miami%20FL");
    expect(directionsUrl("1 Main St", iphone)).toBe("https://maps.apple.com/?daddr=1%20Main%20St");
    expect(directionsUrl("1 Main St")).toContain("google.com/maps");
  });
});

describe("shout-outs (SCR5)", () => {
  it("needs a short message without patient information", () => {
    expect(ShoutOutInput.safeParse({ scribeId: "scr_1", message: "Thanks for Friday!" }).success).toBe(true);
    expect(ShoutOutInput.safeParse({ scribeId: "scr_1", message: "" }).success).toBe(false);
    expect(ShoutOutInput.safeParse({ scribeId: "scr_1", message: "x".repeat(281) }).success).toBe(false);
  });
});
