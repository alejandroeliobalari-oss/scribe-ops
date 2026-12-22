/**
 * Job heartbeat (OPS1, docs/adr/0032). Every scheduled job runs through job(), which reports a
 * failure (ops/errors.ts guarded) and records the run in job_runs: one upsert per job per run.
 * checkMissedJobs() runs with the 5-minute and hourly crons; a job with no finished run for two
 * of its periods (plus slack) alerts senior roles once per outage. Cheap by design: the free plan gives a job 10 ms of CPU.
 */
import { sql } from "drizzle-orm";
import { cronEveryMinutes, jobOverdue, type JobRunView } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { errorMessage, reportError } from "./errors";
import { trackJobOrgs, type JobOrgs } from "./org-batch";
import { orgRowsForRun } from "./org-batch";
import { alertStaff } from "../owner/alerts";

/** Plain-English names for the Settings page; unknown jobs show their key. */
export const JOB_LABELS: Record<string, string> = {
  "cron assistant": "Assistant inbox and suggestions",
  "cron nightly ops": "Nightly backup and data retention",
  "cron purge deleted": "Purge deleted copies after 90 days",
  "cron shift generator": "Shift generator",
  "cron shift reminders": "Shift reminder emails",
  "cron messaging": "Push, texts and send-later reminders",
  "cron messaging hourly": "Weekly preview and bounce check",
  "cron time card reminders": "Time card deadline reminders",
  "cron report emails": "Monday briefing and monthly report",
  "cron coverage": "Coverage escalation and digest",
  "cron attendance": "Missed clock-ins",
  "cron people": "People reminders and provider pulse",
  "cron trainer sign-off": "Trainer sign-off nudges",
  "cron talent": "Coaching follow-ups and departed data cleanup",
  "cron client reports": "Commitment alerts, site checklists, scribe intros and live sheets",
  "cron client success": "Overdue client concerns, renewal and business review reminders",
  "cron clock-out nudges": "Forgot-to-clock-out nudges",
  "cron pay period close": "Pay period close reminders",
  "cron payroll daily": "Time off reminders, leave sync and points alerts",
  "cron job heartbeat": "Missed-job check",
  "cron admin health": "Free-plan limits watch and access review reminder",
  "cron feedback board": "Report a problem: retry sending to the feedback board",
  "cron weekly schedule email": "Sunday schedule email to scribes",
  "cron portal nudges": "Monthly pulse and exit survey reminders",
  "cron stale nudges": "Reminders about requests waiting over 2 days",
  "cron task age": "Reminders about tasks open over 24 hours",
  "cron task deadlines": "Task deadline reminders (due soon, overdue)",
  "cron unusual patterns": "Unusual call-out and lateness alerts",
};

/** Runs a scheduled job: never throws, and records the run for the heartbeat. */
export async function job(env: Bindings, cron: string, name: string, run: () => Promise<unknown>, now = () => new Date()): Promise<void> {
  const started = now();
  let ok = true;
  let error: string | null = null;
  // Which companies the run's loops took (ops/org-batch.ts), kept even when the run fails part way.
  const taken: JobOrgs = { orgs: new Set(), total: 0 };
  try {
    await trackJobOrgs(taken, run);
  } catch (err) {
    ok = false;
    error = errorMessage(err);
    await reportError(env, { where: name, error: err });
  }
  await recordRun(env, { job: name, cron, startedAt: started, finishedAt: now(), ok, error, ...(taken.total ? { orgs: [...taken.orgs], orgsTotal: taken.total } : {}) });
}

export async function recordRun(
  env: Bindings,
  r: { job: string; cron: string; startedAt: Date; finishedAt: Date; ok: boolean; error: string | null; orgs?: string[]; orgsTotal?: number },
): Promise<void> {
  try {
    const t = schema.jobRuns;
    const values = {
      cron: r.cron,
      lastStartedAt: r.startedAt.toISOString(),
      lastFinishedAt: r.finishedAt.toISOString(),
      lastOk: r.ok,
      lastError: r.error,
      lastDurationMs: r.finishedAt.getTime() - r.startedAt.getTime(),
      ...(r.orgs ? { lastOrgCount: r.orgs.length, orgsTotal: r.orgsTotal ?? r.orgs.length, lastOrgs: JSON.stringify(r.orgs.slice(0, 50)) } : {}),
    };
    await db(env.DB)
      .insert(t)
      .values({ job: r.job, ...values, runs: 1, failures: r.ok ? 0 : 1 })
      .onConflictDoUpdate({
        target: t.job,
        set: { ...values, runs: sql`${t.runs} + 1`, failures: sql`${t.failures} + ${r.ok ? 0 : 1}` },
      });
  } catch (err) {
    console.error("heartbeat not recorded", errorMessage(err));
  }
}

export async function jobViews(env: Bindings, now = new Date()): Promise<JobRunView[]> {
  const rows = await db(env.DB).select().from(schema.jobRuns).all();
  return rows
    .map((r) => {
      const everyMinutes = cronEveryMinutes(r.cron);
      return {
        job: r.job,
        label: JOB_LABELS[r.job] ?? r.job,
        cron: r.cron,
        everyMinutes,
        lastStartedAt: r.lastStartedAt,
        lastFinishedAt: r.lastFinishedAt,
        lastOk: r.lastOk,
        lastError: r.lastError,
        lastDurationMs: r.lastDurationMs,
        runs: r.runs,
        failures: r.failures,
        lastOrgCount: r.lastOrgCount,
        orgsTotal: r.orgsTotal,
        overdue: jobOverdue(r.lastFinishedAt, everyMinutes, now),
      };
    })
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(a.lastOk) - Number(b.lastOk) || a.label.localeCompare(b.label));
}

/** Alerts Roster staff about overdue jobs (docs/adr/0071), or every company's senior roles when no staff member has a login. The dedupe key holds the last finish, so one alert per outage. */
export async function checkMissedJobs(env: Bindings, now = new Date()): Promise<string[]> {
  const overdue = (await jobViews(env, now)).filter((j) => j.overdue);
  if (!overdue.length) return [];
  let orgs: { id: string }[] | null = null;
  for (const j of overdue) {
    const alert = {
      kind: "job_missed" as const,
      title: `${j.label} hasn't run since ${j.lastFinishedAt?.slice(0, 16).replace("T", " ")} UTC`,
      body: `It should run every ${j.everyMinutes >= 1440 ? "day" : j.everyMinutes >= 60 ? "hour" : `${j.everyMinutes} minutes`}. Check Cloudflare (Workers & Pages > roster > Settings > Triggers) and the free-plan limits.`,
      dedupeKey: `job-missed:${j.job}:${j.lastFinishedAt}`,
    };
    if (await alertStaff(env, alert)) continue;
    orgs ??= await orgRowsForRun(env, "missed-job-alerts");
    for (const { id: orgId } of orgs) await notify(env, { orgId, to: { roles: ["account_manager", "senior_chief"] }, ...alert, link: "/system#jobs" });
  }
  return overdue.map((j) => j.job);
}
