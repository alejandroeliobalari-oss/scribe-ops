import { describe, expect, it } from "vitest";
import { scribeChangeEvents, toUtcIso } from "./service";
import { isUntouched } from "./generate";

const row = {
  id: "shf_1", orgId: "org", providerId: "prv", siteId: "site", scribeId: "scr_1" as string | null,
  startsAt: "2027-01-04T13:00:00.000Z", endsAt: "2027-01-04T22:00:00.000Z", status: "assigned" as const,
  fillMode: "request" as const, patternId: "pat", patternStartsAt: "2027-01-04T13:00:00.000Z" as string | null,
  isException: false, openedAt: null, filledAt: null, postedAt: null,
    incentiveCents: null,
    incentiveNote: null,
    precharted: false, notes: null, createdAt: "",
  language: null, genderPreference: null, personalIncentiveCents: null, postNote: null,
  timeOffRequestId: null, coverageOwnerUserId: null, draft: false, closureId: null as string | null, cancelReason: null, cancelNoticeAt: null as string | null, cancelledAt: null as string | null, remote: false, publishedAt: null as string | null,
  openReason: null, openReasonSource: null,
};

describe("scribeChangeEvents", () => {
  it("emits nothing when the scribe is unchanged", () => {
    expect(scribeChangeEvents("s", "a", "a")).toEqual([]);
  });
  it("emits scribe_changed + opened when cleared", () => {
    expect(scribeChangeEvents("s", "a", null)).toEqual([
      { type: "shift.scribe_changed", shiftId: "s", fromScribeId: "a", toScribeId: null },
      { type: "shift.opened", shiftId: "s" },
    ]);
  });
  it("emits scribe_changed + filled when an open shift gets a scribe", () => {
    expect(scribeChangeEvents("s", null, "b").map((e) => e.type)).toEqual(["shift.scribe_changed", "shift.filled"]);
  });
  it("emits only scribe_changed for a swap", () => {
    expect(scribeChangeEvents("s", "a", "b").map((e) => e.type)).toEqual(["shift.scribe_changed"]);
  });
});

describe("isUntouched", () => {
  it("is true for a generated shift as made", () => expect(isUntouched(row, "scr_1")).toBe(true));
  it("is false for exceptions, cancellations, moved shifts and changed scribes", () => {
    expect(isUntouched({ ...row, isException: true }, "scr_1")).toBe(false);
    expect(isUntouched({ ...row, status: "cancelled" } as never, "scr_1")).toBe(false);
    expect(isUntouched({ ...row, startsAt: "2027-01-04T14:00:00.000Z" }, "scr_1")).toBe(false);
    expect(isUntouched({ ...row, scribeId: "scr_9" }, "scr_1")).toBe(false);
    expect(isUntouched({ ...row, scribeId: null, status: "open" } as never, "scr_1")).toBe(false);
  });
});

describe("toUtcIso", () => {
  it("normalises offsets to UTC", () => expect(toUtcIso("2027-01-04T08:00:00-05:00")).toBe("2027-01-04T13:00:00.000Z"));
});
