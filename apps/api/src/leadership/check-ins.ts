/**
 * New scribe check-ins (CHF4, docs/adr/0048). Day 1, week 1, day 30 and day 90 after a Scribe's
 * first solo Shift (their first worked Shift that wasn't a Training Shift, on or after their solo
 * date), the chief gets a Task to check in. Marking it done can save a short note to the Scribe's
 * Manager Notes. A daily job makes them; milestones more than a week past are skipped, so Scribes
 * who went solo long ago never get a pile of old check-ins.
 */
import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { addDays, CHECK_IN_LABEL, checkInsDue, localDate, orgToday, type CheckInView } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { getTunables } from "../tunables/service";
import { orgZone, orgZonesForRun } from "../org-zone";

const { shifts, trainingShifts, scribes, scribeDivisions, managerDivisions, users, scribeCheckIns, tasks, scribeNotes } = schema;
/** Only Scribes whose first solo Shift is this recent can still have a check-in due (day 90 plus the grace week). */
const LOOK_BACK_DAYS = 100;

/** First solo Shift date per Scribe, for Scribes whose first one is within the look-back window. */
export async function firstSoloDates(d: DB, orgId: string, now: Date): Promise<Map<string, string>> {
  const zone = await orgZone(d, orgId);
  const today = orgToday(zone, now);
  const since = `${addDays(today, -LOOK_BACK_DAYS)}T00:00:00.000Z`;
  const rows = await d
    .select({ scribeId: shifts.scribeId, first: sql<string>`min(${shifts.startsAt})`, soloFrom: scribes.soloFrom })
    .from(shifts)
    .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
    .leftJoin(trainingShifts, eq(trainingShifts.shiftId, shifts.id))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.status, "assigned"),
        eq(shifts.draft, false),
        isNull(trainingShifts.shiftId),
        eq(scribes.active, true),
        lte(shifts.startsAt, now.toISOString()),
        sql`(${scribes.soloFrom} is null or substr(${shifts.startsAt}, 1, 10) >= ${scribes.soloFrom})`,
      ),
    )
    .groupBy(shifts.scribeId, scribes.soloFrom);
  const out = new Map<string, string>();
  for (const r of rows) if (r.scribeId && r.first >= since) out.set(r.scribeId, localDate(r.first, zone));
  return out;
}

/** Who gets a Scribe's check-ins: a Chief Scribe of one of their Divisions, else a Senior Chief, else nobody (the Task stays unassigned). */
async function ownerOf(d: DB, orgId: string, scribeId: string): Promise<string | null> {
  const chief = await d
    .select({ id: users.id })
    .from(scribeDivisions)
    .innerJoin(managerDivisions, eq(managerDivisions.divisionId, scribeDivisions.divisionId))
    .innerJoin(users, eq(users.id, managerDivisions.userId))
    .where(and(eq(scribeDivisions.scribeId, scribeId), eq(users.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt)))
    .orderBy(asc(users.name))
    .limit(1)
    .get();
  if (chief) return chief.id;
  const senior = await d.select({ id: users.id }).from(users).where(and(eq(users.orgId, orgId), eq(users.role, "senior_chief"), isNull(users.removedAt))).orderBy(asc(users.name)).limit(1).get();
  return senior?.id ?? null;
}

/** Daily: makes the check-ins that are due, each with a Task for its owner. */
export async function runCheckIns(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let made = 0;
  for (const { id: orgId, tz: zone } of await orgZonesForRun(env, "check-ins")) {
    const today = orgToday(zone, now);
    const firsts = await firstSoloDates(d, orgId, now);
    if (!firsts.size) continue;
    const grace = (await getTunables(d, orgId))["lead.checkInGraceDays"];
    const existing = await d.select({ scribeId: scribeCheckIns.scribeId, milestone: scribeCheckIns.milestone }).from(scribeCheckIns).where(and(eq(scribeCheckIns.orgId, orgId), inArray(scribeCheckIns.scribeId, [...firsts.keys()])));
    const have = new Set(existing.map((e) => `${e.scribeId}:${e.milestone}`));
    const names = new Map((await d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(inArray(scribes.id, [...firsts.keys()]))).map((s) => [s.id, s.name]));
    for (const [scribeId, first] of firsts) {
      for (const due of checkInsDue(first, today, grace)) {
        if (have.has(`${scribeId}:${due.milestone}`)) continue;
        const owner = await ownerOf(d, orgId, scribeId);
        const name = names.get(scribeId) ?? "the new scribe";
        const taskId = newId("tsk");
        await d.insert(tasks).values({
          id: taskId,
          orgId,
          title: `${CHECK_IN_LABEL[due.milestone]} check-in with ${name}`,
          details: `${name}'s first solo shift was on ${first}. Ask how it's going, then mark the check-in done on Today to save a note.`,
          dueDate: due.dueDate < today ? today : due.dueDate,
          assignedTo: owner,
          scribeId,
          source: "manual",
        });
        const ins = await d
          .insert(scribeCheckIns)
          .values({ id: newId("sci"), orgId, scribeId, milestone: due.milestone, dueDate: due.dueDate, taskId, assignedTo: owner })
          .onConflictDoNothing()
          .returning({ id: scribeCheckIns.id });
        if (!ins.length) {
          await d.delete(tasks).where(eq(tasks.id, taskId));
          continue;
        }
        made++;
        if (owner)
          await notify(env, {
            orgId,
            to: { userIds: [owner] },
            kind: "task_assigned",
            title: `${CHECK_IN_LABEL[due.milestone]} check-in with ${name}`,
            body: "A new scribe check-in is due.",
            link: "/today#today-check-ins",
            dedupeKey: `check-in:${scribeId}:${due.milestone}`,
          });
      }
    }
  }
  return made;
}

/** Open check-ins this manager owns (or, for senior roles, any in the Scribes they see), oldest first. */
export async function openCheckIns(d: DB, u: { orgId: string; userId: string; divisionIds: string[] | null }): Promise<CheckInView[]> {
  const mine = u.divisionIds === null ? undefined : sql`(${scribeCheckIns.assignedTo} = ${u.userId} or ${scribeCheckIns.scribeId} in (select scribe_id from scribe_divisions where division_id in (${u.divisionIds.length ? sql.join(u.divisionIds.map((x) => sql`${x}`), sql`, `) : sql`''`})))`;
  const rows = await d
    .select({ id: scribeCheckIns.id, scribeId: scribes.id, scribeName: scribes.name, milestone: scribeCheckIns.milestone, dueDate: scribeCheckIns.dueDate, taskId: scribeCheckIns.taskId, doneAt: scribeCheckIns.doneAt })
    .from(scribeCheckIns)
    .innerJoin(scribes, eq(scribes.id, scribeCheckIns.scribeId))
    .where(and(eq(scribeCheckIns.orgId, u.orgId), isNull(scribeCheckIns.doneAt), mine))
    .orderBy(asc(scribeCheckIns.dueDate))
    .limit(50);
  return rows.map((r) => ({ id: r.id, scribe: { id: r.scribeId, name: r.scribeName }, milestone: r.milestone, dueDate: r.dueDate, taskId: r.taskId, doneAt: r.doneAt }));
}

/** Marks a check-in done: saves the note to Manager Notes and closes its Task. */
export async function completeCheckIn(d: DB, u: { orgId: string; userId: string; name: string; divisionIds: string[] | null }, id: string, note: string | undefined): Promise<{ scribeId: string; label: string } | null> {
  const open = await openCheckIns(d, u);
  const row = open.find((c) => c.id === id);
  if (!row) return null;
  const now = new Date().toISOString();
  let noteId: string | null = null;
  if (note?.trim()) {
    noteId = newId("snt");
    await d.insert(scribeNotes).values({ id: noteId, orgId: u.orgId, scribeId: row.scribe.id, authorUserId: u.userId, authorName: u.name, body: `${CHECK_IN_LABEL[row.milestone]} check-in: ${note.trim()}` });
  }
  await d.update(scribeCheckIns).set({ doneAt: now, doneBy: u.userId, noteId }).where(eq(scribeCheckIns.id, id));
  if (row.taskId) await d.update(tasks).set({ status: "done", completedAt: now }).where(and(eq(tasks.id, row.taskId), eq(tasks.orgId, u.orgId), eq(tasks.status, "open")));
  return { scribeId: row.scribe.id, label: `${CHECK_IN_LABEL[row.milestone]} check-in with ${row.scribe.name}` };
}
