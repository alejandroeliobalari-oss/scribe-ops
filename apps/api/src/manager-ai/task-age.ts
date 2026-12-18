/**
 * Task age reminders (Ale, 2026-12-18; packages/shared/src/task-age.ts). An open Task that has
 * been open 24 hours tells its owner once, in the same hourly slot as the stale nudges. At 48
 * hours the stale nudge (stale.ts) takes over, so a Task already past 48 hours gets no 24-hour
 * reminder. A Task due later is waiting for its date and is skipped. Sent marks reuse the
 * stale_nudges table under "task24:<id>" keys, so each Task is reminded at most once.
 */
import { and, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import { TASK_LATE_HOURS, TASK_WARN_HOURS, durationLabel } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify, recipients, SENIOR_MANAGERS } from "../notifications/notify";
import { chiefDirectory, ownersOf, type StaleCandidate } from "./stale";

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
  const orgs = await d.select({ id: schema.orgs.id }).from(schema.orgs);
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
