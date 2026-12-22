import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testD1 } from "../test/d1";
import { db } from "../db/client";
import { updateShift } from "../shifts/service";
import { loadProviderCancellations } from "./cancellations";

// 8 a.m. to 4 p.m. New York on Dec 21, 2026.
const S = { startsAt: "2026-12-21T13:00:00.000Z", endsAt: "2026-12-21T21:00:00.000Z" };

describe("provider cancellations", () => {
  let t: Awaited<ReturnType<typeof testD1>>;
  beforeAll(async () => {
    t = await testD1();
    for (const sql of [
      `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
      `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
      `INSERT INTO providers (id, org_id, name) VALUES ('prv_1', 'org_a', 'Dr. Lin')`,
      `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_sam', 'org_a', 'Sam', 'sam@w.test', 1)`,
      `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_1', 'org_a', 'prv_1', 'site_1', 'scr_sam', '${S.startsAt}', '${S.endsAt}', 'assigned', 'request')`,
      `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES ('shf_2', 'org_a', 'prv_1', 'site_1', NULL, '2026-12-22T13:00:00.000Z', '2026-12-22T17:00:00.000Z', 'open', 'request')`,
    ])
      await t.DB.prepare(sql).run();
  }, 60_000);
  afterAll(() => t.dispose?.());

  it("records the reason and notice, reports it, and forgets it on restore", async () => {
    const d = db(t.DB);
    // Told at 6 a.m. the same day.
    await updateShift(d, "org_a", "shf_1", { state: "cancelled", cancelReason: "provider_cancelled", cancelNoticeAt: "2026-12-21T11:00:00.000Z" });
    // A plain cancellation doesn't count.
    await updateShift(d, "org_a", "shf_2", { state: "cancelled" });

    const r = await loadProviderCancellations(d, "org_a", { from: "2026-12-01", to: "2026-12-31" }, undefined);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ shiftId: "shf_1", scribeName: "Sam", notice: { kind: "same_day", hours: 2 }, hours: 8 });
    expect(r.totals).toMatchObject({ total: 1, sameDay: 1, hours: 8 });

    // Correcting when they told us: the evening before.
    await updateShift(d, "org_a", "shf_1", { cancelNoticeAt: "2026-12-21T01:00:00.000Z" });
    const fixed = await loadProviderCancellations(d, "org_a", { from: "2026-12-21", to: "2026-12-21" }, undefined);
    expect(fixed.rows[0]!.notice).toEqual({ kind: "prior_day", hours: 12 });

    await updateShift(d, "org_a", "shf_1", { state: "active" });
    const row = await t.DB.prepare("SELECT status, cancel_reason, cancel_notice_at, cancelled_at FROM shifts WHERE id = 'shf_1'").first<Record<string, unknown>>();
    expect(row).toEqual({ status: "assigned", cancel_reason: null, cancel_notice_at: null, cancelled_at: null });
    expect((await loadProviderCancellations(d, "org_a", { from: "2026-12-01", to: "2026-12-31" }, undefined)).rows).toHaveLength(0);
    // Other orgs see nothing.
    expect((await loadProviderCancellations(d, "org_b", { from: "2026-12-01", to: "2026-12-31" }, undefined)).rows).toHaveLength(0);
  });
});
