/**
 * Today page for chiefs (MET1, docs/adr/0031): today's call-outs, who hasn't clocked in, open
 * shifts in the next 48 hours, approvals waiting, stale requests, day notes, unusual patterns
 * and mentions, for the Divisions the manager looks after. Computed on each visit, no new tables.
 */
import { and, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { unusualSentence, type StaleItem, type TodayApproval, type TodayRow, type TodayView, type UnusualAlertView, type MentionView, type StartPage, dateFormat } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { dateIn} from "../assistant/util";
import { shiftWhen } from "../activity/record";
import { missingClockIns } from "../attendance/service";
import { chiefDirectory, ownersOf, staleCandidates } from "./stale";
import { unusualLink } from "./unusual";
import { inScope, seesProvider, type Viewer } from "./scope";
import { notSnoozed } from "../follow-up/snoozes";
import { orgZone } from "../org-zone";

const { shifts, scribes, providers, sites, users } = schema;

const time = (iso: string, tz: string) => dateFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export async function approvalCounts(d: DB, v: Viewer, now: Date): Promise<TodayApproval[]> {
  const senior = v.divisionIds === null;
  const n = (rows: { n: number }[] | { n: number } | undefined) => Number((Array.isArray(rows) ? rows[0] : rows)?.n ?? 0);
  const count = sql<number>`count(*)`;
  const sr = schema.shiftRequests;
  const dr = schema.dropRequests;
  const sw = schema.shiftSwaps;
  const co = schema.callOuts;
  const tc = schema.timeCardCorrections;
  const ot = schema.overtimeApprovals;
  const cr = schema.scribeChangeRequests;
  const future = sql`${shifts.startsAt} > ${now.toISOString()}`;
  const scribeInMyDivisions = senior
    ? undefined
    : v.divisionIds!.length
      ? sql`${cr.scribeId} in (select scribe_id from scribe_divisions where division_id in (${sql.join(v.divisionIds!.map((id) => sql`${id}`), sql`, `)}))`
      : sql`0`;
  const [pickups, drops, swaps, outs, cards, overtime, changes, review] = await Promise.all([
    d.select({ n: count }).from(sr).innerJoin(shifts, eq(shifts.id, sr.shiftId)).where(and(eq(sr.orgId, v.orgId), eq(sr.status, "pending"), future, notSnoozed(v.userId, "pickup", sr.id, now), inScope(v, shifts.providerId))),
    d.select({ n: count }).from(dr).innerJoin(shifts, eq(shifts.id, dr.shiftId)).where(and(eq(dr.orgId, v.orgId), eq(dr.status, "pending"), future, notSnoozed(v.userId, "drop", dr.id, now), inScope(v, shifts.providerId))),
    d.select({ n: count }).from(sw).innerJoin(shifts, eq(shifts.id, sw.fromShiftId)).where(and(eq(sw.orgId, v.orgId), eq(sw.status, "awaiting_manager"), notSnoozed(v.userId, "swap", sw.id, now), inScope(v, shifts.providerId))),
    d.select({ n: count }).from(co).innerJoin(shifts, eq(shifts.id, co.shiftId)).where(and(eq(co.orgId, v.orgId), eq(co.status, "awaiting_chief"), notSnoozed(v.userId, "call_out", co.id, now), inScope(v, shifts.providerId))),
    d.select({ n: count }).from(tc).where(and(eq(tc.orgId, v.orgId), eq(tc.status, "pending"), notSnoozed(v.userId, "time_card", tc.id, now), inScope(v, tc.providerId))),
    senior ? d.select({ n: count }).from(ot).where(and(eq(ot.orgId, v.orgId), eq(ot.status, "pending"), notSnoozed(v.userId, "overtime", ot.id, now))) : Promise.resolve([{ n: 0 }]),
    d.select({ n: count }).from(cr).where(and(eq(cr.orgId, v.orgId), eq(cr.status, "pending"), scribeInMyDivisions, notSnoozed(v.userId, "scribe_change", cr.id, now))),
    senior ? d.select({ n: count }).from(schema.suggestions).where(and(eq(schema.suggestions.orgId, v.orgId), eq(schema.suggestions.status, "pending"), notSnoozed(v.userId, "suggestion", schema.suggestions.id, now))) : Promise.resolve([{ n: 0 }]),
  ]);
  const all: TodayApproval[] = [
    { key: "call_outs", label: "Call-outs to approve", count: n(outs), link: "/coverage" },
    { key: "pickups", label: "Pickup requests", count: n(pickups), link: "/open-shifts" },
    { key: "drops", label: "Drop requests", count: n(drops), link: "/open-shifts" },
    { key: "swaps", label: "Shift swaps", count: n(swaps), link: "/coverage" },
    { key: "time_cards", label: "Time card corrections", count: n(cards), link: "/time-cards" },
    { key: "overtime", label: "Overtime approvals", count: n(overtime), link: "/attendance" },
    { key: "scribe_changes", label: "Scribe change requests", count: n(changes), link: "/change-requests" },
    { key: "review", label: "Assistant suggestions", count: n(review), link: "/review" },
  ];
  return all.filter((a) => a.count > 0);
}

/** The stale items this manager decides or can see. */
export async function staleFor(d: DB, v: Viewer, now: Date): Promise<StaleItem[]> {
  const items = await staleCandidates(d, v.orgId, now);
  if (!items.length) return [];
  const strip = ({ providerId: _p, scribeId: _s, ownerUserId: _o, seniorsOnly: _so, ...i }: (typeof items)[number]): StaleItem => i;
  if (v.divisionIds === null) return items.map(strip);
  const dir = await chiefDirectory(d, v.orgId);
  const mine = new Set(v.divisionIds);
  const managers = new Set([v.userId]);
  return items
    .filter((i) => {
      if (i.seniorsOnly) return false;
      if (ownersOf(i, dir, managers).includes(v.userId)) return true;
      if (i.kind === "scribe_change") return dir.divisionsOfScribe(i.scribeId ?? "").some((id) => mine.has(id));
      if (i.kind === "task" && i.ownerUserId === v.userId) return true;
      return seesProvider(v, i.providerId);
    })
    .map(strip);
}

export async function unusualFor(d: DB, v: Viewer, now: Date): Promise<UnusualAlertView[]> {
  const ua = schema.unusualAlerts;
  const rows = await d
    .select()
    .from(ua)
    .where(and(eq(ua.orgId, v.orgId), isNull(ua.dismissedAt), gte(ua.createdAt, new Date(now.getTime() - 14 * 86_400_000).toISOString())))
    .orderBy(desc(ua.createdAt))
    .limit(30);
  let visible = rows;
  if (v.divisionIds !== null) {
    const dir = await chiefDirectory(d, v.orgId);
    const mine = new Set(v.divisionIds);
    visible = rows.filter((r) => r.scope === "site" || dir.divisionsOfScribe(r.subjectId).some((id) => mine.has(id)));
  }
  return visible.slice(0, 10).map((r) => {
    const recentRate = r.recentShifts ? r.recentEvents / r.recentShifts : 0;
    const baselineRate = r.baselineShifts ? r.baselineEvents / r.baselineShifts : 0;
    return {
      id: r.id,
      kind: r.kind,
      scope: r.scope,
      subjectName: r.subjectName,
      sentence: unusualSentence(r.kind, r.scope, { subjectName: r.subjectName, recentEvents: r.recentEvents, recentRate, baselineRate }),
      link: unusualLink(r.scope, r.subjectId),
      createdAt: r.createdAt,
    };
  });
}

export async function mentionsFor(d: DB, v: Viewer, now: Date): Promise<MentionView[]> {
  const m = schema.mentions;
  const rows = await d
    .select()
    .from(m)
    .where(and(eq(m.orgId, v.orgId), eq(m.userId, v.userId), gte(m.createdAt, new Date(now.getTime() - 7 * 86_400_000).toISOString())))
    .orderBy(desc(m.createdAt))
    .limit(10);
  return rows.map((r) => ({ id: r.id, byName: r.byName, where: r.where, excerpt: r.excerpt, link: r.link, createdAt: r.createdAt }));
}

/**
 * The Division chips on Today (TDY8): the Divisions this manager looks after (only when there are
 * several), and the viewer narrowed to one of them when `divisionId` is one of those.
 */
export async function narrowToDivision(d: DB, v: Viewer, divisionId: string | null | undefined): Promise<{ viewer: Viewer; divisions: { id: string; name: string }[]; division: string | null }> {
  const dv = schema.divisions;
  const rows = await d
    .select({ id: dv.id, name: dv.name })
    .from(dv)
    .where(and(eq(dv.orgId, v.orgId), v.divisionIds === null ? undefined : v.divisionIds.length ? inArray(dv.id, v.divisionIds) : sql`0`))
    .orderBy(dv.name);
  const divisions = rows.length > 1 ? rows : [];
  if (!divisionId || !divisions.some((x) => x.id === divisionId)) return { viewer: v, divisions, division: null };
  const inDivision = await d.select({ id: providers.id }).from(providers).where(and(eq(providers.orgId, v.orgId), eq(providers.divisionId, divisionId)));
  const ids = inDivision.map((p) => p.id).filter((id) => v.providers === "all" || v.providers.includes(id));
  return { viewer: { ...v, providers: ids, divisionIds: [divisionId] }, divisions, division: divisionId };
}

export async function buildToday(d: DB, viewer: Viewer, now: Date, divisionId?: string | null): Promise<TodayView> {
  const zone = await orgZone(d, viewer.orgId);
  const { viewer: v, divisions, division } = await narrowToDivision(d, viewer, divisionId);
  const today = dateIn(now, zone);
  const co = schema.callOuts;
  const dn = schema.dayNotes;
  const [me, outs, missing, open, approvals, stale, notes, unusual, mentions] = await Promise.all([
    d.select({ startPage: users.startPage }).from(users).where(eq(users.id, v.userId)).get(),
    d
      .select({ id: co.id, scribe: scribes.name, status: co.status, startTime: co.startTime, endTime: co.endTime, startsAt: shifts.startsAt, provider: providers.name, tz: sites.timezone })
      .from(co)
      .innerJoin(shifts, eq(shifts.id, co.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(scribes, eq(scribes.id, co.scribeId))
      .where(and(eq(co.orgId, v.orgId), eq(co.date, today), inArray(co.status, ["awaiting_chief", "approved", "attested"]), inScope(v, shifts.providerId)))
      .orderBy(shifts.startsAt)
      .limit(50),
    missingClockIns(d, v.orgId, now.getTime()),
    d
      .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, provider: providers.name, site: sites.name, tz: sites.timezone, reason: shifts.openReason })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(
        and(
          eq(shifts.orgId, v.orgId),
          eq(shifts.status, "open"),
          eq(shifts.draft, false),
          gte(shifts.startsAt, now.toISOString()),
          lt(shifts.startsAt, new Date(now.getTime() + 48 * 3_600_000).toISOString()),
          inScope(v, shifts.providerId),
        ),
      )
      .orderBy(shifts.startsAt)
      .limit(50),
    approvalCounts(d, v, now),
    staleFor(d, v, now),
    d
      .select({ id: dn.id, kind: dn.kind, body: dn.body, author: dn.authorName, divisionId: dn.divisionId, division: schema.divisions.name })
      .from(dn)
      .leftJoin(schema.divisions, eq(schema.divisions.id, dn.divisionId))
      .where(and(eq(dn.orgId, v.orgId), eq(dn.date, today), v.divisionIds === null ? undefined : or(eq(dn.divisionId, ""), v.divisionIds.length ? inArray(dn.divisionId, v.divisionIds) : sql`0`)))
      .orderBy(dn.createdAt)
      .limit(30),
    unusualFor(d, v, now),
    mentionsFor(d, v, now),
  ]);
  // Missed clock-ins come for the whole org; keep the viewer's Providers.
  let notClockedIn: TodayRow[] = [];
  if (missing.length) {
    const info = await d
      .select({ id: shifts.id, providerId: shifts.providerId, provider: providers.name, tz: sites.timezone })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(inArray(shifts.id, missing.slice(0, 80).map((m) => m.shiftId)));
    const byId = new Map(info.map((i) => [i.id, i]));
    notClockedIn = missing
      .filter((m) => seesProvider(v, byId.get(m.shiftId)?.providerId))
      .map((m) => {
        const i = byId.get(m.shiftId)!;
        return { id: m.shiftId, title: m.scribeName, detail: `${i.provider} · started ${time(m.startsAt, i.tz ?? zone)}`, link: `/?shift=${m.shiftId}` };
      });
  }
  const dateLabel = dateFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(`${today}T12:00:00Z`));
  return {
    date: today,
    dateLabel,
    startPage: me?.startPage ?? "calendar",
    divisions,
    division,
    callOuts: outs.map((r) => ({
      id: r.id,
      title: r.scribe,
      detail: `${r.provider} · ${r.startTime ? `${r.startTime}-${r.endTime}` : time(r.startsAt, r.tz ?? zone)}${r.status === "awaiting_chief" ? " · waiting for approval" : ""}`,
      link: "/coverage",
    })),
    notClockedIn,
    openSoon: open.map((r) => ({ id: r.id, title: r.provider, detail: `${shiftWhen(r.startsAt, r.tz ?? zone)} · ${r.site}`, link: `/?view=day&date=${dateIn(new Date(r.startsAt), zone)}&shift=${r.id}` })),
    approvals,
    stale: stale.slice(0, 20),
    dayNotes: notes.map((n) => ({
      id: n.id,
      title: n.kind === "log" ? `Ops log${n.division ? ` · ${n.division}` : ""}` : n.division ? `Note · ${n.division}` : "Note",
      detail: `${n.body} (${n.author})`,
      link: `/?view=day&date=${today}`,
    })),
    unusual,
    mentions,
  };
}

