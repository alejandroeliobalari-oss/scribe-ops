import { describe, expect, it } from "vitest";
import { buildIcs, icsText } from "./feed";

describe("calendar feed", () => {
  const ics = buildIcs(
    "Sam Rivera",
    [
      {
        id: "shf_1",
        startsAt: "2027-01-05T13:00:00.000Z",
        endsAt: "2027-01-05T21:00:00.000Z",
        status: "assigned",
        providerName: "Dr. Lee",
        siteName: "Main Clinic",
        address: "1 Main St, Suite 2",
        entrance: "East door",
        parking: null,
        precharted: true,
      },
      { id: "shf_2", startsAt: "2027-01-06T13:00:00Z", endsAt: "2027-01-06T21:00:00Z", status: "cancelled", providerName: "Dr. Kim", siteName: "North", address: null, entrance: null, parking: null, precharted: false },
    ],
    new Date("2026-12-17T00:00:00Z"),
  );
  it("is a valid calendar with one event per shift", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("UID:shf_1@roster");
    expect(ics).toContain("DTSTART:20270105T130000Z");
    expect(ics).toContain("DTEND:20270105T210000Z");
    expect(ics).toContain("LOCATION:Main Clinic\\, 1 Main St\\, Suite 2");
  });
  it("marks cancelled shifts", () => expect(ics).toContain("STATUS:CANCELLED"));
  it("escapes text", () => expect(icsText("a;b,c\nd\\e")).toBe("a\\;b\\,c\\nd\\\\e"));
  it("folds long lines", () => {
    for (const line of buildIcs("x".repeat(200), []).split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
  });
});
