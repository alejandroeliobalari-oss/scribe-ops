/**
 * Pickup Waitlist (OPE6, docs/adr/0026). When a manager gives a Shift to one Scribe, the others
 * who asked for it are waitlisted. If the Shift opens again (dropped, called out, posted), the
 * waitlisted Scribes are told first and have it to themselves for Settings > Coverage's
 * waitlistHoldMinutes (default 60); then everyone eligible hears about it as usual.
 */
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { heldFrom } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { shiftLabel } from "../activity/record";
import { getCoverageSettings } from "../coverage/settings";

const w = schema.pickupWaitlist;

/** Waitlists Scribes for a Shift (they keep their place if already on it). */
export async function addToWaitlist(env: Bindings, orgId: string, shiftId: string, scribeIds: string[]): Promise<void> {
  if (!scribeIds.length) return;
  const d = db(env.DB);
  for (let i = 0; i < scribeIds.length; i += 10) {
    await d
      .insert(w)
      .values(scribeIds.slice(i, i + 10).map((scribeId) => ({ id: newId("wtl"), orgId, shiftId, scribeId })))
      .onConflictDoUpdate({ target: [w.shiftId, w.scribeId], set: { status: "waiting", offeredAt: null, offerUntil: null } });
  }
}

/** Active holds: Shift id to until when and for whom. */
export async function holdsFor(env: Bindings, orgId: string, shiftIds: string[]): Promise<Map<string, { until: string; scribeIds: string[] }>> {
  const out = new Map<string, { until: string; scribeIds: string[] }>();
  if (!shiftIds.length) return out;
  const now = nowIso();
  for (let i = 0; i < shiftIds.length; i += 80) {
    const rows = await db(env.DB)
      .select({ shiftId: w.shiftId, scribeId: w.scribeId, until: w.offerUntil })
      .from(w)
      .where(and(eq(w.orgId, orgId), inArray(w.shiftId, shiftIds.slice(i, i + 80)), eq(w.status, "offered"), gt(w.offerUntil, now)));
    for (const r of rows) {
      const h = out.get(r.shiftId) ?? { until: r.until!, scribeIds: [] };
      h.scribeIds.push(r.scribeId);
      if (r.until! > h.until) h.until = r.until!;
      out.set(r.shiftId, h);
    }
  }
  return out;
}

/** True while a waitlist hold keeps this Shift from this Scribe. */
export async function holdBlocks(env: Bindings, orgId: string, shiftId: string, scribeId: string): Promise<boolean> {
  return heldFrom((await holdsFor(env, orgId, [shiftId])).get(shiftId) ?? null, scribeId, Date.now());
}

/** Waiting counts per Shift, for the managers' Open Shifts list. */
export async function waitingCounts(env: Bindings, orgId: string, shiftIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < shiftIds.length; i += 80) {
    const rows = await db(env.DB)
      .select({ shiftId: w.shiftId, n: sql<number>`count(*)` })
      .from(w)
      .where(and(eq(w.orgId, orgId), inArray(w.shiftId, shiftIds.slice(i, i + 80)), inArray(w.status, ["waiting", "offered"])))
      .groupBy(w.shiftId);
    for (const r of rows) out.set(r.shiftId, Number(r.n));
  }
  return out;
}

/**
 * Called when a Shift opens or is Posted (notifyOpenShift). If Scribes are waiting for it, offers
 * it to them first and returns true: the usual alert to everyone waits for the cron.
 */
export async function offerWaitlist(env: Bindings, orgId: string, shiftId: string, holderScribeId: string | null): Promise<boolean> {
  const d = db(env.DB);
  const waiting = await d
    .select({ id: w.id, scribeId: w.scribeId })
    .from(w)
    .where(and(eq(w.orgId, orgId), eq(w.shiftId, shiftId), eq(w.status, "waiting")));
  const offered = waiting.filter((r) => r.scribeId !== holderScribeId);
  if (!offered.length) return false;
  const minutes = (await getCoverageSettings(d, orgId)).waitlistHoldMinutes ?? 60;
  const until = new Date(Date.now() + minutes * 60_000).toISOString();
  await d.update(w).set({ status: "offered", offeredAt: nowIso(), offerUntil: until }).where(inArray(w.id, offered.map((r) => r.id)));
  const label = ((await shiftLabel(d, orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
  await notify(env, {
    orgId,
    to: { scribeIds: offered.map((r) => r.scribeId) },
    kind: "waitlist_offer",
    title: "A shift you asked for is open again: you're first in line",
    body: `${label} · yours to take for the next ${minutes} minutes`,
    link: "/open-shifts",
    dedupeKey: `waitlist:${shiftId}:${until}`,
    urgent: true,
  });
  return true;
}

/**
 * Cron (every 5 minutes): ends holds that ran out. Scribes who didn't take it go back to waiting
 * (a later reopening offers it again); the Scribe who took it is done. Shifts still open are then
 * announced to everyone eligible.
 */
export async function runWaitlistCron(env: Bindings, now: Date, announce: (orgId: string, shiftId: string, holder: string | null) => Promise<void>): Promise<number> {
  const d = db(env.DB);
  const due = await d
    .select({ id: w.id, orgId: w.orgId, shiftId: w.shiftId, scribeId: w.scribeId, status: schema.shifts.status, holder: schema.shifts.scribeId, postedAt: schema.shifts.postedAt })
    .from(w)
    .innerJoin(schema.shifts, eq(schema.shifts.id, w.shiftId))
    .where(and(eq(w.status, "offered"), lte(w.offerUntil, now.toISOString())))
    .limit(50);
  if (!due.length) return 0;
  const took = due.filter((r) => r.holder === r.scribeId && r.status === "assigned" && !r.postedAt);
  const rest = due.filter((r) => !took.includes(r));
  if (took.length) await d.update(w).set({ status: "done" }).where(inArray(w.id, took.map((r) => r.id)));
  if (rest.length) await d.update(w).set({ status: "waiting", offeredAt: null, offerUntil: null }).where(inArray(w.id, rest.map((r) => r.id)));
  const shifts = new Map<string, (typeof due)[number]>();
  for (const r of due) shifts.set(r.shiftId, r);
  let announced = 0;
  for (const s of shifts.values()) {
    const stillOpen = s.status === "open" || (s.status === "assigned" && !!s.postedAt);
    if (!stillOpen) continue;
    await announce(s.orgId, s.shiftId, s.status === "assigned" ? s.holder : null);
    announced++;
  }
  return announced;
}

/** When a waitlisted Scribe gets the Shift, they're done waiting for it. */
export async function doneWaiting(env: Bindings, orgId: string, shiftId: string, scribeId: string): Promise<void> {
  await db(env.DB).update(w).set({ status: "done" }).where(and(eq(w.orgId, orgId), eq(w.shiftId, shiftId), eq(w.scribeId, scribeId)));
}
