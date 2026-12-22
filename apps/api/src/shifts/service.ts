/**
 * Shift reads and single-Shift edits. Owned by workstream: Shift calendar and weekly patterns.
 * Other modules may call updateShift() to change a Shift and get the right domain events.
 */
import { and, asc, eq, gte, isNull, lt, type SQL } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { assertNoHardBlock } from "../shift-rules/service";
import { localDate, type DomainEvent, type ShiftPatch, type ShiftQuery, type ShiftView } from "@scribe-ops/shared";
import { nowIso, schema, type DB } from "../db/client";
import { publishedThroughOf } from "./generate";
import { startsAsDraft } from "./published";
import { orgZone } from "../org-zone";

const t = schema.shifts;

export function shiftViewQuery(d: DB, where: SQL | undefined) {
  return d
    .select({
      id: t.id,
      providerId: t.providerId,
      providerName: schema.providers.name,
      siteId: t.siteId,
      siteName: schema.sites.name,
      siteTimezone: schema.sites.timezone,
      scribeId: t.scribeId,
      scribeName: schema.scribes.name,
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      status: t.status,
      fillMode: t.fillMode,
      patternId: t.patternId,
      isException: t.isException,
      notes: t.notes,
      incentiveCents: t.incentiveCents,
      incentiveNote: t.incentiveNote,
      precharted: t.precharted,
      language: t.language,
      genderPreference: t.genderPreference,
      providerLanguage: schema.providers.language,
      providerGenderPreference: schema.providers.genderPreference,
      personalIncentiveCents: t.personalIncentiveCents,
      postNote: t.postNote,
      timeOffRequestId: t.timeOffRequestId,
      postedAt: t.postedAt,
      draft: t.draft,
      closureId: t.closureId,
      cancelReason: t.cancelReason,
      cancelNoticeAt: t.cancelNoticeAt,
      cancelledAt: t.cancelledAt,
      remote: t.remote,
    })
    .from(t)
    .innerJoin(schema.providers, eq(schema.providers.id, t.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
    .leftJoin(schema.scribes, eq(schema.scribes.id, t.scribeId))
    .where(where)
    .orderBy(asc(t.startsAt), asc(schema.sites.name));
}

/** Shifts overlapping [from, to) for the calendar. */
export async function listShifts(d: DB, orgId: string, q: ShiftQuery, scope?: SQL): Promise<ShiftView[]> {
  const conds = [eq(t.orgId, orgId), lt(t.startsAt, q.to), gte(t.endsAt, q.from)];
  if (scope) conds.push(scope);
  if (q.siteId) conds.push(eq(t.siteId, q.siteId));
  if (q.providerId) conds.push(eq(t.providerId, q.providerId));
  if (q.scribeId === "open") conds.push(isNull(t.scribeId));
  else if (q.scribeId) conds.push(eq(t.scribeId, q.scribeId));
  return shiftViewQuery(d, and(...conds));
}

export async function getShiftView(d: DB, orgId: string, id: string): Promise<ShiftView | undefined> {
  const rows = await shiftViewQuery(d, and(eq(t.orgId, orgId), eq(t.id, id)));
  return rows[0];
}

/** Checks that referenced provider/site/scribe belong to the org. */
export async function assertRefs(
  d: DB,
  orgId: string,
  refs: { providerId?: string; siteId?: string; scribeId?: string | null },
): Promise<void> {
  const check = async (table: typeof schema.providers | typeof schema.sites | typeof schema.scribes, id: string, what: string) => {
    const row = await d.select({ id: table.id }).from(table).where(and(eq(table.id, id), eq(table.orgId, orgId))).get();
    if (!row) throw new HTTPException(400, { res: Response.json({ error: "invalid_input", message: `Unknown ${what}` }, { status: 400 }) });
  };
  if (refs.providerId) await check(schema.providers, refs.providerId, "provider");
  if (refs.siteId) await check(schema.sites, refs.siteId, "site");
  if (refs.scribeId) await check(schema.scribes, refs.scribeId, "scribe");
}

/** Shifts are stored as UTC "…Z" ISO strings so they sort and compare as text. */
export const toUtcIso = (iso: string) => new Date(iso).toISOString();

export function badRequest(message: string): never {
  throw new HTTPException(400, { res: Response.json({ error: "invalid_input", message }, { status: 400 }) });
}

/** The domain events a Scribe change on a Shift produces. */
export function scribeChangeEvents(shiftId: string, from: string | null, to: string | null): DomainEvent[] {
  if (from === to) return [];
  const events: DomainEvent[] = [{ type: "shift.scribe_changed", shiftId, fromScribeId: from, toScribeId: to }];
  if (!to) events.push({ type: "shift.opened", shiftId });
  else if (!from) events.push({ type: "shift.filled", shiftId, scribeId: to });
  return events;
}

/**
 * Applies an Admin edit to one Shift. A generated Shift becomes an exception, so the
 * generator never overwrites it. Returns the domain events to publish (none for a
 * cancelled Shift, which no longer needs a Scribe).
 */
export async function updateShift(
  d: DB,
  orgId: string,
  id: string,
  patch: ShiftPatch,
): Promise<{ row: typeof t.$inferSelect; events: DomainEvent[] } | null> {
  const before = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
  if (!before) return null;
  await assertRefs(d, orgId, patch);

  const startsAt = patch.startsAt ? toUtcIso(patch.startsAt) : before.startsAt;
  const endsAt = patch.endsAt ? toUtcIso(patch.endsAt) : before.endsAt;
  if (endsAt <= startsAt) badRequest("A shift must end after it starts.");

  const now = nowIso();
  const scribeId = patch.scribeId === undefined ? before.scribeId : patch.scribeId;
  const cancelled = patch.state ? patch.state === "cancelled" : before.status === "cancelled";
  const status = cancelled ? "cancelled" : scribeId ? "assigned" : "open";

  const set: Partial<typeof t.$inferInsert> = {
    providerId: patch.providerId ?? before.providerId,
    siteId: patch.siteId ?? before.siteId,
    scribeId,
    startsAt,
    endsAt,
    status,
    fillMode: patch.fillMode ?? before.fillMode,
    notes: patch.notes === undefined ? before.notes : patch.notes,
    incentiveCents: patch.incentiveCents === undefined ? before.incentiveCents : patch.incentiveCents,
    incentiveNote: patch.incentiveNote === undefined ? before.incentiveNote : patch.incentiveNote || null,
    precharted: patch.precharted ?? before.precharted,
    remote: patch.remote ?? before.remote,
    language: patch.language === undefined ? before.language : patch.language || null,
    genderPreference: patch.genderPreference === undefined ? before.genderPreference : patch.genderPreference,
    isException: before.patternId ? true : before.isException,
    patternStartsAt: before.patternId ? (before.patternStartsAt ?? before.startsAt) : before.patternStartsAt,
  };
  // Hard-block shift rules (docs/adr/0064) stop giving the Shift to someone who doesn't meet them,
  // and moving an assigned Shift somewhere (or to a day) its person doesn't meet them.
  if (scribeId && status === "assigned" && (scribeId !== before.scribeId || set.siteId !== before.siteId || startsAt !== before.startsAt || set.providerId !== before.providerId || set.remote !== before.remote || set.language !== before.language || set.genderPreference !== before.genderPreference)) {
    await assertNoHardBlock(d, orgId, scribeId, { id, siteId: set.siteId!, startsAt, remote: set.remote, providerId: set.providerId, language: set.language, genderPreference: set.genderPreference });
  }
  if (status === "open" && before.status !== "open") set.openedAt = now;
  if (status === "assigned" && before.status !== "assigned") set.filledAt = now;
  // A Posted Shift stops being posted once someone else holds it (or nobody does).
  if (scribeId !== before.scribeId || status !== "assigned") set.postedAt = null;

  // A draft moved into the published period is published with it (docs/adr/0013).
  if (before.draft && (startsAt !== before.startsAt || set.siteId !== before.siteId)) {
    const [through, site] = await Promise.all([
      publishedThroughOf(d, orgId),
      d.select({ tz: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.id, set.siteId!)).get(),
    ]);
    set.draft = startsAsDraft(localDate(startsAt, site?.tz ?? (await orgZone(d, orgId))), through);
  }
  // Restoring a Shift a Closure cancelled detaches it from the Closure.
  if (status !== "cancelled") Object.assign(set, { closureId: null, cancelReason: null, cancelNoticeAt: null, cancelledAt: null });
  // Cancelling records why and, for a Provider cancellation, when they told us (default now).
  if (status === "cancelled" && before.status !== "cancelled") {
    const reason = patch.cancelReason ?? "other";
    set.cancelledAt = now;
    set.cancelReason = reason;
    set.cancelNoticeAt = reason === "provider_cancelled" ? (patch.cancelNoticeAt ? toUtcIso(patch.cancelNoticeAt) : now) : null;
  } else if (status === "cancelled" && (patch.cancelReason !== undefined || patch.cancelNoticeAt !== undefined)) {
    // Correcting the reason or notice time of an already cancelled Shift.
    const reason = patch.cancelReason ?? before.cancelReason ?? "other";
    set.cancelReason = reason;
    const told = patch.cancelNoticeAt === undefined ? before.cancelNoticeAt : patch.cancelNoticeAt && toUtcIso(patch.cancelNoticeAt);
    set.cancelNoticeAt = reason === "provider_cancelled" ? (told ?? before.cancelledAt ?? now) : null;
  }

  const [row] = await d.update(t).set(set).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
  const events: DomainEvent[] = [];
  // Draft Shifts raise no domain events until published.
  if (status !== "cancelled" && !row!.draft) {
    if (before.status === "cancelled" && !scribeId) events.push({ type: "shift.opened", shiftId: id });
    else events.push(...scribeChangeEvents(id, before.status === "cancelled" ? null : before.scribeId, scribeId));
  }
  return { row: row!, events };
}
