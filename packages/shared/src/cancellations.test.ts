import { describe, expect, it } from "vitest";
import { describeNotice, noticeOf, summarizeProviderCancellations, type ProviderCancellationRow } from "./cancellations";

const TZ = "America/New_York";

describe("noticeOf", () => {
  // Shift at 8:00 a.m. New York on Dec 21 = 13:00Z.
  const starts = "2026-12-21T13:00:00.000Z";
  it("same day when told that morning", () => {
    expect(noticeOf(starts, "2026-12-21T11:00:00.000Z", TZ)).toEqual({ kind: "same_day", hours: 2 });
  });
  it("same day with 0 hours when told after it started", () => {
    expect(noticeOf(starts, "2026-12-21T15:00:00.000Z", TZ)).toEqual({ kind: "same_day", hours: 0 });
  });
  it("uses the site's local day, not UTC", () => {
    // 9 p.m. New York on Dec 20 is already Dec 21 in UTC: still the prior day.
    expect(noticeOf(starts, "2026-12-21T02:00:00.000Z", TZ)).toEqual({ kind: "prior_day", hours: 11 });
  });
  it("advance from two days ahead", () => {
    expect(noticeOf(starts, "2026-12-18T13:00:00.000Z", TZ)).toEqual({ kind: "advance", hours: 72 });
  });
});

describe("describeNotice", () => {
  it("reads naturally", () => {
    expect(describeNotice({ kind: "same_day", hours: 2 })).toBe("Same day, 2 h notice");
    expect(describeNotice({ kind: "same_day", hours: 0 })).toBe("Same day, after it started");
    expect(describeNotice({ kind: "prior_day", hours: 14.5 })).toBe("Prior day, 15 h notice");
    expect(describeNotice({ kind: "advance", hours: 72 })).toBe("Advance notice, 3 days");
  });
});

describe("summarizeProviderCancellations", () => {
  const row = (providerId: string, notice: ProviderCancellationRow["notice"], hours = 8): ProviderCancellationRow => ({
    shiftId: Math.random().toString(),
    startsAt: "2026-12-21T13:00:00.000Z",
    endsAt: "2026-12-21T21:00:00.000Z",
    siteTimezone: TZ,
    providerId,
    providerName: providerId === "p1" ? "Dr. Lee" : "Dr. Ames",
    siteName: "North",
    scribeName: null,
    noticeAt: null,
    notice,
    hours,
  });
  it("counts by notice per provider, most first", () => {
    const res = summarizeProviderCancellations([
      row("p2", { kind: "advance", hours: 80 }),
      row("p1", { kind: "same_day", hours: 1 }),
      row("p1", { kind: "prior_day", hours: 15 }, 4.5),
      row("p1", null),
    ]);
    expect(res.byProvider.map((p) => p.providerName)).toEqual(["Dr. Lee", "Dr. Ames"]);
    expect(res.byProvider[0]).toMatchObject({ total: 3, sameDay: 1, priorDay: 1, advance: 0, unknown: 1, hours: 20.5 });
    expect(res.totals).toMatchObject({ total: 4, sameDay: 1, priorDay: 1, advance: 1, unknown: 1, hours: 28.5 });
  });
});
