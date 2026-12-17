import { describe, expect, it } from "vitest";
import {
  addDays,
  describeRepeat,
  describeWeekdays,
  isLastOfMonth,
  weekOfMonth,
  expandPattern,
  localTime,
  startOfWeek,
  weekdayOf,
  zonedTimeToUtc,
} from "./schedule";
import { localDate } from "./open-shifts";

const NY = "America/New_York";

describe("date helpers", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
  it("finds weekdays and Monday week starts", () => {
    expect(weekdayOf("2026-12-16")).toBe(3);
    expect(startOfWeek("2026-12-16")).toBe("2026-12-14");
    expect(startOfWeek("2026-12-20")).toBe("2026-12-14");
    expect(startOfWeek("2026-12-14")).toBe("2026-12-14");
  });
});

describe("zonedTimeToUtc", () => {
  it("converts winter and summer New York times", () => {
    expect(zonedTimeToUtc("2027-01-04", "08:00", NY)).toBe("2027-01-04T13:00:00.000Z");
    expect(zonedTimeToUtc("2027-07-05", "08:00", NY)).toBe("2027-07-05T12:00:00.000Z");
  });
  it("handles DST change days", () => {
    // 2027-03-14 spring forward at 02:00; 2027-11-07 fall back at 02:00.
    expect(zonedTimeToUtc("2027-03-14", "08:00", NY)).toBe("2027-03-14T12:00:00.000Z");
    expect(zonedTimeToUtc("2027-03-14", "01:00", NY)).toBe("2027-03-14T06:00:00.000Z");
    expect(zonedTimeToUtc("2027-11-07", "08:00", NY)).toBe("2027-11-07T13:00:00.000Z");
  });
  it("round-trips through localDate/localTime", () => {
    const iso = zonedTimeToUtc("2027-02-01", "23:30", "America/Los_Angeles");
    expect(localDate(iso, "America/Los_Angeles")).toBe("2027-02-01");
    expect(localTime(iso, "America/Los_Angeles")).toBe("23:30");
  });
});

describe("expandPattern", () => {
  const p = { weekdays: [1, 3, 5], startTime: "08:00", endTime: "17:00", validFrom: "2027-01-01", validUntil: null };

  it("generates one occurrence per matching weekday in range", () => {
    const occ = expandPattern(p, NY, "2027-01-04", "2027-01-10");
    expect(occ.map((o) => o.date)).toEqual(["2027-01-04", "2027-01-06", "2027-01-08"]);
    expect(occ[0]).toEqual({ date: "2027-01-04", startsAt: "2027-01-04T13:00:00.000Z", endsAt: "2027-01-04T22:00:00.000Z" });
  });

  it("respects validFrom and validUntil", () => {
    const occ = expandPattern({ ...p, validFrom: "2027-01-06", validUntil: "2027-01-07" }, NY, "2027-01-04", "2027-01-10");
    expect(occ.map((o) => o.date)).toEqual(["2027-01-06"]);
    expect(expandPattern({ ...p, validUntil: "2026-12-31" }, NY, "2027-01-04", "2027-01-10")).toEqual([]);
  });

  it("runs overnight shifts into the next day", () => {
    const [o] = expandPattern({ ...p, weekdays: [1], startTime: "19:00", endTime: "07:00" }, NY, "2027-01-04", "2027-01-04");
    expect(o).toEqual({ date: "2027-01-04", startsAt: "2027-01-05T00:00:00.000Z", endsAt: "2027-01-05T12:00:00.000Z" });
  });
});

describe("describeWeekdays", () => {
  it("names common sets", () => {
    expect(describeWeekdays([1, 2, 3, 4, 5])).toBe("Weekdays");
    expect(describeWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(describeWeekdays([5, 1, 0])).toBe("Mon, Fri, Sun");
  });
});

describe("repeating patterns", () => {
  const base = { weekdays: [2], startTime: "08:00", endTime: "12:00", validUntil: null };

  it("finds the week of the month and the last one", () => {
    expect(weekOfMonth("2027-01-05")).toBe(1);
    expect(weekOfMonth("2027-01-12")).toBe(2);
    expect(weekOfMonth("2027-01-29")).toBe(5);
    expect(isLastOfMonth("2027-01-26")).toBe(true);
    expect(isLastOfMonth("2027-01-19")).toBe(false);
  });

  it("generates every other week counted from the From date's week", () => {
    // From Wed 2027-01-06: its week (Mon Jan 4) counts, so Tuesdays Jan 5, 19, Feb 2 (Jan 5 is before From).
    const occ = expandPattern({ ...base, repeat: "weekly", everyWeeks: 2, monthWeeks: [], validFrom: "2027-01-06" }, NY, "2027-01-01", "2027-02-07");
    expect(occ.map((o) => o.date)).toEqual(["2027-01-19", "2027-02-02"]);
  });

  it("generates the 2nd and last Tuesday of each month", () => {
    const occ = expandPattern({ ...base, repeat: "monthly", everyWeeks: 1, monthWeeks: [2, -1], validFrom: "2027-01-01" }, NY, "2027-01-01", "2027-03-31");
    expect(occ.map((o) => o.date)).toEqual(["2027-01-12", "2027-01-26", "2027-02-09", "2027-02-23", "2027-03-09", "2027-03-30"]);
  });

  it("skips a 5th weekday in months that don't have one", () => {
    const occ = expandPattern({ ...base, repeat: "monthly", everyWeeks: 1, monthWeeks: [5], validFrom: "2027-01-01" }, NY, "2027-01-01", "2027-03-31");
    expect(occ.map((o) => o.date)).toEqual(["2027-03-30"]);
  });

  it("keeps old patterns (no repeat fields) weekly", () => {
    const occ = expandPattern({ ...base, validFrom: "2027-01-01" }, NY, "2027-01-01", "2027-01-14");
    expect(occ.map((o) => o.date)).toEqual(["2027-01-05", "2027-01-12"]);
  });

  it("describes each kind", () => {
    expect(describeRepeat({ weekdays: [1, 3, 5], repeat: "weekly", everyWeeks: 1, monthWeeks: [] })).toBe("Mon, Wed, Fri");
    expect(describeRepeat({ weekdays: [2], repeat: "weekly", everyWeeks: 2, monthWeeks: [] })).toBe("Every other week: Tue");
    expect(describeRepeat({ weekdays: [2], repeat: "monthly", everyWeeks: 1, monthWeeks: [-1, 2] })).toBe("2nd and last Tuesday of the month");
    expect(describeRepeat({ weekdays: [5], repeat: "monthly", everyWeeks: 1, monthWeeks: [-1] })).toBe("Last Friday of the month");
  });
});
