/**
 * The home dashboard on Today (docs/adr/0038): today at a glance, my tasks, what's coming up in the
 * next 7 days, open shifts per day for 14 days, and a metrics snapshot for this pay period
 * against the last one. Everything follows the viewer's walls: Providers in scope for shifts,
 * the Scribes they see for people dates. Computed on each visit, no new tables.
 */
import { and, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  COMING_UP_DAYS,
  OPEN_AHEAD_DAYS,
  clock12,
  myTaskState,
  payPeriodOf,
  snapshotValues,
  sortMyTasks,
  type ComingUpItem,
  type MetricTile,
  type MyTaskRow,
  type OpenDay,
  type TodayOverview,
} from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { addDays, dateIn} from "../assistant/util";
import { visibleScribeIds } from "../clients/wall";
import { loadReports } from "../metrics/load";
import { getTimeOffRules } from "../portal/rules";
import { chiefDirectory } from "./stale";
import { inScope, type Viewer } from "./scope";
import { orgZone } from "../org-zone";

const { shifts, scribes, providers, sites, tasks } = schema;

/** Most task rows shown; the rest are counted. */
const TASK_ROWS = 8;

type ScribeFilter = (scribeId: string) => boolean;

/**
 * Which Scribes' dates this viewer sees: the Client wall (visibleScribeIds), narrowed to one
 * Division when the Division chips pick one.
 */
export async function scribeFilter(d: DB, u: SessionUser, division: string | null): Promise<ScribeFilter> {
  const [seen, dir] = await Promise.all([visibleScribeIds(d, u), division ? chiefDirectory(d, u.orgId) : null]);
  return (id) => (seen === "all" || seen.has(id)) && (!dir || !division || dir.divisionsOfScribe(id).includes(division));
}

/** Shifts starting in [from, to) for the viewer, with each one's local date at its Site. */
async function shiftsBetween(d: DB, v: Viewer, fromIso: string, toIso: string) {
  const zone = await orgZone(d, v.orgId);
  const rows = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, status: shifts.status, scribeId: shifts.scribeId, tz: sites.timezone })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, v.orgId), eq(shifts.draft, false), ne(shifts.status, "cancelled"), gte(shifts.startsAt, fromIso), lt(shifts.startsAt, toIso), inScope(v, shifts.providerId)));
  return rows.map((r) => ({ ...r, date: dateIn(new Date(r.startsAt), r.tz ?? zone) }));
}

export async function myTasks(d: DB, v: Viewer, now: Date, today: string): Promise<TodayOverview["tasks"]> {
  const zone = await orgZone(d, v.orgId);
  const assigner = schema.users;
  const rows = await d
    .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate, dueTime: tasks.dueTime, createdAt: tasks.createdAt, assignedTo: tasks.assignedTo, assignedByName: assigner.name })
    .from(tasks)
    .leftJoin(assigner, eq(assigner.id, tasks.assignedBy))
    .where(and(eq(tasks.orgId, v.orgId), eq(tasks.status, "open"), or(eq(tasks.assignedTo, v.userId), and(eq(tasks.createdBy, v.userId), isNull(tasks.assignedTo)))))
    .limit(200);
  const mine: MyTaskRow[] = sortMyTasks(
    rows.map((r) => ({
      id: r.id,
      title: r.title,
      dueDate: r.dueDate,
      dueTime: r.dueTime,
      createdAt: r.createdAt,
      assignedByName: r.assignedTo === v.userId && r.assignedByName ? r.assignedByName : null,
      state: myTaskState(r.dueDate, r.dueTime, now, today, zone),
    })),
  );
  return { rows: mine.slice(0, TASK_ROWS), more: Math.max(0, mine.length - TASK_ROWS) };
}

const dayLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Dated items for the next 7 days (today included). */
export async function comingUp(d: DB, v: Viewer, sees: ScribeFilter, now: Date, today: string): Promise<ComingUpItem[]> {
  const last = addDays(today, COMING_UP_DAYS - 1);
  const items: ComingUpItem[] = [];
  const rq = schema.scribeRequirements;
  const rt = schema.requirementTypes;
  const to = schema.timeOffRequests;
  const [taskRows, rules, reqs, provs, starting, leaving, offs] = await Promise.all([
    d
      .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate, dueTime: tasks.dueTime })
      .from(tasks)
      .where(
        and(
          eq(tasks.orgId, v.orgId),
          eq(tasks.status, "open"),
          gte(tasks.dueDate, addDays(today, 1)),
          lte(tasks.dueDate, last),
          or(eq(tasks.assignedTo, v.userId), and(eq(tasks.createdBy, v.userId), isNull(tasks.assignedTo))),
        ),
      )
      .limit(50),
    getTimeOffRules(d, v.orgId),
    d
      .select({ scribeId: rq.scribeId, scribe: scribes.name, type: rt.name, expiresOn: rq.expiresOn })
      .from(rq)
      .innerJoin(rt, eq(rt.id, rq.typeId))
      .innerJoin(scribes, eq(scribes.id, rq.scribeId))
      .where(and(eq(scribes.orgId, v.orgId), eq(scribes.active, true), gte(rq.expiresOn, today), lte(rq.expiresOn, last)))
      .limit(200),
    d
      .select({ id: providers.id, name: providers.name, startDate: providers.startDate, endDate: providers.endDate })
      .from(providers)
      .where(
        and(
          eq(providers.orgId, v.orgId),
          or(and(gte(providers.startDate, today), lte(providers.startDate, last)), and(gte(providers.endDate, today), lte(providers.endDate, last))),
          v.providers === "all" ? undefined : v.providers.length ? inArray(providers.id, v.providers) : sql`0`,
        ),
      )
      .limit(100),
    d
      .select({ id: scribes.id, name: scribes.name, date: scribes.startDate })
      .from(scribes)
      .where(and(eq(scribes.orgId, v.orgId), gte(scribes.startDate, today), lte(scribes.startDate, last)))
      .limit(100),
    d
      .select({ id: scribes.id, name: scribes.name, date: scribes.lastDayAvailable })
      .from(scribes)
      .where(and(eq(scribes.orgId, v.orgId), eq(scribes.active, true), gte(scribes.lastDayAvailable, today), lte(scribes.lastDayAvailable, last)))
      .limit(100),
    // Time off starting in the window (tomorrow on: today's is in the glance tiles).
    d
      .select({ id: to.id, scribeId: to.scribeId, scribe: scribes.name, startDate: to.startDate, endDate: to.endDate, status: to.status })
      .from(to)
      .innerJoin(scribes, eq(scribes.id, to.scribeId))
      .where(and(eq(to.orgId, v.orgId), inArray(to.status, ["approved", "pending_leave", "finding_coverage"]), gte(to.startDate, addDays(today, 1)), lte(to.startDate, last)))
      .limit(200),
  ]);

  for (const t of taskRows) {
    if (!t.dueDate) continue;
    items.push({ key: `task:${t.id}`, date: t.dueDate, kind: "task", title: t.title, detail: t.dueTime ? `Task due ${clock12(t.dueTime)}` : "Task due", link: "/tasks" });
  }
  // Pay period cutoff: the last day of the current period, or the next one when it falls inside the window.
  for (const day of [today, addDays(today, rules.payPeriodDays)]) {
    const p = payPeriodOf(day, rules.payPeriodAnchor, rules.payPeriodDays);
    if (p.end >= today && p.end <= last && !items.some((i) => i.key === `cutoff:${p.end}`)) {
      items.push({ key: `cutoff:${p.end}`, date: p.end, kind: "pay_cutoff", title: "Pay period cutoff", detail: `Time card corrections due by 11:59 PM (${dayLabel(p.start)} to ${dayLabel(p.end)})`, link: "/time-cards" });
    }
  }
  // Requirements: one row per type and day, naming up to three scribes.
  const reqGroups = new Map<string, { date: string; type: string; names: string[]; ids: string[] }>();
  for (const r of reqs) {
    if (!r.expiresOn || !sees(r.scribeId)) continue;
    const k = `${r.expiresOn}|${r.type}`;
    const g = reqGroups.get(k) ?? { date: r.expiresOn, type: r.type, names: [], ids: [] };
    g.names.push(r.scribe);
    g.ids.push(r.scribeId);
    reqGroups.set(k, g);
  }
  for (const [k, g] of reqGroups) {
    const extra = g.names.length > 3 ? ` and ${g.names.length - 3} more` : "";
    items.push({
      key: `req:${k}`,
      date: g.date,
      kind: "requirement",
      title: `${g.type} expires`,
      detail: `${g.names.slice(0, 3).join(", ")}${extra}`,
      link: g.ids.length === 1 ? `/scribes/${g.ids[0]}` : "/people",
    });
  }
  for (const p of provs) {
    if (p.startDate && p.startDate >= today && p.startDate <= last) items.push({ key: `pstart:${p.id}`, date: p.startDate, kind: "provider_start", title: `${p.name} starts`, detail: "Provider start date", link: "/providers" });
    if (p.endDate && p.endDate >= today && p.endDate <= last) items.push({ key: `pend:${p.id}`, date: p.endDate, kind: "provider_end", title: `${p.name}'s last day`, detail: "Provider end date", link: "/providers" });
  }
  for (const s of starting) if (s.date && sees(s.id)) items.push({ key: `sstart:${s.id}`, date: s.date, kind: "scribe_start", title: `${s.name} starts`, detail: "New scribe", link: `/scribes/${s.id}` });
  for (const s of leaving) if (s.date && sees(s.id)) items.push({ key: `sleave:${s.id}`, date: s.date, kind: "scribe_leaving", title: `${s.name}'s last day`, detail: "Last day available", link: `/scribes/${s.id}` });
  for (const o of offs) {
    if (!sees(o.scribeId)) continue;
    const span = o.endDate > o.startDate ? `Off through ${dayLabel(o.endDate)}` : "Off for the day";
    const status = o.status === "finding_coverage" ? " · finding coverage" : o.status === "pending_leave" ? " · leave pending" : "";
    items.push({ key: `off:${o.id}`, date: o.startDate, kind: "time_off", title: `${o.scribe} is off`, detail: `${span}${status}`, link: "/time-off" });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 60);
}

/** Open and total shifts per day for the next 14 days (today first). */
export function openByDay(rows: { date: string; status: string }[], today: string): OpenDay[] {
  const days: OpenDay[] = Array.from({ length: OPEN_AHEAD_DAYS }, (_, i) => ({ date: addDays(today, i), open: 0, total: 0 }));
  const byDate = new Map(days.map((x) => [x.date, x]));
  for (const r of rows) {
    const day = byDate.get(r.date);
    if (!day) continue;
    day.total++;
    if (r.status === "open") day.open++;
  }
  return days;
}

/** This pay period against the last one: fill rate, call-out rate, overtime hours, unfilled shifts. */
export async function metricsSnapshot(env: Bindings, v: Viewer, now: Date, today: string): Promise<TodayOverview["metrics"]> {
  const rules = await getTimeOffRules(db(env.DB), v.orgId);
  const period = payPeriodOf(today, rules.payPeriodAnchor, rules.payPeriodDays);
  const prevPeriod = payPeriodOf(addDays(period.start, -1), rules.payPeriodAnchor, rules.payPeriodDays);
  const [cur, prev] = await Promise.all([loadReports(env, v.orgId, { from: period.start, to: period.end }, v.providers, now), loadReports(env, v.orgId, { from: prevPeriod.start, to: prevPeriod.end }, v.providers, now)]);
  const totals = (r: Awaited<ReturnType<typeof loadReports>>) =>
    r.divisions.reduce((a, x) => ({ total: a.total + x.total, assigned: a.assigned + x.assigned, callOuts: a.callOuts + x.callOuts, overtimeHours: a.overtimeHours + x.overtimeHours }), { total: 0, assigned: 0, callOuts: 0, overtimeHours: 0 });
  const a = snapshotValues(totals(cur));
  const b = snapshotValues(totals(prev));
  const tiles: MetricTile[] = [
    { key: "fill_rate", label: "Fill rate", value: a.fill_rate, previous: b.fill_rate, unit: "pct", better: "up", link: "/metrics" },
    { key: "call_out_rate", label: "Call-outs per 100 shifts", value: a.call_out_rate, previous: b.call_out_rate, unit: "per100", better: "down", link: "/metrics#people" },
    { key: "overtime", label: "Overtime", value: a.overtime, previous: b.overtime, unit: "hours", better: "down", link: "/metrics#divisions" },
    { key: "unfilled", label: "Shifts without a scribe", value: a.unfilled, previous: b.unfilled, unit: "count", better: "down", link: "/coverage" },
  ];
  return { period, previous: prevPeriod, tiles };
}

/** `v` is already narrowed to `division` when the Division chips pick one (narrowToDivision). */
export async function buildOverview(env: Bindings, u: SessionUser, v: Viewer, division: string | null, now: Date): Promise<TodayOverview> {
  const zone = await orgZone(db(env.DB), u.orgId);
  const d = db(env.DB);
  const today = dateIn(now, zone);
  const sees = await scribeFilter(d, u, division);
  const to = schema.timeOffRequests;
  // Shifts from a little before today to the end of the 14-day window, so Site time zones line up.
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 12 * 3_600_000).toISOString();
  const until = new Date(Date.parse(`${addDays(today, OPEN_AHEAD_DAYS)}T00:00:00Z`) + 12 * 3_600_000).toISOString();
  const [ahead, offToday, taskList, coming, metrics] = await Promise.all([
    shiftsBetween(d, v, from, until),
    d
      .select({ scribeId: to.scribeId })
      .from(to)
      .where(and(eq(to.orgId, v.orgId), inArray(to.status, ["approved", "pending_leave"]), lte(to.startDate, today), gte(to.endDate, today))),
    myTasks(d, v, now, today),
    comingUp(d, v, sees, now, today),
    metricsSnapshot(env, v, now, today),
  ]);
  const todays = ahead.filter((s) => s.date === today);
  const t = now.toISOString();
  return {
    glance: {
      shifts: todays.length,
      working: todays.filter((s) => s.status === "assigned" && s.startsAt <= t && s.endsAt > t).length,
      open: todays.filter((s) => s.status === "open").length,
      timeOff: new Set(offToday.filter((o) => sees(o.scribeId)).map((o) => o.scribeId)).size,
    },
    tasks: taskList,
    comingUp: coming,
    openAhead: openByDay(ahead, today),
    metrics,
  };
}
