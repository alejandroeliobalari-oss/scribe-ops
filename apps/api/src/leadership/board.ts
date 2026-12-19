/**
 * Regular scribe board (SEN2, docs/adr/0048): every Provider the manager sees, with their regular
 * scribe (the one on most of their current Weekly Patterns), a named backup, and who knows them
 * (worked with them in the last 6 months or on their regular schedule). Changing the regular
 * scribe edits the Provider's current Weekly Patterns the same way the Regular schedules page
 * does, so future Shifts move over and the usual change notices go out.
 */
import { and, eq, gte, inArray, isNull, lt, or } from "drizzle-orm";
import { addDays, boardFlags, type BoardProvider, type RegularScribeBoard } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { syncPattern, type SyncOutcome } from "../shifts/generate";
import type { ProviderScope } from "../auth/scope";
import { visibleDivisions } from "./numbers";

const { providers, weeklyPatterns, shifts, scribes, scribeDivisions, providerBackups, divisions } = schema;
const KNOWS_DAYS = 183;

const current = (today: string) => or(isNull(weeklyPatterns.validUntil), gte(weeklyPatterns.validUntil, today));

export async function loadBoard(d: DB, u: { orgId: string; divisionIds: string[] | null; clientIds?: string[] | null }, scope: ProviderScope, today: string, nowIso = new Date().toISOString()): Promise<RegularScribeBoard> {
  const orgId = u.orgId;
  const provScope = scope === "all" ? undefined : scope.length ? inArray(providers.id, scope) : eq(providers.id, "");
  const [provs, divs, people, homes] = await Promise.all([
    d
      .select({ id: providers.id, name: providers.name, divisionId: providers.divisionId, endDate: providers.endDate, divisionName: divisions.name })
      .from(providers)
      .leftJoin(divisions, eq(divisions.id, providers.divisionId))
      .where(and(eq(providers.orgId, orgId), provScope)),
    visibleDivisions(d, u),
    d
      .select({ id: scribes.id, name: scribes.name, lda: scribes.lastDayAvailable, soloFrom: scribes.soloFrom, stage: scribes.onboardingStage })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))),
    d.select({ scribeId: scribeDivisions.scribeId, divisionId: scribeDivisions.divisionId }).from(scribeDivisions).innerJoin(scribes, eq(scribes.id, scribeDivisions.scribeId)).where(eq(scribes.orgId, orgId)),
  ]);
  const live = provs.filter((p) => !p.endDate || p.endDate >= today);
  const ids = live.map((p) => p.id);
  const person = new Map(people.filter((p) => !p.lda || p.lda >= today).map((p) => [p.id, p]));
  const [patterns, worked, backups] = ids.length
    ? await Promise.all([
        d.select({ providerId: weeklyPatterns.providerId, scribeId: weeklyPatterns.scribeId }).from(weeklyPatterns).where(and(eq(weeklyPatterns.orgId, orgId), inArray(weeklyPatterns.providerId, ids), current(today))),
        d
          .selectDistinct({ providerId: shifts.providerId, scribeId: shifts.scribeId })
          .from(shifts)
          .where(and(eq(shifts.orgId, orgId), inArray(shifts.providerId, ids), eq(shifts.status, "assigned"), gte(shifts.startsAt, `${addDays(today, -KNOWS_DAYS)}T00:00:00.000Z`), lt(shifts.startsAt, nowIso))),
        d.select({ providerId: providerBackups.providerId, scribeId: providerBackups.scribeId }).from(providerBackups).where(and(eq(providerBackups.orgId, orgId), inArray(providerBackups.providerId, ids))),
      ])
    : [[], [], []];
  const ref = (id: string | null | undefined) => {
    const p = id ? person.get(id) : undefined;
    return p ? { id: p.id, name: p.name } : null;
  };
  const backupOf = new Map(backups.map((b) => [b.providerId, b.scribeId]));
  const out: BoardProvider[] = live.map((p) => {
    const mine = patterns.filter((x) => x.providerId === p.id);
    const tally = new Map<string, number>();
    for (const x of mine) if (x.scribeId && person.has(x.scribeId)) tally.set(x.scribeId, (tally.get(x.scribeId) ?? 0) + 1);
    const regularId = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    const knows = new Set<string>([...tally.keys(), ...worked.filter((w) => w.providerId === p.id && w.scribeId && person.has(w.scribeId)).map((w) => w.scribeId!)]);
    const trained = [...knows].map((id) => ref(id)!).sort((a, b) => a.name.localeCompare(b.name));
    const regular = ref(regularId);
    const backup = ref(backupOf.get(p.id));
    return { id: p.id, name: p.name, divisionId: p.divisionId, divisionName: p.divisionName ?? "No division", regular, backup, trained, patterns: mine.length, flags: boardFlags({ regular, backup, trained, patterns: mine.length }) };
  });
  out.sort((a, b) => a.divisionName.localeCompare(b.divisionName) || b.flags.length - a.flags.length || a.name.localeCompare(b.name));
  const divsOf = new Map<string, string[]>();
  for (const h of homes) (divsOf.get(h.scribeId) ?? divsOf.set(h.scribeId, []).get(h.scribeId)!).push(h.divisionId);
  return {
    providers: out,
    scribes: [...person.values()]
      .map((s) => ({ id: s.id, name: s.name, divisionIds: divsOf.get(s.id) ?? [], inTraining: (!!s.soloFrom && s.soloFrom > today) || s.stage === "training" || s.stage === "shadowing" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    divisions: divs,
  };
}

/**
 * Puts a Scribe (or nobody) on every current Weekly Pattern of a Provider, then regenerates their
 * future Shifts. Returns the generator outcomes for live and domain events.
 */
export async function setRegular(d: DB, orgId: string, providerId: string, scribeId: string | null, today: string): Promise<{ ok: true; changed: number; outcomes: SyncOutcome[] } | { ok: false; error: "no_patterns" | "not_found" }> {
  if (scribeId) {
    const s = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId), eq(scribes.active, true))).get();
    if (!s) return { ok: false, error: "not_found" };
  }
  const rows = await d.select().from(weeklyPatterns).where(and(eq(weeklyPatterns.orgId, orgId), eq(weeklyPatterns.providerId, providerId), current(today)));
  if (!rows.length) return { ok: false, error: "no_patterns" };
  const outcomes: SyncOutcome[] = [];
  let changed = 0;
  for (const before of rows) {
    if (before.scribeId === scribeId) continue;
    const [row] = await d.update(weeklyPatterns).set({ scribeId }).where(and(eq(weeklyPatterns.id, before.id), eq(weeklyPatterns.orgId, orgId))).returning();
    outcomes.push(await syncPattern(d, row!, { previous: before }));
    changed++;
  }
  // The new regular can't also be the backup.
  if (scribeId) await d.delete(providerBackups).where(and(eq(providerBackups.providerId, providerId), eq(providerBackups.scribeId, scribeId)));
  return { ok: true, changed, outcomes };
}

export async function setBackupScribe(d: DB, orgId: string, providerId: string, scribeId: string | null, by: string): Promise<boolean> {
  if (!scribeId) {
    await d.delete(providerBackups).where(and(eq(providerBackups.providerId, providerId), eq(providerBackups.orgId, orgId)));
    return true;
  }
  const s = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId), eq(scribes.active, true))).get();
  if (!s) return false;
  const now = new Date().toISOString();
  await d
    .insert(providerBackups)
    .values({ providerId, orgId, scribeId, setBy: by, updatedAt: now })
    .onConflictDoUpdate({ target: providerBackups.providerId, set: { scribeId, setBy: by, updatedAt: now } });
  return true;
}
