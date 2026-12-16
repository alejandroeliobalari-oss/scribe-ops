import { describe, expect, it } from "vitest";
import {
  addDays,
  describeWeekdays,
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
