/**
 * Workstream 7 jobs (docs/adr/0019). No new Cron Triggers (free plan): these run from the
 * existing daily and hourly slots in index.ts's scheduled() dispatcher. Each org only does
 * work when its flag is on, and notify()'s dedupe keys make every reminder happen once.
 */
import { and, eq, isNotNull, lte } from "drizzle-orm";
import { addDaysIso } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { orgZone } from "../org-zone";
import { orgFlagOn } from "../ops/flags";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { missingClockIns } from "./service";
import { listRequirementTypes, onboardingBoard, requirementsDue, startOffboarding } from "./people";
import { runMonthlyPulse } from "./providers";
import { orgsForRun } from "../ops/org-batch";

/** This run's companies for one loop (ops/org-batch.ts, docs/adr/0069). */
const orgIds = (env: Bindings, loop: string): Promise<string[]> => orgsForRun(env, `attendance:${loop}`);

/** Hourly: tell a Shift's managers when its Scribe hasn't clocked in. */
export async function runAttendanceHourly(env: Bindings, now = new Date()): Promise<void> {
  for (const orgId of await orgIds(env, "runAttendanceHourly")) {
    if (!(await orgFlagOn(env, orgId, "attendance"))) continue;
    const d = db(env.DB);
    for (const m of (await missingClockIns(d, orgId, now.getTime())).slice(0, 20)) {
      await notify(env, {
        orgId,
        to: { managersOfShift: m.shiftId },
        kind: "missing_clock_in",
        title: `${m.scribeName} hasn't clocked in`,
        body: "Their shift has started. Mark them late, excused or a no-show on Attendance if needed.",
        link: "/attendance",
        dedupeKey: `missing-clock:${m.shiftId}`,
      });
    }
  }
}

/** Daily: requirement expiry, probation reviews, offboarding starts, stalled onboarding, the monthly pulse. */
export async function runPeopleDaily(env: Bindings, now = new Date()): Promise<void> {
  for (const orgId of await orgIds(env, "runPeopleDaily")) {
    const today = dateIn(now, await orgZone(db(env.DB), orgId));
    if (await orgFlagOn(env, orgId, "people_tools")) await peopleReminders(env, orgId, today);
    await runMonthlyPulse(env, orgId, now);
  }
}

async function peopleReminders(env: Bindings, orgId: string, today: string): Promise<void> {
  const d = db(env.DB);
  // Requirements expiring or expired (missing ones live on the People page, not in the bell).
  const due = (await requirementsDue(d, orgId, today)).filter((r) => r.state === "expiring" || r.state === "expired").slice(0, 30);
  const selfServe = new Set((await listRequirementTypes(d, orgId)).filter((t) => t.workerMayAdd).map((t) => t.id));
  for (const r of due) {
    const when = r.state === "expired" ? `expired on ${r.expiresOn}` : `expires on ${r.expiresOn}`;
    const key = `req:${r.scribeId}:${r.typeId}:${r.expiresOn}:${r.state}`;
    // A renewal already sent and waiting for approval: only the managers need the nudge (docs/adr/0058).
    if (!r.pendingSubmissionId) {
      const body = selfServe.has(r.typeId) ? "Renew it, then add the new one under Me > Credentials." : "Renew it and let your chief scribe know.";
      await notify(env, { orgId, to: { scribeIds: [r.scribeId] }, kind: "requirement_expiring", title: `Your ${r.name} ${when}`, body, link: "/me#credentials", dedupeKey: key });
    }
    await notify(env, { orgId, to: SENIOR_MANAGERS, kind: "requirement_expiring", title: `${r.scribeName}'s ${r.name} ${when}`, link: "/people?tab=requirements", dedupeKey: key });
  }
  // Probation reviews due (PEO8).
  const reviews = await d
    .select({ id: schema.scribes.id, name: schema.scribes.name, on: schema.scribes.probationReviewOn })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.onProbation, true), isNotNull(schema.scribes.probationReviewOn), lte(schema.scribes.probationReviewOn, addDaysIso(today, 3))));
  for (const r of reviews) {
    await notify(env, {
      orgId,
      to: SENIOR_MANAGERS,
      kind: "probation_review",
      title: `Probation review for ${r.name} ${r.on! <= today ? "is due" : `on ${r.on}`}`,
      body: "Keep them on probation with a new date, or take them off it.",
      link: "/scribes",
      dedupeKey: `probation:${r.id}:${r.on}`,
    });
  }
  // Offboarding starts when a Last Day Available is confirmed (PEO4).
  const started = await startOffboarding(d, orgId);
  if (started.length) {
    await notify(env, {
      orgId,
      to: SENIOR_MANAGERS,
      kind: "people_followup",
      title: started.length === 1 ? "Offboarding checklist started for a scribe who is leaving" : `Offboarding checklists started for ${started.length} scribes who are leaving`,
      link: "/people?tab=offboarding",
      dedupeKey: `offboard:${started.sort().join(",")}`,
    });
  }
  // Stalled onboarding (PEO2), once per stage.
  for (const card of (await onboardingBoard(d, orgId, today)).filter((x) => x.stalled)) {
    await notify(env, {
      orgId,
      to: SENIOR_MANAGERS,
      kind: "people_followup",
      title: `${card.name} has been in onboarding stage "${card.stage}" for ${card.daysInStage} days`,
      link: "/people",
      dedupeKey: `stalled:${card.scribeId}:${card.stage}:${card.since}`,
    });
  }
}
