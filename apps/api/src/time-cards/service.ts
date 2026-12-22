/**
 * Time Card Corrections (docs/adr/0018). A Scribe sends corrected in/out times for a past
 * Shift from the portal; the Chief Scribe of the Shift's Provider's Division (and the senior
 * roles) approve or deny it, like time off. Scribes are reminded before each pay period's
 * 11:59 pm cutoff; a correction after the cutoff is still taken, marked Late, and needs a
 * historical time card correction in Workday (Ale, 2026-12-17).
 */
import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import {
  checkCorrection,
  correctedHours,
  cutoffAt,
  DEFAULT_TIME_CARD_SETTINGS,
  LATE_CORRECTION_MESSAGE,
  localTime,
  payPeriodOf,
  reminderDue,
  reminderTitle,
  TIME_CARD_REASON_LABEL,
  type PayPeriodCutoff,
  type TimeCardCorrectionView,
  type TimeCardReason,
  type TimeCardSettings,
  type TimeCardShift,
  type TimeOffRules, dateFormat } from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { addDays, dateIn} from "../assistant/util";
import { getTimeOffRules } from "../portal/rules";
import { notify } from "../notifications/notify";
import { approvalActions } from "../notifications/actions";
import { emitLive } from "../live/hub";
import { published } from "../shifts/published";
import type { Bindings } from "../env";
import { orgZone, orgZonesForRun } from "../org-zone";

const { shifts, providers, sites, scribes, timeCardCorrections: tcc } = schema;
type CorrectionInput = { shiftId: string; clockIn: string; clockOut: string; breakMinutes: number; reason: TimeCardReason; note?: string };

// ---------------------------------------------------------------------------
// Settings and pay period

export async function getTimeCardSettings(d: DB, orgId: string): Promise<TimeCardSettings> {
  const row = await d.select().from(schema.timeCardSettings).where(eq(schema.timeCardSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_TIME_CARD_SETTINGS;
  const days = row.reminderDaysBefore
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 13);
  return { reminderDaysBefore: [...new Set(days)], reminderHour: row.reminderHour };
}

export async function saveTimeCardSettings(d: DB, orgId: string, s: TimeCardSettings): Promise<void> {
  const row = { reminderDaysBefore: [...new Set(s.reminderDaysBefore)].sort((a, b) => b - a).join(","), reminderHour: s.reminderHour };
  await d.insert(schema.timeCardSettings).values({ orgId, ...row }).onConflictDoUpdate({ target: schema.timeCardSettings.orgId, set: row });
}

/** The pay period containing `date`, with its cutoff instant. */
export function periodFor(date: string, rules: Pick<TimeOffRules, "payPeriodAnchor" | "payPeriodDays">, zone: string): PayPeriodCutoff {
  const p = payPeriodOf(date, rules.payPeriodAnchor, rules.payPeriodDays);
  // The cutoff is 11:59 pm on the last day in the company's zone (docs/adr/0068).
  return { ...p, cutoffAt: cutoffAt(p.end, zone) };
}

// ---------------------------------------------------------------------------
// Reading

const viewColumns = {
  id: tcc.id,
  scribeId: tcc.scribeId,
  scribeName: scribes.name,
  shiftId: tcc.shiftId,
  providerId: tcc.providerId,
  providerName: tcc.providerName,
  siteName: tcc.siteName,
  siteTimezone: tcc.siteTimezone,
  workDate: tcc.workDate,
  scheduledStart: tcc.scheduledStart,
  scheduledEnd: tcc.scheduledEnd,
  clockIn: tcc.clockIn,
  clockOut: tcc.clockOut,
  breakMinutes: tcc.breakMinutes,
  reason: tcc.reason,
  note: tcc.note,
  status: tcc.status,
  periodStart: tcc.periodStart,
  periodEnd: tcc.periodEnd,
  late: tcc.late,
  decidedByName: tcc.decidedByName,
  decisionNote: tcc.decisionNote,
  decidedAt: tcc.decidedAt,
  createdAt: tcc.createdAt,
};
const toView = (r: Omit<TimeCardCorrectionView, "hours" | "reason"> & { reason: string }): TimeCardCorrectionView => ({
  ...r,
  reason: (r.reason in TIME_CARD_REASON_LABEL ? r.reason : "other") as TimeCardReason,
  hours: correctedHours(r.clockIn, r.clockOut, r.breakMinutes),
});

/** Corrections, newest work date first. */
export async function listCorrections(
  d: DB,
  orgId: string,
  opts: { scribeId?: string; ids?: string[]; status?: TimeCardCorrectionView["status"][]; from?: string; to?: string; providerIds?: string[]; limit?: number },
): Promise<TimeCardCorrectionView[]> {
  const where = [eq(tcc.orgId, orgId)];
  if (opts.scribeId) where.push(eq(tcc.scribeId, opts.scribeId));
  if (opts.ids) where.push(opts.ids.length ? inArray(tcc.id, opts.ids) : sql`0`);
  if (opts.status) where.push(inArray(tcc.status, opts.status));
  if (opts.from) where.push(gte(tcc.workDate, opts.from));
  if (opts.to) where.push(lte(tcc.workDate, opts.to));
  if (opts.providerIds) where.push(opts.providerIds.length ? inArray(tcc.providerId, opts.providerIds) : sql`0`);
  const rows = await d
    .select(viewColumns)
    .from(tcc)
    .innerJoin(scribes, eq(scribes.id, tcc.scribeId))
    .where(and(...where))
    .orderBy(desc(tcc.workDate), desc(tcc.createdAt))
    .limit(opts.limit ?? 300);
  return rows.map(toView);
}

/** The Scribe's Shifts that have started, in this pay period and the two before it. */
export async function correctableShifts(d: DB, orgId: string, scribeId: string, rules: TimeOffRules, now = new Date()): Promise<TimeCardShift[]> {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const current = periodFor(today, rules, zone);
  const from = addDays(current.start, -2 * rules.payPeriodDays);
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      providerName: providers.name,
      siteName: sites.name,
      tz: sites.timezone,
      clockInAt: schema.attendanceRecords.clockInAt,
      clockOutAt: schema.attendanceRecords.clockOutAt,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    // PRT10: the clocked times, so the Scribe sees which shift needs fixing.
    .leftJoin(schema.attendanceRecords, eq(schema.attendanceRecords.shiftId, shifts.id))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.scribeId, scribeId),
        eq(shifts.status, "assigned"),
        published(),
        gte(shifts.startsAt, `${addDays(from, -1)}T00:00:00`),
        lte(shifts.startsAt, now.toISOString()),
      ),
    )
    .orderBy(desc(shifts.startsAt));
  const ids = rows.map((r) => r.id);
  const open = ids.length
    ? await d
        .select({ id: tcc.id, shiftId: tcc.shiftId })
        .from(tcc)
        .where(and(eq(tcc.orgId, orgId), inArray(tcc.shiftId, ids), inArray(tcc.status, ["pending", "approved"])))
    : [];
  const byShift = new Map(open.map((o) => [o.shiftId, o.id]));
  return rows
    .map((r) => {
      const tz = r.tz || zone;
      const workDate = dateIn(new Date(r.startsAt), tz);
      const p = periodFor(workDate, rules, zone);
      return {
        id: r.id,
        providerName: r.providerName,
        siteName: r.siteName,
        siteTimezone: tz,
        workDate,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        scheduledStart: localTime(r.startsAt, tz),
        scheduledEnd: localTime(r.endsAt, tz),
        closed: now.getTime() > Date.parse(p.cutoffAt),
        correctionId: byShift.get(r.id) ?? null,
        clockIn: r.clockInAt ? localTime(r.clockInAt, tz) : null,
        clockOut: r.clockOutAt ? localTime(r.clockOutAt, tz) : null,
      };
    })
    .filter((s) => s.workDate >= from);
}

// ---------------------------------------------------------------------------
// Writing

export type CreateCorrectionResult =
  | { ok: true; correction: TimeCardCorrectionView }
  | { ok: false; error: "unknown_shift" | "not_started" | "already_sent" | "too_long" | "break_too_long" | "too_old" };

export async function createCorrection(
  env: Bindings,
  waitUntil: (p: Promise<unknown>) => void,
  actor: { orgId: string; userId: string; name: string },
  scribeId: string,
  input: CorrectionInput,
  now = new Date(),
): Promise<CreateCorrectionResult> {
  const d = db(env.DB);
  const { orgId } = actor;
  const zone = await orgZone(d, orgId);
  const problem = checkCorrection(input);
  if (problem) return { ok: false, error: problem };
  const shift = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, providerId: shifts.providerId, providerName: providers.name, siteName: sites.name, tz: sites.timezone })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.id, input.shiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), published()))
    .get();
  if (!shift) return { ok: false, error: "unknown_shift" };
  if (Date.parse(shift.startsAt) > now.getTime()) return { ok: false, error: "not_started" };
  const rules = await getTimeOffRules(d, orgId);
  const tz = shift.tz || zone;
  const workDate = dateIn(new Date(shift.startsAt), tz);
  // Same window the form offers: this pay period and the two before it.
  if (workDate < addDays(periodFor(dateIn(now, zone), rules, zone).start, -2 * rules.payPeriodDays)) return { ok: false, error: "too_old" };
  const dup = await d
    .select({ id: tcc.id })
    .from(tcc)
    .where(and(eq(tcc.orgId, orgId), eq(tcc.shiftId, shift.id), inArray(tcc.status, ["pending", "approved"])))
    .get();
  if (dup) return { ok: false, error: "already_sent" };

  const period = periodFor(workDate, rules, zone);
  const late = now.getTime() > Date.parse(period.cutoffAt);
  const id = newId("tcc");
  await d.insert(tcc).values({
    id,
    orgId,
    scribeId,
    shiftId: shift.id,
    providerId: shift.providerId,
    providerName: shift.providerName,
    siteName: shift.siteName,
    siteTimezone: tz,
    workDate,
    scheduledStart: localTime(shift.startsAt, tz),
    scheduledEnd: localTime(shift.endsAt, tz),
    clockIn: input.clockIn,
    clockOut: input.clockOut,
    breakMinutes: input.breakMinutes,
    reason: input.reason,
    note: input.note?.trim() || null,
    periodStart: period.start,
    periodEnd: period.end,
    late,
  });
  const [correction] = await listCorrections(d, orgId, { ids: [id] });
  waitUntil(emitLive(env, orgId, { entity: "time_card", id, op: "create" }));
  waitUntil(
    notify(env, {
      orgId,
      to: { managersOfShift: shift.id },
      kind: "time_card_correction",
      title: `${late ? "Late time card correction" : "Time card correction"} from ${actor.name}`,
      body: `${correction!.providerName} on ${workDate}: ${input.clockIn}-${input.clockOut} (scheduled ${correction!.scheduledStart}-${correction!.scheduledEnd}). ${TIME_CARD_REASON_LABEL[input.reason]}.${late ? ` ${LATE_CORRECTION_MESSAGE}` : ""}`,
      link: "/time-cards",
      dedupeKey: `tcc:${id}`,
      exceptUserId: actor.userId,
      // Approve or deny from the phone notification (COM2, docs/adr/0033).
      actions: approvalActions(`/api/time-cards/${id}`),
    }),
  );
  return { ok: true, correction: correction! };
}

/** The Scribe takes back a correction still waiting for approval. */
export async function withdrawCorrection(env: Bindings, orgId: string, id: string, scribeId: string): Promise<boolean> {
  const res = await db(env.DB)
    .update(tcc)
    .set({ status: "withdrawn", decidedAt: nowIso() })
    .where(and(eq(tcc.id, id), eq(tcc.orgId, orgId), eq(tcc.scribeId, scribeId), eq(tcc.status, "pending")))
    .returning({ id: tcc.id });
  if (res[0]) await emitLive(env, orgId, { entity: "time_card", id, op: "update" });
  return !!res[0];
}

/** A manager approves or denies a pending correction; the Scribe is told. */
export async function decideCorrection(
  env: Bindings,
  actor: { orgId: string; userId: string; name: string },
  id: string,
  outcome: "approved" | "denied",
  note: string | undefined,
): Promise<TimeCardCorrectionView | null> {
  const d = db(env.DB);
  const res = await d
    .update(tcc)
    .set({ status: outcome, decidedAt: nowIso(), decidedBy: actor.userId, decidedByName: actor.name, decisionNote: note?.trim() || null })
    .where(and(eq(tcc.id, id), eq(tcc.orgId, actor.orgId), eq(tcc.status, "pending")))
    .returning({ id: tcc.id });
  if (!res[0]) return null;
  const [row] = await listCorrections(d, actor.orgId, { ids: [id] });
  await emitLive(env, actor.orgId, { entity: "time_card", id, op: "update" });
  await notify(env, {
    orgId: actor.orgId,
    to: { scribeIds: [row!.scribeId] },
    kind: "time_card_decided",
    title: outcome === "approved" ? `Your time card correction for ${row!.workDate} is approved` : `Your time card correction for ${row!.workDate} was not approved`,
    body: [note?.trim(), outcome === "approved" && row!.late ? "It will be entered as a historical correction in Workday." : null].filter(Boolean).join(" ") || null,
    link: "/time-card",
    dedupeKey: `tcc-decided:${id}`,
  });
  return row!;
}

// ---------------------------------------------------------------------------
// Reminders (hourly cron)

/**
 * Hourly: on each reminder day, once the org-local reminder hour has passed, tells every
 * Scribe who has worked a Shift this pay period to send any corrections before the cutoff.
 * Deduped per (period, reminder) so later hours, and reruns, send nothing more.
 */
export async function runTimeCardReminders(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let sent = 0;
  const orgs = await orgZonesForRun(env, "time-card-reminders");
  for (const org of orgs) {
    const zone = org.tz;
    const today = dateIn(now, zone);
    const hour = Number(dateFormat("en-US", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(now));
    const rules = await getTimeOffRules(d, org.id);
    const period = periodFor(today, rules, zone);
    const settings = await getTimeCardSettings(d, org.id);
    const days = reminderDue(today, hour, period.end, settings);
    if (days === null) continue;
    const dedupeKey = `tcc-remind:${period.end}:${days}`;
    // Cheap check first: the free plan gives a cron 10 ms of CPU.
    const done = await d
      .select({ id: schema.notifications.id })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.orgId, org.id), eq(schema.notifications.dedupeKey, dedupeKey)))
      .get();
    if (done) continue;
    const worked = await d
      .selectDistinct({ scribeId: shifts.scribeId })
      .from(shifts)
      .where(
        and(
          eq(shifts.orgId, org.id),
          eq(shifts.status, "assigned"),
          isNotNull(shifts.scribeId),
          published(),
          gte(shifts.startsAt, `${addDays(period.start, -1)}T00:00:00`),
          lte(shifts.startsAt, now.toISOString()),
        ),
      );
    const scribeIds = worked.flatMap((w) => (w.scribeId ? [w.scribeId] : []));
    if (!scribeIds.length) continue;
    const endLabel = dateFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${period.end}T12:00:00Z`));
    sent += await notify(env, {
      orgId: org.id,
      to: { scribeIds },
      kind: "time_card_reminder",
      title: reminderTitle(days, endLabel),
      body: "Missed a clock-in or clock-out, or worked different hours? Send a time card correction before the pay period closes.",
      link: "/time-card",
      dedupeKey,
    });
  }
  return sent;
}
