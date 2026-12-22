import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { nextWeek, previewDue, scheduleLines, weekRange } from "./preview";
import { smsText, toE164 } from "./sms";
import { clinicNoticeText } from "./clinic";
import { segmentAllowed } from "./segments";
import { looksLikePatientInfo } from "./guard";
import { inboundTexts, validSignature } from "../whatsapp/business";

describe("provider weekly preview", () => {
  it("covers the next Sunday-to-Saturday week", () => {
    expect(nextWeek("2027-01-08")).toEqual({ from: "2027-01-10", to: "2027-01-16" }); // a Friday
    expect(nextWeek("2027-01-10")).toEqual({ from: "2027-01-17", to: "2027-01-23" }); // a Sunday
    expect(weekRange("2027-01-10", "2027-01-16")).toBe("Jan 10 – Jan 16");
  });
  it("is due on the chosen weekday from the chosen hour (org time)", () => {
    // Friday Jan 8 2027, 12:30 in New York = 17:30 UTC.
    expect(previewDue(new Date("2027-01-08T17:30:00Z"), 5, 12, "America/New_York")).toBe(true);
    expect(previewDue(new Date("2027-01-08T15:30:00Z"), 5, 12, "America/New_York")).toBe(false);
    expect(previewDue(new Date("2027-01-09T17:30:00Z"), 5, 12, "America/New_York")).toBe(false);
  });
  it("uses each company's own zone: noon Friday Pacific is 20:00 UTC", () => {
    expect(previewDue(new Date("2027-01-08T17:30:00Z"), 5, 12, "America/Los_Angeles")).toBe(false);
    expect(previewDue(new Date("2027-01-08T20:00:00Z"), 5, 12, "America/Los_Angeles")).toBe(true);
  });
  it("lists shifts in order and names unassigned ones", () => {
    const text = scheduleLines([
      { startsAt: "2027-01-12T13:00:00Z", endsAt: "2027-01-12T22:00:00Z", siteName: "North", timezone: "America/New_York", scribeName: null },
      { startsAt: "2027-01-11T13:00:00Z", endsAt: "2027-01-11T22:00:00Z", siteName: "North", timezone: "America/New_York", scribeName: "Taylor Kim" },
    ]);
    expect(text.split("\n")).toEqual([
      "Monday, Jan 11 · 8:00 AM – 5:00 PM · North · Taylor Kim",
      "Tuesday, Jan 12 · 8:00 AM – 5:00 PM · North · scribe not yet assigned",
    ]);
  });
});

describe("sms", () => {
  it("normalises US numbers", () => {
    expect(toE164("(555) 123-4567")).toBe("+15551234567");
    expect(toE164("1 555 123 4567")).toBe("+15551234567");
    expect(toE164("+44 20 7946 0958")).toBe("+442079460958");
    expect(toE164("123")).toBeNull();
  });
  it("adds the link and opt-out line, and stays short", () => {
    const t = smsText("Acme Care", "New open shift", "x".repeat(500), "/open-shifts", "https://roster.example");
    expect(t.length).toBeLessThanOrEqual(300);
    expect(t.endsWith("https://roster.example/open-shifts Reply STOP to opt out.")).toBe(true);
  });
});

describe("clinic notices", () => {
  it("names the new scribe, or says the shift is uncovered", () => {
    const base = { providerName: "Dr. Lin", siteName: "North", date: "Monday, Jan 11", time: "8:00 AM – 5:00 PM", contactName: "Pat Doe", admin: "Ale" };
    expect(clinicNoticeText({ ...base, scribeName: "Taylor Kim" }).body).toContain("Taylor Kim will be scribing for Dr. Lin");
    expect(clinicNoticeText({ ...base, scribeName: null }).subject).toBe("Dr. Lin has no scribe yet on Monday, Jan 11");
  });
});

describe("segments", () => {
  it("lets a Chief Scribe message only their own Divisions", () => {
    const chief = { divisionIds: ["d1"] };
    expect(segmentAllowed(chief, { kind: "division", divisionIds: ["d1"] })).toBe(true);
    expect(segmentAllowed(chief, { kind: "division", divisionIds: ["d2"] })).toBe(false);
    expect(segmentAllowed(chief, { kind: "all" })).toBe(false);
    expect(segmentAllowed({ divisionIds: null }, { kind: "all" })).toBe(true);
  });
});

describe("patient info guard", () => {
  it("flags record numbers and birth dates", () => {
    expect(looksLikePatientInfo("Pt MRN 1234567 was late")).toBe(true);
    expect(looksLikePatientInfo("DOB 01/02/1960")).toBe(true);
    expect(looksLikePatientInfo("Running 10 minutes late, sorry!")).toBe(false);
  });
});

describe("whatsapp business webhook", () => {
  it("checks Meta's signature", async () => {
    const body = '{"a":1}';
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("s3cret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(await validSignature("s3cret", body, `sha256=${sig}`)).toBe(true);
    expect(await validSignature("s3cret", body + " ", `sha256=${sig}`)).toBe(false);
    expect(await validSignature("s3cret", body, undefined)).toBe(false);
  });
  it("keeps only text messages", () => {
    const body = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "pn1" },
                messages: [
                  { id: "m1", from: "15551234567", type: "text", text: { body: "Can I pick up Friday?" } },
                  { id: "m2", from: "15551234567", type: "image" },
                ],
                statuses: [{ id: "s1" }],
              },
            },
          ],
        },
      ],
    };
    expect(inboundTexts(body)).toEqual([{ id: "m1", from: "15551234567", text: "Can I pick up Friday?", phoneNumberId: "pn1" }]);
  });
});
