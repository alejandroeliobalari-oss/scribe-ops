/**
 * Manager handover (ADM1, docs/adr/0032): when a manager leaves or changes job, move their work
 * to another manager in one step. Pending requests (pickups, time off, time card corrections)
 * are routed by Division, so they follow the Divisions; Tasks, automation rules and cover dates
 * point at people, so they are moved by id. The preview shows the counts before anything moves.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { ROLE_LABELS, isManager, seesAllDivisions, type HandoverInput, type HandoverPreview, type HandoverResult, type HandoverView } from "@scribe-ops/shared";
import { addManagerNodes, clearManagerNodes } from "../structure/service";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";

const { users, managerDivisions: md, divisions, providers, shifts, shiftRequests, dropRequests, timeCardCorrections, tasks, automationRules, delegations } = schema;

async function manager(d: DB, orgId: string, userId: string) {
  const u = await d.select().from(users).where(and(eq(users.id, userId), eq(users.orgId, orgId))).get();
  return u && isManager(u.role) && !u.removedAt ? u : null;
}

/** The handover's inputs checked against the org: both managers, and the Divisions to move. */
async function resolve(d: DB, orgId: string, input: HandoverInput, today: string) {
  const from = await manager(d, orgId, input.fromUserId);
  const to = await manager(d, orgId, input.toUserId);
  if (!from || !to) return null;
  const theirs = await d
    .select({ id: divisions.id, name: divisions.name })
    .from(md)
    .innerJoin(divisions, eq(divisions.id, md.divisionId))
    .where(and(eq(md.userId, from.id), eq(divisions.orgId, orgId)));
  const wanted = input.parts.includes("divisions") ? theirs.filter((x) => !input.divisionIds?.length || input.divisionIds.includes(x.id)) : [];
  const divIds = wanted.map((x) => x.id);
  const providerIds = divIds.length ? (await d.select({ id: providers.id }).from(providers).where(and(eq(providers.orgId, orgId), inArray(providers.divisionId, divIds)))).map((p) => p.id) : [];
  const openTasks = input.parts.includes("tasks")
    ? await d.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.orgId, orgId), eq(tasks.createdBy, from.id), eq(tasks.status, "open")))
    : [];
  const rules = input.parts.includes("rules")
    ? await d.select({ id: automationRules.id }).from(automationRules).where(and(eq(automationRules.orgId, orgId), eq(automationRules.targetUserId, from.id)))
    : [];
  const covers = input.parts.includes("delegations")
    ? await d.select({ id: delegations.id }).from(delegations).where(and(eq(delegations.orgId, orgId), eq(delegations.toUserId, from.id), gte(delegations.endsOn, today)))
    : [];
  return { from, to, wanted, providerIds, openTasks, rules, covers };
}

async function pendingCounts(d: DB, orgId: string, providerIds: string[]) {
  if (!providerIds.length) return { timeOff: 0, pickups: 0, corrections: 0 };
  const inScope = and(eq(shifts.orgId, orgId), inArray(shifts.providerId, providerIds));
  const [pick, drop, corr] = await Promise.all([
    d.select({ id: shiftRequests.id }).from(shiftRequests).innerJoin(shifts, eq(shifts.id, shiftRequests.shiftId)).where(and(inScope, eq(shiftRequests.status, "pending"))),
    d.select({ id: dropRequests.id }).from(dropRequests).innerJoin(shifts, eq(shifts.id, dropRequests.shiftId)).where(and(inScope, eq(dropRequests.status, "pending"))),
    d
      .select({ id: timeCardCorrections.id })
      .from(timeCardCorrections)
      .where(and(eq(timeCardCorrections.orgId, orgId), inArray(timeCardCorrections.providerId, providerIds), eq(timeCardCorrections.status, "pending"))),
  ]);
  return { timeOff: drop.length, pickups: pick.length, corrections: corr.length };
}

export async function previewHandover(env: Bindings, orgId: string, input: HandoverInput, today: string): Promise<HandoverPreview | null> {
  const d = db(env.DB);
  const r = await resolve(d, orgId, input, today);
  if (!r) return null;
  return {
    from: { userId: r.from.id, name: r.from.name, roleLabel: ROLE_LABELS[r.from.role] },
    to: { userId: r.to.id, name: r.to.name, roleLabel: ROLE_LABELS[r.to.role] },
    divisions: r.wanted,
    pending: await pendingCounts(d, orgId, r.providerIds),
    tasks: r.openTasks.length,
    rules: r.rules.length,
    delegations: r.covers.length,
    toSeesAll: seesAllDivisions(r.to.role),
  };
}

export async function runHandover(env: Bindings, me: SessionUser, input: HandoverInput, today: string): Promise<HandoverResult | null> {
  const d = db(env.DB);
  const r = await resolve(d, me.orgId, input, today);
  if (!r) return null;
  const divIds = r.wanted.map((x) => x.id);
  const ops = [];
  if (r.openTasks.length) ops.push(d.update(tasks).set({ createdBy: r.to.id }).where(inArray(tasks.id, r.openTasks.map((x) => x.id))));
  if (r.rules.length) ops.push(d.update(automationRules).set({ targetUserId: r.to.id }).where(inArray(automationRules.id, r.rules.map((x) => x.id))));
  if (r.covers.length) {
    // A manager can't cover for themselves: those dates are dropped instead of moved.
    const own = await d.select({ id: delegations.id }).from(delegations).where(and(inArray(delegations.id, r.covers.map((x) => x.id)), eq(delegations.fromUserId, r.to.id)));
    const ownIds = new Set(own.map((x) => x.id));
    const move = r.covers.map((x) => x.id).filter((id) => !ownIds.has(id));
    if (move.length) ops.push(d.update(delegations).set({ toUserId: r.to.id }).where(inArray(delegations.id, move)));
    if (ownIds.size) ops.push(d.delete(delegations).where(inArray(delegations.id, [...ownIds])));
  }
  const moved = { divisions: divIds.length, tasks: r.openTasks.length, rules: r.rules.length, delegations: r.covers.length };
  const id = newId("hnd");
  ops.push(
    d.insert(schema.managerHandovers).values({ id, orgId: me.orgId, fromUserId: r.from.id, fromName: r.from.name, toUserId: r.to.id, toName: r.to.name, byName: me.name, moved }),
  );
  // The Divisions move in the org structure (docs/adr/0055), which keeps manager_divisions in step.
  // Senior roles already see every Division and keep no Division links.
  if (divIds.length) {
    await clearManagerNodes(d, me.orgId, r.from.id, divIds);
    if (!seesAllDivisions(r.to.role)) await addManagerNodes(d, me.orgId, r.to.id, divIds);
  }
  await d.batch(ops as [(typeof ops)[number], ...(typeof ops)[number][]]);
  return { id, moved };
}

export async function recentHandovers(env: Bindings, orgId: string): Promise<HandoverView[]> {
  const rows = await db(env.DB)
    .select()
    .from(schema.managerHandovers)
    .where(eq(schema.managerHandovers.orgId, orgId))
    .orderBy(desc(schema.managerHandovers.createdAt))
    .limit(20);
  return rows.map((r) => ({ id: r.id, fromName: r.fromName, toName: r.toName, byName: r.byName, at: r.createdAt, moved: r.moved }));
}
