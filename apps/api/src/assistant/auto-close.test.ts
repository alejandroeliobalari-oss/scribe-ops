import { describe, expect, it, vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { closeReason } from "./auto-close";

const task = { createdAt: "2027-01-04T10:00:00.000Z", scribeId: "scr_sam" };

describe("auto-close linked tasks", () => {
  it("closes when the shift is gone, cancelled or filled after the task", () => {
    expect(closeReason(task, undefined, [])).toBe("the shift was cancelled or deleted");
    expect(closeReason(task, { status: "cancelled", filledAt: null, scribeName: null }, [])).toBe("the shift was cancelled or deleted");
    expect(closeReason(task, { status: "assigned", filledAt: "2027-01-04T11:00:00.000Z", scribeName: "Jordan Lee" }, [])).toBe("the shift was filled by Jordan Lee");
  });

  it("leaves it open when the shift was already filled before the task, or nothing was decided", () => {
    expect(closeReason(task, { status: "assigned", filledAt: "2027-01-01T09:00:00.000Z", scribeName: "Sam Rivera" }, [])).toBeNull();
    const pending = { kind: "drop" as const, scribeId: "scr_sam", status: "pending", createdAt: "2027-01-04T11:00:00.000Z" };
    expect(closeReason(task, { status: "assigned", filledAt: null, scribeName: "Sam" }, [pending])).toBeNull();
  });

  it("closes when that scribe's request made after the task is decided, not someone else's", () => {
    const shift = { status: "open" as const, filledAt: null, scribeName: null };
    const other = { kind: "pickup" as const, scribeId: "scr_other", status: "denied", createdAt: "2027-01-04T11:00:00.000Z" };
    expect(closeReason(task, shift, [other])).toBeNull();
    expect(closeReason(task, shift, [{ ...other, scribeId: "scr_sam" }])).toBe("the pickup request was denied");
    expect(closeReason({ ...task, scribeId: null }, shift, [other])).toBe("the pickup request was denied");
  });
});
