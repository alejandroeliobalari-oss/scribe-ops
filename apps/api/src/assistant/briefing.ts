/**
 * Monday briefing (AI1) and monthly leadership report (MET4), workstream 8. Plain-text emails built
 * from the same facts as the reports (metrics/load.ts); the wording is a template, not AI, so
 * every number is exactly what Metrics shows. Run from the hourly trigger (no new cron).
 */
import { and, eq, gte, inArray, isNull, lt, lte } from "drizzle-orm";
import { NO_DIVISION, providersInScope, resolveFlag, seesAllDivisions, isManager, WEEKDAY_NAMES, type Role } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { deliver } from "../email/outbox";
import { loadFlagOverrides } from "../ops/flags";
import { published } from "../shifts/published";
import { ORG_TIMEZONE, addDays, dateIn, shiftLabel } from "./util";
import { loadForecast, loadReports, loadRoi, type Scope } from "../metrics/load";
import { getReportSettings } from "../metrics/settings";
import { firstName } from "../email/context";

const { users, managerDivisions, providers, shifts, sites, scribes } = schema;

const hourIn = (at: Date) => Number(new Intl.DateTimeFormat("en-US", { timeZone: ORG_TIMEZONE, hour: "numeric", hourCycle: "h23" }).format(at));
const weekdayIn = (at: Date) => new Date(`${dateIn(at)}T00:00:00Z`).getUTCDay();
const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

interface Manager {
  id: string;
  name: string;
  email: string;
  role: Role;
  scope: Scope;
}

async function managers(d: DB, orgId: string): Promise<Manager[]> {
  const [people, links, provs] = await Promise.all([
    d.select({ id: users.id, name: users.name, email: users.email, role: users.role }).from(users).where(and(eq(users.orgId, orgId), isNull(users.removedAt))),
    d.select({ userId: managerDivisions.userId, divisionId: managerDivisions.divisionId }).from(managerDivisions),
    d.select({ id: providers.id, divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, orgId)),
  ]);
  return people
    .filter((p) => isManager(p.role))
    .map((p) => ({ ...p, scope: providersInScope(p.role, links.filter((l) => l.userId === p.id).map((l) => l.divisionId), provs) }));
}

const googleConnected = async (d: DB, orgId: string) =>
  !!(await d.select({ orgId: schema.googleConnections.orgId }).from(schema.googleConnections).where(eq(schema.googleConnections.orgId, orgId)).get());

/** Hourly: Monday briefing at the set hour, monthly report on the 1st an hour later. */
export async function runReportEmails(env: Bindings, at = new Date()): Promise<{ briefings: number; reports: number }> {
  const d = db(env.DB);
  const orgs = await d.select({ id: schema.orgs.id }).from(schema.orgs);
  let briefings = 0;
  let reports = 0;
  for (const { id: orgId } of orgs) {
    const set = await getReportSettings(d, orgId);
    const hour = hourIn(at);
    const isMonday = weekdayIn(at) === 1;
    const isFirst = dateIn(at).endsWith("-01");
    if (!(set.briefingOn && isMonday && hour === set.briefingHour) && !(set.monthlyReportOn && isFirst && hour === (set.briefingHour + 1) % 24)) continue;
    // Without Google every email would wait in the outbox to be sent by hand: skip.
    if (!(await googleConnected(d, orgId))) continue;
    const flags = await loadFlagOverrides(env, orgId);
    if (set.briefingOn && isMonday && hour === set.briefingHour) {
      for (const m of await managers(d, orgId)) {
        const scope = seesAllDivisions(m.role) ? "all" : m.scope === "all" ? [] : m.scope;
        if (!resolveFlag("briefing_email", flags, seesAllDivisions(m.role) ? "all" : await divisionsOf(d, m.id))) continue;
        if ((await sendBriefing(env, orgId, m, at, scope)) === "sent") briefings++;
      }
    }
    if (set.monthlyReportOn && isFirst && hour === (set.briefingHour + 1) % 24 && resolveFlag("leadership_report", flags, [])) {
      const roles: Role[] =
        set.monthlyRecipients === "account_managers" ? ["account_manager"] : set.monthlyRecipients === "senior_chiefs" ? ["senior_chief"] : ["account_manager", "senior_chief"];
      const to = (await managers(d, orgId)).filter((m) => roles.includes(m.role));
      reports += await sendMonthlyReport(env, orgId, to, at);
    }
  }
  return { briefings, reports };
}

async function divisionsOf(d: DB, userId: string): Promise<string[]> {
  return (await d.select({ id: managerDivisions.divisionId }).from(managerDivisions).where(eq(managerDivisions.userId, userId))).map((r) => r.id);
}

/** The facts behind one manager's briefing. Exported for the preview route and tests. */
export async function briefingFacts(env: Bindings, orgId: string, scope: Scope, at = new Date()) {
  const d = db(env.DB);
  const today = dateIn(at);
  const inScope = scope === "all" ? undefined : inArray(shifts.providerId, scope.length ? scope : ["-"]);
  const weekEnd = `${addDays(today, 8)}T00:00:00.000Z`;
  const [open, forecast, leaving, pickups, callOutsWaiting, tasksOpen, suggestions, timeOff, reports] = await Promise.all([
    d
      .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt, siteName: sites.name, providerName: providers.name, timezone: sites.timezone })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "open"), published(), gte(shifts.startsAt, at.toISOString()), lt(shifts.startsAt, weekEnd), inScope))
      .orderBy(shifts.startsAt),
    loadForecast(env, orgId, 4, scope, at),
    d
      .select({ name: scribes.name, lda: scribes.lastDayAvailable })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true), gte(scribes.lastDayAvailable, today), lte(scribes.lastDayAvailable, addDays(today, 30))))
      .orderBy(scribes.lastDayAvailable),
    d
      .select({ id: schema.shiftRequests.id })
      .from(schema.shiftRequests)
      .innerJoin(shifts, eq(shifts.id, schema.shiftRequests.shiftId))
      .where(and(eq(schema.shiftRequests.orgId, orgId), eq(schema.shiftRequests.status, "pending"), inScope)),
    d
      .select({ id: schema.callOuts.id })
      .from(schema.callOuts)
      .innerJoin(shifts, eq(shifts.id, schema.callOuts.shiftId))
      .where(and(eq(schema.callOuts.orgId, orgId), eq(schema.callOuts.status, "awaiting_chief"), inScope)),
    d.select({ id: schema.tasks.id, providerId: schema.tasks.providerId }).from(schema.tasks).where(and(eq(schema.tasks.orgId, orgId), eq(schema.tasks.status, "open"))),
    scope === "all" ? d.select({ id: schema.suggestions.id }).from(schema.suggestions).where(and(eq(schema.suggestions.orgId, orgId), eq(schema.suggestions.status, "pending"))) : Promise.resolve([]),
    scope === "all"
      ? d.select({ id: schema.timeOffRequests.id }).from(schema.timeOffRequests).where(and(eq(schema.timeOffRequests.orgId, orgId), eq(schema.timeOffRequests.status, "finding_coverage")))
      : Promise.resolve([]),
    // This Sunday-to-Saturday week, for overtime risk.
    loadReports(env, orgId, { from: today, to: addDays(today, 6) }, scope, at),
  ]);
  const tasks = scope === "all" ? tasksOpen.length : tasksOpen.filter((t) => t.providerId && scope.includes(t.providerId)).length;
  return {
    today,
    open: open.map((s) => shiftLabel(s)),
    forecast,
    leaving: leaving.map((l) => ({ name: l.name, lda: l.lda! })),
    overtimeHours: reports.spend.reduce((s, m) => s + m.overtimeHours, 0),
    pending: { pickups: pickups.length, callOuts: callOutsWaiting.length, tasks, suggestions: suggestions.length, timeOff: timeOff.length },
  };
}

export function briefingText(name: string, f: Awaited<ReturnType<typeof briefingFacts>>, appUrl: string): { subject: string; body: string } {
  const gaps4 = f.forecast.weeks.reduce((s, w) => s + w.expectedGaps, 0);
  const lines = [`Good morning ${firstName(name)},`, "", `Here is your week in Roster (${f.today}).`, ""];
  lines.push(`OPEN SHIFTS THIS WEEK: ${f.open.length}`);
  for (const s of f.open.slice(0, 10)) lines.push(`• ${s}`);
  if (f.open.length > 10) lines.push(`…and ${f.open.length - 10} more.`);
  lines.push("", `EXPECTED GAPS, NEXT 4 WEEKS: ${gaps4}`);
  for (const w of f.forecast.weeks) lines.push(`• Week of ${w.weekStart}: ${w.open} open, ${w.departing} from departures, ${w.timeOff} from time off`);
  lines.push("", `LEAVING IN THE NEXT 30 DAYS: ${f.leaving.length}`);
  for (const l of f.leaving.slice(0, 10)) lines.push(`• ${l.name}, last day ${l.lda}`);
  if (f.overtimeHours > 0) lines.push("", `OVERTIME RISK: ${f.overtimeHours} h over the weekly limit already scheduled this week.`);
  const p = f.pending;
  const waiting = [
    p.callOuts && `${p.callOuts} call-out${p.callOuts === 1 ? "" : "s"} waiting for a chief`,
    p.pickups && `${p.pickups} pickup request${p.pickups === 1 ? "" : "s"}`,
    p.timeOff && `${p.timeOff} time off request${p.timeOff === 1 ? "" : "s"} still finding coverage`,
    p.suggestions && `${p.suggestions} AI suggestion${p.suggestions === 1 ? "" : "s"} to review`,
    p.tasks && `${p.tasks} open task${p.tasks === 1 ? "" : "s"}`,
  ].filter(Boolean);
  lines.push("", "WAITING ON YOU", ...(waiting.length ? waiting.map((w) => `• ${w}`) : ["• Nothing. Nice."]));
  lines.push("", `Open Roster: ${appUrl}`, "", "You get this every Monday. Turn it off in Settings > Reports.");
  const subject = `Roster this week: ${f.open.length} open shift${f.open.length === 1 ? "" : "s"}, ${waiting.length ? `${waiting.length} thing${waiting.length === 1 ? "" : "s"} waiting` : "nothing waiting"}`;
  return { subject, body: lines.join("\n") };
}

async function sendBriefing(env: Bindings, orgId: string, m: Manager, at: Date, scope: Scope) {
  const f = await briefingFacts(env, orgId, scope, at);
  const { subject, body } = briefingText(m.name, f, env.APP_URL.replace(/\/$/, ""));
  const res = await deliver(env, { orgId, kind: "briefing", to: m.email, toName: m.name, subject, body, dedupeKey: `briefing:${m.id}:${f.today}` });
  return res.status;
}

/** Previous calendar month, YYYY-MM-01 to its last day. */
export function lastMonth(today: string): { from: string; to: string; label: string } {
  const [y, mo] = today.split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, mo - 2, 1));
  const end = new Date(Date.UTC(y, mo - 1, 0));
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
    label: new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(start),
  };
}

export async function monthlyReportText(env: Bindings, orgId: string, at = new Date()) {
  const range = lastMonth(dateIn(at));
  const [r, roi] = await Promise.all([loadReports(env, orgId, range, "all", at), loadRoi(env, orgId, at)]);
  const total = r.divisions.reduce((s, x) => s + x.total, 0);
  const assigned = r.divisions.reduce((s, x) => s + x.assigned, 0);
  const month = range.from.slice(0, 7);
  const saved = roi.months.find((m) => m.month === month)?.hours ?? 0;
  const spend = r.spend.find((m) => m.month === month) ?? { overtimeHours: 0, incentiveCents: 0, incentiveShifts: 0 };
  const hc = r.headcount.find((m) => m.month === month) ?? { active: 0, hires: 0, departures: 0 };
  const worst = r.providers.filter((p) => p.rate !== null && p.rate < 0.9).slice(0, 5);
  const topDay = r.callOuts.byWeekday.indexOf(Math.max(...r.callOuts.byWeekday));
  const lines = [
    `Roster monthly report: ${range.label}`,
    "",
    `Coverage: ${pct(total ? assigned / total : null)} of ${total} shifts had a scribe.`,
    `Call-outs: ${r.callOuts.total}${r.callOuts.total ? ` (most on ${WEEKDAY_NAMES[topDay]}s)` : ""}.`,
    `Overtime: ${spend.overtimeHours} h over the ${r.weeklyHoursLimit} h weekly limit. Shift Incentives: ${dollars(spend.incentiveCents)} on ${spend.incentiveShifts} shifts.`,
    `Headcount: ${hc.active} active scribes at month end, ${hc.hires} hired, ${hc.departures} left.`,
    `Admin time saved by automation: about ${saved} h (${roi.totalHours} h since ${roi.since ?? "the start"}).`,
    "",
    "BY DIVISION",
    ...r.divisions.map((x) => `• ${x.name}: ${pct(x.fillRate)} covered (${x.assigned}/${x.total}), ${x.callOuts} call-outs${x.late || x.noShows ? `, ${x.late} late, ${x.noShows} no-show${x.noShows === 1 ? "" : "s"}` : ""}, ${x.overtimeHours} h overtime`),
  ];
  if (worst.length) lines.push("", "PROVIDERS BELOW 90% COVERAGE", ...worst.map((p) => `• ${p.name}${p.division && p.division !== NO_DIVISION.name ? ` (${p.division})` : ""}: ${pct(p.rate)} (${p.assigned}/${p.total})`));
  lines.push("", `Details: ${env.APP_URL.replace(/\/$/, "")}/metrics`);
  return { subject: `Roster monthly report: ${range.label}`, body: lines.join("\n"), month };
}

async function sendMonthlyReport(env: Bindings, orgId: string, to: Manager[], at: Date): Promise<number> {
  if (!to.length) return 0;
  const { subject, body, month } = await monthlyReportText(env, orgId, at);
  let sent = 0;
  for (const m of to) {
    const res = await deliver(env, { orgId, kind: "leadership_report", to: m.email, toName: m.name, subject, body, dedupeKey: `monthly:${m.id}:${month}` });
    if (res.status === "sent") sent++;
  }
  return sent;
}
