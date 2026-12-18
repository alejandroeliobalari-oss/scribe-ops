/**
 * Closures: holidays, Site closures and Provider out of office (SCH4, SCH5).
 * Owned by workstream 3: Calendar and scheduling.
 *
 * The generator makes no Shifts on days a Closure covers (generate.ts). Adding a Closure
 * can also cancel the Shifts already on those days; each cancelled Shift remembers the
 * Closure (shifts.closure_id), so deleting the Closure restores them. Scribes whose Shifts
 * are cancelled hear about it once, in one notification each.
 */
import { and, asc, eq, gt, gte, lt, lte, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { addDays, closureCovers, describeClosure, localDate, type ClosureInput, type ClosureView, type DomainEvent } from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { updateIds } from "./publishing";
import type { ProviderScope } from "../auth/scope";

const c = schema.closures;
const t = schema.shifts;

export async function listClosures(d: DB, orgId: string, range?: { from: string; to: string }): Promise<ClosureView[]> {
  const site = alias(schema.sites, "site");
  const provider = alias(schema.providers, "provider");
  return d
    .select({
      id: c.id,
      kind: c.kind,
      name: c.name,
      startDate: c.startDate,
      endDate: c.endDate,
      siteId: c.siteId,
      siteName: site.name,
      providerId: c.providerId,
      providerName: provider.name,
      noticeAt: c.noticeAt,
    })
    .from(c)
    .leftJoin(site, eq(site.id, c.siteId))
    .leftJoin(provider, eq(provider.id, c.providerId))
    .where(and(eq(c.orgId, orgId), range ? lte(c.startDate, range.to) : undefined, range ? gte(c.endDate, range.from) : undefined))
    .orderBy(asc(c.startDate), asc(c.name));
}

export async function getClosure(d: DB, orgId: string, id: string): Promise<ClosureView | undefined> {
  return (await listClosures(d, orgId)).find((x) => x.id === id);
}

/** Future, not cancelled Shifts a Closure covers (limited to the user's Providers). */
export async function coveredShifts(d: DB, orgId: string, cl: { startDate: string; endDate: string; siteId: string | null; providerId: string | null }, scope: ProviderScope) {
  const now = nowIso();
  const rows = await d
    .select({ id: t.id, siteId: t.siteId, providerId: t.providerId, scribeId: t.scribeId, startsAt: t.startsAt, draft: t.draft, patternId: t.patternId, patternStartsAt: t.patternStartsAt, tz: schema.sites.timezone })
    .from(t)
    .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
    .where(
      and(
        eq(t.orgId, orgId),
        ne(t.status, "cancelled"),
        gt(t.startsAt, now),
        gte(t.startsAt, `${addDays(cl.startDate, -1)}T00:00:00.000Z`),
        lt(t.startsAt, `${addDays(cl.endDate, 2)}T00:00:00.000Z`),
        cl.siteId ? eq(t.siteId, cl.siteId) : undefined,
        cl.providerId ? eq(t.providerId, cl.providerId) : undefined,
      ),
    );
  return rows.filter(
    (r) =>
      (scope === "all" || scope.includes(r.providerId)) &&
      closureCovers(cl, { date: localDate(r.startsAt, r.tz), siteId: r.siteId, providerId: r.providerId }),
  );
}

/** Adds a Closure and, unless asked to keep them, cancels the Shifts already on its days. */
export async function createClosure(
  env: Bindings,
  orgId: string,
  input: ClosureInput & { affected: "cancel" | "keep"; siteId: string | null; providerId: string | null },
  scope: ProviderScope,
  actorUserId?: string,
  /** Site Emergency (COM1) tells people itself, with read tracking: skip the usual notices. */
  opts: { quiet?: boolean } = {},
): Promise<{ closure: ClosureView; cancelled: number; kept: number; affected: { id: string; scribeId: string | null; providerId: string }[] }> {
  const d = db(env.DB);
  const id = newId("cls");
  await d.insert(c).values({
    id,
    orgId,
    kind: input.kind,
    name: input.name,
    startDate: input.startDate,
    endDate: input.endDate,
    siteId: input.kind === "provider_out" ? null : input.siteId,
    providerId: input.kind === "provider_out" ? input.providerId : null,
    noticeAt: input.kind === "provider_out" && input.noticeAt ? new Date(input.noticeAt).toISOString() : null,
  });
  const closure = (await getClosure(d, orgId, id))!;
  const affected = await coveredShifts(d, orgId, closure, scope);
  const touched = affected.map((r) => ({ id: r.id, scribeId: r.scribeId, providerId: r.providerId }));
  if (input.affected === "keep" || !affected.length) return { closure, cancelled: 0, kept: affected.length, affected: touched };

  // Cancelling a generated Shift makes it an exception, so the generator leaves it cancelled.
  const generated = affected.filter((r) => r.patternId);
  const oneOff = affected.filter((r) => !r.patternId);
  // Each cancelled Shift records why; a Provider who cancelled their clinic counts as a Provider cancellation.
  const why = {
    cancelledAt: nowIso(),
    cancelReason: closure.kind === "provider_out" ? (closure.noticeAt ? "provider_cancelled" : "provider_out") : closure.kind === "site_closure" ? "site_closed" : "holiday",
    cancelNoticeAt: closure.kind === "provider_out" ? closure.noticeAt : null,
  } as const;
  await updateIds(d, orgId, generated.map((r) => r.id), { status: "cancelled", closureId: id, isException: true, postedAt: null, ...why });
  await updateIds(d, orgId, oneOff.map((r) => r.id), { status: "cancelled", closureId: id, postedAt: null, ...why });
  for (const r of generated.filter((r) => !r.patternStartsAt)) {
    await d.update(t).set({ patternStartsAt: r.startsAt }).where(and(eq(t.orgId, orgId), eq(t.id, r.id)));
  }

  if (opts.quiet) return { closure, cancelled: affected.length, kept: 0, affected: touched };
  // One notification per Scribe who lost published Shifts.
  const byScribe = new Map<string, number>();
  for (const r of affected) if (r.scribeId && !r.draft) byScribe.set(r.scribeId, (byScribe.get(r.scribeId) ?? 0) + 1);
  const label = describeClosure(closure);
  for (const [scribeId, n] of byScribe) {
    await notify(env, {
      orgId,
      to: { scribeIds: [scribeId] },
      kind: "shift_cancelled",
      title: n === 1 ? "A shift was cancelled" : `${n} shifts were cancelled`,
      body: `${label} (${closure.startDate === closure.endDate ? closure.startDate : `${closure.startDate} to ${closure.endDate}`})`,
      link: "/",
      dedupeKey: `closure:${id}:${scribeId}`,
      exceptUserId: actorUserId,
    });
  }
  return { closure, cancelled: affected.length, kept: 0, affected: touched };
}

/**
 * Deletes a Closure and restores the future Shifts it cancelled (with the Scribe they had).
 * Returns domain events for restored published Open Shifts; restored Scribes hear about it.
 */
export async function deleteClosure(env: Bindings, orgId: string, id: string, actorUserId?: string): Promise<{ restored: number; events: DomainEvent[] }> {
  const d = db(env.DB);
  const rows = await d
    .select({ id: t.id, scribeId: t.scribeId, draft: t.draft })
    .from(t)
    .where(and(eq(t.orgId, orgId), eq(t.closureId, id), gt(t.startsAt, nowIso())));
  const assigned = rows.filter((r) => r.scribeId).map((r) => r.id);
  const open = rows.filter((r) => !r.scribeId).map((r) => r.id);
  const unCancel = { closureId: null, cancelReason: null, cancelNoticeAt: null, cancelledAt: null };
  await updateIds(d, orgId, assigned, { status: "assigned", ...unCancel });
  await updateIds(d, orgId, open, { status: "open", openedAt: nowIso(), ...unCancel });
  // Past ones stay cancelled but forget the Closure.
  await d.update(t).set({ closureId: null }).where(and(eq(t.orgId, orgId), eq(t.closureId, id)));
  await d.delete(c).where(and(eq(c.orgId, orgId), eq(c.id, id)));

  const events: DomainEvent[] = rows.filter((r) => !r.scribeId && !r.draft).map((r) => ({ type: "shift.opened", shiftId: r.id }));
  const byScribe = new Map<string, number>();
  for (const r of rows) if (r.scribeId && !r.draft) byScribe.set(r.scribeId, (byScribe.get(r.scribeId) ?? 0) + 1);
  for (const [scribeId, n] of byScribe) {
    await notify(env, {
      orgId,
      to: { scribeIds: [scribeId] },
      kind: "shift_added",
      title: n === 1 ? "A cancelled shift is back on your schedule" : `${n} cancelled shifts are back on your schedule`,
      link: "/",
      dedupeKey: `closure-restored:${id}:${scribeId}`,
      exceptUserId: actorUserId,
    });
  }
  return { restored: rows.length, events };
}
