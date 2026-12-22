import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { briefingText, lastMonth } from "./briefing";
import { factsParagraph } from "./scribe-summary";

describe("lastMonth", () => {
  it("gives the previous calendar month, across a year end", () => {
    expect(lastMonth("2027-01-01")).toEqual({ from: "2026-12-01", to: "2026-12-31", label: "December 2026" });
    expect(lastMonth("2027-03-01")).toMatchObject({ from: "2027-02-01", to: "2027-02-28" });
  });
});

describe("briefingText", () => {
  it("lists gaps, departures and what's waiting", () => {
    const { subject, body } = briefingText(
      "Ale Rivera",
      {
        today: "2027-01-04",
        open: ["Tue Jan 5, 08:00-16:00 · North · Dr. Lin"],
        forecast: { asOf: "2027-01-04", weeks: [{ weekStart: "2027-01-04", shifts: 10, open: 1, departing: 2, timeOff: 0, expectedGaps: 3 }], departures: [] },
        leaving: [{ name: "Sam", lda: "2027-01-20" }],
        overtimeHours: 0,
        pending: { pickups: 2, callOuts: 1, tasks: 0, suggestions: 0, timeOff: 0 },
      },
      { name: "Acme Care", appUrl: "https://roster.example" },
    );
    expect(subject).toBe("Acme Care this week: 1 open shift, 2 things waiting");
    expect(body).toContain("Good morning Ale,");
    expect(body).toContain("EXPECTED GAPS, NEXT 4 WEEKS: 3");
    expect(body).toContain("• Sam, last day 2027-01-20");
    expect(body).toContain("• 1 call-out waiting for a chief");
    expect(body).not.toContain("OVERTIME");
  });
});

describe("factsParagraph", () => {
  it("states the record plainly", () => {
    const text = factsParagraph({
      name: "Sam Rivera", startDate: "2026-03-01", lastDayAvailable: null, active: true, inTraining: false, onProbation: false,
      languages: ["Spanish"], since: "2026-03-01", shifts: 120, hours: 960, callOuts: 1, pickups: 14, timeOffRequests: 2, kudos: 3,
      topProviders: ["Dr. Lin"], topSites: ["North"],
    });
    expect(text).toContain("worked 120 shifts (about 960 hours), mostly at North with Dr. Lin");
    expect(text).toContain("called out once");
    expect(text).toContain("They speak Spanish.");
  });
});
