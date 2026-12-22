import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { splitRanges } from "@scribe-ops/shared";
import { testD1 } from "../test/d1";
import { db } from "../db/client";
import { splitShift } from "./split";

const S = { startsAt: "2026-12-21T13:00:00.000Z", endsAt: "2026-12-21T21:00:00.000Z" };

describe("splitRanges", () => {
  it("cuts the middle out", () => {
    const r = splitRanges(S, { startsAt: "2026-12-21T15:00:00.000Z", endsAt: "2026-12-21T17:00:00.000Z" });
    expect(r).toEqual({
      before: { startsAt: S.startsAt, endsAt: "2026-12-21T15:00:00.000Z" },
      part: { startsAt: "2026-12-21T15:00:00.000Z", endsAt: "2026-12-21T17:00:00.000Z" },
      after: { startsAt: "2026-12-21T17:00:00.000Z", endsAt: S.endsAt },
    });
  });
  it("cuts the end off", () => {
    const r = splitRanges(S, { startsAt: "2026-12-21T17:00:00.000Z", endsAt: S.endsAt });
    expect(r).toMatchObject({ before: { endsAt: "2026-12-21T17:00:00.000Z" }, after: null });
  });
  it("refuses the whole shift, pieces outside it and slivers", () => {
    expect(splitRanges(S, S)).toEqual({ problem: "whole_shift" });
    expect(splitRanges(S, { startsAt: "2026-12-21T12:00:00.000Z", endsAt: "2026-12-21T15:00:00.000Z" })).toEqual({ problem: "outside_shift" });
    expect(splitRanges(S, { startsAt: "2026-12-21T13:10:00.000Z", endsAt: "2026-12-21T15:00:00.000Z" })).toEqual({ problem: "too_short" });
  });
});

describe("splitShift", () => {
  let t: Awaited<ReturnType<typeof testD1>>;
  beforeAll(async () => {
    t = await testD1();
    for (const sql of [
      `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
      `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
      `INSERT INTO providers (id, org_id, name) VALUES ('prv_1', 'org_a', 'Dr. Lin')`,
      `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_sam', 'org_a', 'Sam', 'sam@w.test', 1)`,
      `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode, incentive_cents) VALUES ('shf_1', 'org_a', 'prv_1', 'site_1', 'scr_sam', '${S.startsAt}', '${S.endsAt}', 'assigned', 'request', 500)`,
    ])
      await t.DB.prepare(sql).run();
  }, 60_000);
  afterAll(() => t.dispose?.());

  it("keeps the first piece on the original row and copies the rest", async () => {
    const d = db(t.DB);
    const r = await splitShift(d, "org_a", "shf_1", { startsAt: "2026-12-21T15:00:00.000Z", endsAt: "2026-12-21T17:00:00.000Z" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.before).toBe("shf_1");
    const rows = (await t.DB.prepare("SELECT id, starts_at, ends_at, scribe_id, incentive_cents FROM shifts ORDER BY starts_at").all<Record<string, unknown>>()).results;
    expect(rows.map((x) => [x.starts_at, x.ends_at, x.scribe_id, x.incentive_cents])).toEqual([
      [S.startsAt, "2026-12-21T15:00:00.000Z", "scr_sam", 500],
      ["2026-12-21T15:00:00.000Z", "2026-12-21T17:00:00.000Z", "scr_sam", 500],
      ["2026-12-21T17:00:00.000Z", S.endsAt, "scr_sam", 500],
    ]);
    expect(rows[1]!.id).toBe(r.part);
    expect(await splitShift(d, "org_b", "shf_1", S)).toEqual({ ok: false, error: "not_found" });
  });
});
