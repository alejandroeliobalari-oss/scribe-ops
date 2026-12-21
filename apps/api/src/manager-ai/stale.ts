/**
 * Stale request nudges (AI1, docs/adr/0031). Requests that wait over 48 hours remind the
 * manager who should decide them; after 96 hours senior roles are told too. Each stage goes out
 * once per request (stale_nudges), and each person gets one notification per run listing their
 * items, so a backlog is one ping, not twenty. Runs in the hourly slot; no new cron.
 */
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { STALE_KIND_LABELS, staleStage, waitedFor, type StaleItem, type StaleKind } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { notify, recipients, SENIOR_MANAGERS } from "../notifications/notify";
import { shiftWhen } from "../activity/record";
import { orgZone } from "../org-zone";
import { orgRowsForRun } from "../ops/org-batch";

const { shifts, scribes, providers, users } = schema;

/** A waiting item, with what's needed to find who decides it. */
export interface StaleCandidate extends StaleItem {
  providerId: string | null;
  scribeId: string | null;
  /** Tasks: the manager who made it. */
  ownerUserId: string | null;
  /** Overtime is decided by senior roles only. */
  seniorsOnly: boolean;
}

const cutoff = (now: Date) => new Date(now.getTime() - 48 * 3_600_000).toISOString();

/** Every request in the org that has waited 48 hours or more. Light: each list is capped. */
export async function staleCandidates(d: DB, orgId: string, now: Date): Promise<StaleCandidate[]> {
  const zone = await orgZone(d, orgId);
  const before = cutoff(now);
  const cap = 100;
  const sr = schema.shiftRequests;
  const dr = schema.dropRequests;
  const sw = schema.shiftSwaps;
  const co = schema.callOuts;
  const tc = schema.timeCardCorrections;
  const ot = schema.overtimeApprovals;
  const cr = schema.scribeChangeRequests;
  const tk = schema.tasks;
  const shiftCols = { startsAt: shifts.startsAt, providerId: shifts.providerId, providerName: providers.name };
  const [pickups, drops, swaps, outs, cards, overtime, changes, tasks] = await Promise.all([
    d
      .select({ id: sr.id, createdAt: sr.createdAt, scribeId: sr.scribeId, who: scribes.name, ...shiftCols })
      .from(sr)
      .innerJoin(shifts, eq(shifts.id, sr.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, sr.scribeId))
      .where(and(eq(sr.orgId, orgId), eq(sr.status, "pending"), lt(sr.createdAt, before), sql`${shifts.startsAt} > ${now.toISOString()}`))
      .limit(cap),
    d
      .select({ id: dr.id, createdAt: dr.createdAt, scribeId: dr.scribeId, who: scribes.name, ...shiftCols })
      .from(dr)
      .innerJoin(shifts, eq(shifts.id, dr.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, dr.scribeId))
      .where(and(eq(dr.orgId, orgId), eq(dr.status, "pending"), lt(dr.createdAt, before), sql`${shifts.startsAt} > ${now.toISOString()}`))
      .limit(cap),
    d
      .select({ id: sw.id, createdAt: sw.createdAt, scribeId: sw.fromScribeId, who: scribes.name, ...shiftCols })
      .from(sw)
      .innerJoin(shifts, eq(shifts.id, sw.fromShiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, sw.fromScribeId))
      .where(and(eq(sw.orgId, orgId), eq(sw.status, "awaiting_manager"), lt(sw.createdAt, before)))
      .limit(cap),
    d
      .select({ id: co.id, createdAt: co.createdAt, scribeId: co.scribeId, who: scribes.name, ...shiftCols })
      .from(co)
      .innerJoin(shifts, eq(shifts.id, co.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, co.scribeId))
      .where(and(eq(co.orgId, orgId), eq(co.status, "awaiting_chief"), lt(co.createdAt, before)))
      .limit(cap),
    d
      .select({ id: tc.id, createdAt: tc.createdAt, scribeId: tc.scribeId, who: scribes.name, workDate: tc.workDate, providerId: tc.providerId, providerName: tc.providerName })
      .from(tc)
      .innerJoin(scribes, eq(scribes.id, tc.scribeId))
      .where(and(eq(tc.orgId, orgId), eq(tc.status, "pending"), lt(tc.createdAt, before)))
      .limit(cap),
    d
      .select({ id: ot.id, createdAt: ot.createdAt, scribeId: ot.scribeId, who: scribes.name, ...shiftCols })
      .from(ot)
      .innerJoin(shifts, eq(shifts.id, ot.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, ot.scribeId))
      .where(and(eq(ot.orgId, orgId), eq(ot.status, "pending"), lt(ot.createdAt, before)))
      .limit(cap),
    d
      .select({ id: cr.id, createdAt: cr.createdAt, scribeId: cr.scribeId, who: scribes.name })
      .from(cr)
      .innerJoin(scribes, eq(scribes.id, cr.scribeId))
      .where(and(eq(cr.orgId, orgId), eq(cr.status, "pending"), lt(cr.createdAt, before)))
      .limit(cap),
    d
      .select({ id: tk.id, createdAt: tk.createdAt, title: tk.title, dueDate: tk.dueDate, createdBy: tk.createdBy, providerId: tk.providerId, shiftProviderId: shifts.providerId, scribeId: tk.scribeId })
      .from(tk)
      .leftJoin(shifts, eq(shifts.id, tk.shiftId))
      .where(and(eq(tk.orgId, orgId), eq(tk.status, "open"), lt(tk.createdAt, before)))
      .limit(cap),
  ]);
  const today = now.toISOString().slice(0, 10);
  const item = (kind: StaleKind, r: { id: string; createdAt: string }, title: string, link: string, extra: Partial<StaleCandidate>): StaleCandidate | null => {
    const stage = staleStage(r.createdAt, now);
    if (!stage) return null;
    return {
      key: `${kind}:${r.id}`,
      kind,
      id: r.id,
      title,
      link,
      createdAt: r.createdAt,
      waited: waitedFor(r.createdAt, now),
      stage,
      providerId: null,
      scribeId: null,
      ownerUserId: null,
      seniorsOnly: false,
      ...extra,
    };
  };
  const on = (r: { startsAt: string; providerName: string }) => `${r.providerName}, ${shiftWhen(r.startsAt, zone)}`;
  const out: (StaleCandidate | null)[] = [
    ...pickups.map((r) => item("pickup", r, `${r.who} asked to pick up ${on(r)}`, "/open-shifts", { providerId: r.providerId, scribeId: r.scribeId })),
    ...drops.map((r) => item("drop", r, `${r.who} asked to drop ${on(r)}`, "/open-shifts", { providerId: r.providerId, scribeId: r.scribeId })),
    ...swaps.map((r) => item("swap", r, `${r.who} wants to swap ${on(r)}`, "/coverage", { providerId: r.providerId, scribeId: r.scribeId })),
    ...outs.map((r) => item("call_out", r, `${r.who} called out of ${on(r)}`, "/coverage", { providerId: r.providerId, scribeId: r.scribeId })),
    ...cards.map((r) =>
      item("time_card", r, `${r.who}'s time card correction for ${r.workDate}${r.providerName ? ` (${r.providerName})` : ""}`, "/time-cards", { providerId: r.providerId, scribeId: r.scribeId }),
    ),
    ...overtime.map((r) => item("overtime", r, `Overtime for ${r.who} on ${on(r)}`, "/attendance", { providerId: r.providerId, scribeId: r.scribeId, seniorsOnly: true })),
    ...changes.map((r) => item("scribe_change", r, `Change request for ${r.who}`, "/change-requests", { scribeId: r.scribeId })),
    // A Task due later isn't stale yet: it's waiting for its date.
    ...tasks
      .filter((r) => !r.dueDate || r.dueDate <= today)
      .map((r) => item("task", r, r.title, "/tasks", { providerId: r.shiftProviderId ?? r.providerId, scribeId: r.scribeId, ownerUserId: r.createdBy })),
  ];
  return out.filter((x): x is StaleCandidate => !!x).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Chief Scribes by Division and the Divisions of each Provider and Scribe, in two small queries. */
export async function chiefDirectory(d: DB, orgId: string) {
  const [chiefRows, providerRows, scribeRows] = await Promise.all([
    d
      .select({ userId: users.id, divisionId: schema.managerDivisions.divisionId })
      .from(schema.managerDivisions)
      .innerJoin(users, eq(users.id, schema.managerDivisions.userId))
      .where(and(eq(users.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt))),
    d.select({ id: providers.id, divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, orgId)),
    d
      .select({ scribeId: schema.scribeDivisions.scribeId, divisionId: schema.scribeDivisions.divisionId })
      .from(schema.scribeDivisions)
      .innerJoin(scribes, eq(scribes.id, schema.scribeDivisions.scribeId))
      .where(eq(scribes.orgId, orgId)),
  ]);
  const chiefsByDivision = new Map<string, string[]>();
  for (const r of chiefRows) chiefsByDivision.set(r.divisionId, [...(chiefsByDivision.get(r.divisionId) ?? []), r.userId]);
  const providerDivision = new Map(providerRows.map((p) => [p.id, p.divisionId]));
  const scribeDivisionIds = new Map<string, string[]>();
  for (const r of scribeRows) scribeDivisionIds.set(r.scribeId, [...(scribeDivisionIds.get(r.scribeId) ?? []), r.divisionId]);
  const chiefsOfDivisions = (ids: (string | null | undefined)[]) => [...new Set(ids.flatMap((id) => (id ? chiefsByDivision.get(id) ?? [] : [])))];
  return {
    chiefsOfProvider: (providerId: string | null) => chiefsOfDivisions([providerId ? providerDivision.get(providerId) : null]),
    chiefsOfScribe: (scribeId: string | null) => chiefsOfDivisions(scribeId ? scribeDivisionIds.get(scribeId) ?? [] : []),
    divisionsOfScribe: (scribeId: string) => scribeDivisionIds.get(scribeId) ?? [],
    divisionOfProvider: (providerId: string) => providerDivision.get(providerId) ?? null,
  };
}

/**
 * Who should decide an item: the Task's maker; otherwise the Chief Scribes of the Provider's
 * Division (or, for a Scribe change request, of the Scribe's Divisions). Empty = senior roles.
 */
export function ownersOf(item: StaleCandidate, dir: Awaited<ReturnType<typeof chiefDirectory>>, activeManagers: Set<string>): string[] {
  if (item.seniorsOnly) return [];
  if (item.kind === "task" && item.ownerUserId && activeManagers.has(item.ownerUserId)) return [item.ownerUserId];
  if (item.kind === "scribe_change") return dir.chiefsOfScribe(item.scribeId);
  return dir.chiefsOfProvider(item.providerId);
}

/** One notification text for a person's newly stale items. Pure, for tests. */
export function nudgeText(items: Pick<StaleItem, "title" | "waited" | "kind">[], escalated: boolean): { title: string; body: string } {
  const n = items.length;
  const title = escalated
    ? `${n} request${n === 1 ? " has" : "s have"} waited over 4 days`
    : `${n} request${n === 1 ? " is" : "s are"} waiting for you`;
  const lines = items.slice(0, 3).map((i) => `${STALE_KIND_LABELS[i.kind]}: ${i.title} (${i.waited})`);
  const more = n > 3 ? ` and ${n - 3} more` : "";
  return { title, body: `${lines.join("; ")}${more}.` };
}

export async function runStaleNudges(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let sent = 0;
  const orgs = await orgRowsForRun(env, "stale-nudges");
  for (const { id: orgId } of orgs) {
    const items = await staleCandidates(d, orgId, now);
    if (!items.length) continue;
    // Which stages already went out for these items.
    const keys = items.map((i) => i.key);
    const done = new Set<string>();
    for (let i = 0; i < keys.length; i += 80) {
      const rows = await d
        .select({ k: schema.staleNudges.itemKey, s: schema.staleNudges.stage })
        .from(schema.staleNudges)
        .where(and(eq(schema.staleNudges.orgId, orgId), inArray(schema.staleNudges.itemKey, keys.slice(i, i + 80))));
      for (const r of rows) done.add(`${r.k}#${r.s}`);
    }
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
    const owed = new Map<string, { items: StaleCandidate[]; escalated: boolean }>();
    const add = (userId: string, item: StaleCandidate, escalated: boolean) => {
      const e = owed.get(userId) ?? { items: [], escalated: false };
      if (!e.items.some((i) => i.key === item.key)) e.items.push(item);
      e.escalated ||= escalated;
      owed.set(userId, e);
    };
    const record: { orgId: string; itemKey: string; stage: number }[] = [];
    for (const item of items) {
      const owners = ownersOf(item, dir, managers);
      if (!done.has(`${item.key}#1`)) {
        for (const u of owners.length ? owners : seniors) add(u, item, false);
        record.push({ orgId, itemKey: item.key, stage: 1 });
      }
      // Stage 2 tells senior roles; skipped when they were the owners all along.
      if (item.stage === 2 && !done.has(`${item.key}#2`)) {
        if (owners.length) for (const u of seniors) add(u, item, true);
        record.push({ orgId, itemKey: item.key, stage: 2 });
      }
    }
    if (!record.length) continue;
    for (let i = 0; i < record.length; i += 30) await d.insert(schema.staleNudges).values(record.slice(i, i + 30)).onConflictDoNothing();
    const hour = now.toISOString().slice(0, 13);
    for (const [userId, e] of owed) {
      const text = nudgeText(e.items, e.escalated);
      await notify(env, { orgId, to: { userIds: [userId] }, kind: "stale_requests", ...text, link: "/today", dedupeKey: `stale:${hour}` });
      sent++;
    }
  }
  return sent;
}
