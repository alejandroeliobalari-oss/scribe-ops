/**
 * Shift generator: materialises Shifts from Weekly Patterns GENERATION_WEEKS ahead.
 * Owned by workstream: Shift calendar and weekly patterns.
 *
 * Rules:
 * - Idempotent: a pattern makes at most one Shift per Site-local day (keyed by pattern_starts_at,
 *   the slot it was generated for), so running twice creates nothing new.
 * - Only Shifts that have not started yet are created, changed or removed.
 * - A Shift is "untouched" when nobody changed it since the generator made it: not an exception,
 *   not cancelled, at its original slot, and still with the pattern's regular Scribe. Only untouched
 *   Shifts follow a pattern edit. Everything else (Admin edits, fills and drops from Open Shifts)
 *   is left exactly as it is.
 */
import { inActiveCompany } from "../company/active";
import { and, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import {
  GENERATION_WEEKS,
  addDays,
  closureCovers,
  expandPattern,
  localDate,
  providerWorksOn,
  type ClosureLike,
  type DomainEvent,
  type GenerateResult,
  DEFAULT_TIMEZONE,
} from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";
import { startsAsDraft } from "./published";

type PatternRow = typeof schema.weeklyPatterns.$inferSelect;
type ShiftRow = typeof schema.shifts.$inferSelect;

export interface SyncOutcome extends GenerateResult {
  /** Domain events for Shifts whose Scribe changed because the pattern changed. */
  events: DomainEvent[];
  /** Ids of Shifts that were created, updated or removed, for live events. */
  touchedIds: string[];
}

const empty = (): SyncOutcome => ({ created: 0, updated: 0, removed: 0, events: [], touchedIds: [] });

/** Daily run of the generator (wrangler.jsonc triggers.crons). */
export const GENERATOR_CRON = "0 7 * * *";

/** Max rows per INSERT: D1 allows 100 bound parameters per statement. */
const INSERT_CHUNK = 6;

export function isUntouched(row: ShiftRow, regularScribeId: string | null): boolean {
  return (
    !row.isException &&
    row.status !== "cancelled" &&
    (row.patternStartsAt ?? row.startsAt) === row.startsAt &&
    row.scribeId === regularScribeId
  );
}

async function siteTimezone(d: DB, siteId: string): Promise<string> {
  const site = await d.select({ tz: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.id, siteId)).get();
  return site?.tz ?? DEFAULT_TIMEZONE;
}

/** Closures overlapping Site-local dates [from, to]. */
export async function loadClosures(d: DB, orgId: string, from: string, to: string): Promise<ClosureLike[]> {
  const c = schema.closures;
  return d
    .select({ startDate: c.startDate, endDate: c.endDate, siteId: c.siteId, providerId: c.providerId })
    .from(c)
    .where(and(eq(c.orgId, orgId), lte(c.startDate, to), gte(c.endDate, from)));
}

export async function publishedThroughOf(d: DB, orgId: string): Promise<string | null> {
  const row = await d
    .select({ through: schema.scheduleSettings.publishedThrough })
    .from(schema.scheduleSettings)
    .where(eq(schema.scheduleSettings.orgId, orgId))
    .get();
  return row?.through ?? null;
}

type Insert = typeof schema.shifts.$inferInsert;

/** What syncing a pattern would do, before anything is written. */
export interface PatternPlan {
  tz: string;
  existing: ShiftRow[];
  toDelete: string[];
  updates: { id: string; set: Partial<ShiftRow>; before: ShiftRow }[];
  inserts: (Insert & { id: string; startsAt: string; endsAt: string })[];
  events: DomainEvent[];
  /** Days the pattern matches but a Closure covers, so no Shift is made. */
  closedDays: string[];
  /** Future Shifts from this pattern that were changed by hand and are left alone. */
  keptExceptions: number;
}

/**
 * Plans bringing one pattern's future Shifts in line with the pattern.
 * `previous` is the pattern before an edit, so Shifts that still match it count as untouched.
 * Days a Closure covers get no new Shift; Shifts already there stay (closures cancel those when added).
 * New Shifts after the org's publishedThrough date start as drafts (docs/adr/0013).
 */
export async function planPattern(
  d: DB,
  pattern: PatternRow,
  opts: { previous?: PatternRow; now?: Date; closures?: ClosureLike[]; publishedThrough?: string | null } = {},
): Promise<PatternPlan> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const tz = await siteTimezone(d, pattern.siteId);
  const from = localDate(now, tz);
  const to = addDays(from, GENERATION_WEEKS * 7 - 1);
  const closures = opts.closures ?? (await loadClosures(d, pattern.orgId, from, to));
  const publishedThrough = opts.publishedThrough !== undefined ? opts.publishedThrough : await publishedThroughOf(d, pattern.orgId);
  const closedDays: string[] = [];
  // Provider start and end dates (PRO5, docs/adr/0025): no Shifts before the first day or after the last.
  const provider = await d
    .select({ startDate: schema.providers.startDate, endDate: schema.providers.endDate })
    .from(schema.providers)
    .where(eq(schema.providers.id, pattern.providerId))
    .get();
  // A pattern makes at most one Shift per Site-local day, so Shifts are keyed by that day.
  const desired = new Map(
    expandPattern(pattern, tz, from, to)
      .filter((o) => o.startsAt > nowIso)
      .filter((o) => providerWorksOn(provider, o.date))
      .filter((o) => {
        const closed = closures.some((c) => closureCovers(c, { date: o.date, siteId: pattern.siteId, providerId: pattern.providerId }));
        if (closed) closedDays.push(o.date);
        return !closed;
      })
      .map((o) => [o.date, o]),
  );
  const closedSet = new Set(closedDays);
  const dayOf = (row: Pick<ShiftRow, "patternStartsAt" | "startsAt">) => localDate(row.patternStartsAt ?? row.startsAt, tz);

  const t = schema.shifts;
  const existing = await d
    .select()
    .from(t)
    .where(and(eq(t.orgId, pattern.orgId), eq(t.patternId, pattern.id), gt(t.startsAt, nowIso)));
  // Days that already have a Shift from this pattern (even a moved, cancelled or past one) get no new one.
  const takenDays = new Set(
    (
      await d
        .select({ slot: sql<string>`coalesce(${t.patternStartsAt}, ${t.startsAt})` })
        .from(t)
        .where(and(eq(t.orgId, pattern.orgId), eq(t.patternId, pattern.id)))
    ).map((r) => localDate(r.slot, tz)),
  );

  const regular = (opts.previous ?? pattern).scribeId;
  const plan: PatternPlan = { tz, existing, toDelete: [], updates: [], inserts: [], events: [], closedDays, keptExceptions: 0 };

  for (const row of existing) {
    if (!isUntouched(row, regular)) {
      plan.keptExceptions++;
      continue;
    }
    const day = dayOf(row);
    const want = desired.get(day);
    if (!want) {
      // A Closure keeps what is already there; the Admin chose what to do with it when adding the Closure.
      if (closedSet.has(day)) continue;
      plan.toDelete.push(row.id);
      takenDays.delete(day);
      continue;
    }
    const set: Partial<ShiftRow> = {};
    if (row.startsAt !== want.startsAt) set.startsAt = want.startsAt;
    if (row.patternStartsAt !== want.startsAt) set.patternStartsAt = want.startsAt;
    if (row.endsAt !== want.endsAt) set.endsAt = want.endsAt;
    if (row.providerId !== pattern.providerId) set.providerId = pattern.providerId;
    if (row.siteId !== pattern.siteId) set.siteId = pattern.siteId;
    if (row.remote !== pattern.remote) set.remote = pattern.remote;
    if (row.scribeId !== pattern.scribeId) {
      set.scribeId = pattern.scribeId;
      set.status = pattern.scribeId ? "assigned" : "open";
      if (pattern.scribeId) set.filledAt = nowIso;
      else set.openedAt = nowIso;
      // Draft Shifts raise no domain events until published.
      if (!row.draft) {
        plan.events.push({ type: "shift.scribe_changed", shiftId: row.id, fromScribeId: row.scribeId, toScribeId: pattern.scribeId });
        if (!pattern.scribeId) plan.events.push({ type: "shift.opened", shiftId: row.id });
        else if (!row.scribeId) plan.events.push({ type: "shift.filled", shiftId: row.id, scribeId: pattern.scribeId });
      }
    }
    if (Object.keys(set).length) plan.updates.push({ id: row.id, set, before: row });
  }

  plan.inserts = [...desired.values()]
    .filter((o) => !takenDays.has(o.date))
    .map((o) => ({
      id: newId("shf"),
      orgId: pattern.orgId,
      providerId: pattern.providerId,
      siteId: pattern.siteId,
      scribeId: pattern.scribeId,
      startsAt: o.startsAt,
      endsAt: o.endsAt,
      status: (pattern.scribeId ? "assigned" : "open") as ShiftRow["status"],
      fillMode: "request" as const,
      patternId: pattern.id,
      patternStartsAt: o.startsAt,
      isException: false,
      openedAt: pattern.scribeId ? null : nowIso,
      draft: startsAsDraft(o.date, publishedThrough),
      remote: pattern.remote,
    }));
  return plan;
}

/** Brings one pattern's future Shifts in line with the pattern (see planPattern). */
export async function syncPattern(
  d: DB,
  pattern: PatternRow,
  opts: { previous?: PatternRow; now?: Date; closures?: ClosureLike[]; publishedThrough?: string | null } = {},
): Promise<SyncOutcome> {
  const out = empty();
  const plan = await planPattern(d, pattern, opts);
  const t = schema.shifts;
  const { toDelete, updates, inserts } = plan;

  // drizzle's batch wants a non-empty tuple of queries.
  const stmts: Parameters<DB["batch"]>[0][number][] = [];
  if (toDelete.length) stmts.push(d.delete(t).where(and(eq(t.orgId, pattern.orgId), inArray(t.id, toDelete))));
  for (const u of updates) stmts.push(d.update(t).set(u.set).where(and(eq(t.orgId, pattern.orgId), eq(t.id, u.id))));
  for (let i = 0; i < inserts.length; i += INSERT_CHUNK) {
    stmts.push(d.insert(t).values(inserts.slice(i, i + INSERT_CHUNK)).onConflictDoNothing());
  }
  if (stmts.length) await d.batch(stmts as [ (typeof stmts)[number], ...(typeof stmts)[number][] ]);

  out.created = inserts.length;
  out.updated = updates.length;
  out.removed = toDelete.length;
  out.events = plan.events;
  out.touchedIds = [...toDelete, ...updates.map((u) => u.id), ...inserts.map((r) => r.id)];
  return out;
}

/** Runs the generator for every pattern of an org (or every org when orgId is omitted). */
export async function generateAll(d: DB, orgId?: string, now?: Date): Promise<SyncOutcome> {
  const patterns = await d
    .select()
    .from(schema.weeklyPatterns)
    .where(orgId ? eq(schema.weeklyPatterns.orgId, orgId) : inActiveCompany(schema.weeklyPatterns.orgId));
  const total = empty();
  const perOrg = new Map<string, { closures: ClosureLike[]; publishedThrough: string | null }>();
  const today = (now ?? new Date()).toISOString().slice(0, 10);
  for (const p of patterns) {
    let org = perOrg.get(p.orgId);
    if (!org) {
      org = {
        // A day's slack either side covers Sites in other timezones.
        closures: await loadClosures(d, p.orgId, addDays(today, -1), addDays(today, GENERATION_WEEKS * 7 + 1)),
        publishedThrough: await publishedThroughOf(d, p.orgId),
      };
      perOrg.set(p.orgId, org);
    }
    const r = await syncPattern(d, p, { now, ...org });
    total.created += r.created;
    total.updated += r.updated;
    total.removed += r.removed;
    total.events.push(...r.events);
    total.touchedIds.push(...r.touchedIds);
  }
  return total;
}

/**
 * Removes a pattern: its untouched future Shifts go, every other Shift it made stays
 * (detached from the pattern), then the pattern row is deleted.
 */
export async function removePattern(d: DB, pattern: PatternRow, now = new Date()): Promise<string[]> {
  const t = schema.shifts;
  const future = await d
    .select()
    .from(t)
    .where(and(eq(t.orgId, pattern.orgId), eq(t.patternId, pattern.id), gt(t.startsAt, now.toISOString())));
  const gone = future.filter((r) => isUntouched(r, pattern.scribeId)).map((r) => r.id);
  const stmts: Parameters<DB["batch"]>[0][number][] = [];
  if (gone.length) stmts.push(d.delete(t).where(and(eq(t.orgId, pattern.orgId), inArray(t.id, gone))));
  stmts.push(d.update(t).set({ patternId: null }).where(and(eq(t.orgId, pattern.orgId), eq(t.patternId, pattern.id))));
  stmts.push(
    d
      .delete(schema.weeklyPatterns)
      .where(and(eq(schema.weeklyPatterns.orgId, pattern.orgId), eq(schema.weeklyPatterns.id, pattern.id))),
  );
  await d.batch(stmts as [(typeof stmts)[number], ...(typeof stmts)[number][]]);
  return gone;
}
