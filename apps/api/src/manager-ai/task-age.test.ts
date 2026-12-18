import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined }));
import { describe, expect, it } from "vitest";
import { taskAgeText } from "./task-age";

describe("task age reminders", () => {
  it("sends one short notification for many tasks", () => {
    expect(taskAgeText([{ title: "Talk to Juliana about Friday", waited: "1 day" }])).toEqual({
      title: "Task open over 24 hours",
      body: "Talk to Juliana about Friday (1 day).",
    });
    const many = Array.from({ length: 4 }, (_, i) => ({ title: `Task ${i + 1}`, waited: "1 day 2 h" }));
    expect(taskAgeText(many)).toEqual({ title: "4 tasks open over 24 hours", body: "Task 1 (1 day 2 h); Task 2 (1 day 2 h); Task 3 (1 day 2 h) and 1 more." });
  });
});
