import { describe, expect, it } from "vitest";
import { ClosureInput, CopyInput, cleanViewParams, closureCovers, endOfMonth, gapMinutes, snapshotOf } from "./calendar";

describe("closureCovers", () => {
  const holiday = { startDate: "2026-11-26", endDate: "2026-11-27", siteId: null, providerId: null };
  it("covers every Site and Provider on its days", () => {
    expect(closureCovers(holiday, { date: "2026-11-26", siteId: "a", providerId: "p" })).toBe(true);
    expect(closureCovers(holiday, { date: "2026-11-28", siteId: "a", providerId: "p" })).toBe(false);
  });
  it("limits to a Site or a Provider when set", () => {
    expect(closureCovers({ ...holiday, siteId: "a" }, { date: "2026-11-26", siteId: "b", providerId: "p" })).toBe(false);
    expect(closureCovers({ ...holiday, providerId: "p" }, { date: "2026-11-27", siteId: "b", providerId: "p" })).toBe(true);
    expect(closureCovers({ ...holiday, providerId: "p" }, { date: "2026-11-27", siteId: "b", providerId: "q" })).toBe(false);
  });
});

describe("ClosureInput", () => {
  it("needs a Provider for out of office and a Site for a closure", () => {
    expect(ClosureInput.safeParse({ kind: "provider_out", name: "Vacation", startDate: "2027-01-04", endDate: "2027-01-08" }).success).toBe(false);
    expect(ClosureInput.safeParse({ kind: "site_closure", name: "Renovation", startDate: "2027-01-04", endDate: "2027-01-04" }).success).toBe(false);
    expect(ClosureInput.parse({ kind: "holiday", name: "New Year", startDate: "2027-01-01", endDate: "2027-01-01" }).affected).toBe("cancel");
  });
  it("rejects an end before the start", () => {
    expect(ClosureInput.safeParse({ kind: "holiday", name: "x", startDate: "2027-01-02", endDate: "2027-01-01" }).success).toBe(false);
  });
});

describe("CopyInput", () => {
  it("copies a day or a week at most", () => {
    expect(CopyInput.safeParse({ from: "2027-01-04", to: "2027-01-10", targetStart: "2027-01-11" }).success).toBe(true);
    expect(CopyInput.safeParse({ from: "2027-01-04", to: "2027-01-11", targetStart: "2027-01-18" }).success).toBe(false);
  });
});

describe("helpers", () => {
  it("endOfMonth", () => {
    expect(endOfMonth("2027-02-10")).toBe("2027-02-28");
    expect(endOfMonth("2028-02-01")).toBe("2028-02-29");
    expect(endOfMonth("2026-12-17")).toBe("2026-12-31");
  });
  it("gapMinutes", () => {
    expect(gapMinutes({ endsAt: "2027-01-04T17:00:00Z" }, { startsAt: "2027-01-04T17:20:00Z" })).toBe(20);
    expect(gapMinutes({ endsAt: "2027-01-04T17:00:00Z" }, { startsAt: "2027-01-04T16:00:00Z" })).toBe(-60);
  });
  it("cleanViewParams keeps only filter keys, in a fixed order", () => {
    expect(cleanViewParams("date=2027-01-04&scribe=s1&site=a&tab=patterns")).toBe("site=a&scribe=s1");
  });
  it("snapshotOf", () => {
    expect(snapshotOf({ id: "s", providerId: "p", siteId: "a", scribeId: null, startsAt: "x", endsAt: "y", status: "cancelled" }).cancelled).toBe(true);
  });
});
