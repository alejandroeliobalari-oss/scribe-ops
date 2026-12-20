/**
 * Call-out call list (CHF3, docs/adr/0047): for an open or called-out Shift, the Smart Assign order
 * with each Scribe's phone, so a chief can go down the list tapping call or text, and one tap per
 * person to note what happened. Outcomes land on the Shift's history (Activity Log, so Explain
 * this shift tells them) and in call_list_outcomes for the list itself.
 */
import { dateFormat } from "@scribe-ops/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { CallList, CallListEntry, CallOutcomeInput } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";

import { loadRanker, loadTarget } from "../coverage/facts";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, users, callListOutcomes } = schema;

/** "Thu, Dec 18, 8:00 AM to 4:00 PM, Dr. Okafor at Central Clinic": friendly enough to text. */
export function textLabel(s: { startsAt: string; endsAt: string; timezone: string | null; providerName: string; siteName: string }, orgZone: string): string {
  const tz = s.timezone || orgZone;
  const day = dateFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(s.startsAt));
  const t = (iso: string) => dateFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  return `${day}, ${t(s.startsAt)} to ${t(s.endsAt)}, ${s.providerName} at ${s.siteName}`;
}

export async function callList(env: Bindings, orgId: string, shiftId: string): Promise<CallList | null> {
  const d = db(env.DB);
  const s = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, status: shifts.status, scribeId: shifts.scribeId, timezone: sites.timezone, providerName: providers.name, siteName: sites.name })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
    .get();
  if (!s) return null;
  const target = await loadTarget(env, orgId, shiftId);
  if (!target) return null;
  const ranker = await loadRanker(env, orgId, [target]);
  // The Scribe calling out is still on a called-out Shift: never call them.
  const ranked = ranker.rank(target).filter((c) => c.scribeId !== s.scribeId).slice(0, 25);
  const ids = ranked.map((c) => c.scribeId);
  const phones = new Map(
    ids.length ? (await d.select({ id: scribes.id, phone: scribes.phone }).from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.id, ids)))).map((r) => [r.id, r.phone?.trim() || null]) : [],
  );
  const last = await latestOutcomes(d, orgId, shiftId);
  const entries: CallListEntry[] = ranked.map((c, i) => ({
    scribeId: c.scribeId,
    name: c.name,
    rank: i + 1,
    eligible: c.eligible,
    why: c.why,
    reasons: c.reasons.slice(0, 3),
    phone: phones.get(c.scribeId) ?? null,
    last: last.get(c.scribeId) ?? null,
  }));
  return { shiftId, label: textLabel(s, await orgZone(db(env.DB), orgId)), status: s.status, entries };
}

async function latestOutcomes(d: DB, orgId: string, shiftId: string) {
  const rows = await d
    .select({ scribeId: callListOutcomes.scribeId, outcome: callListOutcomes.outcome, at: callListOutcomes.createdAt, byName: users.name, note: callListOutcomes.note })
    .from(callListOutcomes)
    .leftJoin(users, eq(users.id, callListOutcomes.byUserId))
    .where(and(eq(callListOutcomes.orgId, orgId), eq(callListOutcomes.shiftId, shiftId)))
    .orderBy(desc(callListOutcomes.createdAt))
    .limit(200);
  const out = new Map<string, NonNullable<CallListEntry["last"]>>();
  for (const r of rows) if (!out.has(r.scribeId)) out.set(r.scribeId, { outcome: r.outcome, at: r.at, byName: r.byName ?? "A manager", note: r.note });
  return out;
}

/** Saves one outcome; returns the Scribe's name for the Activity Log line, or null if not in the org. */
export async function recordOutcome(d: DB, orgId: string, shiftId: string, input: CallOutcomeInput, userId: string): Promise<string | null> {
  const who = await d.select({ name: scribes.name }).from(scribes).where(and(eq(scribes.id, input.scribeId), eq(scribes.orgId, orgId))).get();
  if (!who) return null;
  await d.insert(callListOutcomes).values({ id: newId("cll"), orgId, shiftId, scribeId: input.scribeId, outcome: input.outcome, note: input.note?.trim() || null, byUserId: userId });
  return who.name;
}
