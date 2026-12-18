import { describe, expect, it } from "vitest";
import { detectJumps, findMentions, mentionQueryAt, planQuestion, rangeDates, staleStage, storyFacts, unusualSentence, waitedFor } from "./manager-ai";
import { RULE_TEMPLATES, RULE_TRIGGERS } from "./automation";

const people = [
  { userId: "u1", name: "Dana Lee" },
  { userId: "u2", name: "Dana Brooks" },
  { userId: "u3", name: "Morgan Diaz" },
];

describe("findMentions", () => {
  it("matches full names and unique first names", () => {
    expect(findMentions("@Dana Lee can you look? cc @morgan", people).map((p) => p.userId)).toEqual(["u1", "u3"]);
  });
  it("skips an ambiguous first name and email addresses", () => {
    expect(findMentions("ask @Dana or mail morgan@example.com", people)).toEqual([]);
  });
  it("doesn't match a longer word", () => {
    expect(findMentions("@Morganna", people)).toEqual([]);
  });
  it("finds the @query being typed", () => {
    expect(mentionQueryAt("hi @Dan", 7)).toEqual({ start: 3, query: "Dan" });
    expect(mentionQueryAt("mail a@b", 8)).toBeNull();
  });
});

describe("Ask Roster keyword reading", () => {
  const vocab = {
    scribes: [{ id: "s1", name: "Sam Rivera" }],
    providers: [{ id: "p1", name: "Dr. Jordan Patel" }],
    sites: [{ id: "l1", name: "Northside Clinic" }],
  };
  it("reads open shifts tomorrow at a site", () => {
    expect(planQuestion("What's open tomorrow at Northside?", vocab)).toEqual({ intent: "open_shifts", range: "tomorrow", scribeId: null, providerId: null, siteId: "l1" });
  });
  it("reads a scribe's schedule", () => {
    expect(planQuestion("When is Sam working next week?", vocab)).toMatchObject({ intent: "scribe_schedule", range: "next_week", scribeId: "s1" });
  });
  it("reads call-outs, clock-ins and coverage", () => {
    expect(planQuestion("Who called out this week?", vocab)?.intent).toBe("call_outs");
    expect(planQuestion("Who hasn't clocked in?", vocab)).toMatchObject({ intent: "not_clocked_in", range: "today" });
    expect(planQuestion("What was our coverage last month for Dr. Patel?", vocab)).toMatchObject({ intent: "fill_rate", range: "last_month", providerId: "p1" });
  });
  it("says no to questions it can't answer", () => {
    expect(planQuestion("Write me a poem", vocab)).toBeNull();
  });
  it("turns ranges into dates, weeks from Monday", () => {
    // 2026-12-17 is a Thursday.
    expect(rangeDates("this_week", "2026-12-17")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(rangeDates("next_week", "2026-12-17")).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(rangeDates("last_month", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(rangeDates("this_month", "2026-12-17")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});

describe("unusual patterns", () => {
  const base = { subjectId: "x", subjectName: "Northside Clinic", recentShifts: 30, baselineShifts: 90 };
  it("flags a clear jump", () => {
    const [j] = detectJumps([{ ...base, recentEvents: 6, baselineEvents: 4 }]);
    expect(j?.recentRate).toBeCloseTo(0.2);
    expect(unusualSentence("call_outs", "site", j!)).toBe("Call-outs at Northside Clinic: 6 in the last 4 weeks (1 in 5 shifts), usually 1 in 23 shifts.");
  });
  it("ignores small numbers and small rises", () => {
    expect(detectJumps([{ ...base, recentEvents: 2, baselineEvents: 0 }])).toEqual([]);
    expect(detectJumps([{ ...base, recentEvents: 4, baselineEvents: 9 }])).toEqual([]);
    expect(detectJumps([{ ...base, recentShifts: 4, recentEvents: 3, baselineEvents: 0 }])).toEqual([]);
  });
});

describe("stale requests", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  it("reminds after 48 hours and escalates after 96", () => {
    expect(staleStage("2026-12-16T12:00:00Z", now)).toBe(0);
    expect(staleStage("2026-12-15T12:00:00Z", now)).toBe(1);
    expect(staleStage("2026-12-13T11:00:00Z", now)).toBe(2);
    expect(waitedFor("2026-12-14T12:00:00Z", now)).toBe("3 days");
  });
});

describe("rules", () => {
  it("templates use known triggers and never a named person", () => {
    for (const t of RULE_TEMPLATES) {
      expect(RULE_TRIGGERS).toContain(t.trigger);
      expect(t.action).not.toBe("notify_user");
    }
  });
  it("tells a shift's story plainly", () => {
    expect(storyFacts("Mon Dec 18 · Dr. Lee", [], "open", null)).toBe("Mon Dec 18 · Dr. Lee. Nothing has happened to this shift since it was created. It is open now.");
  });
});
