/**
 * Quarterly access review (ADM2, docs/adr/0032). Once a quarter senior roles go through every
 * manager (role, Divisions, last sign-in) and keep or remove each one. Removing does what
 * Settings > Team's Remove does (signs them out, keeps the account marked removed). The review is
 * complete when every manager has a decision. Reminders: when a quarter starts, and 30 days in if
 * it isn't done (hourly admin job, one notification each).
 */
import { and, asc, desc, eq, inArray, isNull, max } from "drizzle-orm";
import { allowed, MANAGER_ROLES, ROLE_LABELS, isManager, quarterOf, type AccessDecisionInput, type AccessReviewView } from "@scribe-ops/shared";
import { clearManagerNodes } from "../structure/service";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { notify } from "../notifications/notify";
import { orgRowsForRun } from "../ops/org-batch";

const { users, managerDivisions: md, divisions, sessions, accessReviews: ar, accessReviewItems: ari } = schema;

async function currentManagers(d: DB, orgId: string) {
  const rows = await d
    .select({ userId: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(eq(users.orgId, orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  return rows;
}

async function divisionNamesByUser(d: DB, userIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!userIds.length) return out;
  const rows = await d
    .select({ userId: md.userId, name: divisions.name })
    .from(md)
    .innerJoin(divisions, eq(divisions.id, md.divisionId))
    .where(inArray(md.userId, userIds))
    .orderBy(asc(divisions.name));
  for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), r.name]);
  return out;
}

async function reviewFor(d: DB, orgId: string, quarter: string) {
  return d.select().from(ar).where(and(eq(ar.orgId, orgId), eq(ar.quarter, quarter))).get();
}

export async function accessReviewView(env: Bindings, orgId: string, now = new Date()): Promise<AccessReviewView> {
  const d = db(env.DB);
  const quarter = quarterOf(now);
  const managers = await currentManagers(d, orgId);
  const review = await reviewFor(d, orgId, quarter);
  const items = review ? await d.select().from(ari).where(eq(ari.reviewId, review.id)) : [];
  // People removed in this review still show, so the record of the quarter is complete.
  const removedIds = items.filter((i) => i.decision === "remove" && !managers.some((m) => m.userId === i.userId)).map((i) => i.userId);
  const removed = removedIds.length
    ? await d.select({ userId: users.id, name: users.name, email: users.email, role: users.role }).from(users).where(and(eq(users.orgId, orgId), inArray(users.id, removedIds)))
    : [];
  const people = [...managers, ...removed];
  const ids = people.map((p) => p.userId);
  const divs = await divisionNamesByUser(d, ids);
  const seen = ids.length
    ? await d.select({ userId: sessions.userId, last: max(sessions.lastSeenAt) }).from(sessions).where(inArray(sessions.userId, ids)).groupBy(sessions.userId)
    : [];
  const lastSeen = new Map(seen.map((s) => [s.userId, s.last]));
  const history = await d.select().from(ar).where(eq(ar.orgId, orgId)).orderBy(desc(ar.quarter)).limit(9);
  const past = history.filter((h) => h.quarter !== quarter);
  const tallies = past.length ? await d.select({ reviewId: ari.reviewId, decision: ari.decision }).from(ari).where(inArray(ari.reviewId, past.map((p) => p.id))) : [];
  return {
    quarter,
    startedAt: review?.startedAt ?? null,
    completedAt: review?.completedAt ?? null,
    completedBy: review?.completedByName ?? null,
    people: people.map((p) => {
      const item = items.find((i) => i.userId === p.userId);
      const ms = lastSeen.get(p.userId);
      return {
        userId: p.userId,
        name: p.name,
        email: p.email,
        role: p.role,
        roleLabel: ROLE_LABELS[p.role],
        divisions: item && item.decision === "remove" ? item.divisions : (divs.get(p.userId) ?? []),
        lastSeenAt: ms ? new Date(ms).toISOString() : null,
        decision: item?.decision ?? null,
        decidedBy: item?.decidedByName ?? null,
        decidedAt: item?.decidedAt ?? null,
      };
    }),
    history: past.map((h) => ({
      quarter: h.quarter,
      completedAt: h.completedAt,
      completedBy: h.completedByName,
      kept: tallies.filter((t) => t.reviewId === h.id && t.decision === "keep").length,
      removed: tallies.filter((t) => t.reviewId === h.id && t.decision === "remove").length,
    })),
  };
}

export type DecideResult = { ok: true; view: AccessReviewView } | { ok: false; status: 403 | 404; error: string; message?: string };

export async function decideAccess(env: Bindings, me: SessionUser, input: AccessDecisionInput, now = new Date()): Promise<DecideResult> {
  const d = db(env.DB);
  const target = await d.select().from(users).where(and(eq(users.id, input.userId), eq(users.orgId, me.orgId))).get();
  if (!target || !isManager(target.role) || target.removedAt) return { ok: false, status: 404, error: "not_found" };
  if (input.decision === "remove") {
    if (target.id === me.userId) return { ok: false, status: 403, error: "forbidden", message: "You can't remove yourself." };
    if (target.role === "account_manager" && !allowed(me, "top_access")) {
      return { ok: false, status: 403, error: "forbidden", message: "Only a Senior Account Manager can remove a Senior Account Manager." };
    }
  }
  const quarter = quarterOf(now);
  const at = now.toISOString();
  await d.insert(ar).values({ id: newId("acr"), orgId: me.orgId, quarter, startedAt: at }).onConflictDoNothing();
  const review = (await reviewFor(d, me.orgId, quarter))!;
  const divs = (await divisionNamesByUser(d, [target.id])).get(target.id) ?? [];
  const item = { decision: input.decision, role: target.role, divisions: divs, decidedByName: me.name, decidedAt: at };
  await d.insert(ari).values({ reviewId: review.id, userId: target.id, ...item }).onConflictDoUpdate({ target: [ari.reviewId, ari.userId], set: item });
  if (input.decision === "remove") {
    // Same as Settings > Team's Remove (routes/team.ts): sign out everywhere, keep the account marked removed.
    await d.batch([
      d.delete(sessions).where(eq(sessions.userId, target.id)),
      d.delete(md).where(eq(md.userId, target.id)),
      d.update(users).set({ removedAt: at }).where(eq(users.id, target.id)),
    ]);
    await clearManagerNodes(d, me.orgId, target.id);
  }
  // Complete once every current manager has a decision this quarter.
  const managers = await currentManagers(d, me.orgId);
  const decided = new Set((await d.select({ userId: ari.userId }).from(ari).where(eq(ari.reviewId, review.id))).map((r) => r.userId));
  if (!review.completedAt && managers.every((m) => decided.has(m.userId))) {
    await d.update(ar).set({ completedAt: at, completedByName: me.name }).where(eq(ar.id, review.id));
  }
  return { ok: true, view: await accessReviewView(env, me.orgId, now) };
}

/** Day of the quarter, 1-based, in UTC. */
export function dayOfQuarter(now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1);
  return Math.floor((now.getTime() - start) / 86_400_000) + 1;
}

/** Hourly: on the first day of a quarter, and on day 30 if it isn't done, remind senior roles once. */
export async function remindAccessReview(env: Bindings, now = new Date()): Promise<number> {
  const day = dayOfQuarter(now);
  if (day !== 1 && day !== 30) return 0;
  const d = db(env.DB);
  const quarter = quarterOf(now);
  const orgs = await orgRowsForRun(env, "access-review");
  let sent = 0;
  for (const { id: orgId } of orgs) {
    const review = await reviewFor(d, orgId, quarter);
    if (review?.completedAt) continue;
    await notify(env, {
      orgId,
      to: { roles: ["account_manager", "senior_chief"] },
      kind: "access_review_due",
      title: day === 1 ? `Access review for ${quarter} is due` : `Access review for ${quarter} isn't finished`,
      body: "Check that every manager still needs their role and Divisions. Keep or remove each one.",
      link: "/system#access",
      dedupeKey: `access-review:${quarter}:${day}`,
    });
    sent++;
  }
  return sent;
}
