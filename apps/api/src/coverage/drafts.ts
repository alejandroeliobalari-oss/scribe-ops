/**
 * Auto-draft a week (SCH9): fill a week's Open Shifts with the best Smart Assign matches, as
 * proposals a manager approves row by row or all at once (docs/adr/0006, 0013). Proposals never
 * double-book: each pick counts as one of that Scribe's Shifts for the picks after it.
 */
import { hardBlocked } from "../shift-rules/service";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { effectiveNeeds, type DraftRow, type WarningShift } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { addDays } from "../assistant/util";
import { loadRanker, type TargetShift } from "./facts";
import { notOver } from "./board";
import { published } from "../shifts/published";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, coverageDrafts: drafts } = schema;

export async function autoDraft(env: Bindings, orgId: string, weekStart: string, scope: SQL | undefined, userId: string): Promise<{ proposed: number; unmatched: number }> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const from = `${weekStart}T00:00:00Z`;
  const to = `${addDays(weekStart, 7)}T12:00:00Z`;
  const rows = await d
    .select({
      id: shifts.id,
      providerId: shifts.providerId,
      providerName: providers.name,
      divisionId: providers.divisionId,
      siteId: shifts.siteId,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      tz: sites.timezone,
      remote: shifts.remote,
      language: shifts.language,
      genderPreference: shifts.genderPreference,
      pLanguage: providers.language,
      pGender: providers.genderPreference,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "open"), published(), notOver, sql`julianday(${shifts.startsAt}) >= julianday(${from})`, sql`julianday(${shifts.startsAt}) < julianday(${to})`, scope))
    .orderBy(sql`julianday(${shifts.startsAt})`)
    .limit(150);
  const targets: TargetShift[] = rows.map(({ tz, language, genderPreference, pLanguage, pGender, ...r }) => ({
    ...r,
    timezone: tz || zone,
    holderScribeId: null,
    needs: effectiveNeeds({ language, genderPreference }, { language: pLanguage, genderPreference: pGender }),
  }));
  if (!targets.length) return { proposed: 0, unmatched: 0 };

  // A new draft replaces earlier proposals for the same Shifts.
  await d.update(drafts).set({ status: "stale", decidedAt: nowIso() }).where(and(eq(drafts.orgId, orgId), eq(drafts.status, "proposed"), inArray(drafts.shiftId, targets.map((t) => t.id))));

  const ranker = await loadRanker(env, orgId, targets);
  const picked = new Map<string, WarningShift[]>();
  const out: (typeof drafts.$inferInsert)[] = [];
  for (const t of targets) {
    const best = ranker.rank(t, picked).find((c) => c.eligible);
    if (!best) continue;
    picked.set(best.scribeId, [...(picked.get(best.scribeId) ?? []), { id: t.id, startsAt: t.startsAt, endsAt: t.endsAt, timezone: t.timezone }]);
    out.push({ id: newId("cdr"), orgId, shiftId: t.id, scribeId: best.scribeId, score: Math.round(best.score), reasons: best.reasons.slice(0, 4), createdBy: userId });
  }
  for (let i = 0; i < out.length; i += 8) await d.insert(drafts).values(out.slice(i, i + 8));
  return { proposed: out.length, unmatched: targets.length - out.length };
}

export async function listDrafts(env: Bindings, orgId: string, scope: SQL | undefined): Promise<DraftRow[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const rows = await db(env.DB)
    .select({
      id: drafts.id,
      shiftId: drafts.shiftId,
      scribeId: drafts.scribeId,
      scribeName: scribes.name,
      providerName: providers.name,
      siteName: sites.name,
      siteTimezone: sites.timezone,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      score: drafts.score,
      reasons: drafts.reasons,
      createdAt: drafts.createdAt,
    })
    .from(drafts)
    .innerJoin(shifts, eq(shifts.id, drafts.shiftId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(scribes, eq(scribes.id, drafts.scribeId))
    .where(and(eq(drafts.orgId, orgId), eq(drafts.status, "proposed"), eq(shifts.status, "open"), notOver, scope))
    .orderBy(asc(shifts.startsAt))
    .limit(300);
  return rows.map((r) => ({ ...r, siteTimezone: r.siteTimezone || zone }));
}

/**
 * Approves proposals: each Shift goes to its Scribe only while still open (a conditional update,
 * so a pickup in the meantime wins). Returns what was assigned, for events and notifications.
 */
export async function decideDrafts(env: Bindings, orgId: string, ids: string[], approve: boolean, scope: SQL | undefined) {
  const d = db(env.DB);
  const rows = await d
    .select({ id: drafts.id, shiftId: drafts.shiftId, scribeId: drafts.scribeId })
    .from(drafts)
    .innerJoin(shifts, eq(shifts.id, drafts.shiftId))
    .where(and(eq(drafts.orgId, orgId), inArray(drafts.id, ids), eq(drafts.status, "proposed"), scope));
  const now = nowIso();
  if (!approve) {
    if (rows.length) await d.update(drafts).set({ status: "rejected", decidedAt: now }).where(inArray(drafts.id, rows.map((r) => r.id)));
    return { assigned: [] as { shiftId: string; scribeId: string }[], stale: 0 };
  }
  const assigned: { shiftId: string; scribeId: string }[] = [];
  let stale = 0;
  for (const r of rows) {
    // A hard-block shift rule published since the proposal (docs/adr/0064): skip it, like a stale one.
    if (await hardBlocked(d, orgId, r.scribeId, r.shiftId)) {
      await d.update(drafts).set({ status: "stale", decidedAt: now }).where(eq(drafts.id, r.id));
      stale++;
      continue;
    }
    const res = await d
      .update(shifts)
      .set({ scribeId: r.scribeId, status: "assigned", filledAt: now })
      .where(and(eq(shifts.id, r.shiftId), eq(shifts.orgId, orgId), eq(shifts.status, "open")))
      .returning({ id: shifts.id });
    await d.update(drafts).set({ status: res[0] ? "approved" : "stale", decidedAt: now }).where(eq(drafts.id, r.id));
    if (res[0]) {
      assigned.push({ shiftId: r.shiftId, scribeId: r.scribeId });
      await d.update(schema.shiftRequests).set({ status: "denied" }).where(and(eq(schema.shiftRequests.shiftId, r.shiftId), eq(schema.shiftRequests.status, "pending")));
    } else stale++;
  }
  return { assigned, stale };
}
