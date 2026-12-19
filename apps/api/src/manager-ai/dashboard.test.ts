import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { openByDay } from "./dashboard";
import { fromGoogle } from "./schedule";

describe("open shifts ahead", () => {
  it("counts open and total shifts for each of the next 14 days", () => {
    const days = openByDay(
      [
        { date: "2026-12-18", status: "open" },
        { date: "2026-12-18", status: "assigned" },
        { date: "2026-12-20", status: "open" },
        { date: "2027-01-05", status: "open" },
      ],
      "2026-12-18",
    );
    expect(days).toHaveLength(14);
    expect(days[0]).toEqual({ date: "2026-12-18", open: 1, total: 2 });
    expect(days[2]).toEqual({ date: "2026-12-20", open: 1, total: 1 });
    expect(days.at(-1)!.date).toBe("2026-12-31");
  });
});

describe("today's schedule from Google", () => {
  it("keeps meetings and all-day events, skips cancelled, declined and out-of-office", () => {
    const items = fromGoogle([
      { id: "a", summary: "Site visit North", start: { dateTime: "2026-12-18T15:00:00Z" }, end: { dateTime: "2026-12-18T16:00:00Z" }, hangoutLink: "https://meet.google.com/abc" },
      { id: "b", summary: "Holiday party", start: { date: "2026-12-18" }, end: { date: "2026-12-19" } },
      { id: "c", status: "cancelled", summary: "Old", start: { dateTime: "2026-12-18T15:00:00Z" }, end: { dateTime: "2026-12-18T16:00:00Z" } },
      { id: "d", summary: "Declined", attendees: [{ self: true, responseStatus: "declined" }], start: { dateTime: "2026-12-18T15:00:00Z" }, end: { dateTime: "2026-12-18T16:00:00Z" } },
      { id: "e", eventType: "outOfOffice", start: { dateTime: "2026-12-18T15:00:00Z" }, end: { dateTime: "2026-12-18T16:00:00Z" } },
      { id: "f", start: { dateTime: "2026-12-18T18:00:00Z" }, end: { dateTime: "2026-12-18T18:30:00Z" }, htmlLink: "javascript:alert(1)" },
    ]);
    expect(items.map((i) => i.id)).toEqual(["g:a", "g:b", "g:f"]);
    expect(items[0]).toMatchObject({ title: "Site visit North", link: "https://meet.google.com/abc", allDay: false, source: "google" });
    expect(items[1]).toMatchObject({ allDay: true });
    expect(items[2]).toMatchObject({ title: "Busy", link: null });
  });
});
