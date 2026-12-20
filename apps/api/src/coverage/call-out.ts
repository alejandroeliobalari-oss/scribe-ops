/**
 * Call-outs (OPE2), as Ale described them (2026-12-17):
 * 1. A Scribe taps "I can't make it" on a Shift today or tomorrow. Their Chief Scribe hears at once
 *    (urgent: push and SMS once workstream 6 sends them) and can approve with one tap.
 * 2. If the chief hasn't answered within Settings > Coverage "call-out wait" (30 minutes by default),
 *    the Scribe is asked to confirm they told their chief and the Provider. Attesting posts it.
 * 3. Approved or attested, the day's Shifts become Short Notice Time Off (docs/adr/0012): Posted for
 *    coverage, the Scribe keeps them until someone takes them, and eligible Scribes get an urgent
 *    notice. Scribes on standby that day are asked too.
 */
import { and, desc, eq, gte, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { zonedParts, type CallOutView, type TimeOffInput } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { shiftLabel } from "../activity/record";
import { createTimeOff, partialHeld, shiftsInRange } from "../time-off/service";
import { getTimeOffRules } from "../portal/rules";
import { notify } from "../notifications/notify";
import { notifyOpenShift } from "../notifications/subscribers";
import { logCoverage } from "./board";
import { pingStandby } from "./alerts";
import { getCoverageSettings } from "./settings";
import { orgZone } from "../org-zone";

const { callOuts, shifts, sites, providers, scribes, users } = schema;
type Row = typeof callOuts.$inferSelect;
type WaitUntil = (p: Promise<unknown>) => void;

export type CallOutError = "not_your_shift" | "too_far_ahead" | "already_called_out" | "overlaps_time_off" | "not_pending" | "too_soon" | "failed" | "not_found";

const label = async (env: Bindings, orgId: string, shiftId: string) => ((await shiftLabel(db(env.DB), orgId, shiftId)) ?? "a shift").replace(/ · [^·]+$/, "");

/** Step 1: record the call-out and tell the chief. */
export async function requestCallOut(
  env: Bindings,
  waitUntil: WaitUntil,
  actor: { orgId: string; userId: string; name: string },
  scribeId: string,
  shiftId: string,
  reason?: string,
  /** Partial-day call-out (OFF2) and reason category (OFF5), carried to the Time Off Request. */
  extra: { startTime?: string | null; endTime?: string | null; reasonCategory?: string | null } = {},
): Promise<{ ok: true; id: string } | { ok: false; error: CallOutError }> {
  const d = db(env.DB);
  const { orgId } = actor;
  const zone = await orgZone(d, orgId);
  const s = await d
    .select({ scribeId: shifts.scribeId, status: shifts.status, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!s || s.scribeId !== scribeId || s.status !== "assigned" || Date.parse(s.endsAt) <= Date.now()) return { ok: false, error: "not_your_shift" };
  const tz = s.tz || zone;
  const date = zonedParts(s.startsAt, tz).date;
  const { callOutDays } = await getTimeOffRules(d, orgId);
  if (date > addDays(dateIn(new Date(), tz), callOutDays)) return { ok: false, error: "too_far_ahead" };
  const open = await d
    .select({ id: callOuts.id })
    .from(callOuts)
    .where(and(eq(callOuts.scribeId, scribeId), eq(callOuts.date, date), inArray(callOuts.status, ["awaiting_chief", "approved", "attested"])))
    .get();
  if (open) return { ok: false, error: "already_called_out" };

  const id = newId("cot");
  await d.insert(callOuts).values({
    id,
    orgId,
    scribeId,
    shiftId,
    date,
    reason: reason?.trim() || null,
    startTime: extra.startTime ?? null,
    endTime: extra.endTime ?? null,
    reasonCategory: extra.reasonCategory ?? null,
    status: "awaiting_chief",
  });
  waitUntil(
    (async () => {
      await notify(env, {
        orgId,
        to: { managersOfShift: shiftId },
        kind: "call_out",
        title: `${actor.name} is calling out`,
        body: `${await label(env, orgId, shiftId)}${reason ? `. “${reason}”` : ""}. Approve to post it for coverage.`,
        link: "/coverage",
        dedupeKey: `callout:${id}`,
        urgent: true,
        actions: [
          { action: "approve", title: "Approve", path: `/api/coverage/call-outs/${id}/approve` },
          { action: "deny", title: "Deny", path: `/api/coverage/call-outs/${id}/deny` },
        ],
      });
      await logCoverage(env, orgId, [shiftId], "call_out", actor.userId);
    })().catch((e) => console.error("call-out notice failed", e)),
  );
  return { ok: true, id };
}

/**
 * A Time Off Request that is a Call-out (today or tomorrow, Settings > Time off rules) goes through
 * the Chief Scribe instead of posting at once (Ale, 2026-12-17): one call-out per day with Shifts.
 * Returns null when it isn't one, so the usual time-off path runs (e.g. no Shifts on those days).
 */
export async function callOutsFromTimeOff(
  env: Bindings,
  waitUntil: WaitUntil,
  actor: { orgId: string; userId: string; name: string },
  scribeId: string,
  input: { startDate: string; endDate: string; reason?: string; startTime?: string | null; endTime?: string | null; reasonCategory?: string | null },
): Promise<{ ok: true; ids: string[]; shiftIds: string[] } | { ok: false; error: CallOutError } | null> {
  const d = db(env.DB);
  if (!(await getCoverageSettings(d, actor.orgId)).callOutsOn) return null;
  const zone = await orgZone(d, actor.orgId);
  const held = partialHeld(await shiftsInRange(d, actor.orgId, scribeId, input.startDate, input.endDate), input);
  if (!held.length) return null;
  const firstPerDay = new Map<string, string>();
  for (const s of held) {
    const day = dateIn(new Date(s.startsAt), s.tz || zone);
    if (!firstPerDay.has(day)) firstPerDay.set(day, s.id);
  }
  const ids: string[] = [];
  for (const shiftId of firstPerDay.values()) {
    const res = await requestCallOut(env, waitUntil, actor, scribeId, shiftId, input.reason, input);
    if (res.ok) ids.push(res.id);
    else if (res.error !== "already_called_out") return ids.length ? { ok: true, ids, shiftIds: held.map((h) => h.id) } : res;
  }
  if (!ids.length) return { ok: false, error: "already_called_out" };
  return { ok: true, ids, shiftIds: held.map((h) => h.id) };
}

/** Step 3: post the day's Shifts as Short Notice Time Off and tell everyone who could cover. */
async function post(env: Bindings, waitUntil: WaitUntil, c: Row, how: "approved" | "attested", decidedBy: string | null): Promise<{ ok: true } | { ok: false; error: CallOutError }> {
  const d = db(env.DB);
  // Claim the transition first so a chief's approval and the Scribe's attestation can't both post.
  const now = nowIso();
  const claimed = await d
    .update(callOuts)
    .set(how === "approved" ? { status: "approved", decidedBy, decidedAt: now } : { status: "attested", attestedAt: now })
    .where(and(eq(callOuts.id, c.id), eq(callOuts.status, "awaiting_chief")))
    .returning({ id: callOuts.id });
  if (!claimed[0]) return { ok: false, error: "not_pending" };

  const who = await d
    .select({ name: scribes.name, userId: scribes.userId })
    .from(scribes)
    .where(eq(scribes.id, c.scribeId))
    .get();
  const res = await createTimeOff(env, waitUntil, { orgId: c.orgId, userId: who?.userId ?? decidedBy ?? "", name: who?.name ?? "A scribe" }, c.scribeId, {
    startDate: c.date,
    endDate: c.date,
    reason: c.reason ?? "Call-out",
    startTime: c.startTime,
    endTime: c.endTime,
    reasonCategory: (c.reasonCategory as TimeOffInput["reasonCategory"]) ?? null,
    shifts: [],
  });
  if (!res.ok) {
    // Already off that day: the Shifts are being covered through that request; keep the call-out as decided.
    console.error("call-out time off failed", c.id, res.error);
    return { ok: true };
  }
  await d.update(callOuts).set({ timeOffRequestId: res.id }).where(eq(callOuts.id, c.id));
  waitUntil(
    (async () => {
      // notifyOpenShift marks Shifts starting within 36 hours as urgent (workstream 6).
      for (const id of res.shiftIds) {
        await notifyOpenShift(env, c.orgId, id, c.scribeId);
        await pingStandby(env, c.orgId, id, decidedBy);
      }
      if (how === "approved") {
        await notify(env, { orgId: c.orgId, to: { scribeIds: [c.scribeId] }, kind: "call_out_decided", title: "Your call-out was approved", body: "Your shift is posted. You keep it until someone takes it.", link: "/", dedupeKey: `callout:${c.id}:approved` });
      } else {
        await notify(env, {
          orgId: c.orgId,
          to: { managersOfShift: c.shiftId },
          kind: "call_out",
          title: `${who?.name ?? "A scribe"}'s call-out was posted`,
          body: `${await label(env, c.orgId, c.shiftId)}. They confirmed they told you and the provider. It's posted for coverage.`,
          link: "/coverage",
          dedupeKey: `callout:${c.id}:attested`,
          urgent: true,
        });
      }
    })().catch((e) => console.error("call-out follow-up failed", e)),
  );
  return { ok: true };
}

export async function approveCallOut(env: Bindings, waitUntil: WaitUntil, orgId: string, id: string, userId: string) {
  const c = await db(env.DB).select().from(callOuts).where(and(eq(callOuts.id, id), eq(callOuts.orgId, orgId))).get();
  if (!c) return { ok: false as const, error: "not_found" as const };
  return post(env, waitUntil, c, "approved", userId);
}

export async function denyCallOut(env: Bindings, orgId: string, id: string, userId: string): Promise<Row | null> {
  const res = await db(env.DB)
    .update(callOuts)
    .set({ status: "denied", decidedBy: userId, decidedAt: nowIso() })
    .where(and(eq(callOuts.id, id), eq(callOuts.orgId, orgId), eq(callOuts.status, "awaiting_chief")))
    .returning();
  const c = res[0] ?? null;
  if (c)
    await notify(env, { orgId, to: { scribeIds: [c.scribeId] }, kind: "call_out_decided", title: "Your call-out was not approved", body: "Talk to your chief scribe. You're still on the shift.", link: "/", dedupeKey: `callout:${id}:denied` });
  return c;
}

/** The Scribe confirms they told their chief and the Provider; allowed once the wait is over. */
export async function attestCallOut(env: Bindings, waitUntil: WaitUntil, orgId: string, scribeId: string, id: string) {
  const d = db(env.DB);
  const c = await d.select().from(callOuts).where(and(eq(callOuts.id, id), eq(callOuts.orgId, orgId), eq(callOuts.scribeId, scribeId))).get();
  if (!c) return { ok: false as const, error: "not_found" as const };
  if (c.status !== "awaiting_chief") return { ok: false as const, error: "not_pending" as const };
  const set = await getCoverageSettings(d, orgId);
  if (Date.now() < Date.parse(c.createdAt) + set.callOutPromptMinutes * 60_000) return { ok: false as const, error: "too_soon" as const };
  return post(env, waitUntil, c, "attested", null);
}

export async function withdrawCallOut(env: Bindings, orgId: string, scribeId: string, id: string): Promise<boolean> {
  const res = await db(env.DB)
    .update(callOuts)
    .set({ status: "withdrawn", decidedAt: nowIso() })
    .where(and(eq(callOuts.id, id), eq(callOuts.orgId, orgId), eq(callOuts.scribeId, scribeId), eq(callOuts.status, "awaiting_chief")))
    .returning({ id: callOuts.id });
  return !!res[0];
}

/** Step 2, on the 5-minute cron: ask Scribes whose chief hasn't answered in time to attest. */
export async function runCallOutPrompts(env: Bindings, now = Date.now()): Promise<number> {
  const d = db(env.DB);
  const pending = await d.select().from(callOuts).where(and(eq(callOuts.status, "awaiting_chief"), isNull(callOuts.promptedAt))).limit(100);
  let n = 0;
  const settings = new Map<string, number>();
  for (const c of pending) {
    if (!settings.has(c.orgId)) settings.set(c.orgId, (await getCoverageSettings(d, c.orgId)).callOutPromptMinutes);
    if (now < Date.parse(c.createdAt) + settings.get(c.orgId)! * 60_000) continue;
    await d.update(callOuts).set({ promptedAt: nowIso() }).where(eq(callOuts.id, c.id));
    await notify(env, {
      orgId: c.orgId,
      to: { scribeIds: [c.scribeId] },
      kind: "call_out_prompt",
      title: "Your chief scribe hasn't answered yet",
      body: "If you've told your chief scribe and the provider, confirm it and your shift will be posted as urgent.",
      link: "/",
      dedupeKey: `callout:${c.id}:prompt`,
      urgent: true,
    });
    n++;
  }
  return n;
}

const viewColumns = {
  id: callOuts.id,
  scribeId: callOuts.scribeId,
  scribeName: scribes.name,
  shiftId: callOuts.shiftId,
  providerName: providers.name,
  siteName: sites.name,
  siteTimezone: sites.timezone,
  startsAt: shifts.startsAt,
  endsAt: shifts.endsAt,
  date: callOuts.date,
  reason: callOuts.reason,
  status: callOuts.status,
  createdAt: callOuts.createdAt,
  decidedBy: users.name,
};

/** Call-outs as views. Managers: waiting ones in scope plus today's decided ones. Scribes: their own recent ones. */
export async function listCallOuts(env: Bindings, orgId: string, opts: { scope?: SQL; scribeId?: string }): Promise<CallOutView[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const today = dateIn(new Date(), zone);
  const minutes = (await getCoverageSettings(d, orgId)).callOutPromptMinutes;
  const rows = await d
    .select(viewColumns)
    .from(callOuts)
    .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(scribes, eq(scribes.id, callOuts.scribeId))
    .leftJoin(users, eq(users.id, callOuts.decidedBy))
    .where(
      and(
        eq(callOuts.orgId, orgId),
        opts.scribeId ? eq(callOuts.scribeId, opts.scribeId) : opts.scope,
        or(eq(callOuts.status, "awaiting_chief"), and(gte(callOuts.date, addDays(today, -1)), lte(callOuts.date, addDays(today, 1)))),
      ),
    )
    .orderBy(desc(callOuts.createdAt))
    .limit(50);
  return rows.map((r) => ({
    ...r,
    siteTimezone: r.siteTimezone || zone,
    decidedBy: r.decidedBy ?? null,
    attestFrom: new Date(Date.parse(r.createdAt) + minutes * 60_000).toISOString(),
  }));
}
