import { describe, expect, it } from "vitest";
import {
  describeDevice,
  exitSurveyDue,
  ExitSurveyInput,
  feedbackTaskText,
  HandoffNoteInput,
  payCalendar,
  PhotoInput,
  PortalDocumentInput,
  pulseGroup,
  summarizeExitSurveys,
  weekAfterSunday,
  weeklyEmailDue,
  WorkHistoryQuery,
  DEFAULT_PORTAL_SETTINGS,
} from "./scribe-portal";

describe("Sunday schedule email (POR2)", () => {
  it("covers Monday to Sunday after the Sunday it is sent", () => {
    expect(weekAfterSunday("2026-12-20")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  });
  it("is due on Sunday from the chosen hour only", () => {
    expect(weeklyEmailDue("2026-12-20", 17, DEFAULT_PORTAL_SETTINGS)).toBe(true);
    expect(weeklyEmailDue("2026-12-20", 16, DEFAULT_PORTAL_SETTINGS)).toBe(false);
    expect(weeklyEmailDue("2026-12-21", 18, DEFAULT_PORTAL_SETTINGS)).toBe(false);
    expect(weeklyEmailDue("2026-12-20", 20, { ...DEFAULT_PORTAL_SETTINGS, weeklyEmailOn: false })).toBe(false);
  });
});

describe("pulse anonymity (POR7)", () => {
  it("hides a group below the minimum", () => {
    expect(pulseGroup("d1", "North", { 4: 2, 5: 2 }, 5)).toEqual({ key: "d1", name: "North", responses: 4, average: null, counts: null });
  });
  it("shows counts and the average once enough answered", () => {
    expect(pulseGroup("d1", "North", { 3: 1, 4: 2, 5: 2 }, 5)).toEqual({ key: "d1", name: "North", responses: 5, average: 4.2, counts: [0, 0, 1, 2, 2] });
  });
});

describe("exit survey (POR8)", () => {
  const s = { lastDayAvailable: "2027-01-15", ldaConfirmedAt: "2026-12-10T00:00:00Z" };
  it("is due once the LDA is confirmed, until two weeks after it", () => {
    expect(exitSurveyDue(s, "2026-12-17", [])).toBe(true);
    expect(exitSurveyDue(s, "2027-01-29", [])).toBe(true);
    expect(exitSurveyDue(s, "2027-01-30", [])).toBe(false);
  });
  it("isn't due without a confirmed LDA or once answered for that LDA", () => {
    expect(exitSurveyDue({ ...s, ldaConfirmedAt: null }, "2026-12-17", [])).toBe(false);
    expect(exitSurveyDue(s, "2026-12-17", ["2027-01-15"])).toBe(false);
    // A new LDA (they stayed, then left later) asks again.
    expect(exitSurveyDue(s, "2026-12-17", ["2026-06-01"])).toBe(true);
  });
  it("refuses patient information in the free text", () => {
    expect(ExitSurveyInput.safeParse({ declined: false, reason: "school", recommend: 4, change: "More notice before schedule changes" }).success).toBe(true);
    expect(ExitSurveyInput.safeParse({ declined: false, reason: "school", recommend: 4, change: "Patient MRN 12345678 was rude" }).success).toBe(false);
  });
  it("summarizes reasons and the average", () => {
    const row = (reason: "school" | "pay", recommend: number) => ({ id: "x", scribeId: "s", scribeName: "S", lastDayAvailable: "2027-01-01", reason, recommend, change: null, createdAt: "" });
    const sum = summarizeExitSurveys([row("school", 5), row("pay", 2), row("school", 4)], 1);
    expect(sum.reasons).toEqual([{ reason: "school", count: 2 }, { reason: "pay", count: 1 }]);
    expect(sum.averageRecommend).toBe(3.7);
    expect(sum.declined).toBe(1);
  });
});

describe("pay calendar (POR12)", () => {
  const rules = { payPeriodAnchor: "2026-01-04", payPeriodDays: 14 };
  const cutoff = (end: string) => `${end}T23:59`;
  it("lists the current period and the next ones with pay dates", () => {
    const rows = payCalendar("2026-12-17", rules, 6, 3, cutoff);
    expect(rows.map((r) => [r.start, r.end, r.payDate, r.current])).toEqual([
      ["2026-12-06", "2026-12-19", "2026-12-25", true],
      ["2026-12-20", "2027-01-02", "2027-01-08", false],
      ["2027-01-03", "2027-01-16", "2027-01-22", false],
    ]);
    expect(rows[0]!.cutoffAt).toBe("2026-12-19T23:59");
  });
  it("keeps the previous period until its pay date", () => {
    expect(payCalendar("2026-12-22", rules, 6, 1, cutoff).map((r) => [r.start, r.current])).toEqual([
      ["2026-12-06", false],
      ["2026-12-20", true],
    ]);
    expect(payCalendar("2026-12-26", rules, 6, 1, cutoff).map((r) => r.start)).toEqual(["2026-12-20"]);
  });
});

describe("inputs", () => {
  it("handoff notes refuse patient information", () => {
    expect(HandoffNoteInput.safeParse({ body: "Likes the HPI in bullet points; reviews notes at lunch." }).success).toBe(true);
    expect(HandoffNoteInput.safeParse({ body: "DOB 01/02/1980 patient was late" }).success).toBe(false);
  });
  it("documents take https links or a short page", () => {
    expect(PortalDocumentInput.safeParse({ kind: "link", title: "Handbook", category: "handbook", url: "https://example.com/h" }).success).toBe(true);
    expect(PortalDocumentInput.safeParse({ kind: "link", title: "Handbook", category: "handbook", url: "http://example.com/h" }).success).toBe(false);
    expect(PortalDocumentInput.safeParse({ kind: "page", title: "Clocking in", category: "workday", body: "Open Workday, tap Time." }).success).toBe(true);
  });
  it("photos must be a small image data URL", () => {
    expect(PhotoInput.safeParse({ dataUrl: "data:image/jpeg;base64,AAAA" }).success).toBe(true);
    expect(PhotoInput.safeParse({ dataUrl: "data:text/html;base64,AAAA" }).success).toBe(false);
    expect(PhotoInput.safeParse({ dataUrl: `data:image/jpeg;base64,${"A".repeat(90_000)}` }).success).toBe(false);
  });
  it("work history is a year at most", () => {
    expect(WorkHistoryQuery.safeParse({ from: "2026-01-01", to: "2026-12-31" }).success).toBe(true);
    expect(WorkHistoryQuery.safeParse({ from: "2025-01-01", to: "2026-12-31" }).success).toBe(false);
    expect(WorkHistoryQuery.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(false);
  });
});

describe("feedback (POR6)", () => {
  it("names the device in plain words", () => {
    expect(describeDevice("Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")).toBe("Android 14 · Chrome 131");
    expect(describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1")).toBe("iOS 17 · Safari 17");
  });
  it("makes a Task with the page and device", () => {
    const t = feedbackTaskText("Sam Rivera", {
      kind: "problem",
      message: "The pick up button spins forever",
      page: "/open-shifts",
      device: { userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0", screen: "390x844", language: "es-US", online: true, installed: true },
    });
    expect(t.title).toBe("Portal feedback (something's wrong) from Sam Rivera: The pick up button spins forever");
    expect(t.details).toContain("Page: /open-shifts");
    expect(t.details).toContain("Android 14 · Chrome 131, screen 390x844, language es-US, installed app");
  });
});
