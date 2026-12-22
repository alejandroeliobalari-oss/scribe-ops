/**
 * What a Provider login sees (docs/adr/0051): the schedule and regular Scribes of the Providers it
 * is linked to. Never pay, attendance, points, personal contacts, reasons for time off or patient
 * information. Every query is filtered by org and by the linked Provider ids.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  PROVIDER_SCHEDULE_DAYS,
  REGULAR_SCRIBE_DAYS,
  isRegularScribe,
  type ProviderSchedule,
  type ProviderScribeView,
  type ProviderShiftView,
  type ProviderTimeOffView,
} from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { addDays, dateIn } from "../assistant/util";
import { orgZone } from "../org-zone";

const { providers, providerLogins, shifts, sites, scribes, weeklyPatterns, timeOffRequests } = schema;
const DAY_MS = 86_400_000;
/** How far ahead "upcoming time off" looks. */
export const TIME_OFF_DAYS_AHEAD = 60;

export interface LinkedProvider {
  id: string;
  name: string;
  divisionId: string | null;
}

/** The Providers a Provider login is linked to, by name. */
export async function linkedProviders(d: DB, orgId: string, userId: string): Promise<LinkedProvider[]> {
  return d
    .select({ id: providers.id, name: providers.name, divisionId: providers.divisionId })
    .from(providerLogins)
    .innerJoin(providers, eq(providers.id, providerLogins.providerId))
    .where(and(eq(providerLogins.orgId, orgId), eq(providerLogins.userId, userId), eq(providers.orgId, orgId)))
    .orderBy(asc(providers.name));
}

/** Shifts of these Providers from `fromIso` to `toIso` (UTC instants), drafts left out. */
async function shiftRows(d: DB, orgId: string, providerIds: string[], fromIso: string, toIso: string) {
  if (!providerIds.length) return [];
  return d
    .select({
      id: shifts.id,
      providerId: shifts.providerId,
      scribeId: shifts.scribeId,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      status: shifts.status,
      remote: shifts.remote,
      timeOffRequestId: shifts.timeOffRequestId,
      siteName: sites.name,
      timezone: sites.timezone,
    })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.providerId, providerIds), eq(shifts.draft, false), gte(shifts.startsAt, fromIso), lte(shifts.startsAt, toIso)))
    .orderBy(asc(shifts.startsAt))
    .limit(500);
}

interface RegularInfo {
  /** scribeId -> providerId -> shifts together in the window */
  counts: Map<string, Map<string, number>>;
  /** scribeId -> providerIds where they're on the current weekly pattern */
  onPattern: Map<string, Set<string>>;
}

async function regularInfo(d: DB, orgId: string, providerIds: string[], now: Date): Promise<RegularInfo> {
  const zone = await orgZone(d, orgId);
  const counts = new Map<string, Map<string, number>>();
  const onPattern = new Map<string, Set<string>>();
  if (!providerIds.length) return { counts, onPattern };
  const past = await d
    .select({ scribeId: shifts.scribeId, providerId: shifts.providerId })
    .from(shifts)
    .where(
      and(
        eq(shifts.orgId, orgId),
        inArray(shifts.providerId, providerIds),
        eq(shifts.status, "assigned"),
        eq(shifts.draft, false),
        gte(shifts.startsAt, new Date(now.getTime() - REGULAR_SCRIBE_DAYS * DAY_MS).toISOString()),
        lte(shifts.startsAt, new Date(now.getTime() + PROVIDER_SCHEDULE_DAYS * DAY_MS).toISOString()),
      ),
    )
    .limit(2000);
  for (const r of past) {
    if (!r.scribeId) continue;
    const m = counts.get(r.scribeId) ?? new Map<string, number>();
    m.set(r.providerId, (m.get(r.providerId) ?? 0) + 1);
    counts.set(r.scribeId, m);
  }
  const today = dateIn(now, zone);
  const patterns = await d
    .select({ scribeId: weeklyPatterns.scribeId, providerId: weeklyPatterns.providerId, validUntil: weeklyPatterns.validUntil, validFrom: weeklyPatterns.validFrom })
    .from(weeklyPatterns)
    .where(and(eq(weeklyPatterns.orgId, orgId), inArray(weeklyPatterns.providerId, providerIds)));
  for (const p of patterns) {
    if (!p.scribeId || (p.validUntil && p.validUntil < today) || p.validFrom > addDays(today, PROVIDER_SCHEDULE_DAYS)) continue;
    const s = onPattern.get(p.scribeId) ?? new Set<string>();
    s.add(p.providerId);
    onPattern.set(p.scribeId, s);
  }
  return { counts, onPattern };
}

/** Scribes who are regular for at least one linked Provider: scribeId -> providerIds. */
function regularScribes(info: RegularInfo): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const ids = new Set([...info.counts.keys(), ...info.onPattern.keys()]);
  for (const scribeId of ids) {
    const providerIds = new Set([...(info.counts.get(scribeId)?.keys() ?? []), ...(info.onPattern.get(scribeId) ?? [])]);
    const regular = [...providerIds].filter((pid) => isRegularScribe(info.counts.get(scribeId)?.get(pid) ?? 0, !!info.onPattern.get(scribeId)?.has(pid)));
    if (regular.length) out.set(scribeId, regular);
  }
  return out;
}

export async function loadSchedule(d: DB, orgId: string, linked: LinkedProvider[], now = new Date()): Promise<ProviderSchedule> {
  const zone = await orgZone(d, orgId);
  const from = dateIn(now, zone);
  const to = addDays(from, PROVIDER_SCHEDULE_DAYS - 1);
  const providerIds = linked.map((p) => p.id);
  // A day of margin each side: Site-local dates are worked out below.
  const rows = await shiftRows(d, orgId, providerIds, new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS).toISOString(), new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS).toISOString());

  const timeOffIds = [...new Set(rows.flatMap((r) => (r.timeOffRequestId ? [r.timeOffRequestId] : [])))];
  const info = await regularInfo(d, orgId, providerIds, now);
  const regular = regularScribes(info);

  const offRows = regular.size
    ? await d
        .select({ id: timeOffRequests.id, scribeId: timeOffRequests.scribeId, startDate: timeOffRequests.startDate, endDate: timeOffRequests.endDate, startTime: timeOffRequests.startTime, endTime: timeOffRequests.endTime, status: timeOffRequests.status })
        .from(timeOffRequests)
        .where(
          and(
            eq(timeOffRequests.orgId, orgId),
            inArray(timeOffRequests.scribeId, [...regular.keys()].slice(0, 90)),
            inArray(timeOffRequests.status, ["finding_coverage", "pending_leave", "approved"]),
            gte(timeOffRequests.endDate, from),
            lte(timeOffRequests.startDate, addDays(from, TIME_OFF_DAYS_AHEAD)),
          ),
        )
        .orderBy(asc(timeOffRequests.startDate))
    : [];
  // Who is off on a covered day: the Scribe of the Time Off Request the Shift is covered for.
  const coverFor = timeOffIds.length
    ? await d
        .select({ id: timeOffRequests.id, scribeId: timeOffRequests.scribeId })
        .from(timeOffRequests)
        .where(and(eq(timeOffRequests.orgId, orgId), inArray(timeOffRequests.id, timeOffIds.slice(0, 90))))
    : [];
  const scribeIds = [...new Set([...rows.flatMap((r) => (r.scribeId ? [r.scribeId] : [])), ...offRows.map((r) => r.scribeId), ...coverFor.map((r) => r.scribeId)])];
  const names = new Map<string, string>();
  for (let i = 0; i < scribeIds.length; i += 90) {
    for (const s of await d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.id, scribeIds.slice(i, i + 90))))) names.set(s.id, s.name);
  }
  const offScribeOf = new Map(coverFor.map((r) => [r.id, r.scribeId]));

  const shiftViews: ProviderShiftView[] = [];
  for (const r of rows) {
    const tz = r.timezone || zone;
    const date = dateIn(new Date(r.startsAt), tz);
    if (date < from || date > to) continue;
    const offScribeId = r.timeOffRequestId ? offScribeOf.get(r.timeOffRequestId) : undefined;
    const state = r.status === "cancelled" ? "cancelled" : r.scribeId && r.status === "assigned" ? "covered" : "finding";
    shiftViews.push({
      id: r.id,
      providerId: r.providerId,
      date,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      timezone: tz,
      siteName: r.siteName,
      remote: r.remote,
      state,
      scribe: state === "covered" && r.scribeId ? { id: r.scribeId, name: names.get(r.scribeId) ?? "Scribe" } : null,
      offScribeName: offScribeId && offScribeId !== r.scribeId ? (names.get(offScribeId) ?? null) : null,
    });
  }

  const timeOff: ProviderTimeOffView[] = offRows.map((t) => ({
    id: t.id,
    scribeId: t.scribeId,
    scribeName: names.get(t.scribeId) ?? "Scribe",
    startDate: t.startDate,
    endDate: t.endDate,
    startTime: t.startTime,
    endTime: t.endTime,
    state: t.status === "approved" ? "approved" : "pending",
    providerIds: regular.get(t.scribeId) ?? [],
  }));

  return { from, to, providers: linked.map((p) => ({ id: p.id, name: p.name })), shifts: shiftViews, timeOff };
}

/** Scribes who work with the linked Providers: regular ones, plus anyone on an upcoming Shift. */
export async function loadScribes(d: DB, orgId: string, linked: LinkedProvider[], now = new Date()): Promise<ProviderScribeView[]> {
  const providerIds = linked.map((p) => p.id);
  if (!providerIds.length) return [];
  const info = await regularInfo(d, orgId, providerIds, now);
  const regular = regularScribes(info);
  const upcoming = await shiftRows(d, orgId, providerIds, now.toISOString(), new Date(now.getTime() + PROVIDER_SCHEDULE_DAYS * DAY_MS).toISOString());
  const next = new Map<string, string>();
  for (const r of upcoming) if (r.scribeId && r.status === "assigned" && !next.has(r.scribeId)) next.set(r.scribeId, r.startsAt);
  const ids = [...new Set([...regular.keys(), ...next.keys()])];
  if (!ids.length) return [];
  const rows: { id: string; name: string; workEmail: string; phone: string | null; phoneHidden: boolean; photoUpdatedAt: string | null; active: boolean }[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    rows.push(
      ...(await d
        .select({ id: scribes.id, name: scribes.name, workEmail: scribes.workEmail, phone: scribes.phone, phoneHidden: scribes.phoneHidden, photoUpdatedAt: scribes.photoUpdatedAt, active: scribes.active })
        .from(scribes)
        .where(and(eq(scribes.orgId, orgId), inArray(scribes.id, ids.slice(i, i + 90))))),
    );
  }
  const nameOf = new Map(linked.map((p) => [p.id, p.name]));
  return rows
    .filter((s) => s.active)
    .map((s) => {
      const together = info.counts.get(s.id) ?? new Map<string, number>();
      const pids = new Set([...together.keys(), ...(info.onPattern.get(s.id) ?? [])]);
      const regularFor = new Set(regular.get(s.id) ?? []);
      return {
        id: s.id,
        name: s.name,
        photoUrl: s.photoUpdatedAt ? `/api/provider-portal/photos/${s.id}?v=${encodeURIComponent(s.photoUpdatedAt)}` : null,
        workEmail: s.workEmail,
        phone: s.phoneHidden ? null : s.phone,
        providers: [...pids]
          .filter((pid) => nameOf.has(pid))
          .map((pid) => ({ id: pid, name: nameOf.get(pid)!, shifts: together.get(pid) ?? 0, regular: regularFor.has(pid) }))
          .sort((a, b) => b.shifts - a.shifts),
        nextShift: next.get(s.id) ?? null,
      };
    })
    .sort((a, b) => Number(b.providers.some((p) => p.regular)) - Number(a.providers.some((p) => p.regular)) || a.name.localeCompare(b.name));
}
