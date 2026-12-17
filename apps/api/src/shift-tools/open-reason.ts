/**
 * Why it's open (OPE7, docs/adr/0026). When a Shift opens, its reason is worked out from what
 * Roster knows and stamped on it (shifts.open_reason, source "auto"); a manager can change it
 * (source "manager"). Shifts opened before this existed are worked out when listed.
 */
import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { deriveOpenReason, NEW_PROVIDER_DAYS, OPEN_REASON_LABEL, OPEN_REASONS, type OpenReason, type OpenReasonCounts } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

const { shifts } = schema;
const DAY = 86_400_000;

/** The reason for each Shift: stamped, else worked out now. */
export async function openReasons(env: Bindings, orgId: string, shiftIds: string[]): Promise<Map<string, OpenReason>> {
  const out = new Map<string, OpenReason>();
  for (let i = 0; i < shiftIds.length; i += 60) Object.entries(await chunk(env, orgId, shiftIds.slice(i, i + 60))).forEach(([k, v]) => out.set(k, v));
  return out;
}

async function chunk(env: Bindings, orgId: string, ids: string[]): Promise<Record<string, OpenReason>> {
  if (!ids.length) return {};
  const d = db(env.DB);
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      stamped: shifts.openReason,
      torNotice: schema.timeOffRequests.notice,
      providerCreated: schema.providers.createdAt,
      regularLda: schema.scribes.lastDayAvailable,
    })
    .from(shifts)
    .innerJoin(schema.providers, eq(schema.providers.id, shifts.providerId))
    .leftJoin(schema.timeOffRequests, eq(schema.timeOffRequests.id, shifts.timeOffRequestId))
    .leftJoin(schema.weeklyPatterns, eq(schema.weeklyPatterns.id, shifts.patternId))
    .leftJoin(schema.scribes, eq(schema.scribes.id, schema.weeklyPatterns.scribeId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, ids)));
  const need = rows.filter((r) => !r.stamped).map((r) => r.id);
  const [callOuts, drops] = need.length
    ? await Promise.all([
        d.select({ shiftId: schema.callOuts.shiftId }).from(schema.callOuts).where(and(eq(schema.callOuts.orgId, orgId), inArray(schema.callOuts.shiftId, need))),
        d
          .select({ shiftId: schema.dropRequests.shiftId, isCallOut: schema.dropRequests.isCallOut })
          .from(schema.dropRequests)
          .where(and(eq(schema.dropRequests.orgId, orgId), inArray(schema.dropRequests.shiftId, need), eq(schema.dropRequests.status, "approved"))),
      ])
    : [[], []];
  const co = new Set(callOuts.map((r) => r.shiftId));
  const dropOf = new Map(drops.map((r) => [r.shiftId, { callOut: r.isCallOut }]));
  const out: Record<string, OpenReason> = {};
  for (const r of rows) {
    out[r.id] =
      r.stamped ??
      deriveOpenReason({
        timeOff: r.torNotice ? { callOut: r.torNotice === "call_out" } : null,
        callOut: co.has(r.id),
        drop: dropOf.get(r.id) ?? null,
        regularLeftBefore: !!r.regularLda && r.regularLda < r.startsAt.slice(0, 10),
        newProvider: Date.parse(r.startsAt) - Date.parse(r.providerCreated) < NEW_PROVIDER_DAYS * DAY,
      });
  }
  return out;
}

/** On shift.opened: stamp the reason unless a manager already chose one. */
export async function stampOpenReason(env: Bindings, orgId: string, shiftId: string): Promise<void> {
  const d = db(env.DB);
  const row = await d.select({ source: shifts.openReasonSource }).from(shifts).where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId))).get();
  if (!row || row.source === "manager") return;
  // Work it out fresh: a reopened Shift may have opened for a new reason.
  await d.update(shifts).set({ openReason: null, openReasonSource: null }).where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)));
  const reason = (await openReasons(env, orgId, [shiftId])).get(shiftId);
  if (reason) await d.update(shifts).set({ openReason: reason, openReasonSource: "auto" }).where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)));
}

export async function setOpenReason(env: Bindings, orgId: string, shiftId: string, reason: OpenReason | null): Promise<void> {
  await db(env.DB)
    .update(shifts)
    .set({ openReason: reason, openReasonSource: reason ? "manager" : null })
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)));
}

/**
 * Report: Shifts that opened in [from, to] (Site-agnostic dates on opened_at), by reason, and how
 * many of each were filled. Limited to the manager's Providers.
 */
export async function reasonCounts(env: Bindings, orgId: string, from: string, to: string, providerIds: "all" | string[]): Promise<OpenReasonCounts> {
  if (providerIds !== "all" && !providerIds.length) return { from, to, total: 0, counts: [] };
  const rows = await db(env.DB)
    .select({ id: shifts.id, status: shifts.status, scribeId: shifts.scribeId })
    .from(shifts)
    .where(
      and(
        eq(shifts.orgId, orgId),
        isNotNull(shifts.openedAt),
        gte(shifts.openedAt, `${from}T00:00:00.000Z`),
        lte(shifts.openedAt, `${to}T23:59:59.999Z`),
        sql`${shifts.status} != 'cancelled'`,
        providerIds === "all" ? undefined : inArray(shifts.providerId, providerIds),
      ),
    )
    .limit(2000);
  const reasons = await openReasons(env, orgId, rows.map((r) => r.id));
  const counts = OPEN_REASONS.map((reason) => {
    const mine = rows.filter((r) => reasons.get(r.id) === reason);
    return { reason, label: OPEN_REASON_LABEL[reason], n: mine.length, filled: mine.filter((r) => r.status === "assigned" && r.scribeId).length };
  });
  return { from, to, total: rows.length, counts };
}
