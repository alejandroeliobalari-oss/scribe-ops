import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { guessHumanityMapping, parseCsv } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import { memoryD1 } from "./memory-d1";
import { matchName, parseDateTime, parseTime, readShifts } from "./read";
import { applyWrites, planImport } from "./humanity";
import { compareDays, parallelCheck } from "./parallel";
import { customerExport, exportedTables } from "../export/customer";
import { buildDataset } from "../export/datasets";

const ORG = "org_a";
const OTHER = "org_b";

function mapFor(kind: "employees" | "shifts", csv: string) {
  return guessHumanityMapping(kind, parseCsv(csv)[0]!);
}

async function seed(d: DB) {
  await d.insert(schema.orgs).values([{ id: ORG, name: "A" }, { id: OTHER, name: "B" }]);
  await d.insert(schema.sites).values([
    { id: "site_main", orgId: ORG, name: "Main Clinic", timezone: "America/New_York" },
    { id: "site_other", orgId: OTHER, name: "Main Clinic", timezone: "America/New_York" },
  ]);
  await d.insert(schema.providers).values([{ id: "prv_lee", orgId: ORG, name: "Dr. Ann Lee" }]);
  await d.insert(schema.providerSites).values({ providerId: "prv_lee", siteId: "site_main" });
  await d.insert(schema.scribes).values([
    { id: "scr_sam", orgId: ORG, name: "Sam Rivera", workEmail: "sam@x.com" },
    { id: "scr_other", orgId: OTHER, name: "Taken Person", workEmail: "taken@x.com" },
  ]);
}

describe("reading cells", () => {
  it("reads times in Humanity's formats", () => {
    expect(["9:00 AM", "9am", "12:30 pm", "12 AM", "21:30:00", "0900", "9:00a", "nope"].map(parseTime)).toEqual(["09:00", "09:00", "12:30", "00:00", "21:30", "09:00", "09:00", null]);
  });
  it("reads date-times in one cell", () => {
    expect(parseDateTime("12/18/2026 9:00 AM")).toEqual({ date: "2026-12-18", time: "09:00" });
    expect(parseDateTime("2026-12-18T17:30")).toEqual({ date: "2026-12-18", time: "17:30" });
    expect(parseDateTime("Dec 18, 2026")).toEqual({ date: "2026-12-18", time: null });
  });
  it("matches names ignoring titles, order and extra words", () => {
    const people = [{ name: "Dr. Ann Lee" }, { name: "Bo Chen" }, { name: "Lee" }];
    expect(matchName("Lee, Ann MD", people)?.name).toBe("Dr. Ann Lee");
    expect(matchName("Dr Ann Lee - Main Clinic", people)?.name).toBe("Dr. Ann Lee");
    expect(matchName("Someone Else", people)).toBeNull();
  });
  it("treats an empty or placeholder employee as an open shift and skips notes columns", () => {
    const csv = "Date,Start,End,Employee,Position,Location,Notes\n12/18/2026,9:00 AM,5:00 PM,Open Shift,Dr Lee,Main Clinic,secret\n";
    const m = mapFor("shifts", csv);
    expect(Object.values(m)).not.toContain(6);
    const r = readShifts(csv, { ...m, site: 6 });
    // Even when someone maps the Notes column, it is never read.
    expect(r.rows[0]).toMatchObject({ employee: null, date: "2026-12-18", start: "09:00", end: "17:00", site: null });
  });
});

describe("Humanity import", () => {
  let d1: D1Database;
  let d: DB;
  beforeEach(async () => {
    d1 = memoryD1();
    d = db(d1);
    await seed(d);
  });

  it("plans employees: matches by email, fills blanks only, adds new ones, flags problems", async () => {
    const csv = [
      "First Name,Last Name,Email,Mobile Phone,Locations",
      "Sam,Rivera,SAM@x.com,555-111-2222,Main Clinic",
      "Jo,Park,jo@x.com,,\"Main Clinic, North Campus\"",
      "No,Email,,,",
      "Taken,Person,taken@x.com,,",
      "Jo,Park,jo@x.com,,",
    ].join("\n");
    const { plan, writes } = await planImport(d, ORG, { kind: "employees", csv, mapping: mapFor("employees", csv) }, "2026-12-17");
    expect(plan.rows.map((r) => [r.row, r.action])).toEqual([[2, "update"], [3, "create"], [4, "problem"], [5, "problem"], [6, "skip"]]);
    expect(plan.newSites).toEqual(["North Campus"]);
    expect(writes.scribeUpdates).toEqual([{ id: "scr_sam", set: { phone: "555-111-2222" } }]);
    // Nothing written on a dry run.
    expect((await d.select().from(schema.scribes).where(eq(schema.scribes.orgId, ORG))).length).toBe(1);

    await applyWrites(d, writes);
    const scribes = await d.select().from(schema.scribes).where(eq(schema.scribes.orgId, ORG));
    expect(scribes.map((s) => s.name).sort()).toEqual(["Jo Park", "Sam Rivera"]);
    const jo = scribes.find((s) => s.name === "Jo Park")!;
    expect((await d.select().from(schema.siteTrainings).where(eq(schema.siteTrainings.scribeId, jo.id))).length).toBe(2);

    // Importing the same file again changes nothing.
    const again = await planImport(d, ORG, { kind: "employees", csv, mapping: mapFor("employees", csv) }, "2026-12-17");
    expect(again.plan.counts.create).toBe(0);
    expect(again.plan.counts.update).toBe(0);
  });

  it("plans and applies future shifts in the site's time zone, skipping past and existing ones", async () => {
    const csv = [
      "Date,Start Time,End Time,Employee,Position,Schedule",
      "12/16/2026,9:00 AM,5:00 PM,Sam Rivera,Dr Ann Lee,Main Clinic",
      "12/18/2026,9:00 AM,5:00 PM,Sam Rivera,Dr Ann Lee,Main Clinic",
      "12/19/2026,7:00 PM,7:00 AM,,Dr Ann Lee,Main Clinic",
      "12/20/2026,9:00 AM,5:00 PM,Unknown Scribe,Dr Ann Lee,Main Clinic",
      "12/21/2026,9:00 AM,1:00 PM,,Dr Bo Chen,North Campus",
      "12/18/2026,9:00 AM,5:00 PM,Sam Rivera,Dr Ann Lee,Main Clinic",
    ].join("\n");
    const input = { kind: "shifts" as const, csv, mapping: mapFor("shifts", csv) };
    const { plan, writes } = await planImport(d, ORG, input, "2026-12-17");
    expect(plan.rows.map((r) => r.action)).toEqual(["skip", "create", "create", "problem", "create", "same"]);
    expect(plan.newProviders).toEqual(["Dr Bo Chen"]);
    expect(plan.newSites).toEqual(["North Campus"]);
    await applyWrites(d, writes);
    const rows = await d.select().from(schema.shifts).where(eq(schema.shifts.orgId, ORG));
    expect(rows).toHaveLength(3);
    const day = rows.find((s) => s.startsAt === "2026-12-18T14:00:00.000Z")!;
    expect(day).toMatchObject({ endsAt: "2026-12-18T22:00:00.000Z", scribeId: "scr_sam", status: "assigned" });
    const night = rows.find((s) => s.startsAt === "2026-12-20T00:00:00.000Z")!;
    expect(night).toMatchObject({ endsAt: "2026-12-20T12:00:00.000Z", scribeId: null, status: "open" });

    // Without createMissing, unknown providers are skipped, and re-running adds nothing.
    const again = await planImport(d, ORG, { ...input, createMissing: false }, "2026-12-17");
    expect(again.plan.counts.create).toBe(0);
    expect(again.writes.shifts).toHaveLength(0);
  });

  it("never matches another org's records", async () => {
    const csv = "Date,Start,End,Employee,Position,Location\n12/18/2026,9:00 AM,5:00 PM,Taken Person,Dr Ann Lee,Main Clinic\n";
    const { plan } = await planImport(d, ORG, { kind: "shifts", csv, mapping: mapFor("shifts", csv) }, "2026-12-17");
    expect(plan.rows[0]!.action).toBe("problem");
  });

  it("parallel check lists only-in-one, different scribe and different time", async () => {
    await d.insert(schema.scribes).values({ id: "scr_jo", orgId: ORG, name: "Jo Park", workEmail: "jo@x.com" });
    await d.insert(schema.shifts).values([
      { id: "s1", orgId: ORG, providerId: "prv_lee", siteId: "site_main", scribeId: "scr_sam", startsAt: "2026-12-18T14:00:00.000Z", endsAt: "2026-12-18T22:00:00.000Z", status: "assigned" },
      { id: "s2", orgId: ORG, providerId: "prv_lee", siteId: "site_main", scribeId: "scr_sam", startsAt: "2026-12-19T14:00:00.000Z", endsAt: "2026-12-19T22:00:00.000Z", status: "assigned" },
      { id: "s3", orgId: ORG, providerId: "prv_lee", siteId: "site_main", scribeId: "scr_sam", startsAt: "2026-12-20T14:00:00.000Z", endsAt: "2026-12-20T22:00:00.000Z", status: "assigned" },
      { id: "s4", orgId: ORG, providerId: "prv_lee", siteId: "site_main", scribeId: null, startsAt: "2026-12-21T14:00:00.000Z", endsAt: "2026-12-21T22:00:00.000Z", status: "open" },
    ]);
    const csv = [
      "Date,Start,End,Employee,Position,Location",
      "12/18/2026,9:00 AM,5:00 PM,Sam Rivera,Dr Ann Lee,Main Clinic",
      "12/19/2026,9:00 AM,5:00 PM,Jo Park,Dr Ann Lee,Main Clinic",
      "12/20/2026,10:00 AM,5:00 PM,Sam Rivera,Dr Ann Lee,Main Clinic",
      "12/22/2026,9:00 AM,5:00 PM,Sam Rivera,Dr Ann Lee,Main Clinic",
      "12/22/2026,9:00 AM,5:00 PM,Sam Rivera,Dr Zed,Main Clinic",
    ].join("\n");
    const r = await parallelCheck(d, ORG, { csv, mapping: mapFor("shifts", csv), from: "2026-12-18", to: "2026-12-31" }, undefined);
    expect(r.matched).toBe(1);
    expect(r.mismatches.map((m) => [m.kind, m.date])).toEqual([
      ["different_scribe", "2026-12-19"],
      ["different_time", "2026-12-20"],
      ["missing_in_humanity", "2026-12-21"],
      ["missing_in_roster", "2026-12-22"],
      ["unknown_provider", "2026-12-22"],
    ]);
  });
});

describe("compareDays", () => {
  it("pairs same start times first", () => {
    const h = [
      { row: 2, providerId: "p", date: "d", start: "13:00", end: "17:00", scribe: "B", site: null },
      { row: 3, providerId: "p", date: "d", start: "08:00", end: "12:00", scribe: "A", site: null },
    ];
    const r = [{ shiftId: "x", providerId: "p", date: "d", start: "13:00", end: "17:00", scribe: "B", site: null }];
    const out = compareDays(h, r, (id) => id);
    expect(out.matched).toBe(1);
    expect(out.mismatches.map((m) => m.kind)).toEqual(["missing_in_roster"]);
  });
});

describe("exports", () => {
  it("customer export holds only this org's rows and no secrets", async () => {
    const d1 = memoryD1();
    const d = db(d1);
    await seed(d);
    const names = exportedTables().map((t) => t.name);
    expect(names).toContain("shifts");
    expect(names).toContain("site_trainings");
    expect(names).not.toContain("sessions");
    expect(names).not.toContain("google_connections");
    const bytes = await customerExport(d1, ORG, new Date("2026-12-17T00:00:00Z"));
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("sam@x.com");
    expect(text).not.toContain("taken@x.com");
    expect(text).not.toContain("site_other");
    // A valid zip: local header first, end-of-central-directory record last.
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect([...bytes.slice(-22, -18)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
  });

  it("time off export lists approved requests touching the month, for senior roles only", async () => {
    const d = db(memoryD1());
    await seed(d);
    await d.insert(schema.timeOffRequests).values([
      { id: "t1", orgId: ORG, scribeId: "scr_sam", startDate: "2026-11-28", endDate: "2026-12-02", notice: "advance", status: "approved" },
      { id: "t2", orgId: ORG, scribeId: "scr_sam", startDate: "2026-12-10", endDate: "2026-12-10", notice: "short", status: "denied" },
      { id: "t3", orgId: OTHER, scribeId: "scr_other", startDate: "2026-12-10", endDate: "2026-12-11", notice: "short", status: "approved" },
    ]);
    const ctx = { d, orgId: ORG, providerScope: async () => undefined, senior: true };
    const t = await buildDataset(ctx, "time_off", { month: "2026-12" });
    expect(t?.rows).toEqual([["Sam Rivera", "sam@x.com", "2026-11-28", "2026-12-02", 5, 2, "Advance", null]]);
    expect(await buildDataset({ ...ctx, senior: false }, "time_off", { month: "2026-12" })).toBeNull();
  });
});
