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
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import {
  GENERATION_WEEKS,
  addDays,
  expandPattern,
  localDate,
  type DomainEvent,
  type GenerateResult,
} from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";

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
  return site?.tz ?? "America/New_York";
}

/**
 * Brings one pattern's future Shifts in line with the pattern.
 * `previous` is the pattern before an edit, so Shifts that still match it count as untouched.
 */
export async function syncPattern(
  d: DB,
  pattern: PatternRow,
  opts: { previous?: PatternRow; now?: Date } = {},
): Promise<SyncOutcome> {
  const out = empty();
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const tz = await siteTimezone(d, pattern.siteId);
  const from = localDate(now, tz);
  const to = addDays(from, GENERATION_WEEKS * 7 - 1);
  // A pattern makes at most one Shift per Site-local day, so Shifts are keyed by that day.
  const desired = new Map(
    expandPattern(pattern, tz, from, to)
      .filter((o) => o.startsAt > nowIso)
      .map((o) => [o.date, o]),
  );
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
  const toDelete: string[] = [];
  const updates: { id: string; set: Partial<ShiftRow> }[] = [];

  for (const row of existing) {
    if (!isUntouched(row, regular)) continue;
    const day = dayOf(row);
    const want = desired.get(day);
    if (!want) {
      toDelete.push(row.id);
      takenDays.delete(day);
      continue;
    }
    const set: Partial<ShiftRow> = {};
    if (row.startsAt !== want.startsAt) set.startsAt = want.startsAt;
    if (row.patternStartsAt !== want.startsAt) set.patternStartsAt = want.startsAt;
    if (row.endsAt !== want.endsAt) set.endsAt = want.endsAt;
    if (row.providerId !== pattern.providerId) set.providerId = pattern.providerId;
    if (row.siteId !== pattern.siteId) set.siteId = pattern.siteId;
    if (row.scribeId !== pattern.scribeId) {
      set.scribeId = pattern.scribeId;
      set.status = pattern.scribeId ? "assigned" : "open";
      if (pattern.scribeId) set.filledAt = nowIso;
      else set.openedAt = nowIso;
      out.events.push({ type: "shift.scribe_changed", shiftId: row.id, fromScribeId: row.scribeId, toScribeId: pattern.scribeId });
      if (!pattern.scribeId) out.events.push({ type: "shift.opened", shiftId: row.id });
      else if (!row.scribeId) out.events.push({ type: "shift.filled", shiftId: row.id, scribeId: pattern.scribeId });
    }
    if (Object.keys(set).length) updates.push({ id: row.id, set });
  }

  const inserts = [...desired.values()]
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
    }));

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
  out.touchedIds = [...toDelete, ...updates.map((u) => u.id), ...inserts.map((r) => r.id)];
  return out;
}

/** Runs the generator for every pattern of an org (or every org when orgId is omitted). */
export async function generateAll(d: DB, orgId?: string, now?: Date): Promise<SyncOutcome> {
  const patterns = await d
    .select()
    .from(schema.weeklyPatterns)
    .where(orgId ? eq(schema.weeklyPatterns.orgId, orgId) : undefined);
  const total = empty();
  for (const p of patterns) {
    const r = await syncPattern(d, p, { now });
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
