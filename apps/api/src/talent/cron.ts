/**
 * Workstream 5 round two jobs (docs/adr/0029). No new Cron Triggers (free plan): these run from
 * the existing hourly and daily slots in index.ts. Light and batched (10 ms CPU on the free plan);
 * notify()'s dedupe keys make each reminder happen once.
 */
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { runCleanup } from "./service";
import { orgZone } from "../org-zone";
import { orgsForRun } from "../ops/org-batch";

const HOUR_MS = 3_600_000;

/** This run's companies for one loop (ops/org-batch.ts, docs/adr/0069). */
const orgIds = (env: Bindings, loop: string): Promise<string[]> => orgsForRun(env, `talent:${loop}`);

/** Hourly: ask the trainer to sign off a Training Shift that ended in the last day (PEO5). */
export async function runTalentHourly(env: Bindings, now = new Date()): Promise<void> {
  const d = db(env.DB);
  const { trainingShifts: ts, shifts, trainingSignoffs: so, scribes } = schema;
  for (const orgId of await orgIds(env, "runTalentHourly")) {
    const rows = await d
      .select({ shiftId: ts.shiftId, trainerId: ts.trainerScribeId, trainee: scribes.name })
      .from(ts)
      .innerJoin(shifts, eq(shifts.id, ts.shiftId))
      .innerJoin(scribes, eq(scribes.id, ts.traineeScribeId))
      .leftJoin(so, eq(so.shiftId, ts.shiftId))
      .where(and(eq(ts.orgId, orgId), isNull(so.shiftId), gte(shifts.endsAt, new Date(now.getTime() - 24 * HOUR_MS).toISOString()), lte(shifts.endsAt, now.toISOString())))
      .limit(30);
    for (const r of rows) {
      await notify(env, {
        orgId,
        to: { scribeIds: [r.trainerId] },
        kind: "training_signoff",
        title: `Sign off ${r.trainee}'s training shift`,
        body: "Tick what they did well on their own. It takes a minute and helps set their solo date.",
        link: "/me#training",
        dedupeKey: `signoff:${r.shiftId}`,
      });
    }
  }
}

/** Daily: coaching follow-ups due today or overdue go to their owner (PEO8); departed data cleanup (ADM6). */
export async function runTalentDaily(env: Bindings, now = new Date()): Promise<void> {
  const d = db(env.DB);
  const g = schema.coachingGoals;
  for (const orgId of await orgIds(env, "runTalentDaily")) {
    const today = dateIn(now, await orgZone(d, orgId));
    const due = await d
      .select({ id: g.id, goal: g.goal, owner: g.ownerUserId, followUpOn: g.followUpOn, scribe: schema.scribes.name })
      .from(g)
      .innerJoin(schema.scribes, eq(schema.scribes.id, g.scribeId))
      .where(and(eq(g.orgId, orgId), eq(g.status, "open"), lte(g.followUpOn, today)))
      .limit(30);
    for (const r of due) {
      if (!r.owner) continue;
      await notify(env, {
        orgId,
        to: { userIds: [r.owner] },
        kind: "people_followup",
        title: `Coaching follow-up with ${r.scribe}`,
        body: r.goal,
        link: "/people?tab=coaching",
        dedupeKey: `coaching:${r.id}:${r.followUpOn}`,
      });
    }
    await runCleanup(env, orgId, today);
  }
}
