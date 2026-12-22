/**
 * People, training and quality, round two (workstream 5, docs/adr/0029). Rules live in
 * @scribe-ops/shared (talent.ts); this file loads facts from D1 and writes. Every manager reads;
 * who may write is decided in routes/talent.ts. Never patient information (docs/adr/0004).
 */
import { inActiveCompany } from "../company/active";
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import {
  allowed, DEFAULT_PEOPLE_SETTINGS,
  addDaysIso,
  addMonthsIso,
  canEditScribe,
  cleanupDue,
  cleanupOn,
  coachingDue,
  hiringNeed,
  monthlyReview,
  weeklyReview,
  type MonthlyReview,
  type WeeklyReview,
  localDate,
  mondayOfIso,
  parsePreferences,
  qualitySummary,
  ratingWeek,
  retentionCohorts,
  seesAllDivisions,
  suggestSoloFrom,
  type BulkResult,
  type BulkScribeEdit,
  type ChartAuditView,
  type CleanupPreview,
  type CoachingGoalView,
  type CohortHire,
  type HiringDivision,
  type MatrixCellFacts,
  type PeopleSettings,
  type ProviderRatingView,
  type PublicRateable,
  type QualityRow,
  type SignoffView,
  type SkillsMatrix,
  type TraineeSignoffSummary,
  type TrainerView,
} from "@scribe-ops/shared";
import { signoffFor, signoffsFor } from "../training-steps/service";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { dateIn } from "../assistant/util";
import { sha256Hex } from "../auth/session";
import { recordActivity, SYSTEM } from "../activity/record";
import { orgZone } from "../org-zone";

const { scribes, shifts, providers, sites, trainingShifts: ts, scribeDivisions } = schema;
const DAY_MS = 86_400_000;

// ---- Settings -----------------------------------------------------------------

export async function getPeopleSettings(d: DB, orgId: string): Promise<PeopleSettings> {
  const r = await d.select().from(schema.peopleSettings).where(eq(schema.peopleSettings.orgId, orgId)).get();
  if (!r) return { ...DEFAULT_PEOPLE_SETTINGS, signoffItems: [...DEFAULT_PEOPLE_SETTINGS.signoffItems] };
  return {
    cleanupMonths: r.cleanupMonths,
    qualityScale: r.qualityScale,
    qualityTarget: r.qualityTarget,
    trainingWeeks: r.trainingWeeks,
    recruitingWeeks: r.recruitingWeeks,
    hoursPerScribe: r.hoursPerScribe,
    signoffsForSolo: r.signoffsForSolo,
    signoffItems: r.signoffItems?.length ? r.signoffItems : [...DEFAULT_PEOPLE_SETTINGS.signoffItems],
  };
}

export async function savePeopleSettings(d: DB, orgId: string, patch: Partial<PeopleSettings>): Promise<PeopleSettings> {
  const next = { ...(await getPeopleSettings(d, orgId)), ...patch };
  // Switching scale moves the target into the new range.
  if (patch.qualityScale && !patch.qualityTarget) next.qualityTarget = patch.qualityScale === "points" ? Math.min(5, Math.max(1, Math.round(next.qualityTarget > 5 ? 4 : next.qualityTarget))) : next.qualityTarget <= 5 ? 90 : next.qualityTarget;
  await d.insert(schema.peopleSettings).values({ orgId, ...next }).onConflictDoUpdate({ target: schema.peopleSettings.orgId, set: next });
  return next;
}

// ---- PEO2 Hiring need ------------------------------------------------------------

export async function hiringPlan(d: DB, orgId: string, today: string, weeks: number): Promise<HiringDivision[]> {
  const zone = await orgZone(d, orgId);
  const settings = await getPeopleSettings(d, orgId);
  const horizonEnd = addDaysIso(mondayOfIso(today), weeks * 7);
  const wp = schema.weeklyPatterns;
  const [divs, pats, people, divRows, open] = await Promise.all([
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, orgId)).orderBy(asc(schema.divisions.name)),
    d
      .select({ p: wp, divisionId: providers.divisionId })
      .from(wp)
      .innerJoin(providers, eq(providers.id, wp.providerId))
      .where(and(eq(wp.orgId, orgId), lte(wp.validFrom, horizonEnd))),
    d
      .select({ id: scribes.id, lda: scribes.lastDayAvailable, soloFrom: scribes.soloFrom, stage: scribes.onboardingStage })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))),
    d.select({ scribeId: scribeDivisions.scribeId, divisionId: scribeDivisions.divisionId }).from(scribeDivisions).innerJoin(scribes, eq(scribes.id, scribeDivisions.scribeId)).where(eq(scribes.orgId, orgId)),
    d
      .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt, divisionId: providers.divisionId, tz: sites.timezone })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "open"), eq(shifts.draft, false), gte(shifts.startsAt, `${today}T00:00:00Z`), lt(shifts.startsAt, `${horizonEnd}T00:00:00Z`))),
  ]);
  const divsOf = new Map<string, string[]>();
  for (const r of divRows) divsOf.set(r.scribeId, [...(divsOf.get(r.scribeId) ?? []), r.divisionId]);
  const openHours = new Map<string, { divisionId: string | null; weekStart: string; hours: number }>();
  for (const s of open) {
    const w = mondayOfIso(localDate(s.startsAt, s.tz || zone));
    const k = `${s.divisionId ?? ""}|${w}`;
    const cur = openHours.get(k) ?? { divisionId: s.divisionId, weekStart: w, hours: 0 };
    cur.hours += (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;
    openHours.set(k, cur);
  }
  return hiringNeed({
    today,
    weeks,
    divisions: divs,
    patterns: pats.map(({ p, divisionId }) => ({ ...p, divisionId })),
    scribes: people.map((s) => ({
      id: s.id,
      divisionIds: divsOf.get(s.id) ?? [],
      lastDayAvailable: s.lda,
      soloFrom: s.soloFrom,
      onboarding: !!s.stage && s.stage !== "solo" && !s.soloFrom,
    })),
    openHours: [...openHours.values()],
    settings,
  });
}

// ---- PEO9 Retention by hiring month ---------------------------------------------------

export async function cohorts(d: DB, orgId: string, today: string) {
  const people = await d
    .select({ id: scribes.id, start: scribes.startDate, lda: scribes.lastDayAvailable, active: scribes.active })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), isNotNull(scribes.startDate)));
  const ids = people.map((p) => p.id);
  // Trainer and Site: whoever (and wherever) most of their Training Shifts were with.
  const trained = ids.length
    ? await d
        .select({ trainee: ts.traineeScribeId, trainer: scribes.name, site: sites.name, n: sql<number>`count(*)` })
        .from(ts)
        .innerJoin(shifts, eq(shifts.id, ts.shiftId))
        .innerJoin(sites, eq(sites.id, shifts.siteId))
        .innerJoin(scribes, eq(scribes.id, ts.trainerScribeId))
        .where(eq(ts.orgId, orgId))
        .groupBy(ts.traineeScribeId, scribes.name, sites.name)
    : [];
  const top = (key: "trainer" | "site") => {
    const best = new Map<string, { v: string; n: number }>();
    const sums = new Map<string, number>();
    for (const r of trained) {
      const k = `${r.trainee}|${r[key]}`;
      sums.set(k, (sums.get(k) ?? 0) + Number(r.n));
    }
    for (const [k, n] of sums) {
      const [trainee, v] = k.split("|") as [string, string];
      const cur = best.get(trainee);
      if (!cur || n > cur.n) best.set(trainee, { v, n });
    }
    return best;
  };
  const trainerOf = top("trainer");
  const siteOf = top("site");
  const hires: CohortHire[] = people.map((p) => {
    const leftOn = p.lda && p.lda <= today ? p.lda : null;
    return { scribeId: p.id, startDate: p.start!, leftOn, inactive: !p.active && !leftOn, trainerName: trainerOf.get(p.id)?.v ?? null, siteName: siteOf.get(p.id)?.v ?? null };
  });
  return retentionCohorts(hires, today);
}

// ---- PEO3 Chart quality ------------------------------------------------------------

const ca = schema.chartAudits;
const psr = schema.providerScribeRatings;

export async function auditsFor(d: DB, orgId: string, scribeId: string): Promise<ChartAuditView[]> {
  const rows = await d
    .select({ a: ca, providerName: providers.name })
    .from(ca)
    .leftJoin(providers, eq(providers.id, ca.providerId))
    .where(and(eq(ca.orgId, orgId), eq(ca.scribeId, scribeId)))
    .orderBy(desc(ca.auditedOn), desc(ca.createdAt))
    .limit(100);
  return rows.map(({ a, providerName }) => ({
    id: a.id,
    scribeId: a.scribeId,
    auditedOn: a.auditedOn,
    score: a.score,
    charts: a.charts,
    counts: a.counts,
    deficiencies: a.deficiencies,
    providerId: a.providerId,
    providerName: providerName ?? null,
    note: a.note,
    auditorName: a.auditorName,
  }));
}

export async function ratingsFor(d: DB, orgId: string, scribeId: string): Promise<ProviderRatingView[]> {
  const rows = await d
    .select({ r: psr, providerName: providers.name })
    .from(psr)
    .innerJoin(providers, eq(providers.id, psr.providerId))
    .where(and(eq(psr.orgId, orgId), eq(psr.scribeId, scribeId)))
    .orderBy(desc(psr.week))
    .limit(50);
  return rows.map(({ r, providerName }) => ({ id: r.id, providerName, week: r.week, rating: r.rating, comment: r.comment }));
}

/** Every active Scribe's quality line: audits and provider ratings. Those below target first. */
export async function qualityRows(d: DB, orgId: string, today: string): Promise<QualityRow[]> {
  const settings = await getPeopleSettings(d, orgId);
  const since = addDaysIso(today, -365);
  const [people, audits, ratings] = await Promise.all([
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))).orderBy(asc(scribes.name)),
    d.select({ scribeId: ca.scribeId, auditedOn: ca.auditedOn, score: ca.score }).from(ca).where(and(eq(ca.orgId, orgId), gte(ca.auditedOn, since))),
    d.select({ scribeId: psr.scribeId, rating: psr.rating }).from(psr).where(and(eq(psr.orgId, orgId), gte(psr.week, addDaysIso(today, -90)))),
  ]);
  return people
    .map((p) => {
      const mine = ratings.filter((r) => r.scribeId === p.id);
      return {
        scribeId: p.id,
        name: p.name,
        ...qualitySummary(audits.filter((a) => a.scribeId === p.id), settings.qualityTarget, today),
        providerRating: mine.length ? Math.round((mine.reduce((n, r) => n + r.rating, 0) / mine.length) * 10) / 10 : null,
        providerRatings: mine.length,
      };
    })
    .sort((a, b) => Number(b.belowTarget) - Number(a.belowTarget) || Number(b.count > 0) - Number(a.count > 0) || a.name.localeCompare(b.name));
}

// ---- PEO4 Provider rates their scribe (public link page) -------------------------------

const refOf = (token: string, scribeId: string) => sha256Hex(`rate|${token}|${scribeId}`).then((h) => h.slice(0, 24));

async function providerByToken(d: DB, token: string) {
  if (!token || token.length < 20) return null;
  return d.select().from(providers).where(and(eq(providers.shareTokenHash, await sha256Hex(token)), inActiveCompany(providers.orgId))).get();
}

/** Scribes who worked a finished Shift with the Provider in the last 7 days, first names only. */
async function rateableScribes(d: DB, providerId: string, orgId: string, now: number) {
  const rows = await d
    .select({ id: scribes.id, name: scribes.name, n: sql<number>`count(*)` })
    .from(shifts)
    .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.providerId, providerId),
        eq(shifts.status, "assigned"),
        gte(shifts.endsAt, new Date(now - 7 * DAY_MS).toISOString()),
        lte(shifts.endsAt, new Date(now).toISOString()),
      ),
    )
    .groupBy(scribes.id, scribes.name)
    .limit(10);
  return rows;
}

export async function publicRateables(env: Bindings, token: string, now = Date.now()): Promise<PublicRateable[] | null> {
  const d = db(env.DB);
  const p = await providerByToken(d, token);
  if (!p) return null;
  const week = ratingWeek(dateIn(new Date(now), await orgZone(d, p.orgId)));
  const people = await rateableScribes(d, p.id, p.orgId, now);
  const given = people.length
    ? await d.select({ scribeId: psr.scribeId, rating: psr.rating }).from(psr).where(and(eq(psr.providerId, p.id), eq(psr.week, week), inArray(psr.scribeId, people.map((x) => x.id))))
    : [];
  return Promise.all(
    people.map(async (s) => ({ ref: await refOf(token, s.id), firstName: s.name.split(/\s+/)[0]!, shifts: Number(s.n), rating: given.find((g) => g.scribeId === s.id)?.rating ?? null })),
  );
}

/** Saves (or changes) this week's rating. "not_found" when the link or the scribe isn't rateable. */
export async function ratePublic(env: Bindings, token: string, ref: string, rating: number, comment: string | undefined, now = Date.now()): Promise<"ok" | "not_found"> {
  const d = db(env.DB);
  const p = await providerByToken(d, token);
  if (!p) return "not_found";
  const people = await rateableScribes(d, p.id, p.orgId, now);
  let scribeId: string | null = null;
  for (const s of people) if ((await refOf(token, s.id)) === ref) scribeId = s.id;
  if (!scribeId) return "not_found";
  const week = ratingWeek(dateIn(new Date(now), await orgZone(d, p.orgId)));
  await d
    .insert(psr)
    .values({ id: newId("psr"), orgId: p.orgId, providerId: p.id, scribeId, week, rating, comment: comment || null })
    .onConflictDoUpdate({ target: [psr.providerId, psr.scribeId, psr.week], set: { rating, comment: comment || null, createdAt: nowIso() } });
  return "ok";
}

// ---- PEO5 Trainer sign-off ---------------------------------------------------------

const so = schema.trainingSignoffs;

/** Training Shifts with their sign-off. `trainerId` for the portal; `traineeId` for a profile. */
export async function signoffViews(d: DB, orgId: string, o: { trainerId?: string; traineeId?: string; from: string; to: string; endedOnly?: boolean }): Promise<SignoffView[]> {
  const zone = await orgZone(d, orgId);
  const trainer = schema.scribes;
  const rows = await d
    .select({
      shiftId: ts.shiftId,
      traineeScribeId: ts.traineeScribeId,
      trainerScribeId: ts.trainerScribeId,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      timezone: sites.timezone,
      providerName: providers.name,
      siteName: sites.name,
      s: so,
    })
    .from(ts)
    .innerJoin(shifts, eq(shifts.id, ts.shiftId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(so, eq(so.shiftId, ts.shiftId))
    .where(
      and(
        eq(ts.orgId, orgId),
        o.trainerId ? eq(ts.trainerScribeId, o.trainerId) : undefined,
        o.traineeId ? eq(ts.traineeScribeId, o.traineeId) : undefined,
        gte(shifts.startsAt, o.from),
        lte(shifts.startsAt, o.to),
        o.endedOnly ? lte(shifts.endsAt, nowIso()) : undefined,
      ),
    )
    .orderBy(desc(shifts.startsAt))
    .limit(100);
  const ids = [...new Set(rows.flatMap((r) => [r.traineeScribeId, r.trainerScribeId]))];
  const names = new Map(ids.length ? (await d.select({ id: trainer.id, name: trainer.name }).from(trainer).where(inArray(trainer.id, ids))).map((x) => [x.id, x.name]) : []);
  // Each trainee's checklist comes from the sign-off step of their training path (docs/adr/0057).
  const signoffs = await signoffsFor(d, orgId, [...new Set(rows.map((r) => r.traineeScribeId))]);
  return rows.map((r) => ({
    shiftId: r.shiftId,
    traineeScribeId: r.traineeScribeId,
    traineeName: names.get(r.traineeScribeId) ?? "",
    trainerScribeId: r.trainerScribeId,
    trainerName: names.get(r.trainerScribeId) ?? "",
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    timezone: r.timezone || zone,
    providerName: r.providerName,
    siteName: r.siteName,
    items: r.s ? r.s.items : (signoffs.get(r.traineeScribeId)?.items ?? []).map((label) => ({ label, checked: false })),
    note: r.s?.note ?? null,
    signedAt: r.s?.signedAt ?? null,
    signedByName: r.s?.signedByName ?? null,
  }));
}

export async function trainingShiftOf(d: DB, orgId: string, shiftId: string) {
  return d
    .select({ t: ts, endsAt: shifts.endsAt })
    .from(ts)
    .innerJoin(shifts, eq(shifts.id, ts.shiftId))
    .where(and(eq(ts.shiftId, shiftId), eq(ts.orgId, orgId)))
    .get();
}

export async function saveSignoff(d: DB, orgId: string, t: { shiftId: string; traineeScribeId: string }, checked: number[], note: string | undefined, by: SessionUser): Promise<void> {
  const labels = (await signoffFor(d, orgId, t.traineeScribeId)).items;
  const items = labels.map((label, i) => ({ label, checked: checked.includes(i) }));
  const values = { items, note: note || null, signedByUserId: by.userId, signedByName: by.name, signedAt: nowIso() };
  await d
    .insert(so)
    .values({ shiftId: t.shiftId, orgId, traineeScribeId: t.traineeScribeId, ...values })
    .onConflictDoUpdate({ target: so.shiftId, set: values });
}

/** Each trainee's sign-offs and a Solo From suggestion once enough are complete. */
export async function traineeSignoffs(d: DB, orgId: string, today: string): Promise<TraineeSignoffSummary[]> {
  const zone = await orgZone(d, orgId);
  const rows = await d
    .select({ trainee: ts.traineeScribeId, name: scribes.name, soloFrom: scribes.soloFrom, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone, s: so })
    .from(ts)
    .innerJoin(shifts, eq(shifts.id, ts.shiftId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(scribes, eq(scribes.id, ts.traineeScribeId))
    .leftJoin(so, eq(so.shiftId, ts.shiftId))
    .where(and(eq(ts.orgId, orgId), eq(scribes.active, true), gte(shifts.startsAt, new Date(Date.now() - 120 * DAY_MS).toISOString())));
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.trainee, [...(by.get(r.trainee) ?? []), r]);
  const now = nowIso();
  const needs = await signoffsFor(d, orgId, [...by.keys()]);
  return [...by.entries()]
    .map(([id, rs]) => {
      const signed = rs.filter((r) => r.s);
      const list = signed.map((r) => ({ workDate: localDate(r.startsAt, r.tz || zone), items: r.s!.items, signedAt: r.s!.signedAt }));
      const soloFrom = rs[0]!.soloFrom;
      if (soloFrom && soloFrom <= today && !signed.length) return null;
      return {
        scribeId: id,
        name: rs[0]!.name,
        soloFrom,
        signed: signed.length,
        complete: list.filter((x) => x.items.every((i) => i.checked)).length,
        waiting: rs.filter((r) => !r.s && r.endsAt <= now).length,
        needed: needs.get(id)!.needed,
        suggestedSoloFrom: suggestSoloFrom(list, needs.get(id)!.needed, soloFrom, today),
      };
    })
    .filter((x): x is TraineeSignoffSummary => !!x && (!x.soloFrom || x.soloFrom > today || x.waiting > 0))
    .sort((a, b) => Number(!!b.suggestedSoloFrom) - Number(!!a.suggestedSoloFrom) || a.name.localeCompare(b.name));
}

// ---- PEO6 Trainer capacity ----------------------------------------------------------

export async function trainerViews(d: DB, orgId: string): Promise<(TrainerView & { traineeIds: string[] })[]> {
  const tr = schema.trainers;
  const list = await d
    .select({ t: tr, name: scribes.name })
    .from(tr)
    .innerJoin(scribes, eq(scribes.id, tr.scribeId))
    .where(and(eq(tr.orgId, orgId), eq(scribes.active, true)))
    .orderBy(asc(scribes.name));
  if (!list.length) return [];
  const now = new Date();
  const upcoming = await d
    .select({ trainer: ts.trainerScribeId, trainee: ts.traineeScribeId, startsAt: shifts.startsAt })
    .from(ts)
    .innerJoin(shifts, eq(shifts.id, ts.shiftId))
    .where(and(eq(ts.orgId, orgId), inArray(ts.trainerScribeId, list.map((l) => l.t.scribeId)), gte(shifts.endsAt, now.toISOString())));
  const in14 = new Date(now.getTime() + 14 * DAY_MS).toISOString();
  return list.map(({ t, name }) => {
    const mine = upcoming.filter((u) => u.trainer === t.scribeId);
    const traineeIds = [...new Set(mine.map((m) => m.trainee))];
    return {
      scribeId: t.scribeId,
      name,
      maxTrainees: t.maxTrainees,
      days: t.days,
      note: t.note,
      currentTrainees: traineeIds.length,
      upcomingShifts: mine.filter((m) => m.startsAt <= in14).length,
      full: traineeIds.length >= t.maxTrainees,
      traineeIds,
    };
  });
}

// ---- PEO7 Skills matrix ------------------------------------------------------------

export async function skillsMatrix(d: DB, orgId: string, kind: "sites" | "providers", divisionId: string | null): Promise<SkillsMatrix> {
  const now = Date.now();
  const past = new Date(now - 90 * DAY_MS).toISOString();
  const ahead = new Date(now + 28 * DAY_MS).toISOString();
  let people = await d
    .select({ id: scribes.id, name: scribes.name, preferences: scribes.preferences })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true)))
    .orderBy(asc(scribes.name));
  if (divisionId) {
    const inDiv = new Set((await d.select({ id: scribeDivisions.scribeId }).from(scribeDivisions).where(eq(scribeDivisions.divisionId, divisionId))).map((r) => r.id));
    people = people.filter((p) => inDiv.has(p.id));
  }
  const col = kind === "sites" ? shifts.siteId : shifts.providerId;
  const [columns, counts] = await Promise.all([
    kind === "sites"
      ? d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)).orderBy(asc(sites.name))
      : d
          .select({ id: providers.id, name: providers.name })
          .from(providers)
          .where(and(eq(providers.orgId, orgId), divisionId ? eq(providers.divisionId, divisionId) : undefined))
          .orderBy(asc(providers.name)),
    d
      .select({
        scribeId: shifts.scribeId,
        key: col,
        recent: sql<number>`sum(case when ${shifts.endsAt} <= ${new Date(now).toISOString()} and ${shifts.startsAt} >= ${past} then 1 else 0 end)`,
        upcoming: sql<number>`sum(case when ${shifts.startsAt} > ${new Date(now).toISOString()} and ${shifts.startsAt} <= ${ahead} then 1 else 0 end)`,
      })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), gte(shifts.startsAt, past), lte(shifts.startsAt, ahead)))
      .groupBy(shifts.scribeId, col),
  ]);
  const facts = new Map<string, MatrixCellFacts>();
  const f = (s: string, k: string) => {
    const key = `${s}|${k}`;
    let v = facts.get(key);
    if (!v) facts.set(key, (v = { recent: 0, upcoming: 0 }));
    return v;
  };
  for (const c of counts) if (c.scribeId) Object.assign(f(c.scribeId, c.key), { recent: Number(c.recent), upcoming: Number(c.upcoming) });
  if (kind === "sites") {
    const trained = await d.select({ s: schema.siteTrainings.scribeId, k: schema.siteTrainings.siteId }).from(schema.siteTrainings).innerJoin(scribes, eq(scribes.id, schema.siteTrainings.scribeId)).where(eq(scribes.orgId, orgId));
    for (const t of trained) f(t.s, t.k).trained = true;
    for (const p of people) for (const s of parsePreferences(p.preferences).siteIds) f(p.id, s).preferred = true;
  } else {
    const prefs = await d.select().from(schema.providerScribePrefs).where(eq(schema.providerScribePrefs.orgId, orgId));
    for (const p of prefs) {
      if (p.kind === "preferred") f(p.scribeId, p.providerId).preferred = true;
      else f(p.scribeId, p.providerId).avoid = true;
    }
  }
  const colIds = new Set(columns.map((c) => c.id));
  return {
    kind,
    columns,
    rows: people.map((p) => ({
      scribeId: p.id,
      name: p.name,
      cells: Object.fromEntries([...facts.entries()].filter(([k]) => k.startsWith(`${p.id}|`) && colIds.has(k.split("|")[1]!)).map(([k, v]) => [k.split("|")[1]!, v])),
    })),
  };
}

// ---- PEO8 Coaching plans ------------------------------------------------------------

const cg = schema.coachingGoals;

export async function coachingGoals(d: DB, orgId: string, today: string, o: { scribeId?: string; openOnly?: boolean }): Promise<CoachingGoalView[]> {
  const rows = await d
    .select({ g: cg, scribeName: scribes.name })
    .from(cg)
    .innerJoin(scribes, eq(scribes.id, cg.scribeId))
    .where(and(eq(cg.orgId, orgId), o.scribeId ? eq(cg.scribeId, o.scribeId) : undefined, o.openOnly ? eq(cg.status, "open") : undefined))
    .orderBy(asc(cg.followUpOn))
    .limit(200);
  return rows.map(({ g, scribeName }) => ({
    id: g.id,
    scribeId: g.scribeId,
    scribeName,
    goal: g.goal,
    followUpOn: g.followUpOn,
    status: g.status,
    outcome: g.outcome,
    ownerName: g.ownerName,
    createdAt: g.createdAt,
    closedAt: g.closedAt,
    due: coachingDue(g.followUpOn, g.status, today),
  }));
}

// ---- ADM5 Bulk edit scribes ------------------------------------------------------------

export async function bulkEdit(d: DB, user: SessionUser, input: BulkScribeEdit, reviewOnDefault: string): Promise<BulkResult | { error: string; status: 403 | 404 }> {
  const orgId = user.orgId;
  if ((input.addDivisionId || input.removeDivisionId) && !seesAllDivisions(user.role)) return { error: "Only a Senior Chief Scribe or Account Manager can change divisions.", status: 403 };
  for (const div of [input.addDivisionId, input.removeDivisionId].filter(Boolean) as string[]) {
    if (!(await d.select({ id: schema.divisions.id }).from(schema.divisions).where(and(eq(schema.divisions.id, div), eq(schema.divisions.orgId, orgId))).get())) return { error: "not_found", status: 404 };
  }
  const rows = await d.select().from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.id, input.scribeIds)));
  const divRows = rows.length ? await d.select().from(scribeDivisions).where(inArray(scribeDivisions.scribeId, rows.map((r) => r.id))) : [];
  const skipped: BulkResult["skipped"] = [];
  let changed = 0;
  for (const s of rows) {
    const divs = divRows.filter((r) => r.scribeId === s.id).map((r) => r.divisionId);
    if (!allowed(user, "edit_directory") && !canEditScribe(user.role, user.divisionIds, divs)) {
      skipped.push({ scribeId: s.id, name: s.name });
      continue;
    }
    const set: Partial<typeof scribes.$inferInsert> = {};
    if (input.addSkill || input.removeSkill) {
      let skills = [...(s.skills ?? [])];
      if (input.addSkill && !skills.some((x) => x.toLowerCase() === input.addSkill!.toLowerCase())) skills.push(input.addSkill);
      if (input.removeSkill) skills = skills.filter((x) => x.toLowerCase() !== input.removeSkill!.toLowerCase());
      set.skills = skills;
    }
    if (input.status === "active" || input.status === "inactive") set.active = input.status === "active";
    if (input.status === "probation_on" && !s.onProbation) Object.assign(set, { onProbation: true, probationReviewOn: s.probationReviewOn ?? reviewOnDefault });
    if (input.status === "probation_off") Object.assign(set, { onProbation: false, probationReason: null, probationReviewOn: null });
    if (Object.keys(set).length) await d.update(scribes).set(set).where(eq(scribes.id, s.id));
    if (input.addDivisionId && !divs.includes(input.addDivisionId)) await d.insert(scribeDivisions).values({ scribeId: s.id, divisionId: input.addDivisionId });
    if (input.removeDivisionId && divs.includes(input.removeDivisionId))
      await d.delete(scribeDivisions).where(and(eq(scribeDivisions.scribeId, s.id), eq(scribeDivisions.divisionId, input.removeDivisionId)));
    changed += 1;
  }
  return { changed, skipped };
}

// ---- ADM6 Departed scribe data cleanup ---------------------------------------------------

const dc = schema.departedCleanups;

export async function cleanupPreview(d: DB, orgId: string, today: string): Promise<CleanupPreview> {
  const { cleanupMonths: months } = await getPeopleSettings(d, orgId);
  const [left, done] = await Promise.all([
    d
      .select({ id: scribes.id, name: scribes.name, lda: scribes.lastDayAvailable, phone: scribes.phone, personalEmail: scribes.personalEmail, active: scribes.active })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), isNotNull(scribes.lastDayAvailable), lt(scribes.lastDayAvailable, today))),
    d.select({ scribeId: dc.scribeId, name: scribes.name, removedAt: dc.removedAt }).from(dc).innerJoin(scribes, eq(scribes.id, dc.scribeId)).where(eq(dc.orgId, orgId)).orderBy(desc(dc.removedAt)).limit(50),
  ]);
  const has = left.filter((s) => s.phone || s.personalEmail);
  const soon = addDaysIso(today, 60);
  return {
    months,
    due: has
      .filter((s) => cleanupDue({ lastDayAvailable: s.lda, phone: s.phone, personalEmail: s.personalEmail, active: s.active }, months, today))
      .map((s) => ({ scribeId: s.id, name: s.name, lastDayAvailable: s.lda!, fields: [s.phone ? "Phone" : null, s.personalEmail ? "Personal email" : null].filter(Boolean) as string[] })),
    upcoming: has
      .map((s) => ({ scribeId: s.id, name: s.name, lastDayAvailable: s.lda!, on: cleanupOn(s.lda!, months) }))
      .filter((s) => s.on > today && s.on <= soon)
      .sort((a, b) => a.on.localeCompare(b.on)),
    done,
  };
}

/** Removes phone and personal email of Scribes past the cleanup date. Shifts, hours and attendance stay. */
export async function runCleanup(env: Bindings, orgId: string, today: string, actor = SYSTEM): Promise<number> {
  const d = db(env.DB);
  const { due } = await cleanupPreview(d, orgId, today);
  for (const s of due.slice(0, 50)) {
    await d.update(scribes).set({ phone: null, personalEmail: null }).where(and(eq(scribes.id, s.scribeId), eq(scribes.orgId, orgId)));
    await d
      .insert(dc)
      .values({ scribeId: s.scribeId, orgId, fields: s.fields, removedAt: nowIso() })
      .onConflictDoUpdate({ target: dc.scribeId, set: { fields: s.fields, removedAt: nowIso() } });
    await recordActivity(env, { orgId, actor, action: "scribe.personal_data_removed", entityType: "scribe", entityId: s.scribeId, summary: `Removed ${s.fields.join(" and ").toLowerCase()} after the last day`, fields: s.fields });
  }
  return Math.min(due.length, 50);
}

// ---- Division review: weekly and monthly numbers per Division (Ale, 2026-12-17) ---------

/** Divisions a manager reviews: "all" for senior roles, else their own. */
export type DivisionScope = "all" | string[];

async function reviewBase(d: DB, orgId: string, scope: DivisionScope) {
  const [divs, people, divRows] = await Promise.all([
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, orgId)).orderBy(asc(schema.divisions.name)),
    d
      .select({ id: scribes.id, active: scribes.active, startDate: scribes.startDate, soloFrom: scribes.soloFrom, lastDayAvailable: scribes.lastDayAvailable })
      .from(scribes)
      .where(eq(scribes.orgId, orgId)),
    d.select({ scribeId: scribeDivisions.scribeId, divisionId: scribeDivisions.divisionId }).from(scribeDivisions).innerJoin(scribes, eq(scribes.id, scribeDivisions.scribeId)).where(eq(scribes.orgId, orgId)),
  ]);
  const divsOf = new Map<string, string[]>();
  for (const r of divRows) divsOf.set(r.scribeId, [...(divsOf.get(r.scribeId) ?? []), r.divisionId]);
  const inScope = (ids: (string | null)[]) => scope === "all" || ids.some((x) => x !== null && scope.includes(x));
  const all = people.map((p) => ({ ...p, divisionIds: divsOf.get(p.id) ?? [] }));
  return {
    divisions: divs.filter((x) => inScope([x.id])),
    scribes: all.filter((p) => inScope(p.divisionIds.length ? p.divisionIds : [null])),
    inScope,
  };
}

/** Shifts (not drafts) whose Site-local date falls in [from, to], with their Provider's Division. */
async function reviewShifts(d: DB, orgId: string, from: string, to: string) {
  const zone = await orgZone(d, orgId);
  const rows = await d
    .select({ id: shifts.id, providerId: shifts.providerId, startsAt: shifts.startsAt, status: shifts.status, divisionId: providers.divisionId, tz: sites.timezone })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.draft, false), gte(shifts.startsAt, `${addDaysIso(from, -1)}T00:00:00Z`), lt(shifts.startsAt, `${addDaysIso(to, 2)}T00:00:00Z`)));
  return rows.map((r) => ({ ...r, date: localDate(r.startsAt, r.tz || zone) })).filter((r) => r.date >= from && r.date <= to);
}

export async function monthlyReviewFor(d: DB, orgId: string, month: string, today: string, scope: DivisionScope): Promise<MonthlyReview> {
  const first = `${month}-01`;
  const last = addDaysIso(addMonthsIso(first, 1), -1);
  const [base, shiftRows, evals] = await Promise.all([
    reviewBase(d, orgId, scope),
    reviewShifts(d, orgId, first, last),
    d.select({ scribeId: ca.scribeId, auditedOn: ca.auditedOn, charts: ca.charts, counts: ca.counts }).from(ca).where(and(eq(ca.orgId, orgId), gte(ca.auditedOn, first), lte(ca.auditedOn, last))),
  ]);
  return monthlyReview({
    month,
    today,
    divisions: base.divisions,
    shifts: shiftRows.filter((s) => base.inScope([s.divisionId])),
    scribes: base.scribes,
    evals,
  });
}

export async function weeklyReviewFor(d: DB, orgId: string, weekStart: string, today: string, scope: DivisionScope): Promise<WeeklyReview> {
  const monday = mondayOfIso(weekStart);
  const sunday = addDaysIso(monday, 6);
  const wp = schema.weeklyPatterns;
  const [base, shiftRows, pats, provs, plan] = await Promise.all([
    reviewBase(d, orgId, scope),
    reviewShifts(d, orgId, monday, addDaysIso(monday, 13)),
    d
      .select({ providerId: wp.providerId, validFrom: wp.validFrom, validUntil: wp.validUntil })
      .from(wp)
      .where(and(eq(wp.orgId, orgId), isNotNull(wp.scribeId), lte(wp.validFrom, sunday))),
    d.select({ id: providers.id, name: providers.name }).from(providers).where(eq(providers.orgId, orgId)),
    hiringPlan(d, orgId, today, 12),
  ]);
  const mine = shiftRows.filter((s) => base.inScope([s.divisionId]));
  const ids = mine.map((s) => s.id);
  const noShows = new Set<string>();
  const att = schema.attendanceRecords;
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const rows = await d.select({ shiftId: att.shiftId }).from(att).where(and(eq(att.orgId, orgId), inArray(att.shiftId, part), eq(att.status, "no_show")));
    for (const r of rows) if (r.shiftId) noShows.add(r.shiftId);
  }
  const needToHire: Record<string, number> = {};
  for (const h of plan) needToHire[h.divisionId ?? "none"] = h.hires;
  return weeklyReview({
    weekStart: monday,
    today,
    divisions: base.divisions,
    providers: provs,
    shifts: mine.map((s) => ({ providerId: s.providerId, divisionId: s.divisionId, date: s.date, status: s.status, noShow: noShows.has(s.id) })),
    providersWithScribe: pats.filter((p) => !p.validUntil || p.validUntil >= monday).map((p) => p.providerId),
    scribes: base.scribes,
    needToHire,
  });
}
