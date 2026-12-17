import { describe, expect, it } from "vitest";
import { formatAnnouncement, isSameDayCallOut, localDate, pickupBlock, whatsAppShareUrl, type AnnouncementShift } from "./open-shifts";

const tz = "America/New_York";
const shift = (startsAt: string, endsAt: string, over: Partial<AnnouncementShift> = {}): AnnouncementShift => ({
  startsAt, endsAt, siteTimezone: tz, siteName: "North Clinic", providerName: "Dr. Avery Lin", fillMode: "request", ...over,
});

describe("isSameDayCallOut", () => {
  const start = "2027-01-04T13:00:00.000Z"; // 8:00 AM New York, Mon Jan 4
  it("is a call-out on the shift's own day in site time", () => {
    expect(isSameDayCallOut(start, new Date("2027-01-04T06:00:00Z"), tz)).toBe(true); // 1 AM local
  });
  it("is not a call-out the evening before in site time, even if UTC already rolled over", () => {
    expect(isSameDayCallOut(start, new Date("2027-01-04T03:00:00Z"), tz)).toBe(false); // 10 PM Jan 3 local
  });
  it("uses the site's time zone for the date", () => {
    expect(localDate("2027-01-04T03:00:00Z", tz)).toBe("2027-01-03");
  });
});

describe("formatAnnouncement", () => {
  it("groups by site in time order and marks First Claim", () => {
    const text = formatAnnouncement(
      [
        shift("2027-01-05T12:00:00Z", "2027-01-06T00:00:00Z", { siteName: "Central Hospital ED", providerName: "Dr. Jordan Patel", fillMode: "first_claim" }),
        shift("2027-01-04T13:00:00Z", "2027-01-04T22:00:00Z"),
      ],
      { appUrl: "https://app.example.com/" },
    );
    expect(text).toBe(
      [
        "*Open shifts (2)*",
        "",
        "*North Clinic*",
        "• Mon, Jan 4 · 8:00 AM – 5:00 PM · Dr. Avery Lin",
        "",
        "*Central Hospital ED*",
        "• Tue, Jan 5 · 7:00 AM – 7:00 PM · Dr. Jordan Patel — first to claim gets it",
        "",
        "Request in Roster: https://app.example.com/open-shifts",
      ].join("\n"),
    );
  });
  it("builds a wa.me link with the text encoded", () => {
    expect(whatsAppShareUrl("*Open* & go")).toBe("https://wa.me/?text=*Open*%20%26%20go");
  });
});

describe("pickupBlock", () => {
  const ok = { active: true, soloFrom: null, onProbation: false };
  it("lets active scribes past training pick up", () => {
    expect(pickupBlock(ok, "2027-01-04")).toBeNull();
    expect(pickupBlock({ ...ok, soloFrom: "2027-01-04" }, "2027-01-04")).toBeNull();
  });
  it("blocks scribes in training until their solo day", () => {
    expect(pickupBlock({ ...ok, soloFrom: "2027-01-05" }, "2027-01-04")).toBe("in_training");
  });
  it("blocks scribes on probation and inactive scribes", () => {
    expect(pickupBlock({ ...ok, onProbation: true }, "2027-01-04")).toBe("on_probation");
    expect(pickupBlock({ ...ok, active: false }, "2027-01-04")).toBe("inactive");
  });
});
