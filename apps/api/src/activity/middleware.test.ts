import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { ACTIONS, firstParam } from "./middleware";

describe("firstParam", () => {
  it("reads the first route param from the path", () => {
    expect(firstParam("/api/shifts/:id", "/api/shifts/shf_1")).toBe("shf_1");
    expect(firstParam("/api/open-shifts/requests/:id/approve", "/api/open-shifts/requests/srq_9/approve")).toBe("srq_9");
    expect(firstParam("/api/tasks", "/api/tasks")).toBeNull();
  });
});

describe("ACTIONS", () => {
  it("covers the scribe portal's writes", () => {
    for (const k of ["POST /api/portal/pickups/:id/claim", "POST /api/portal/shifts/:id/post", "POST /api/portal/time-off", "DELETE /api/portal/time-off/:id", "POST /api/time-off/:id/deny"]) {
      expect(ACTIONS[k]).toBeDefined();
    }
  });
});
