import { describe, expect, it } from "vitest";
import { cleanTunable, DEFAULT_TUNABLES, resolveTunables, TUNABLE_CARDS, TUNABLE_FIELDS, tunableProblems, tunableTerms } from "./tunables";
import { clientHealth, healthConfig, healthStatus, dateReminderDue } from "./client-success";
import { goalStatus, checkInsDue } from "./leadership";

describe("settings values (docs/adr/0052)", () => {
  it("has a card for every field and no duplicate keys", () => {
    const cards = new Set(TUNABLE_CARDS.map((c) => c.id));
    for (const f of TUNABLE_FIELDS) expect(cards.has(f.card), f.key).toBe(true);
    expect(new Set(TUNABLE_FIELDS.map((f) => f.key)).size).toBe(TUNABLE_FIELDS.length);
    expect(tunableProblems(DEFAULT_TUNABLES)).toEqual([]);
    expect(tunableTerms("clients")).toContain("Client health score");
  });

  it("cleans stored values and falls back to defaults", () => {
    expect(cleanTunable("portal.nearMiles", "12")).toBe(12);
    expect(cleanTunable("portal.nearMiles", -4)).toBe(1);
    expect(cleanTunable("notify.digestHour", 30)).toBe(23);
    expect(cleanTunable("health.callOutOk", 3.333)).toBe(3.33);
    expect(cleanTunable("time.style", "nope")).toBeUndefined();
    expect(cleanTunable("nope", 1)).toBeUndefined();
    expect(resolveTunables({ "portal.nearMiles": "x", "lead.closePoints": 8 })).toMatchObject({ "portal.nearMiles": 10, "lead.closePoints": 8 });
  });

  it("feeds client health, goals, check-ins and reminders", () => {
    const t = resolveTunables({ "health.green": 90, "health.weight.callOuts": 30 });
    const hc = healthConfig(t);
    expect(healthStatus(85, hc.bands)).toBe("amber");
    const inputs = { coverage: 1, targetPct: 95, shifts30: 100, callOuts30: 20, shortNoticeCancellations30: 0, medianTimeToFillHours: null, openConcerns: 0, overdueConcerns: 0, staffingRisks: 0, satisfaction: null };
    expect(clientHealth(inputs, hc.weights, hc.limits, hc.bands).score).toBe(70);
    expect(goalStatus("fill_rate", 0.95, 0.88, { points: 10, percent: 25 })).toBe("close");
    expect(goalStatus("fill_rate", 0.95, 0.88)).toBe("behind");
    expect(checkInsDue("2026-11-01", "2026-12-15", 30).map((c) => c.milestone)).toEqual(["day30"]);
    expect(dateReminderDue("2027-01-20", "2026-12-19", [45, 0])).toBe(45);
  });
});
