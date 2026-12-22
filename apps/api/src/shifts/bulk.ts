/**
 * Many-Shift edits for the calendar: bulk edit (SCH2), copy a day or week (SCH3), split a
 * Shift (SCH12) and Undo (SCH13). Owned by workstream 3: Calendar and scheduling.
 *
 * Each runs as a few D1 batches rather than one query per Shift, so a month of changes fits
 * in one Worker request. Edits follow the same rules as updateShift(): an edited generated
 * Shift becomes an exception, status follows the Scribe, and draft Shifts raise no events.
 */
import { and, eq, gte, inArray, lt, ne } from "drizzle-orm";
import {
  addDays,
  closureCovers,
  localDate,
  localTime,
  snapshotOf,
  zonedTimeToUtc,
  type BulkEditInput,
  type BulkEditResult,
  type CopyInput,
  type CopyResult,
  type DomainEvent,
  type ShiftSnapshot,
  type UndoInput,
} from "@scribe-ops/shared";
import { newId, nowIso, schema, type DB } from "../db/client";
import type { ProviderScope } from "../auth/scope";
import { loadClosures, publishedThroughOf } from "./generate";
import { startsAsDraft } from "./published";
import { badRequest, scribeChangeEvents } from "./service";
import { orgZone } from "../org-zone";

const t = schema.shifts;
type Row = typeof t.$inferSelect;
type Set = Partial<typeof t.$inferInsert>;
type Stmt = Parameters<DB["batch"]>[0][number];
const ID_CHUNK = 90;
const INSERT_CHUNK = 3;

async function runBatch(d: DB, stmts: Stmt[]): Promise<void> {
  // D1 batches are one round trip; keep each under a sensible size.
  for (let i = 0; i < stmts.length; i += 50) {
    const part = stmts.slice(i, i + 50);
    if (part.length) await d.batch(part as [Stmt, ...Stmt[]]);
  }
}

async function loadRows(d: DB, orgId: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    out.push(...(await d.select().from(t).where(and(eq(t.orgId, orgId), inArray(t.id, ids.slice(i, i + ID_CHUNK))))));
  }
  return out;
}

async function siteZones(d: DB, orgId: string): Promise<Map<string, string>> {
  const rows = await d.select({ id: schema.sites.id, tz: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.orgId, orgId));
  const zone = await orgZone(d, orgId);
  return new Map(rows.map((r) => [r.id, r.tz || zone]));
}

const inScope = (scope: ProviderScope, providerId: string) => scope === "all" || scope.includes(providerId);

/**
 * The full set of columns for an edit of `before` to the given Scribe, times, Site and
 * cancelled state, following updateShift()'s rules.
 */
function editSet(before: Row, next: { scribeId: string | null; startsAt: string; endsAt: string; siteId: string; providerId: string; cancelled: boolean }, now: string): Set {
  const status = next.cancelled ? "cancelled" : next.scribeId ? "assigned" : "open";
  const set: Set = {
    scribeId: next.scribeId,
    startsAt: next.startsAt,
    endsAt: next.endsAt,
    siteId: next.siteId,
    providerId: next.providerId,
    status,
    isException: before.patternId ? true : before.isException,
    patternStartsAt: before.patternId ? (before.patternStartsAt ?? before.startsAt) : before.patternStartsAt,
  };
  if (status === "open" && before.status !== "open") set.openedAt = now;
  if (status === "assigned" && before.status !== "assigned") set.filledAt = now;
  if (next.scribeId !== before.scribeId || status !== "assigned") set.postedAt = null;
  if (status !== "cancelled") Object.assign(set, { closureId: null, cancelReason: null, cancelNoticeAt: null, cancelledAt: null });
  else if (before.status !== "cancelled") Object.assign(set, { cancelledAt: now, cancelReason: "other" });
  return set;
}

function eventsFor(before: Row, set: Set, draft: boolean): DomainEvent[] {
  if (draft || set.status === "cancelled") return [];
  const scribeId = set.scribeId ?? null;
  if (before.status === "cancelled") return scribeId ? scribeChangeEvents(before.id, null, scribeId) : [{ type: "shift.opened", shiftId: before.id }];
  return scribeChangeEvents(before.id, before.scribeId, scribeId);
}

/** Applies edits in batches; returns domain events and how to undo. */
async function applyEdits(d: DB, orgId: string, edits: { before: Row; set: Set }[]): Promise<{ events: DomainEvent[]; undo: ShiftSnapshot[] }> {
  const [through, zones] = edits.some((e) => e.before.draft) ? [await publishedThroughOf(d, orgId), await siteZones(d, orgId)] : [null, null];
  const events: DomainEvent[] = [];
  const stmts: Stmt[] = [];
  for (const { before, set } of edits) {
    let draft = before.draft;
    if (draft && zones) {
      // A draft moved into the published period is published with it.
      draft = startsAsDraft(localDate(set.startsAt ?? before.startsAt, zones.get(set.siteId ?? before.siteId) ?? (await orgZone(d, orgId))), through);
      set.draft = draft;
    }
    stmts.push(d.update(t).set(set).where(and(eq(t.orgId, orgId), eq(t.id, before.id))));
    events.push(...eventsFor(before, set, draft));
  }
  await runBatch(d, stmts);
  return { events, undo: edits.map((e) => snapshotOf(e.before)) };
}

/** Bulk edit (SCH2): one action on many Shifts. Shifts outside the user's Divisions are skipped. */
export async function bulkEdit(d: DB, orgId: string, input: BulkEditInput, scope: ProviderScope): Promise<BulkEditResult & { events: DomainEvent[] }> {
  const rows = (await loadRows(d, orgId, input.shiftIds)).filter((r) => inScope(scope, r.providerId));
  const a = input.action;
  if (a.type === "assign" && a.scribeId) {
    const ok = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.id, a.scribeId))).get();
    if (!ok) badRequest("Unknown scribe");
  }
  if (a.type === "move_site") {
    const ok = await d.select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.orgId, orgId), eq(schema.sites.id, a.siteId))).get();
    if (!ok) badRequest("Unknown site");
  }
  const zones = a.type === "times" || a.type === "move_site" ? await siteZones(d, orgId) : null;
  const now = nowIso();
  const edits: { before: Row; set: Set }[] = [];
  for (const r of rows) {
    const next = { scribeId: r.scribeId, startsAt: r.startsAt, endsAt: r.endsAt, siteId: r.siteId, providerId: r.providerId, cancelled: r.status === "cancelled" };
    if (a.type === "assign") {
      if (next.cancelled || r.scribeId === a.scribeId) continue;
      next.scribeId = a.scribeId;
    } else if (a.type === "cancel") {
      if (next.cancelled) continue;
      next.cancelled = true;
    } else if (a.type === "restore") {
      if (!next.cancelled) continue;
      next.cancelled = false;
    } else if (a.type === "times") {
      const tz = zones!.get(r.siteId)!;
      const day = localDate(r.startsAt, tz);
      next.startsAt = zonedTimeToUtc(day, a.startTime, tz);
      next.endsAt = zonedTimeToUtc(a.endTime <= a.startTime ? addDays(day, 1) : day, a.endTime, tz);
      if (next.startsAt === r.startsAt && next.endsAt === r.endsAt) continue;
    } else if (a.type === "move_site") {
      if (r.siteId === a.siteId) continue;
      // Keep the same wall-clock times at the new Site.
      const from = zones!.get(r.siteId)!;
      const to = zones!.get(a.siteId)!;
      const day = localDate(r.startsAt, from);
      next.startsAt = zonedTimeToUtc(day, localTime(r.startsAt, from), to);
      next.endsAt = zonedTimeToUtc(localDate(r.endsAt, from), localTime(r.endsAt, from), to);
      next.siteId = a.siteId;
    }
    edits.push({ before: r, set: editSet(r, next, now) });
  }
  const { events, undo } = await applyEdits(d, orgId, edits);
  return { changed: edits.length, skipped: input.shiftIds.length - edits.length, events, undo: { restore: undo, removeIds: [] } };
}

/** Undo (SCH13): puts Shifts back as they were and removes Shifts an edit created. */
export async function undoEdits(d: DB, orgId: string, input: { restore: ShiftSnapshot[]; removeIds: string[] }, scope: ProviderScope): Promise<{ restored: number; removed: number; events: DomainEvent[] }> {
  const rows = new Map((await loadRows(d, orgId, input.restore.map((s) => s.id))).map((r) => [r.id, r]));
  const now = nowIso();
  const edits: { before: Row; set: Set }[] = [];
  for (const s of input.restore) {
    const r = rows.get(s.id);
    if (!r || !inScope(scope, r.providerId) || !inScope(scope, s.providerId)) continue;
    edits.push({ before: r, set: editSet(r, { ...s, startsAt: new Date(s.startsAt).toISOString(), endsAt: new Date(s.endsAt).toISOString() }, now) });
  }
  const { events } = await applyEdits(d, orgId, edits);
  // Only one-off Shifts can be removed (copies and split halves are one-offs).
  const removable = (await loadRows(d, orgId, input.removeIds)).filter((r) => !r.patternId && inScope(scope, r.providerId)).map((r) => r.id);
  const stmts: Stmt[] = [];
  for (let i = 0; i < removable.length; i += ID_CHUNK) {
    const ids = removable.slice(i, i + ID_CHUNK);
    // Requests for a removed Shift go with it.
    stmts.push(d.delete(schema.shiftRequests).where(and(eq(schema.shiftRequests.orgId, orgId), inArray(schema.shiftRequests.shiftId, ids))));
    stmts.push(d.delete(t).where(and(eq(t.orgId, orgId), inArray(t.id, ids))));
  }
  await runBatch(d, stmts);
  return { restored: edits.length, removed: removable.length, events };
}

/**
 * Copy a day or week (SCH3): the Shifts on Site-local dates from..to are copied to the same
 * weekdays from targetStart, `repeat` times a week apart. Copies are one-off Shifts. A copy
 * is skipped when its Provider already has a Shift overlapping it or a Closure covers the day.
 */
export async function copyShifts(d: DB, orgId: string, input: CopyInput & { repeat: number; keepScribes: boolean }, scope: ProviderScope): Promise<CopyResult & { events: DomainEvent[] }> {
  const zones = await siteZones(d, orgId);
  const pad = (date: string, n: number) => `${addDays(date, n)}T00:00:00.000Z`;
  const source = (
    await d
      .select()
      .from(t)
      .where(
        and(
          eq(t.orgId, orgId),
          ne(t.status, "cancelled"),
          gte(t.startsAt, pad(input.from, -1)),
          lt(t.startsAt, pad(input.to, 2)),
          input.siteId ? eq(t.siteId, input.siteId) : undefined,
          input.providerId ? eq(t.providerId, input.providerId) : undefined,
        ),
      )
  ).filter((r) => {
    const day = localDate(r.startsAt, zones.get(r.siteId)!);
    return day >= input.from && day <= input.to && inScope(scope, r.providerId);
  });
  if (!source.length) return { created: 0, skipped: 0, createdIds: [], events: [] };

  const offset0 = Math.round((Date.parse(`${input.targetStart}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / 86_400_000);
  const lastOffset = offset0 + (input.repeat - 1) * 7;
  if (offset0 === 0) badRequest("Pick a different day to copy to.");
  const targetFrom = addDays(input.from, offset0);
  const targetTo = addDays(input.to, lastOffset);
  const [closures, through, existing] = await Promise.all([
    loadClosures(d, orgId, targetFrom, targetTo),
    publishedThroughOf(d, orgId),
    d
      .select({ providerId: t.providerId, startsAt: t.startsAt, endsAt: t.endsAt })
      .from(t)
      .where(and(eq(t.orgId, orgId), ne(t.status, "cancelled"), gte(t.startsAt, pad(targetFrom, -1)), lt(t.startsAt, pad(targetTo, 2)))),
  ]);
  const taken = [...existing];
  const now = nowIso();
  const inserts: (typeof t.$inferInsert & { id: string })[] = [];
  let skipped = 0;
  for (let k = 0; k < input.repeat; k++) {
    const offset = offset0 + k * 7;
    for (const r of source) {
      const tz = zones.get(r.siteId)!;
      const startDay = localDate(r.startsAt, tz);
      const day = addDays(startDay, offset);
      const startsAt = zonedTimeToUtc(day, localTime(r.startsAt, tz), tz);
      const endsAt = zonedTimeToUtc(addDays(localDate(r.endsAt, tz), offset), localTime(r.endsAt, tz), tz);
      const clash = taken.some((x) => x.providerId === r.providerId && x.startsAt < endsAt && x.endsAt > startsAt);
      const closed = closures.some((c) => closureCovers(c, { date: day, siteId: r.siteId, providerId: r.providerId }));
      if (clash || closed || startsAt <= now) {
        skipped++;
        continue;
      }
      const scribeId = input.keepScribes ? r.scribeId : null;
      taken.push({ providerId: r.providerId, startsAt, endsAt });
      inserts.push({
        id: newId("shf"),
        orgId,
        providerId: r.providerId,
        siteId: r.siteId,
        scribeId,
        startsAt,
        endsAt,
        status: scribeId ? "assigned" : "open",
        fillMode: r.fillMode,
        notes: r.notes,
        incentiveCents: r.incentiveCents,
        incentiveNote: r.incentiveNote,
        precharted: r.precharted,
        language: r.language,
        genderPreference: r.genderPreference,
        openedAt: scribeId ? null : now,
        filledAt: scribeId ? now : null,
        draft: startsAsDraft(day, through),
      });
    }
  }
  const stmts: Stmt[] = [];
  for (let i = 0; i < inserts.length; i += INSERT_CHUNK) stmts.push(d.insert(t).values(inserts.slice(i, i + INSERT_CHUNK)));
  await runBatch(d, stmts);
  const events = inserts.filter((r) => !r.draft).flatMap((r) => scribeChangeEvents(r.id, null, r.scribeId ?? null).filter((e) => e.type !== "shift.filled"));
  return { created: inserts.length, skipped, createdIds: inserts.map((r) => r.id), events };
}

/**
 * Split a Shift (SCH12) into two back to back at a Site-local time. The first half keeps the
 * Shift (and its Scribe); the second is a new one-off Shift for the same Provider, open or
 * for another Scribe. Two Shifts sharing a Provider's day; no new entity.
 */
export async function splitShift(d: DB, orgId: string, id: string, at: string, secondScribeId: string | null) {
  const before = await d.select().from(t).where(and(eq(t.orgId, orgId), eq(t.id, id))).get();
  if (!before) return null;
  if (before.status === "cancelled") badRequest("Restore the shift before splitting it.");
  const zones = await siteZones(d, orgId);
  const tz = zones.get(before.siteId)!;
  // The split time on the Shift's first day, or the next day for an overnight Shift.
  let cut = zonedTimeToUtc(localDate(before.startsAt, tz), at, tz);
  if (cut <= before.startsAt) cut = zonedTimeToUtc(addDays(localDate(before.startsAt, tz), 1), at, tz);
  if (cut <= before.startsAt || cut >= before.endsAt) badRequest("Pick a time between the shift's start and end.");
  if (secondScribeId) {
    const ok = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.id, secondScribeId))).get();
    if (!ok) badRequest("Unknown scribe");
  }
  const now = nowIso();
  const first = editSet(before, { scribeId: before.scribeId, startsAt: before.startsAt, endsAt: cut, siteId: before.siteId, providerId: before.providerId, cancelled: false }, now);
  const second = {
    id: newId("shf"),
    orgId,
    providerId: before.providerId,
    siteId: before.siteId,
    scribeId: secondScribeId,
    startsAt: cut,
    endsAt: before.endsAt,
    status: (secondScribeId ? "assigned" : "open") as Row["status"],
    fillMode: before.fillMode,
    notes: before.notes,
    incentiveCents: before.incentiveCents,
    incentiveNote: before.incentiveNote,
    precharted: before.precharted,
    language: before.language,
    genderPreference: before.genderPreference,
    openedAt: secondScribeId ? null : now,
    filledAt: secondScribeId ? now : null,
    draft: before.draft,
  };
  await d.batch([
    d.update(t).set(first).where(and(eq(t.orgId, orgId), eq(t.id, id))),
    d.insert(t).values(second),
  ]);
  const events = before.draft ? [] : scribeChangeEvents(second.id, null, secondScribeId).filter((e) => e.type !== "shift.filled");
  return { secondId: second.id, events, undo: { restore: [snapshotOf(before)], removeIds: [second.id] } satisfies UndoInput };
}
