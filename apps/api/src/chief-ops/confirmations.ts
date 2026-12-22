/**
 * Shift confirmations (SEC3, docs/adr/0047). Scribes confirm their shifts for the coming days in
 * the portal, or with one tap on the reminder. A confirmation counts only while the same Scribe is
 * on the Shift, so a reassignment asks again. Unconfirmed shifts a couple of days out show on
 * Coverage and in the tomorrow risk check.
 */
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { addDays, localDate, type ConfirmableShift, type PortalConfirmations, type UnconfirmedShift } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { getChiefOpsSettings } from "./settings";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, shiftConfirmations } = schema;
const HOUR = 3_600_000;

/** Assigned, published Shifts from now until the end of `throughDate` (org dates), optionally for one Scribe. */
async function upcoming(d: DB, orgId: string, now: Date, throughDate: string, scribeId?: string) {
  const zone = await orgZone(d, orgId);
  const to = new Date(Date.parse(`${addDays(throughDate, 1)}T00:00:00Z`) + 14 * HOUR).toISOString();
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      timezone: sites.timezone,
      providerId: shifts.providerId,
      providerName: providers.name,
      siteName: sites.name,
      divisionId: providers.divisionId,
      scribeId: shifts.scribeId,
      scribeName: scribes.name,
      scribePhone: scribes.phone,
      confirmedBy: shiftConfirmations.scribeId,
      confirmedAt: shiftConfirmations.confirmedAt,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .leftJoin(shiftConfirmations, eq(shiftConfirmations.shiftId, shifts.id))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.status, "assigned"),
        eq(shifts.draft, false),
        // Posted for pickup or covered by time off: the Scribe is giving it away, nothing to confirm.
        isNull(shifts.postedAt),
        isNull(shifts.timeOffRequestId),
        gte(shifts.startsAt, now.toISOString()),
        lte(shifts.startsAt, to),
        ...(scribeId ? [eq(shifts.scribeId, scribeId)] : []),
      ),
    )
    .orderBy(shifts.startsAt);
  return rows
    .filter((r) => localDate(r.startsAt, r.timezone || zone) <= throughDate)
    .map((r) => ({ ...r, timezone: r.timezone || zone, confirmed: !!r.confirmedBy && r.confirmedBy === r.scribeId }));
}

export async function portalConfirmations(d: DB, orgId: string, scribeId: string, now = new Date()): Promise<PortalConfirmations> {
  const zone = await orgZone(d, orgId);
  const s = await getChiefOpsSettings(d, orgId);
  if (!s.confirmationsOn) return { on: false, daysAhead: s.confirmDaysAhead, shifts: [] };
  const rows = await upcoming(d, orgId, now, addDays(localDate(now, zone), s.confirmDaysAhead), scribeId);
  return {
    on: true,
    daysAhead: s.confirmDaysAhead,
    shifts: rows.map(
      (r): ConfirmableShift => ({
        id: r.id,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        timezone: r.timezone,
        providerName: r.providerName,
        siteName: r.siteName,
        confirmedAt: r.confirmed ? r.confirmedAt : null,
      }),
    ),
  };
}

/** Confirms the Scribe's own Shifts in the window: these ids, or every unconfirmed one. Returns how many. */
export async function confirmShifts(d: DB, orgId: string, scribeId: string, shiftIds: string[] | undefined, via: "portal" | "notification", now = new Date()): Promise<number> {
  const mine = await portalConfirmations(d, orgId, scribeId, now);
  const todo = mine.shifts.filter((s) => !s.confirmedAt && (!shiftIds || shiftIds.includes(s.id)));
  const at = now.toISOString();
  for (const s of todo) {
    await d
      .insert(shiftConfirmations)
      .values({ shiftId: s.id, orgId, scribeId, via, confirmedAt: at })
      .onConflictDoUpdate({ target: shiftConfirmations.shiftId, set: { scribeId, via, confirmedAt: at } });
  }
  return todo.length;
}

/** Coverage: assigned Shifts within Settings "warn days" the Scribe hasn't confirmed. */
export async function unconfirmedSoon(d: DB, orgId: string, providerIds: "all" | string[], now = new Date()): Promise<UnconfirmedShift[]> {
  const zone = await orgZone(d, orgId);
  const s = await getChiefOpsSettings(d, orgId);
  if (!s.confirmationsOn || (providerIds !== "all" && !providerIds.length)) return [];
  const rows = await upcoming(d, orgId, now, addDays(localDate(now, zone), s.unconfirmedWarnDays));
  return rows
    .filter((r) => !r.confirmed && (providerIds === "all" || providerIds.includes(r.providerId)))
    .slice(0, 200)
    .map((r) => ({
      id: r.id,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      timezone: r.timezone,
      providerName: r.providerName,
      siteName: r.siteName,
      divisionId: r.divisionId,
      scribeId: r.scribeId,
      scribeName: r.scribeName,
      scribePhone: r.scribePhone,
    }));
}

/** For the reminder job: Scribes with unconfirmed Shifts in the window, and the earliest date among them. */
export async function scribesToRemind(d: DB, orgId: string, now = new Date()): Promise<{ scribeId: string; count: number; soonest: string }[]> {
  const zone = await orgZone(d, orgId);
  const s = await getChiefOpsSettings(d, orgId);
  if (!s.confirmationsOn) return [];
  const rows = await upcoming(d, orgId, now, addDays(localDate(now, zone), s.confirmDaysAhead));
  const by = new Map<string, { count: number; soonest: string }>();
  for (const r of rows) {
    if (r.confirmed || !r.scribeId) continue;
    const day = localDate(r.startsAt, r.timezone);
    const cur = by.get(r.scribeId);
    by.set(r.scribeId, { count: (cur?.count ?? 0) + 1, soonest: cur && cur.soonest < day ? cur.soonest : day });
  }
  return [...by].map(([scribeId, v]) => ({ scribeId, ...v }));
}

