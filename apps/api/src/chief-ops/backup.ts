/**
 * Chief backup on days off (SEN5, docs/adr/0047), on top of Cover when away (ADM6). Each manager
 * names a backup once; on a day they're off (a day marked here, or approved time off on their own
 * scribe record) the backup covers them automatically: their notifications, call-outs and
 * requests (notify.ts withCovers) and, for Chief Scribes, their Divisions (auth/session.ts).
 */
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { addDays, isManager, seesAllDivisions, type BackupRow } from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";
import type { SessionUser } from "../env";

const { chiefBackups, managerDaysOff, users, scribes, timeOffRequests } = schema;

/** Day by day, which of these managers are off between two dates (inclusive), and why. */
export async function daysOffOf(d: DB, orgId: string, userIds: string[], from: string, to: string): Promise<Map<string, { date: string; source: "marked" | "time_off" }[]>> {
  const out = new Map<string, { date: string; source: "marked" | "time_off" }[]>();
  if (!userIds.length) return out;
  const ids = [...new Set(userIds)].slice(0, 80);
  const add = (u: string, date: string, source: "marked" | "time_off") => {
    const list = out.get(u) ?? [];
    if (!list.some((x) => x.date === date)) list.push({ date, source });
    out.set(u, list);
  };
  const marked = await d
    .select({ userId: managerDaysOff.userId, date: managerDaysOff.date })
    .from(managerDaysOff)
    .where(and(eq(managerDaysOff.orgId, orgId), inArray(managerDaysOff.userId, ids), gte(managerDaysOff.date, from), lte(managerDaysOff.date, to)));
  for (const m of marked) add(m.userId, m.date, "marked");
  // A manager who also has a scribe record: their approved time off counts as days off.
  const off = await d
    .select({ userId: scribes.userId, startDate: timeOffRequests.startDate, endDate: timeOffRequests.endDate, startTime: timeOffRequests.startTime })
    .from(timeOffRequests)
    .innerJoin(scribes, eq(scribes.id, timeOffRequests.scribeId))
    .where(and(eq(timeOffRequests.orgId, orgId), inArray(scribes.userId, ids), eq(timeOffRequests.status, "approved"), lte(timeOffRequests.startDate, to), gte(timeOffRequests.endDate, from)));
  for (const r of off) {
    // A partial day off still means they're working that day.
    if (!r.userId || r.startTime) continue;
    for (let day = r.startDate < from ? from : r.startDate; day <= r.endDate && day <= to; day = addDays(day, 1)) add(r.userId, day, "time_off");
  }
  for (const list of out.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/** Automatic cover on `date`: backup user for each of these managers who is off that day. */
export async function autoCovers(d: DB, orgId: string, userIds: string[], date: string): Promise<{ fromUserId: string; toUserId: string }[]> {
  if (!userIds.length) return [];
  const backups = await d
    .select({ userId: chiefBackups.userId, backupUserId: chiefBackups.backupUserId })
    .from(chiefBackups)
    .where(and(eq(chiefBackups.orgId, orgId), inArray(chiefBackups.userId, [...new Set(userIds)].slice(0, 80))));
  if (!backups.length) return [];
  const off = await daysOffOf(d, orgId, backups.map((b) => b.userId), date, date);
  return backups.filter((b) => off.get(b.userId)?.length).map((b) => ({ fromUserId: b.userId, toUserId: b.backupUserId }));
}

/** Managers whose backup is this user and who are off on `date` (for the session's Divisions). */
export async function coveringAsBackup(d: DB, orgId: string, userId: string, date: string): Promise<{ userId: string; name: string }[]> {
  const rows = await d
    .select({ userId: chiefBackups.userId, name: users.name })
    .from(chiefBackups)
    .innerJoin(users, eq(users.id, chiefBackups.userId))
    .where(and(eq(chiefBackups.orgId, orgId), eq(chiefBackups.backupUserId, userId), isNull(users.removedAt)));
  if (!rows.length) return [];
  const off = await daysOffOf(d, orgId, rows.map((r) => r.userId), date, date);
  return rows.filter((r) => off.get(r.userId)?.length);
}

/** Backups and upcoming days off: everyone's for senior roles, otherwise the manager's own row. */
export async function backupRows(d: DB, u: SessionUser, today: string): Promise<BackupRow[]> {
  const all = await d.select({ id: users.id, name: users.name, role: users.role }).from(users).where(and(eq(users.orgId, u.orgId), isNull(users.removedAt))).orderBy(users.name);
  const managers = all.filter((m) => isManager(m.role));
  const shown = seesAllDivisions(u.role) ? managers.filter((m) => m.role === "chief_scribe" || m.id === u.userId) : managers.filter((m) => m.id === u.userId);
  const backups = shown.length
    ? await d.select().from(chiefBackups).where(and(eq(chiefBackups.orgId, u.orgId), inArray(chiefBackups.userId, shown.map((m) => m.id).slice(0, 80))))
    : [];
  const off = await daysOffOf(d, u.orgId, shown.map((m) => m.id), today, addDays(today, 60));
  const name = (id: string) => all.find((x) => x.id === id)?.name ?? null;
  return shown.map((m) => {
    const b = backups.find((x) => x.userId === m.id);
    const days = off.get(m.id) ?? [];
    return { userId: m.id, name: m.name, backupUserId: b?.backupUserId ?? null, backupName: b ? name(b.backupUserId) : null, daysOff: days, offToday: days.some((x) => x.date === today) };
  });
}

export type BackupError = "forbidden" | "not_a_manager" | "same_person";

const mayEdit = (u: SessionUser, target: string) => target === u.userId || seesAllDivisions(u.role);

export async function setBackup(d: DB, u: SessionUser, target: string, backupUserId: string | null): Promise<{ ok: true } | { ok: false; error: BackupError }> {
  if (!mayEdit(u, target)) return { ok: false, error: "forbidden" };
  if (!backupUserId) {
    await d.delete(chiefBackups).where(and(eq(chiefBackups.orgId, u.orgId), eq(chiefBackups.userId, target)));
    return { ok: true };
  }
  if (backupUserId === target) return { ok: false, error: "same_person" };
  const people = await d.select({ id: users.id, role: users.role }).from(users).where(and(eq(users.orgId, u.orgId), inArray(users.id, [target, backupUserId]), isNull(users.removedAt)));
  if (people.length !== 2 || people.some((p) => !isManager(p.role))) return { ok: false, error: "not_a_manager" };
  await d
    .insert(chiefBackups)
    .values({ userId: target, orgId: u.orgId, backupUserId })
    .onConflictDoUpdate({ target: chiefBackups.userId, set: { backupUserId, updatedAt: new Date().toISOString() } });
  return { ok: true };
}

export async function setDaysOff(d: DB, u: SessionUser, target: string, dates: string[], off: boolean): Promise<{ ok: true } | { ok: false; error: BackupError }> {
  if (!mayEdit(u, target)) return { ok: false, error: "forbidden" };
  const who = await d.select({ role: users.role }).from(users).where(and(eq(users.id, target), eq(users.orgId, u.orgId))).get();
  if (!who || !isManager(who.role)) return { ok: false, error: "not_a_manager" };
  if (off) {
    for (const date of dates) await d.insert(managerDaysOff).values({ id: newId("doff"), orgId: u.orgId, userId: target, date }).onConflictDoNothing();
  } else {
    await d.delete(managerDaysOff).where(and(eq(managerDaysOff.orgId, u.orgId), eq(managerDaysOff.userId, target), inArray(managerDaysOff.date, dates)));
  }
  return { ok: true };
}
