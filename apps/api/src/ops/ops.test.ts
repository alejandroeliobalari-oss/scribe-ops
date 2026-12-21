import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testD1 } from "../test/d1";
import type { Bindings } from "../env";
import { errorSignature, reportError } from "./errors";
import { hit } from "./rate-limit";
import { runRetention } from "./retention";
import { runNightlyOps } from "./cron";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const q = <T,>(sql: string) => t.DB.prepare(sql).all<T>().then((r) => r.results);
beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB } as Bindings;
  await t.DB.prepare(`INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`).run();
  await t.DB.prepare(`INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_a', 'org_a', 'a@x.com', 'Ann', 'account_manager')`).run();
}, 60_000);
afterAll(() => t?.dispose());

describe("rate limits", () => {
  it("counts per window and refuses past the limit", async () => {
    const limit = { bucket: "t", max: 2, windowSeconds: 60 };
    const now = 1_000_000_000_000;
    expect((await hit(t.DB, limit, "1.2.3.4", now)).ok).toBe(true);
    expect((await hit(t.DB, limit, "1.2.3.4", now)).ok).toBe(true);
    const third = await hit(t.DB, limit, "1.2.3.4", now);
    expect(third.ok).toBe(false);
    expect(third.retryAfter).toBeGreaterThan(0);
    expect((await hit(t.DB, limit, "5.6.7.8", now)).ok).toBe(true);
    expect((await hit(t.DB, limit, "1.2.3.4", now + 60_000)).ok).toBe(true);
  });
});

describe("error monitoring", () => {
  it("groups the same failure and alerts once per 6 hours", async () => {
    expect(await errorSignature("api GET /x", "shift shf_abc123 missing 42")).toBe(await errorSignature("api GET /x", "shift shf_zzz999 missing 7"));
    // One company's failures never land on another company's row (docs/adr/0069).
    expect(await errorSignature("api GET /x", "boom", "org_a")).not.toBe(await errorSignature("api GET /x", "boom", "org_b"));
    const now = new Date("2026-12-17T10:00:00Z");
    await reportError(env, { orgId: "org_a", where: "api GET /x", error: new Error("boom 1\nstack line") }, now);
    await reportError(env, { orgId: "org_a", where: "api GET /x", error: new Error("boom 2") }, new Date(now.getTime() + 60_000));
    const rows = await q<{ count: number; message: string; alerted_at: string }>("SELECT count, message, alerted_at FROM ops_errors");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.count).toBe(2);
    expect(rows[0]!.alerted_at).toBe(now.toISOString());
    const bells = await q("SELECT id FROM notifications WHERE kind = 'system_alert'");
    expect(bells).toHaveLength(1);
    await reportError(env, { orgId: "org_a", where: "api GET /x", error: new Error("boom 3") }, new Date(now.getTime() + 7 * 3600_000));
    expect(await q("SELECT id FROM notifications WHERE kind = 'system_alert'")).toHaveLength(2);
  });
});

describe("retention and nightly ops", () => {
  it("deletes old records by the org's settings and keeps recent ones", async () => {
    const old = "2020-01-01T00:00:00.000Z";
    await t.DB.prepare(
      `INSERT INTO notifications (id, org_id, user_id, kind, title, read_at, created_at) VALUES
       ('n_old_read', 'org_a', 'usr_a', 'shift_added', 't', '${old}', '${old}'),
       ('n_old_unread', 'org_a', 'usr_a', 'shift_added', 't', NULL, '${old}'),
       ('n_new_read', 'org_a', 'usr_a', 'shift_added', 't', '2026-12-16T00:00:00.000Z', '2026-12-16T00:00:00.000Z')`,
    ).run();
    await t.DB.prepare(`INSERT INTO processed_emails (gmail_message_id, org_id, outcome, created_at) VALUES ('g1', 'org_a', 'ignored', '${old}')`).run();
    await t.DB.prepare(`INSERT INTO activity_log (id, org_id, actor_type, actor_name, action, entity_type, summary, created_at) VALUES ('a1', 'org_a', 'system', 'Roster', 'x', 'other', 's', '2025-06-01T00:00:00.000Z')`).run();
    await runRetention(env, new Date("2026-12-17T07:00:00Z"));
    const ids = (await q<{ id: string }>("SELECT id FROM notifications WHERE kind = 'shift_added'")).map((r) => r.id).sort();
    expect(ids).toEqual(["n_new_read", "n_old_unread"]);
    expect(await q("SELECT * FROM processed_emails")).toHaveLength(0);
    // Activity Log default is 730 days: an 18-month-old entry stays.
    expect(await q("SELECT * FROM activity_log WHERE id = 'a1'")).toHaveLength(1);
  });

  it("skips backups until nightly copies are turned on in Settings > Security", async () => {
    await runNightlyOps(env, new Date("2026-12-17T07:00:00Z"));
    expect(await q("SELECT * FROM backup_runs")).toHaveLength(0);
    await t.DB.prepare(`INSERT INTO security_settings (org_id, nightly_backups_on) VALUES ('org_a', 1)`).run();
    await runNightlyOps(env, new Date("2026-12-18T07:00:00Z"));
    // No R2 bucket here, so the run is recorded as having nowhere to go.
    expect(await q<{ status: string }>("SELECT status FROM backup_runs")).toEqual([{ status: "no_storage" }]);
  });
});
