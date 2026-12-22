/**
 * Jobs for many companies (multi-company M3, docs/adr/0069). Every scheduled job that works company
 * by company gets its list from orgsForRun() instead of reading every row of `orgs`:
 * - while there are at most JOB_ORGS_PER_RUN companies (default 25), it is every company, every run;
 * - past that, each loop takes the next slice after its cursor (job_org_cursors) and wraps around,
 *   so one run stays inside the free plan's 10 ms CPU and 50 sub-requests, and every company gets its
 *   turn. A job that must run for every company at a set hour then needs Workers Paid and a Queue
 *   (one message per company); the ADR says when.
 * Suspended and closed companies are left out (docs/adr/0071).
 * job() (ops/heartbeat.ts) runs each job inside trackJobOrgs(), so the heartbeat records which
 * companies the run worked on and how many there are.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

export const DEFAULT_ORGS_PER_RUN = 25;

export interface JobOrgs {
  orgs: Set<string>;
  total: number;
}
const current = new AsyncLocalStorage<JobOrgs>();

export function orgsPerRun(env: Pick<Bindings, "JOB_ORGS_PER_RUN">): number {
  const n = Number(env.JOB_ORGS_PER_RUN);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_ORGS_PER_RUN;
}

/** Runs a job with `into` collecting which companies its loops take (kept even if the job fails part way). */
export function trackJobOrgs<T>(into: JobOrgs, run: () => Promise<T>): Promise<T> {
  return current.run(into, run);
}

/** The next slice of `ids` (sorted) after `after`, wrapping around; all of them when they fit. */
export function nextSlice(ids: string[], after: string | null, size: number): string[] {
  if (ids.length <= size) return ids;
  const start = after ? ids.findIndex((id) => id > after) : 0;
  const from = start < 0 ? 0 : start;
  const out = ids.slice(from, from + size);
  return out.length < size ? out.concat(ids.slice(0, size - out.length)) : out;
}

/**
 * The companies this run of `loop` should work on. `loop` names the loop, not the job, since one job
 * can loop over companies more than once ("task-age", "task-deadlines", ...).
 */
export async function orgsForRun(env: Bindings, loop: string): Promise<string[]> {
  const d = db(env.DB);
  const all = (await d.select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.status, "active")).orderBy(asc(schema.orgs.id))).map((o) => o.id);
  const size = orgsPerRun(env);
  let ids = all;
  if (all.length > size) {
    const c = schema.jobOrgCursors;
    const at = await d.select({ after: c.afterOrgId }).from(c).where(eq(c.loop, loop)).get();
    ids = nextSlice(all, at?.after ?? null, size);
    const last = ids[ids.length - 1] ?? null;
    await d
      .insert(c)
      .values({ loop, afterOrgId: last, updatedAt: new Date().toISOString() })
      .onConflictDoUpdate({ target: c.loop, set: { afterOrgId: last, updatedAt: new Date().toISOString() } });
  }
  const t = current.getStore();
  if (t) {
    for (const id of ids) t.orgs.add(id);
    t.total = Math.max(t.total, all.length);
  }
  return ids;
}

/** orgsForRun() as `{ id }` rows, the shape the job loops read `orgs` in. */
export async function orgRowsForRun(env: Bindings, loop: string): Promise<{ id: string }[]> {
  return (await orgsForRun(env, loop)).map((id) => ({ id }));
}
