import { describe, expect, it } from "vitest";
import { changeLink, snoozeUntil, zonedInstant } from "./follow-up";
import { NOTIFICATION_KINDS } from "./activity";
import { channelsFor, DEFAULT_NOTIFICATION_PREFS, goesInDigest, MANAGER_KINDS, NOTIFICATION_KIND_GROUP, NOTIFICATION_KIND_LABELS, quietUntil, SCRIBE_KINDS } from "./messaging";

const NY = "America/New_York";
const all = { push: true, email: true, sms: true };

describe("My notifications (EVE8)", () => {
  it("lists, labels and groups every kind", () => {
    for (const k of NOTIFICATION_KINDS) {
      expect(NOTIFICATION_KIND_LABELS[k], k).toBeTruthy();
      expect(NOTIFICATION_KIND_GROUP[k], k).toBeTruthy();
      expect(MANAGER_KINDS.includes(k) || SCRIBE_KINDS.includes(k), k).toBe(true);
    }
  });

  it("turns one channel off for one kind", () => {
    const p = { ...DEFAULT_NOTIFICATION_PREFS, email: true, off: { push: ["kudos" as const], email: [], sms: [] } };
    expect(channelsFor("kudos", false, p, all)).toEqual(["in_app", "email"]);
    expect(channelsFor("notice", false, p, all)).toEqual(["in_app", "push", "email"]);
  });

  it("never lets an urgent kind go quiet on the phone", () => {
    const p = { ...DEFAULT_NOTIFICATION_PREFS, push: false, muted: ["call_out" as const], off: { push: ["call_out" as const], email: [], sms: [] } };
    expect(channelsFor("call_out", true, p, all)).toContain("push");
  });

  it("holds non-urgent emails for the daily email", () => {
    const p = { ...DEFAULT_NOTIFICATION_PREFS, email: true, digest: true };
    expect(channelsFor("kudos", false, p, all)).not.toContain("email");
    expect(goesInDigest("kudos", false, p)).toBe(true);
    expect(channelsFor("open_shift", true, p, all)).toContain("email");
    expect(goesInDigest("open_shift", true, p)).toBe(false);
  });

  it("works out quiet hours across midnight", () => {
    const p = { quietStart: "22:00", quietEnd: "07:00" };
    // 11 PM New York (winter) = 04:00 UTC next day.
    expect(quietUntil(p, new Date("2026-12-20T04:00:00Z"), NY)?.toISOString()).toBe("2026-12-20T12:00:00.000Z");
    expect(quietUntil(p, new Date("2026-12-20T15:00:00Z"), NY)).toBeNull();
    expect(quietUntil({ quietStart: "09:00", quietEnd: "09:00" }, new Date(), NY)).toBeNull();
  });
});

describe("Snooze (EVE9)", () => {
  it("picks sensible wake-up times in org time", () => {
    // Saturday Dec 19, 2026, 10:00 New York.
    const sat = new Date("2026-12-19T15:00:00Z");
    expect(snoozeUntil("later_today", sat, NY).toISOString()).toBe("2026-12-19T18:00:00.000Z");
    expect(snoozeUntil("tomorrow", sat, NY).toISOString()).toBe("2026-12-20T13:00:00.000Z");
    expect(snoozeUntil("next_week", sat, NY).toISOString()).toBe("2026-12-21T13:00:00.000Z");
    // 8 PM: "later today" would be 11 PM, so it waits for the morning.
    expect(snoozeUntil("later_today", new Date("2026-12-20T01:00:00Z"), NY).toISOString()).toBe("2026-12-20T13:00:00.000Z");
    // Summer time.
    expect(zonedInstant("2027-07-01", 8, NY).toISOString()).toBe("2027-07-01T12:00:00.000Z");
  });
});

describe("What changed (EVE3)", () => {
  it("links each change to where it shows", () => {
    expect(changeLink("calendar", "shift", "shf_1")).toBe("/?shift=shf_1");
    expect(changeLink("open_shifts", "shift_request", "shf_1")).toBe("/open-shifts");
    expect(changeLink("tasks", "task", "tsk_1")).toBe("/tasks?task=tsk_1");
  });
});
