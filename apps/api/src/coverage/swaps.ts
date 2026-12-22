/**
 * Shift Swaps (OPE3): two Scribes trade Shifts. The requester picks one of their Shifts and a
 * colleague's; the colleague agrees; a manager of both Shifts approves, and the Shifts exchange
 * Scribes. Posted Shifts stay for giveaways (GLOSSARY.md). Same eligibility as Smart Assign:
 * conflicts, time off, do-not-pair, In Training and On Probation block a swap.
 */
import { hardBlocked } from "../shift-rules/service";
import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { siteInClientScope, type ShiftWarning, type SwapOption, type SwapView } from "@scribe-ops/shared";
import { clientsOfScribes, loadWall } from "../clients/wall";
import { scribeMaySeeShift } from "./pickup-rules";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";

import { loadRanker, loadTargets } from "./facts";
import { published } from "../shifts/published";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, shiftSwaps: swaps } = schema;
const DAY = 86_400_000;
/** How far ahead a Scribe can look for a Shift to swap with. */
export const SWAP_DAYS = 45;
const OPEN_STATUSES = ["awaiting_partner", "awaiting_manager"] as const;

export type SwapError = "not_your_shift" | "not_swappable" | "already_pending" | "not_eligible" | "stale" | "not_found" | "rule_block";

/** Each side's eligibility: `from` takes the `to` Shift and `to` takes the `from` Shift. */
export async function swapCheck(env: Bindings, orgId: string, fromShiftId: string, toShiftId: string) {
  const targets = await loadTargets(env, orgId, [fromShiftId, toShiftId]);
  const a = targets.find((t) => t.id === fromShiftId);
  const b = targets.find((t) => t.id === toShiftId);
  if (!a?.holderScribeId || !b?.holderScribeId) return null;
  const ranker = await loadRanker(env, orgId, [a, b]);
  const without = new Set([fromShiftId, toShiftId]);
  const fromTakes = ranker.rank(b, undefined, without).find((c) => c.scribeId === a.holderScribeId);
  const toTakes = ranker.rank(a, undefined, without).find((c) => c.scribeId === b.holderScribeId);
  return {
    fromScribeId: a.holderScribeId,
    toScribeId: b.holderScribeId,
    from: { ok: !!fromTakes?.eligible, why: fromTakes?.why ?? "Not available", warnings: fromTakes?.warnings ?? [] },
    to: { ok: !!toTakes?.eligible, why: toTakes?.why ?? "Not available", warnings: toTakes?.warnings ?? [] },
  };
}

const swappable = (id: string) =>
  and(eq(shifts.id, id), published(), eq(shifts.status, "assigned"), isNull(shifts.postedAt), isNull(shifts.timeOffRequestId), sql`julianday(${shifts.startsAt}) > julianday('now')`);

export async function createSwap(
  env: Bindings,
  orgId: string,
  scribeId: string,
  input: { myShiftId: string; theirShiftId: string; note?: string },
): Promise<{ ok: true; id: string; toScribeId: string } | { ok: false; error: SwapError; message?: string }> {
  const d = db(env.DB);
  const [mine, theirs] = await Promise.all([
    d.select({ scribeId: shifts.scribeId }).from(shifts).where(and(eq(shifts.orgId, orgId), swappable(input.myShiftId))).get(),
    d.select({ scribeId: shifts.scribeId }).from(shifts).where(and(eq(shifts.orgId, orgId), swappable(input.theirShiftId))).get(),
  ]);
  if (mine?.scribeId !== scribeId) return { ok: false, error: "not_your_shift" };
  if (!theirs?.scribeId || theirs.scribeId === scribeId) return { ok: false, error: "not_swappable" };
  if (!(await scribeMaySeeShift(d, orgId, scribeId, input.theirShiftId))) return { ok: false, error: "not_swappable" };
  const pending = await d
    .select({ id: swaps.id })
    .from(swaps)
    .where(
      and(
        eq(swaps.orgId, orgId),
        inArray(swaps.status, [...OPEN_STATUSES]),
        or(inArray(swaps.fromShiftId, [input.myShiftId, input.theirShiftId]), inArray(swaps.toShiftId, [input.myShiftId, input.theirShiftId])),
      ),
    )
    .get();
  if (pending) return { ok: false, error: "already_pending" };
  const check = await swapCheck(env, orgId, input.myShiftId, input.theirShiftId);
  if (!check) return { ok: false, error: "not_swappable" };
  if (!check.from.ok) return { ok: false, error: "not_eligible", message: `You can't take their shift: ${check.from.why}` };
  if (!check.to.ok) return { ok: false, error: "not_eligible", message: `They can't take your shift: ${check.to.why}` };
  const id = newId("swp");
  await d.insert(swaps).values({
    id,
    orgId,
    fromScribeId: scribeId,
    fromShiftId: input.myShiftId,
    toScribeId: theirs.scribeId,
    toShiftId: input.theirShiftId,
    status: "awaiting_partner",
    note: input.note?.trim() || null,
  });
  return { ok: true, id, toScribeId: theirs.scribeId };
}

/**
 * Approve: both Shifts exchange Scribes, only if each still belongs to its Scribe. Checked first,
 * then both updates in one D1 batch (a transaction).
 */
export async function applySwap(env: Bindings, orgId: string, swapId: string, userId: string): Promise<{ ok: true; swap: typeof swaps.$inferSelect } | { ok: false; error: SwapError; message?: string }> {
  const d = db(env.DB);
  const s = await d.select().from(swaps).where(and(eq(swaps.id, swapId), eq(swaps.orgId, orgId))).get();
  if (!s) return { ok: false, error: "not_found" };
  if (s.status !== "awaiting_manager") return { ok: false, error: "stale" };
  const check = await swapCheck(env, orgId, s.fromShiftId, s.toShiftId);
  if (!check || check.fromScribeId !== s.fromScribeId || check.toScribeId !== s.toScribeId) {
    await d.update(swaps).set({ status: "expired", decidedAt: nowIso() }).where(eq(swaps.id, s.id));
    return { ok: false, error: "stale", message: "One of the shifts changed hands, so this swap was closed." };
  }
  // Hard-block shift rules (docs/adr/0064): each person must meet them for the Shift they take.
  if ((await hardBlocked(d, orgId, s.toScribeId, s.fromShiftId)) || (await hardBlocked(d, orgId, s.fromScribeId, s.toShiftId)))
    return { ok: false, error: "rule_block", message: "A shift rule stops one of them working the other's shift." };
  const now = nowIso();
  const [a, b] = await d.batch([
    d
      .update(shifts)
      .set({ scribeId: s.toScribeId, filledAt: now })
      .where(and(eq(shifts.id, s.fromShiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, s.fromScribeId), eq(shifts.status, "assigned")))
      .returning({ id: shifts.id }),
    d
      .update(shifts)
      .set({ scribeId: s.fromScribeId, filledAt: now })
      .where(and(eq(shifts.id, s.toShiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, s.toScribeId), eq(shifts.status, "assigned")))
      .returning({ id: shifts.id }),
    d.update(swaps).set({ status: "approved", decidedBy: userId, decidedAt: now }).where(eq(swaps.id, s.id)),
    // Any other open swap on either Shift no longer makes sense.
    d
      .update(swaps)
      .set({ status: "expired", decidedAt: now })
      .where(
        and(
          eq(swaps.orgId, orgId),
          ne(swaps.id, s.id),
          inArray(swaps.status, [...OPEN_STATUSES]),
          or(inArray(swaps.fromShiftId, [s.fromShiftId, s.toShiftId]), inArray(swaps.toShiftId, [s.fromShiftId, s.toShiftId])),
        ),
      ),
  ]);
  if (!a.length || !b.length) console.error("swap applied partially", s.id, a.length, b.length);
  return { ok: true, swap: s };
}

/** Swaps as views, with Shift details; `withWarnings` adds each side's Shift Warnings (manager view). */
export async function swapViews(env: Bindings, orgId: string, rows: (typeof swaps.$inferSelect)[], withWarnings = false): Promise<SwapView[]> {
  const zone = await orgZone(db(env.DB), orgId);
  if (!rows.length) return [];
  const d = db(env.DB);
  const shiftIds = [...new Set(rows.flatMap((r) => [r.fromShiftId, r.toShiftId]))];
  const scribeIds = [...new Set(rows.flatMap((r) => [r.fromScribeId, r.toScribeId]))];
  const [sh, people] = await Promise.all([
    d
      .select({ id: shifts.id, providerName: providers.name, siteName: sites.name, siteTimezone: sites.timezone, startsAt: shifts.startsAt, endsAt: shifts.endsAt })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(inArray(shifts.id, shiftIds)),
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(inArray(scribes.id, scribeIds)),
  ]);
  const shiftBy = new Map(sh.map((s) => [s.id, { ...s, siteTimezone: s.siteTimezone || zone }]));
  const nameBy = new Map(people.map((p) => [p.id, p.name]));
  const out: SwapView[] = [];
  for (const r of rows) {
    const fs = shiftBy.get(r.fromShiftId);
    const ts = shiftBy.get(r.toShiftId);
    if (!fs || !ts) continue;
    let warnings: { from: ShiftWarning[]; to: ShiftWarning[] } | undefined;
    if (withWarnings) {
      const check = await swapCheck(env, orgId, r.fromShiftId, r.toShiftId);
      warnings = { from: check?.from.warnings ?? [], to: check?.to.warnings ?? [] };
    }
    out.push({
      id: r.id,
      status: r.status,
      from: { scribeId: r.fromScribeId, name: nameBy.get(r.fromScribeId) ?? "A scribe", shift: fs },
      to: { scribeId: r.toScribeId, name: nameBy.get(r.toScribeId) ?? "A scribe", shift: ts },
      note: r.note,
      createdAt: r.createdAt,
      ...(warnings ? { warnings } : {}),
    });
  }
  return out;
}

/** My swaps: open ones, and ones decided in the last week. */
export async function mySwaps(env: Bindings, orgId: string, scribeId: string): Promise<SwapView[]> {
  const since = new Date(Date.now() - 7 * DAY).toISOString();
  const rows = await db(env.DB)
    .select()
    .from(swaps)
    .where(
      and(
        eq(swaps.orgId, orgId),
        or(eq(swaps.fromScribeId, scribeId), eq(swaps.toScribeId, scribeId)),
        or(inArray(swaps.status, [...OPEN_STATUSES]), gte(swaps.decidedAt, since)),
      ),
    )
    .orderBy(desc(swaps.createdAt))
    .limit(30);
  return swapViews(env, orgId, rows);
}

/** Colleagues' upcoming Shifts I could swap my Shift for (not mine, not Posted, not on the same Shift). */
export async function swapOptions(env: Bindings, orgId: string, scribeId: string, myShiftId: string): Promise<SwapOption[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const until = new Date(Date.now() + SWAP_DAYS * DAY).toISOString();
  const rows = await d
    .select({
      id: shifts.id,
      scribeId: shifts.scribeId,
      scribeName: scribes.name,
      providerName: providers.name,
      siteName: sites.name,
      siteTimezone: sites.timezone,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      siteId: shifts.siteId,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.status, "assigned"),
        published(),
        ne(shifts.scribeId, scribeId),
        ne(shifts.id, myShiftId),
        isNull(shifts.postedAt),
        isNull(shifts.timeOffRequestId),
        eq(scribes.active, true),
        sql`julianday(${shifts.startsAt}) > julianday('now')`,
        sql`julianday(${shifts.startsAt}) <= julianday(${until})`,
      ),
    )
    .orderBy(sql`julianday(${shifts.startsAt})`)
    .limit(150);
  // The client wall (docs/adr/0035): only colleagues' Shifts at Sites of my own Clients.
  const wall = await loadWall(d, orgId);
  const mineClients = wall.on ? ((await clientsOfScribes(d, orgId, wall, [scribeId])).get(scribeId) ?? []) : "all";
  return rows
    .filter((r) => siteInClientScope(wall.siteGroup.get(r.siteId), mineClients))
    .map(({ siteId: _s, ...r }) => ({ ...r, scribeId: r.scribeId!, siteTimezone: r.siteTimezone || zone }));
}
