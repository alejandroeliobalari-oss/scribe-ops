/**
 * Task age reminders (Ale, 2026-12-18; packages/shared/src/task-age.ts). An open Task that has
 * been open 24 hours tells its owner once, in the same hourly slot as the stale nudges. At 48
 * hours the stale nudge (stale.ts) takes over, so a Task already past 48 hours gets no 24-hour
 * reminder. A Task due later is waiting for its date and is skipped. Sent marks reuse the
 * stale_nudges table under "task24:<id>" keys, so each Task is reminded at most once.
 *
 * Deadline reminders (runTaskDeadlineReminders): "due soon" 2 hours before a timed deadline or
 * at 8 AM on the day of a date-only one, then "overdue" once it passes. They go to the assignee
 * (else the maker); an overdue assigned Task also tells whoever assigned it. Keys
 * "taskdue:<id>:<date>T<time>" carry the deadline, so moving it arms the reminders again.
 */
import { and, eq, gt, gte, inArray, isNull, lte } from "drizzle-orm";
import { TASK_LATE_HOURS, TASK_WARN_HOURS, clock12, deadlineReminder, durationLabel, orgHour, orgToday } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify, recipients, SENIOR_MANAGERS } from "../notifications/notify";
import { chiefDirectory, ownersOf, type StaleCandidate } from "./stale";
import { orgZonesForRun } from "../org-zone";
import { orgRowsForRun } from "../ops/org-batch";

const { tasks, shifts, users } = schema;

/** One notification for a person's Tasks that just passed 24 hours. Pure, for tests. */
export function taskAgeText(items: { title: string; waited: string }[]): { title: string; body: string } {
  const n = items.length;
  const title = n === 1 ? `Task open over ${TASK_WARN_HOURS} hours` : `${n} tasks open over ${TASK_WARN_HOURS} hours`;
  const lines = items.slice(0, 3).map((i) => `${i.title} (${i.waited})`);
  const more = n > 3 ? ` and ${n - 3} more` : "";
  return { title, body: `${lines.join("; ")}${more}.` };
}

export async function runTaskAgeReminders(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  const hour = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const today = now.toISOString().slice(0, 10);
  let sent = 0;
  const orgs = await orgRowsForRun(env, "task-age");
  for (const { id: orgId } of orgs) {
    const rows = (
      await d
        .select({ id: tasks.id, createdAt: tasks.createdAt, title: tasks.title, dueDate: tasks.dueDate, createdBy: tasks.createdBy, providerId: tasks.providerId, shiftProviderId: shifts.providerId, scribeId: tasks.scribeId })
        .from(tasks)
        .leftJoin(shifts, eq(shifts.id, tasks.shiftId))
        .where(and(eq(tasks.orgId, orgId), eq(tasks.status, "open"), lte(tasks.createdAt, hour(TASK_WARN_HOURS)), gt(tasks.createdAt, hour(TASK_LATE_HOURS))))
        .limit(200)
    ).filter((r) => !r.dueDate || r.dueDate <= today);
    if (!rows.length) continue;
    const keys = rows.map((r) => `task24:${r.id}`);
    const done = new Set(
      (
        await d
          .select({ k: schema.staleNudges.itemKey })
          .from(schema.staleNudges)
          .where(and(eq(schema.staleNudges.orgId, orgId), inArray(schema.staleNudges.itemKey, keys)))
      ).map((r) => r.k),
    );
    const due = rows.filter((r) => !done.has(`task24:${r.id}`));
    if (!due.length) continue;
    const dir = await chiefDirectory(d, orgId);
    const seniors = await recipients(env, orgId, SENIOR_MANAGERS);
    const managers = new Set(
      (
        await d
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.orgId, orgId), inArray(users.role, ["chief_scribe", "senior_chief", "account_manager"]), isNull(users.removedAt)))
      ).map((u) => u.id),
    );
    const owed = new Map<string, { title: string; waited: string }[]>();
    for (const r of due) {
      const candidate = { kind: "task", seniorsOnly: false, ownerUserId: r.createdBy, providerId: r.shiftProviderId ?? r.providerId, scribeId: r.scribeId } as StaleCandidate;
      const owners = ownersOf(candidate, dir, managers);
      const item = { title: r.title, waited: durationLabel(now.getTime() - Date.parse(r.createdAt)) };
      for (const u of owners.length ? owners : seniors) owed.set(u, [...(owed.get(u) ?? []), item]);
    }
    const record = due.map((r) => ({ orgId, itemKey: `task24:${r.id}`, stage: 1 }));
    for (let i = 0; i < record.length; i += 30) await d.insert(schema.staleNudges).values(record.slice(i, i + 30)).onConflictDoNothing();
    const stamp = now.toISOString().slice(0, 13);
    for (const [userId, items] of owed) {
      await notify(env, { orgId, to: { userIds: [userId] }, kind: "task_age", ...taskAgeText(items), link: "/tasks", dedupeKey: `task24:${stamp}` });
      sent++;
    }
  }
  return sent;
}

/** One notification for a person's Tasks at a deadline stage. Pure, for tests. */
export function deadlineText(items: { title: string; due: string }[], overdue: boolean): { title: string; body: string } {
  const n = items.length;
  const title = overdue
    ? n === 1 ? "A task is past its deadline" : `${n} tasks are past their deadline`
    : n === 1 ? "A task is due soon" : `${n} tasks are due soon`;
  const lines = items.slice(0, 3).map((i) => `${i.title} (${i.due})`);
  const more = n > 3 ? ` and ${n - 3} more` : "";
  return { title, body: `${lines.join("; ")}${more}.` };
}

export async function runTaskDeadlineReminders(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let sent = 0;
  const orgs = await orgZonesForRun(env, "task-deadlines");
  for (const { id: orgId, tz: zone } of orgs) {
    // The company's own day and hour (docs/adr/0068).
    const today = orgToday(zone, now);
    const hourNow = orgHour(zone, now);
    const day = (offset: number) => new Date(Date.parse(`${today}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    const rows = await d
      .select({
        id: tasks.id,
        title: tasks.title,
        dueDate: tasks.dueDate,
        dueTime: tasks.dueTime,
        createdBy: tasks.createdBy,
        assignedTo: tasks.assignedTo,
        assignedBy: tasks.assignedBy,
        providerId: tasks.providerId,
        shiftProviderId: shifts.providerId,
        scribeId: tasks.scribeId,
      })
      .from(tasks)
      .leftJoin(shifts, eq(shifts.id, tasks.shiftId))
      .where(and(eq(tasks.orgId, orgId), eq(tasks.status, "open"), gte(tasks.dueDate, day(-2)), lte(tasks.dueDate, day(1))))
      .limit(300);
    const due = rows.flatMap((r) => {
      const stage = r.dueDate ? deadlineReminder(r.dueDate, r.dueTime, now, today, hourNow, zone) : 0;
      return stage ? [{ ...r, stage, key: `taskdue:${r.id}:${r.dueDate}T${r.dueTime ?? "eod"}` }] : [];
    });
    if (!due.length) continue;
    const done = new Set(
      (
        await d
          .select({ k: schema.staleNudges.itemKey, s: schema.staleNudges.stage })
          .from(schema.staleNudges)
          .where(and(eq(schema.staleNudges.orgId, orgId), inArray(schema.staleNudges.itemKey, due.map((r) => r.key))))
      ).map((r) => `${r.k}#${r.s}`),
    );
    const fresh = due.filter((r) => !done.has(`${r.key}#${r.stage}`));
    if (!fresh.length) continue;
    const dir = await chiefDirectory(d, orgId);
    const seniors = await recipients(env, orgId, SENIOR_MANAGERS);
    const managers = new Set(
      (
        await d
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.orgId, orgId), inArray(users.role, ["chief_scribe", "senior_chief", "account_manager"]), isNull(users.removedAt)))
      ).map((u) => u.id),
    );
    const owed = new Map<string, { soon: { title: string; due: string }[]; over: { title: string; due: string }[] }>();
    const add = (userId: string, overdue: boolean, item: { title: string; due: string }) => {
      const e = owed.get(userId) ?? { soon: [], over: [] };
      const list = overdue ? e.over : e.soon;
      if (!list.some((i) => i.title === item.title)) list.push(item);
      owed.set(userId, e);
    };
    for (const r of fresh) {
      const overdue = r.stage === 2;
      const when = r.dueTime ? clock12(r.dueTime) : "today";
      const item = { title: r.title, due: overdue ? `was due ${r.dueTime ? clock12(r.dueTime) : "yesterday"}` : `due ${when}` };
      let to: string[];
      if (r.assignedTo && managers.has(r.assignedTo)) to = [r.assignedTo];
      else {
        const candidate = { kind: "task", seniorsOnly: false, ownerUserId: r.createdBy, providerId: r.shiftProviderId ?? r.providerId, scribeId: r.scribeId } as StaleCandidate;
        const owners = ownersOf(candidate, dir, managers);
        to = owners.length ? owners : seniors;
      }
      // Missed: whoever assigned it hears too.
      if (overdue && r.assignedBy && managers.has(r.assignedBy) && !to.includes(r.assignedBy)) to = [...to, r.assignedBy];
      for (const u of to) add(u, overdue, item);
    }
    const record = fresh.map((r) => ({ orgId, itemKey: r.key, stage: r.stage }));
    for (let i = 0; i < record.length; i += 30) await d.insert(schema.staleNudges).values(record.slice(i, i + 30)).onConflictDoNothing();
    const stamp = now.toISOString().slice(0, 16);
    for (const [userId, e] of owed) {
      for (const [list, overdue] of [[e.over, true], [e.soon, false]] as const) {
        if (!list.length) continue;
        await notify(env, { orgId, to: { userIds: [userId] }, kind: "task_deadline", ...deadlineText(list, overdue), link: "/tasks", dedupeKey: `taskdue:${overdue ? "over" : "soon"}:${stamp}` });
        sent++;
      }
    }
  }
  return sent;
}
