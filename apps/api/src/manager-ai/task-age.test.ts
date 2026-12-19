import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { deadlineText, taskAgeText } from "./task-age";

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

describe("task deadline reminders", () => {
  it("words due-soon and overdue notifications", () => {
    expect(deadlineText([{ title: "Call Juliana", due: "due 3:00\u00a0PM" }], false)).toEqual({ title: "A task is due soon", body: "Call Juliana (due 3:00\u00a0PM)." });
    expect(deadlineText([{ title: "A", due: "was due today" }, { title: "B", due: "was due today" }], true).title).toBe("2 tasks are past their deadline");
  });
});
