import { describe, expect, it } from "vitest";
import { bounceError, bouncedRecipient, channelsFor, deliveryReason, DEFAULT_NOTIFICATION_PREFS, describeSegment, nextSevenAm, templateReply } from "./messaging";

const all = { push: true, email: true, sms: true };

describe("channelsFor", () => {
  it("always keeps the bell, and push by default", () => {
    expect(channelsFor("open_shift", false, DEFAULT_NOTIFICATION_PREFS, all)).toEqual(["in_app", "push"]);
  });
  it("texts only urgent notifications, and only to people who opted in", () => {
    const optedIn = { ...DEFAULT_NOTIFICATION_PREFS, sms: true };
    expect(channelsFor("open_shift", true, DEFAULT_NOTIFICATION_PREFS, all)).not.toContain("sms");
    expect(channelsFor("open_shift", false, optedIn, all)).not.toContain("sms");
    expect(channelsFor("open_shift", true, optedIn, all)).toContain("sms");
    expect(channelsFor("open_shift", true, optedIn, { ...all, sms: false })).not.toContain("sms");
  });
  it("muted kinds stay in the bell only", () => {
    const p = { ...DEFAULT_NOTIFICATION_PREFS, email: true, sms: true, muted: ["open_shift" as const] };
    expect(channelsFor("open_shift", true, p, all)).toEqual(["in_app"]);
  });
});

describe("bouncedRecipient", () => {
  it("reads X-Failed-Recipients", () => {
    expect(bouncedRecipient({ "X-Failed-Recipients": "Taylor@Gmial.com" }, "")).toBe("taylor@gmial.com");
  });
  it("falls back to Gmail's snippet", () => {
    expect(bouncedRecipient({}, "Address not found Your message wasn't delivered to taylor@gmial.com because the address couldn't be found")).toBe("taylor@gmial.com");
  });
  it("returns null for other mail", () => {
    expect(bouncedRecipient({}, "Thanks for the update")).toBeNull();
  });
});

describe("templateReply", () => {
  it("confirms a pickup that went to the sender", () => {
    expect(templateReply({ scribeFirstName: "Sam", kind: "pick_up", taskStatus: "done", shiftLabel: "Fri Jan 8", shiftScribeIsSender: true })).toBe(
      "Hi Sam, you're confirmed for the shift (Fri Jan 8). Thanks for picking it up!",
    );
  });
  it("says when someone else got it", () => {
    expect(templateReply({ scribeFirstName: null, kind: "pick_up", taskStatus: "done", shiftLabel: null, shiftScribeIsSender: false })).toContain("already been covered");
  });
});

describe("segments and reminders", () => {
  it("describes a departing segment", () => {
    expect(describeSegment({ kind: "departing", month: "2027-03" })).toBe("Scribes leaving in March 2027");
  });
  it("next 7 am is tomorrow once 7 has passed", () => {
    const at = nextSevenAm(new Date(2027, 0, 5, 9, 30));
    expect([at.getDate(), at.getHours()]).toEqual([6, 7]);
    expect(nextSevenAm(new Date(2027, 0, 5, 6, 0)).getDate()).toBe(5);
  });
});

describe("deliveryReason (CHT11)", () => {
  it("says why an email didn't arrive and what fixes it", () => {
    expect(deliveryReason({ status: "bounced", error: "550 5.1.1 The email account that you tried to reach does not exist" })).toEqual({
      reason: "The address doesn't exist. Check it for a typo.",
      fix: "fix_address",
    });
    expect(deliveryReason({ status: "bounced", error: "552 5.2.2 The recipient's mailbox is full" }).fix).toBe("retry");
    expect(deliveryReason({ status: "failed", error: "invalid email address: taylor@" }).fix).toBe("fix_address");
    expect(deliveryReason({ status: "needs_manual", error: null }).fix).toBe("connect");
    expect(deliveryReason({ status: "failed", error: "Gmail 429 rate limit exceeded" }).reason).toMatch(/sending limit/);
    expect(deliveryReason({ status: "failed", error: "something else" }).fix).toBe("retry");
  });
  it("words a bounce from the start of the bounce message", () => {
    expect(bounceError("Address not found Your message wasn't delivered to taylor@gmial.com because the address couldn't be found")).toBe(
      "Bounced: The address doesn't exist. Check it for a typo.",
    );
    expect(bounceError("Delivery incomplete")).toBe("Bounced: the address may be wrong or the mailbox is full.");
  });
});
