import { describe, expect, it } from "vitest";
import { rankCandidates, type CandidateFacts } from "./coverage";
import { canSayLate, commutePoints, deriveOpenReason, isYes, milesBetween, shiftIdFromOpenKey, wantsOpenShiftAlert, heldFrom } from "./shift-tools";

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

describe("Float Scribes (OPE8)", () => {
  const ctx = { providerName: "Dr. Lee", divisionId: "d1" };
  it("jump ahead only when none of the division's own scribes can take it", () => {
    const busyHome = { ...base, scribeId: "h", name: "Home", homeDivisionId: "d1", warnings: [{ kind: "conflict" as const, message: "Overlaps" }] };
    const float = { ...base, scribeId: "f", name: "Float", isFloat: true, homeDivisionId: "d2" };
    const other = { ...base, scribeId: "o", name: "Other", homeDivisionId: "d3", pairCount: 10 };
    const ranked = rankCandidates([busyHome, float, other], ctx);
    expect(ranked[0]!.scribeId).toBe("f");
    expect(ranked[0]!.reasons[0]).toBe("Float scribe: this division's own scribes can't take it");

    const freeHome = { ...busyHome, warnings: [] };
    const again = rankCandidates([freeHome, float, other], ctx);
    expect(again[0]!.scribeId).toBe("o");
    expect(again.find((c) => c.scribeId === "f")!.reasons).toContain("Float scribe");
  });
});

describe("commute (PRO7)", () => {
  it("measures miles and only scores same-day gaps", () => {
    // Midtown Manhattan to downtown Brooklyn: about 4 miles.
    expect(Math.round(milesBetween({ lat: 40.754, lng: -73.984 }, { lat: 40.693, lng: -73.99 }))).toBe(4);
    expect(commutePoints(4, true)).toEqual([12, "About 4 mi from the site"]);
    expect(commutePoints(30, true)).toEqual([0, "About 30 mi from the site"]);
    expect(commutePoints(50, true)?.[0]).toBe(-10);
    expect(commutePoints(4, false)?.[0]).toBe(0);
    expect(commutePoints(null, true)).toBeNull();
  });
  it("ranks the nearer scribe first for a same-day gap", () => {
    const ranked = rankCandidates(
      [
        { ...base, scribeId: "far", name: "A", commuteMiles: 45 },
        { ...base, scribeId: "near", name: "B", commuteMiles: 3 },
      ],
      { providerName: "Dr. Lee", divisionId: null, sameDay: true },
    );
    expect(ranked.map((c) => c.scribeId)).toEqual(["near", "far"]);
  });
});

describe("Why it's open (OPE7)", () => {
  it("prefers what is known, most specific first", () => {
    expect(deriveOpenReason({ timeOff: { callOut: false } })).toBe("time_off");
    expect(deriveOpenReason({ timeOff: { callOut: true } })).toBe("call_out");
    expect(deriveOpenReason({ drop: { callOut: true } })).toBe("call_out");
    expect(deriveOpenReason({ regularLeftBefore: true, newProvider: true })).toBe("departure");
    expect(deriveOpenReason({ newProvider: true })).toBe("new_provider");
    expect(deriveOpenReason({})).toBe("other");
    expect(deriveOpenReason({ manual: "other", callOut: true })).toBe("other");
  });
});

describe("Follows (OPE5)", () => {
  it("lets followers hear further ahead and others choose followed-only", () => {
    expect(wantsOpenShiftAlert({ alerts: "all", follows: false, daysAhead: 10, usualDays: 21 })).toBe(true);
    expect(wantsOpenShiftAlert({ alerts: "all", follows: false, daysAhead: 30, usualDays: 21 })).toBe(false);
    expect(wantsOpenShiftAlert({ alerts: "all", follows: true, daysAhead: 30, usualDays: 21 })).toBe(true);
    expect(wantsOpenShiftAlert({ alerts: "followed", follows: false, daysAhead: 1, usualDays: 21 })).toBe(false);
  });
});

describe("small rules", () => {
  it("reads YES in English and Spanish", () => {
    for (const y of ["YES", "yes!", " Y ", "Sí", "si"]) expect(isYes(y)).toBe(true);
    for (const n of ["no", "STOP", "yes please call me", ""]) expect(isYes(n)).toBe(false);
  });
  it("finds the Shift in an open-shift notification key", () => {
    expect(shiftIdFromOpenKey("open:shf_1:2026-12-17")).toBe("shf_1");
    expect(shiftIdFromOpenKey("closure:x")).toBeNull();
  });
  it("allows Running late from 3 hours before until the end", () => {
    const s = { startsAt: "2026-12-17T13:00:00Z", endsAt: "2026-12-17T21:00:00Z" };
    expect(canSayLate(s, Date.parse("2026-12-17T09:59:00Z"))).toBe(false);
    expect(canSayLate(s, Date.parse("2026-12-17T10:00:00Z"))).toBe(true);
    expect(canSayLate(s, Date.parse("2026-12-17T21:00:00Z"))).toBe(false);
  });
  it("holds a reopened Shift for the waitlisted only", () => {
    const hold = { until: "2026-12-17T14:00:00Z", scribeIds: ["a"] };
    const now = Date.parse("2026-12-17T13:00:00Z");
    expect(heldFrom(hold, "b", now)).toBe(true);
    expect(heldFrom(hold, "a", now)).toBe(false);
    expect(heldFrom(hold, "b", Date.parse("2026-12-17T14:01:00Z"))).toBe(false);
  });
});
