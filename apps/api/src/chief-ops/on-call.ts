/**
 * On-call chief rota (CHF1, docs/adr/0047). One cell per Division per date: that person is on call
 * from office close that day until the next opening (all day on days without office hours).
 * Outside office hours, urgent notices about a Shift go to its Division's on-call chief first
 * (notifications/notify.ts); the Division's own chiefs get a quiet copy, and an unanswered
 * call-out reaches them after Settings "on-call first" minutes (cron.ts).
 */
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { addDays, isManager, onCallDateAt, orgToday, seesAllDivisions, startOfWeek, type OnCallEntry, type OnCallNow, type OnCallRepeatInput, type OnCallSetInput, type OnCallWeek } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { divisionsFor, getChiefOpsSettings } from "./settings";
import { orgZone } from "../org-zone";

const { onCallShifts, users, managerDivisions, notificationPrefs, divisions } = schema;

/** Text numbers managers set in Settings > You (the same number scribes see on call-outs, issue #67). */
export async function phonesOf(d: DB, userIds: string[]): Promise<Map<string, string | null>> {
  if (!userIds.length) return new Map();
  const rows = await d.select({ userId: notificationPrefs.userId, phone: notificationPrefs.smsPhone }).from(notificationPrefs).where(inArray(notificationPrefs.userId, [...new Set(userIds)].slice(0, 90)));
  return new Map(rows.map((r) => [r.userId, r.phone?.trim() || null]));
}

/** Managers who may go on call: senior roles for any Division, chiefs for theirs. */
async function people(d: DB, orgId: string) {
  const rows = await d.select({ userId: users.id, name: users.name, role: users.role }).from(users).where(and(eq(users.orgId, orgId), isNull(users.removedAt))).orderBy(users.name);
  const managers = rows.filter((r) => isManager(r.role));
  const md = managers.length
    ? await d.select({ userId: managerDivisions.userId, divisionId: managerDivisions.divisionId }).from(managerDivisions).where(inArray(managerDivisions.userId, managers.map((m) => m.userId).slice(0, 90)))
    : [];
  return managers.map((m) => ({ userId: m.userId, name: m.name, senior: seesAllDivisions(m.role), divisionIds: md.filter((x) => x.userId === m.userId).map((x) => x.divisionId) }));
}

async function entries(d: DB, orgId: string, from: string, to: string, divisionIds: string[]): Promise<OnCallEntry[]> {
  if (!divisionIds.length) return [];
  const rows = await d
    .select({ id: onCallShifts.id, date: onCallShifts.date, divisionId: onCallShifts.divisionId, userId: onCallShifts.userId, name: users.name })
    .from(onCallShifts)
    .innerJoin(users, eq(users.id, onCallShifts.userId))
    .where(and(eq(onCallShifts.orgId, orgId), gte(onCallShifts.date, from), lte(onCallShifts.date, to), inArray(onCallShifts.divisionId, divisionIds.slice(0, 90))));
  const phones = await phonesOf(d, rows.map((r) => r.userId));
  return rows.map((r) => ({ ...r, phone: phones.get(r.userId) ?? null }));
}

export async function onCallWeek(d: DB, u: SessionUser, weekStartIn: string): Promise<OnCallWeek> {
  const weekStart = startOfWeek(weekStartIn);
  const divs = await divisionsFor(d, u);
  return {
    weekStart,
    divisions: divs,
    people: await people(d, u.orgId),
    entries: await entries(d, u.orgId, weekStart, addDays(weekStart, 6), divs.map((x) => x.id)),
    canEdit: divs.length > 0,
  };
}

export type OnCallError = "not_your_division" | "not_a_manager" | "cant_cover_division";

/** Sets (or clears, userId null) the cells; only the manager's own Divisions. */
export async function setOnCall(d: DB, u: SessionUser, input: OnCallSetInput): Promise<{ ok: true; changed: number } | { ok: false; error: OnCallError }> {
  const mine = new Set((await divisionsFor(d, u)).map((x) => x.id));
  if (input.divisionIds.some((id) => !mine.has(id))) return { ok: false, error: "not_your_division" };
  if (input.userId) {
    const who = (await people(d, u.orgId)).find((p) => p.userId === input.userId);
    if (!who) return { ok: false, error: "not_a_manager" };
    // A chief can only be on call for Divisions they run; senior roles for any.
    if (!who.senior && input.divisionIds.some((id) => !who.divisionIds.includes(id))) return { ok: false, error: "cant_cover_division" };
  }
  let changed = 0;
  for (const date of input.dates) {
    for (const divisionId of input.divisionIds) {
      if (input.userId) {
        await d
          .insert(onCallShifts)
          .values({ id: newId("onc"), orgId: u.orgId, date, divisionId, userId: input.userId, createdBy: u.userId })
          .onConflictDoUpdate({ target: [onCallShifts.orgId, onCallShifts.date, onCallShifts.divisionId], set: { userId: input.userId, createdBy: u.userId } });
      } else {
        await d.delete(onCallShifts).where(and(eq(onCallShifts.orgId, u.orgId), eq(onCallShifts.date, date), eq(onCallShifts.divisionId, divisionId)));
      }
      changed++;
    }
  }
  return { ok: true, changed };
}

/** Copies one week onto the next `weeks` weeks. Filled cells stay unless `overwrite`. */
export async function repeatOnCall(d: DB, u: SessionUser, input: OnCallRepeatInput): Promise<{ ok: true; copied: number } | { ok: false; error: OnCallError }> {
  const mine = (await divisionsFor(d, u)).map((x) => x.id);
  const scope = input.divisionIds.length ? input.divisionIds : mine;
  if (scope.some((id) => !mine.includes(id))) return { ok: false, error: "not_your_division" };
  const weekStart = startOfWeek(input.weekStart);
  const source = await entries(d, u.orgId, weekStart, addDays(weekStart, 6), scope);
  if (!source.length) return { ok: true, copied: 0 };
  const later = await entries(d, u.orgId, addDays(weekStart, 7), addDays(weekStart, 7 * input.weeks + 6), scope);
  const taken = new Set(later.map((e) => `${e.date}|${e.divisionId}`));
  let copied = 0;
  for (let w = 1; w <= input.weeks; w++) {
    for (const e of source) {
      const date = addDays(e.date, 7 * w);
      if (!input.overwrite && taken.has(`${date}|${e.divisionId}`)) continue;
      await d
        .insert(onCallShifts)
        .values({ id: newId("onc"), orgId: u.orgId, date, divisionId: e.divisionId, userId: e.userId, createdBy: u.userId })
        .onConflictDoUpdate({ target: [onCallShifts.orgId, onCallShifts.date, onCallShifts.divisionId], set: { userId: e.userId, createdBy: u.userId } });
      copied++;
    }
  }
  return { ok: true, copied };
}

/** Who is on call now (outside office hours) or tonight (in them), per Division the manager sees. */
export async function onCallNow(d: DB, u: SessionUser, now = new Date()): Promise<OnCallNow> {
  const zone = await orgZone(d, u.orgId);
  const s = await getChiefOpsSettings(d, u.orgId);
  const current = onCallDateAt(now, s, zone);
  const date = current ?? orgToday(zone, now);
  const divs = await divisionsFor(d, u);
  const list = await entries(d, u.orgId, date, date, divs.map((x) => x.id));
  return {
    offHours: current !== null,
    date,
    rows: divs.map((x) => {
      const e = list.find((l) => l.divisionId === x.id);
      return { divisionId: x.id, divisionName: x.name, userId: e?.userId ?? null, name: e?.name ?? null, phone: e?.phone ?? null };
    }),
  };
}

/** The on-call chief for a Division right now, or null in office hours or when nobody is set. */
export async function onCallForDivision(d: DB, orgId: string, divisionId: string | null, now = new Date()): Promise<{ userId: string; name: string; phone: string | null } | null> {
  if (!divisionId) return null;
  const date = onCallDateAt(now, await getChiefOpsSettings(d, orgId), await orgZone(d, orgId));
  if (!date) return null;
  const [e] = await entries(d, orgId, date, date, [divisionId]);
  return e ? { userId: e.userId, name: e.name, phone: e.phone } : null;
}

/** For notify(): the on-call chief of a Shift's Division when it's outside office hours, else null. */
export async function onCallForShift(env: Bindings, orgId: string, shiftId: string, now = new Date()) {
  const d = db(env.DB);
  const row = await d
    .select({ divisionId: schema.providers.divisionId })
    .from(schema.shifts)
    .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, orgId)))
    .get();
  return onCallForDivision(d, orgId, row?.divisionId ?? null, now);
}

/** Division names for the editor and messages. */
export async function divisionName(d: DB, id: string): Promise<string | null> {
  return (await d.select({ name: divisions.name }).from(divisions).where(eq(divisions.id, id)).get())?.name ?? null;
}
