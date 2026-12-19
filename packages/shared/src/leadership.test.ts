import { describe, expect, it } from "vitest";
import { boardFlags, checkInsDue, draftDaySummary, formatGoalValue, goalPeriodRange, goalStatus, parsePoints, pastWeeks } from "./leadership";

describe("leadership rules", () => {
  it("rates goals: higher is better for fill rate, lower for the rest, with a little room for close", () => {
    expect(goalStatus("fill_rate", 0.95, 0.96)).toBe("met");
    expect(goalStatus("fill_rate", 0.95, 0.91)).toBe("close");
    expect(goalStatus("fill_rate", 0.95, 0.8)).toBe("behind");
    expect(goalStatus("call_outs", 2, 2)).toBe("met");
    expect(goalStatus("call_outs", 2, 3)).toBe("close");
    expect(goalStatus("call_outs", 2, 4)).toBe("behind");
    expect(goalStatus("time_to_fill", 24, 29)).toBe("close");
    expect(goalStatus("late_corrections", 0, null)).toBe("no_data");
    expect(formatGoalValue("fill_rate", 0.926)).toBe("93%");
    expect(formatGoalValue("time_to_fill", 6.25)).toBe("6.3 h");
  });

  it("measures goals over this week or month, and trends over whole past weeks", () => {
    expect(goalPeriodRange("week", "2027-01-13")).toEqual({ from: "2027-01-10", to: "2027-01-13" });
    expect(goalPeriodRange("month", "2027-01-13")).toEqual({ from: "2027-01-01", to: "2027-01-13" });
    expect(pastWeeks("2027-01-13", 2)).toEqual([
      { from: "2026-12-27", to: "2027-01-02" },
      { from: "2027-01-03", to: "2027-01-09" },
    ]);
  });

  it("makes check-ins due from the first solo shift, skipping ones more than a week past", () => {
    expect(checkInsDue("2027-01-04", "2027-01-11")).toEqual([
      { milestone: "day1", dueDate: "2027-01-04" },
      { milestone: "week1", dueDate: "2027-01-11" },
    ]);
    expect(checkInsDue("2026-10-01", "2026-12-30")).toEqual([{ milestone: "day90", dueDate: "2026-12-30" }]);
    expect(checkInsDue("2026-01-01", "2027-01-11")).toEqual([]);
  });

  it("parses AI points and flags providers without cover", () => {
    expect(parsePoints("Here are 5 points:\n- One thing\n2) Two thing\n\n* Three")).toEqual(["One thing", "Two thing", "Three"]);
    expect(boardFlags({ regular: null, backup: null, trained: [], patterns: 2 })).toEqual(["no_regular", "no_backup", "one_trained"]);
    expect(boardFlags({ regular: {}, backup: {}, trained: [1, 2], patterns: 1 })).toEqual([]);
  });

  it("drafts an end-of-day summary from the day's facts", () => {
    const text = draftDaySummary({ callOuts: [], filled: 2, stillOpen: 1, openSoon: 0, checkOutIssues: [], concerns: [{ client: "Metro", title: "Slow notes" }] });
    expect(text).toBe("No call-outs today.\nOpen shifts: 2 filled today, 1 still open.\nClient concerns: Metro: Slow notes.\nAnything else:");
  });
});
