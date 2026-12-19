import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { travelWarnings } from "./warnings";

const other = { id: "o", startsAt: "2027-01-04T13:00:00Z", endsAt: "2027-01-04T17:00:00Z", timezone: "UTC", label: "Dr. Lee", siteId: "a", siteName: "North" };

describe("travelWarnings", () => {
  it("warns when back-to-back Shifts at different Sites leave too little time", () => {
    const c = { id: "c", startsAt: "2027-01-04T17:15:00Z", endsAt: "2027-01-04T21:00:00Z", timezone: "UTC", siteId: "b" };
    expect(travelWarnings(c, [other], 30).map((w) => w.kind)).toEqual(["travel"]);
    expect(travelWarnings(c, [other], 15)).toEqual([]);
    expect(travelWarnings(c, [other], null)).toEqual([]);
  });
  it("ignores the same Site and overlaps (those are conflicts)", () => {
    expect(travelWarnings({ id: "c", startsAt: "2027-01-04T17:00:00Z", endsAt: "2027-01-04T20:00:00Z", timezone: "UTC", siteId: "a" }, [other], 30)).toEqual([]);
    expect(travelWarnings({ id: "c", startsAt: "2027-01-04T16:00:00Z", endsAt: "2027-01-04T20:00:00Z", timezone: "UTC", siteId: "b" }, [other], 30)).toEqual([]);
  });
});
