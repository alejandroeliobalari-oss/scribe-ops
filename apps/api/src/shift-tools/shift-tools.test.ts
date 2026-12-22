import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";
import { createHmac } from "node:crypto";
import { testD1 } from "../test/d1";
import type { Bindings } from "../env";
import { notifyOpenShift } from "../notifications/subscribers";
import { addToWaitlist, holdBlocks, runWaitlistCron } from "./waitlist";
import { claimShift, requestShift } from "./pickup";
import { setAlerts, setFollow } from "./follows";
import { sayRunningLate } from "./late";
import { declareEmergency, providerRead, scribeRead, listEmergencies } from "./emergency";
import { handleReply, recordOffer, validTwilioSignature } from "./sms-reply";
import { openReasons, stampOpenReason } from "./open-reason";
import { dateIn } from "../assistant/util";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const H = 3_600_000;
const at = (h: number, now = Date.now()) => new Date(now + h * H).toISOString();
const pending: Promise<unknown>[] = [];
const exec = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
const settle = async () => {
  while (pending.length) await Promise.allSettled(pending.splice(0));
};
const actor = (userId: string, name: string) => ({ orgId: "org_a", userId, name, exec });
const run = (sql: string, ...args: unknown[]) => t.DB.prepare(sql).bind(...args).run();
const notes = async (userId: string) =>
  (await t.DB.prepare("SELECT kind, title, body FROM notifications WHERE user_id = ? ORDER BY created_at").bind(userId).all<{ kind: string; title: string; body: string }>()).results;
// One clock read per Shift: two reads can straddle a millisecond and make an 8-hour Shift 1 ms longer.
const shift = (id: string, startH: number, opts: { scribe?: string | null; status?: string; mode?: string; site?: string; provider?: string; hours?: number } = {}, now = Date.now()) =>
  run(
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, fill_mode) VALUES (?, 'org_a', ?, ?, ?, ?, ?, ?, ?)`,
    id,
    opts.provider ?? "prv_1",
    opts.site ?? "site_1",
    opts.scribe ?? null,
    at(startH, now),
    at(startH + (opts.hours ?? 8), now),
    opts.status ?? "open",
    opts.mode ?? "first_claim",
  );

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "https://roster.test", API_URL: "https://api.roster.test" } as Bindings;
  for (const r of [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'c@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_n')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_2', 'org_a', 'South Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id, email, created_at) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n', 'lin@clinic.test', '2020-01-01T00:00:00.000Z')`,
    `INSERT INTO providers (id, org_id, name, division_id, created_at) VALUES ('prv_2', 'org_a', 'Dr. Ode', 'div_n', '2020-01-01T00:00:00.000Z')`,
  ])
    await t.DB.prepare(r).run();
  for (const [id, name] of [["sam", "Sam Rivera"], ["ana", "Ana Cruz"], ["bo", "Bo Kim"]]) {
    await run(`INSERT INTO users (id, org_id, email, name, role) VALUES (?, 'org_a', ?, ?, 'scribe')`, `usr_${id}`, `${id}@x.test`, name);
    await run(`INSERT INTO scribes (id, org_id, name, work_email, active, user_id, phone) VALUES (?, 'org_a', ?, ?, 1, ?, ?)`, `scr_${id}`, name, `${id}@w.test`, `usr_${id}`, id === "sam" ? "(555) 010-0001" : null);
  }
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await run("DELETE FROM notifications");
  await settle();
});

describe("Pickup Waitlist", () => {
  it("offers a reopened Shift to the waitlisted first, holds it for them, then tells everyone", async () => {
    await shift("shf_w", 30);
    await addToWaitlist(env, "org_a", "shf_w", ["scr_ana"]);
    await notifyOpenShift(env, "org_a", "shf_w", null);
    expect((await notes("usr_ana")).map((n) => n.kind)).toEqual(["waitlist_offer"]);
    expect(await notes("usr_bo")).toEqual([]);
    expect(await holdBlocks(env, "org_a", "shf_w", "scr_bo")).toBe(true);
    expect(await holdBlocks(env, "org_a", "shf_w", "scr_ana")).toBe(false);
    expect(await claimShift(env, actor("usr_bo", "Bo Kim"), "scr_bo", "shf_w")).toMatchObject({ ok: false, error: "waitlist_hold" });

    // The hour passes: the hold ends and everyone eligible hears about it.
    const announced = await runWaitlistCron(env, new Date(Date.now() + 2 * H), (orgId, id, holder) => notifyOpenShift(env, orgId, id, holder, { skipWaitlist: true }));
    expect(announced).toBe(1);
    expect((await notes("usr_bo")).map((n) => n.kind)).toEqual(["open_shift"]);
    expect(await holdBlocks(env, "org_a", "shf_w", "scr_bo")).toBe(false);
    expect(await claimShift(env, actor("usr_bo", "Bo Kim"), "scr_bo", "shf_w")).toMatchObject({ ok: true, kind: "claimed" });
    await settle();
  });
});

describe("Follows", () => {
  it("tells followers further ahead, and only followers when a Scribe chose that", async () => {
    await setFollow(env, "org_a", "scr_ana", { kind: "provider", targetId: "prv_2", on: true });
    await setAlerts(env, "org_a", "scr_bo", "followed");
    await shift("shf_far", 24 * 40, { provider: "prv_2" }); // 40 days out: followers only
    await notifyOpenShift(env, "org_a", "shf_far", null);
    expect((await notes("usr_ana"))[0]?.title).toBe("You follow Dr. Ode: new open shift");
    expect(await notes("usr_sam")).toEqual([]);
    await shift("shf_near", 48, { provider: "prv_1" });
    await notifyOpenShift(env, "org_a", "shf_near", null);
    expect((await notes("usr_sam")).map((n) => n.title)).toEqual(["New open shift"]);
    expect(await notes("usr_bo")).toEqual([]); // follows nothing, chose followed only
    await setAlerts(env, "org_a", "scr_bo", "all");
  });
});

describe("Partial Pickups", () => {
  it("records the part asked for and refuses parts that are too short or outside the Shift", async () => {
    await shift("shf_p", 50, { mode: "request", hours: 8 });
    const s = (await t.DB.prepare("SELECT starts_at FROM shifts WHERE id = 'shf_p'").first<{ starts_at: string }>())!.starts_at;
    const plus = (h: number) => new Date(Date.parse(s) + h * H).toISOString();
    expect(await requestShift(env, actor("usr_ana", "Ana Cruz"), "scr_ana", "shf_p", { startsAt: plus(0), endsAt: plus(1) })).toMatchObject({ ok: false, error: "part_too_short" });
    expect(await requestShift(env, actor("usr_ana", "Ana Cruz"), "scr_ana", "shf_p", { startsAt: plus(-1), endsAt: plus(3) })).toMatchObject({ ok: false, error: "part_outside_shift" });
    const ok = await requestShift(env, actor("usr_ana", "Ana Cruz"), "scr_ana", "shf_p", { startsAt: plus(4), endsAt: plus(8) });
    expect(ok).toMatchObject({ ok: true, kind: "requested" });
    const row = await t.DB.prepare("SELECT part_starts_at, part_ends_at FROM shift_requests WHERE scribe_id = 'scr_ana' AND shift_id = 'shf_p'").first();
    expect(row).toEqual({ part_starts_at: plus(4), part_ends_at: plus(8) });
    await settle();
    expect((await notes("usr_chief")).at(-1)?.title).toBe("Ana Cruz offered to take part of a shift");
  });
});

describe("Running Late", () => {
  it("tells the Shift's chief and seniors, and only around the Shift's time", async () => {
    await shift("shf_l", 1, { scribe: "scr_sam", status: "assigned" });
    await shift("shf_later", 30, { scribe: "scr_sam", status: "assigned" });
    expect(await sayRunningLate(env, actor("usr_sam", "Sam Rivera"), "scr_sam", "shf_later", { minutes: 10, tellClinic: false })).toEqual({ ok: false, error: "not_now" });
    expect(await sayRunningLate(env, actor("usr_ana", "Ana Cruz"), "scr_ana", "shf_l", { minutes: 10, tellClinic: false })).toEqual({ ok: false, error: "not_your_shift" });
    expect(await sayRunningLate(env, actor("usr_sam", "Sam Rivera"), "scr_sam", "shf_l", { minutes: 15, tellClinic: false })).toMatchObject({ ok: true });
    expect((await notes("usr_chief")).map((n) => n.title)).toEqual(["Sam Rivera is running about 15 minutes late"]);
    expect((await notes("usr_senior")).map((n) => n.kind)).toEqual(["running_late"]);
    // A second tap updates the one notice.
    await sayRunningLate(env, actor("usr_sam", "Sam Rivera"), "scr_sam", "shf_l", { minutes: 30, tellClinic: false });
    expect((await t.DB.prepare("SELECT minutes FROM late_notices WHERE shift_id = 'shf_l'").all()).results).toEqual([{ minutes: 30 }]);
  });
});

describe("Why it's open", () => {
  it("is a call-out when a Call-out time off opened it, and a manager's choice wins", async () => {
    await run(`INSERT INTO time_off_requests (id, org_id, scribe_id, start_date, end_date, notice, status) VALUES ('tor_1', 'org_a', 'scr_bo', '2027-01-01', '2027-01-01', 'call_out', 'approved')`);
    await shift("shf_r", 70);
    await run(`UPDATE shifts SET time_off_request_id = 'tor_1' WHERE id = 'shf_r'`);
    await shift("shf_r2", 70, { provider: "prv_2" });
    expect(Object.fromEntries(await openReasons(env, "org_a", ["shf_r", "shf_r2"]))).toEqual({ shf_r: "call_out", shf_r2: "other" });
    await stampOpenReason(env, "org_a", "shf_r");
    expect(await t.DB.prepare("SELECT open_reason, open_reason_source FROM shifts WHERE id = 'shf_r'").first()).toEqual({ open_reason: "call_out", open_reason_source: "auto" });
  });
});

describe("Site Emergency", () => {
  it("closes the Site today, tells scribes and providers, and tracks who read it", async () => {
    // Midday in New York, so "today" is the same day at the Site whenever the suite runs.
    const midday = new Date();
    midday.setUTCHours(16, 0, 0, 0);
    // The clock reads midday too: closing a Site only cancels Shifts that haven't started yet.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(midday);
    onTestFinished(() => void vi.useRealTimers());
    await shift("shf_e", 2, { scribe: "scr_ana", status: "assigned", site: "site_2" }, midday.getTime());
    const res = await declareEmergency(env, { orgId: "org_a", userId: "usr_senior", name: "Senior" }, { siteId: "site_2", message: "Power outage. Please go home." }, "all", midday);
    expect(res).toMatchObject({ ok: true, scribes: 1, providers: 1 });
    expect((await t.DB.prepare("SELECT status FROM shifts WHERE id = 'shf_e'").first())?.status).toBe("cancelled");
    expect((await notes("usr_ana")).map((n) => [n.kind, n.title])).toEqual([["site_emergency", "South Clinic is closed today"]]);
    const email = await t.DB.prepare("SELECT body FROM email_outbox WHERE to_email = 'lin@clinic.test' ORDER BY created_at DESC").first<{ body: string }>();
    const token = /\/emergency\/([A-Za-z0-9_-]+)/.exec(email!.body)![1]!;
    if (!res.ok) return;
    await scribeRead(env, "org_a", res.id, "scr_ana");
    await providerRead(env, token);
    const [view] = await listEmergencies(env, "org_a", dateIn(new Date(), "America/New_York"));
    expect(view!.recipients.map((r) => [r.kind, r.name, !!r.readAt])).toEqual([
      ["provider", "Dr. Lin", true],
      ["scribe", "Ana Cruz", true],
    ]);
  });
});

describe("Reply YES", () => {
  it("claims the offered Shift for the Scribe who texted YES", async () => {
    await shift("shf_y", 20);
    await recordOffer(env, { orgId: "org_a", scribeId: "scr_sam", userId: "usr_sam", shiftId: "shf_y", phone: "+15550100001" });
    expect((await handleReply(env, "+15550100001", "maybe", exec)).outcome).toBe("ignored");
    const r = await handleReply(env, "+1 (555) 010-0001", "Yes!", exec);
    expect(r.outcome).toBe("claimed");
    expect(r.reply).toMatch(/^It's yours/);
    expect((await t.DB.prepare("SELECT scribe_id FROM shifts WHERE id = 'shf_y'").first())?.scribe_id).toBe("scr_sam");
    // Answered once only.
    expect((await handleReply(env, "+15550100001", "YES", exec)).outcome).toBe("no_offer");
    await settle();
  });

  it("checks Twilio's signature", async () => {
    const params = { From: "+15550100001", Body: "YES", To: "+15550109999" };
    const url = "https://api.roster.test/webhooks/sms";
    // Independent reference: Node's HMAC-SHA1 over url + params sorted by name.
    const expected = createHmac("sha1", "secret").update(`${url}BodyYESFrom+15550100001To+15550109999`).digest("base64");
    expect(await validTwilioSignature("secret", url, params, expected)).toBe(true);
    expect(await validTwilioSignature("other", url, params, expected)).toBe(false);
    expect(await validTwilioSignature("secret", url, params, "nope")).toBe(false);
  });
});
