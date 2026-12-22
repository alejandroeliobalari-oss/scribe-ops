/**
 * Workstream 4 jobs (docs/adr/0028). No new Cron Triggers (free plan): these run from the
 * existing 5-minute, hourly and daily slots in index.ts's scheduled() dispatcher. Queries are
 * small and notify()'s dedupe keys make every reminder happen once (10 ms CPU per run).
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { addDays, advanceRemindersDue, clockTime, closeItems, payPeriodOf, type BusyDate, dateFormat } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { dateIn} from "../assistant/util";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { getTimeOffRules } from "../portal/rules";
import { markLeaveShifts, openLeaveShifts } from "../time-off/service";
import { emitLive } from "../live/hub";
import { closeChecklist, getAttendancePolicy, listPayHolidays, pointsBoard } from "./service";
import { orgZone } from "../org-zone";
import { orgsForRun } from "../ops/org-batch";

const { shifts, sites, providers, attendanceRecords: ar, timeOffRequests: tor } = schema;

/** This run's companies for one loop (ops/org-batch.ts, docs/adr/0069). */
const orgIds = (env: Bindings, loop: string): Promise<string[]> => orgsForRun(env, `payroll:${loop}`);

// ---- Every 5 minutes: missing clock-out nudge (TIM2) ------------------------------

/** Scribes still clocked in to a Shift that ended at least the nudge minutes ago (within 6 hours). */
export async function runClockOutNudges(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  const earliest = new Date(now.getTime() - 6 * 3_600_000).toISOString();
  const latest = new Date(now.getTime() - 10 * 60_000).toISOString();
  const rows = await d
    .select({ orgId: ar.orgId, shiftId: ar.shiftId, scribeId: ar.scribeId, endsAt: shifts.endsAt, tz: sites.timezone, provider: providers.name })
    .from(ar)
    .innerJoin(shifts, eq(shifts.id, ar.shiftId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(isNotNull(ar.shiftId), isNotNull(ar.clockInAt), isNull(ar.clockOutAt), gte(shifts.endsAt, earliest), lt(shifts.endsAt, latest)))
    .limit(50);
  let sent = 0;
  const policies = new Map<string, number>();
  for (const r of rows) {
    if (!policies.has(r.orgId)) policies.set(r.orgId, (await getAttendancePolicy(d, r.orgId)).clockOutNudgeMinutes);
    if (Date.parse(r.endsAt) + policies.get(r.orgId)! * 60_000 > now.getTime()) continue;
    sent += await notify(env, {
      orgId: r.orgId,
      to: { scribeIds: [r.scribeId] },
      kind: "clock_out_missing",
      title: "Did you forget to clock out?",
      body: `Your shift with ${r.provider} ended at ${clockTime(r.endsAt, r.tz)}. Clock out now, or send a time card correction with the right time.`,
      link: "/",
      dedupeKey: `clockout:${r.shiftId}`,
    });
  }
  return sent;
}

// ---- Hourly: pay period close reminders (TIM3) -----------------------------------

/** At 8 am org time the day before and the day of the cutoff, each chief with open items is told. */
export async function runPayPeriodClose(env: Bindings, now = new Date()): Promise<number> {
  let sent = 0;
  for (const orgId of await orgIds(env, "runPayPeriodClose")) {
    const d = db(env.DB);
    // 8 am in the company's own zone (docs/adr/0068).
    const zone = await orgZone(d, orgId);
    const today = dateIn(now, zone);
    const hour = Number(dateFormat("en-US", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(now));
    if (hour < 8) continue;
    const rules = await getTimeOffRules(d, orgId);
    // Cheap check before any heavy query: only the last two days of a period.
    const end = payPeriodOf(today, rules.payPeriodAnchor, rules.payPeriodDays).end;
    if (today !== end && today !== addDays(end, -1)) continue;
    const list = await closeChecklist(d, orgId, today, undefined, now.getTime());
    for (const g of list.groups) {
      const n = closeItems(g);
      if (!n || g.signedOffAt) continue;
      sent += await notify(env, {
        orgId,
        to: g.userId ? { userIds: [g.userId] } : SENIOR_MANAGERS,
        kind: "pay_period_close",
        title: today === end ? `Pay period closes tonight at 11:59 pm: ${n} item${n === 1 ? "" : "s"} to check` : `Pay period closes tomorrow: ${n} item${n === 1 ? "" : "s"} to check`,
        body: [
          g.correctionsWaiting && `${g.correctionsWaiting} correction${g.correctionsWaiting === 1 ? "" : "s"} waiting`,
          g.missingPunches && `${g.missingPunches} missing punch${g.missingPunches === 1 ? "" : "es"}`,
          g.overtimeToApprove && `${g.overtimeToApprove} overtime to approve`,
          g.freeClocksWaiting && `${g.freeClocksWaiting} clock-in${g.freeClocksWaiting === 1 ? "" : "s"} with no shift to review`,
        ]
          .filter(Boolean)
          .join(", "),
        link: "/attendance?tab=close",
        dedupeKey: `pp-close:${end}:${today}:${g.userId ?? "senior"}`,
      });
    }
  }
  return sent;
}

// ---- Daily: advance reminders (OFF3), leave sync (OFF4), points alerts (TIM5) -------

export async function runPayrollDaily(env: Bindings, now = new Date()): Promise<void> {
  for (const orgId of await orgIds(env, "runPayrollDaily")) {
    const d = db(env.DB);
    const today = dateIn(now, await orgZone(d, orgId));
    await advanceReminders(env, d, orgId, today);
    await syncLeaves(env, d, orgId, today);
    await pointsAlerts(env, d, orgId, today);
  }
}

/** OFF3: before a busy date stops counting as Advance, remind every active Scribe once. */
async function advanceReminders(env: Bindings, d: DB, orgId: string, today: string): Promise<void> {
  const rules = await getTimeOffRules(d, orgId);
  const plan = await d.select({ days: schema.timeOffRules.advanceReminderDays }).from(schema.timeOffRules).where(eq(schema.timeOffRules.orgId, orgId)).get();
  const lead = plan?.days ?? 7;
  if (!lead) return;
  // Busy dates whose Advance deadline is within the next lead days: around `months` months out.
  const horizonFrom = addDays(today, 27 * rules.advanceNoticeMonths);
  const horizonTo = addDays(today, 32 * rules.advanceNoticeMonths + lead);
  const [holidays, blackouts] = await Promise.all([
    listPayHolidays(d, orgId, horizonFrom, horizonTo),
    d
      .select({ id: schema.blackoutDates.id, label: schema.blackoutDates.label, startDate: schema.blackoutDates.startDate, endDate: schema.blackoutDates.endDate })
      .from(schema.blackoutDates)
      .where(and(eq(schema.blackoutDates.orgId, orgId), gte(schema.blackoutDates.startDate, horizonFrom), lte(schema.blackoutDates.startDate, horizonTo))),
  ]);
  const busy: BusyDate[] = [
    ...holidays.map((h) => ({ key: `holiday:${h.id}`, kind: "holiday" as const, label: h.name, startDate: h.date, endDate: h.date })),
    ...blackouts.map((b) => ({ key: `blackout:${b.id}`, kind: "blackout" as const, label: b.label, startDate: b.startDate, endDate: b.endDate })),
  ];
  const due = advanceRemindersDue(busy, today, rules.advanceNoticeMonths, lead);
  if (!due.length) return;
  const scribeIds = (await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.active, true)))).map((s) => s.id);
  const fmt = (x: string) => dateFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${x}T12:00:00Z`));
  for (const b of due) {
    const when = b.startDate === b.endDate ? fmt(b.startDate) : `${fmt(b.startDate)} to ${fmt(b.endDate)}`;
    await notify(env, {
      orgId,
      to: { scribeIds },
      kind: "time_off_reminder",
      title: b.kind === "holiday" ? `Want time off around ${b.label} (${when})? Ask by ${fmt(b.askBy)}` : `Blackout dates coming: ${b.label}, ${when}`,
      body:
        b.kind === "holiday"
          ? `Requests sent by ${fmt(b.askBy)} have ${rules.advanceNoticeMonths} months' notice, so they're approved right away and your chief scribe finds coverage.`
          : "Time off can't be requested on blackout dates. Plan any time off around them now, while it still counts as Advance notice.",
      link: "/time-off",
      dedupeKey: `advance-remind:${b.key}`,
    });
  }
}

/**
 * OFF4: Shifts generated after a leave was sent are marked Pending leave too, and once Workday
 * approved it, opened for coverage like the rest.
 */
async function syncLeaves(env: Bindings, d: DB, orgId: string, today: string): Promise<void> {
  const leaves = await d
    .select({ id: tor.id, scribeId: tor.scribeId, startDate: tor.startDate, endDate: tor.endDate, status: tor.status })
    .from(tor)
    .where(and(eq(tor.orgId, orgId), eq(tor.notice, "leave"), inArray(tor.status, ["pending_leave", "approved"]), gte(tor.endDate, today)))
    .limit(50);
  for (const l of leaves) {
    const changed = l.status === "approved" ? await openLeaveShifts(d, orgId, l.id, l.scribeId, l.startDate, l.endDate) : await markLeaveShifts(d, orgId, l.id, l.scribeId, l.startDate, l.endDate);
    for (const id of changed) await emitLive(env, orgId, { entity: "shift", id, op: "update" });
  }
}

/** TIM5: tell senior roles once when a Scribe's points reach the alert level (per level, per day reached). */
async function pointsAlerts(env: Bindings, d: DB, orgId: string, today: string): Promise<void> {
  const policy = await getAttendancePolicy(d, orgId);
  if (!policy.pointsEnabled || policy.pointsAlertAt <= 0) return;
  const board = (await pointsBoard(d, orgId, today, policy)).filter((s) => s.overLimit).slice(0, 20);
  for (const s of board) {
    // Keyed by the newest occurrence, so a new one past the level alerts again; roll-offs don't.
    const latest = s.lines[0]?.date ?? today;
    await notify(env, {
      orgId,
      to: SENIOR_MANAGERS,
      kind: "attendance_points",
      title: `${s.scribeName} has ${s.total} attendance points`,
      body: `That's at or over the alert level of ${policy.pointsAlertAt}. See the occurrences on Attendance > Points.`,
      link: "/attendance?tab=points",
      dedupeKey: `points:${s.scribeId}:${latest}`,
    });
  }
}
