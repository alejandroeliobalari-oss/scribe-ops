/**
 * People tools (workstream 7, docs/adr/0019): requirements, onboarding pipeline, offboarding,
 * manager notes, retention risk, probation and the training schedule. Rules live in
 * @scribe-ops/shared (people.ts). Never patient information (docs/adr/0004).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import {
  OFFBOARDING_ITEMS,
  STARTER_REQUIREMENTS,
  expiryFor,
  isStalled,
  requirementState,
  retentionRisk,
  type OffboardingView,
  type OnboardingCard,
  type RequirementDueRow,
  type RequirementType,
  type RetentionRow,
  type ScribeNoteView,
  type ScribePeopleView,
  type ScribeRequirementView,
  type TraineeView,
  type TrainingShiftView,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { dateIn } from "../assistant/util";
import { getAttendanceSettings } from "./service";
import { orgZone } from "../org-zone";

const { credentialSubmissions: cs, scribes, requirementTypes: rt, scribeRequirements: sr, scribeNotes, offboardingItems: ob, shifts, trainingShifts: ts } = schema;
const DAY_MS = 86_400_000;

// ---- Requirements (PEO3) ----------------------------------------------------

/** The org's Requirement Types; the starter list is added the first time (Ale chose, 2026-12-17). */
export async function listRequirementTypes(d: DB, orgId: string): Promise<RequirementType[]> {
  let rows = await d.select().from(rt).where(eq(rt.orgId, orgId)).orderBy(asc(rt.createdAt), asc(rt.name));
  if (!rows.length) {
    // Seed once: an org that deleted every type keeps none. Claiming the flag first means two
    // pages loading at the same moment can't both add the starter list.
    const won = await d
      .insert(schema.attendanceSettings)
      .values({ orgId, requirementsSeeded: true })
      .onConflictDoUpdate({ target: schema.attendanceSettings.orgId, set: { requirementsSeeded: true }, setWhere: eq(schema.attendanceSettings.requirementsSeeded, false) })
      .returning({ orgId: schema.attendanceSettings.orgId });
    if (won.length) {
      await d.insert(rt).values(STARTER_REQUIREMENTS.map((r, i) => ({ id: newId("rqt"), orgId, ...r, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() })));
      rows = await d.select().from(rt).where(eq(rt.orgId, orgId)).orderBy(asc(rt.createdAt), asc(rt.name));
    }
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    renewalMonths: r.renewalMonths,
    remindDaysBefore: r.remindDaysBefore,
    requiredForStart: r.requiredForStart,
    uploadRequired: r.uploadRequired,
    workerMayAdd: r.workerMayAdd,
  }));
}

export async function scribeRequirementViews(d: DB, orgId: string, scribeIds: string[], today: string) {
  const types = await listRequirementTypes(d, orgId);
  const rows: (typeof sr.$inferSelect)[] = [];
  const pending: { id: string; scribeId: string; typeId: string }[] = [];
  // D1 caps bound parameters per statement; big orgs come in slices.
  for (let i = 0; i < scribeIds.length; i += 90) {
    const ids = scribeIds.slice(i, i + 90);
    const [got, waiting] = await Promise.all([
      d.select().from(sr).where(and(eq(sr.orgId, orgId), inArray(sr.scribeId, ids))),
      d.select({ id: cs.id, scribeId: cs.scribeId, typeId: cs.typeId }).from(cs).where(and(eq(cs.orgId, orgId), eq(cs.status, "pending"), inArray(cs.scribeId, ids))),
    ]);
    rows.push(...got);
    pending.push(...waiting);
  }
  const byKey = new Map(rows.map((r) => [`${r.scribeId}|${r.typeId}`, r]));
  const pendingByKey = new Map(pending.map((p) => [`${p.scribeId}|${p.typeId}`, p.id]));
  const out = new Map<string, ScribeRequirementView[]>();
  for (const id of scribeIds) {
    out.set(
      id,
      types.map((t) => {
        const r = byKey.get(`${id}|${t.id}`) ?? null;
        return {
          typeId: t.id,
          name: t.name,
          completedOn: r?.completedOn ?? null,
          expiresOn: r?.expiresOn ?? null,
          state: requirementState(r, t.remindDaysBefore, today),
          hasDocument: !!r?.r2Key,
          pendingSubmissionId: pendingByKey.get(`${id}|${t.id}`) ?? null,
        };
      }),
    );
  }
  return { types, byScribe: out };
}

export async function setRequirement(d: DB, orgId: string, scribeId: string, input: { typeId: string; completedOn: string | null; expiresOn?: string | null }, userId: string) {
  const type = await d.select().from(rt).where(and(eq(rt.id, input.typeId), eq(rt.orgId, orgId))).get();
  if (!type) return false;
  const expiresOn = input.expiresOn !== undefined && input.expiresOn !== null ? input.expiresOn : expiryFor(input.completedOn, type.renewalMonths);
  const values = { completedOn: input.completedOn, expiresOn, updatedBy: userId, updatedAt: nowIso(), source: "manager" as const };
  await d
    .insert(sr)
    .values({ id: newId("srq"), orgId, scribeId, typeId: type.id, ...values })
    .onConflictDoUpdate({ target: [sr.scribeId, sr.typeId], set: values });
  return true;
}

/** Active Scribes' requirements that are missing, expired or expiring soon. */
export async function requirementsDue(d: DB, orgId: string, today: string): Promise<RequirementDueRow[]> {
  const people = await d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))).orderBy(asc(scribes.name));
  const { byScribe } = await scribeRequirementViews(d, orgId, people.map((p) => p.id), today);
  const order = { expired: 0, missing: 1, expiring: 2, ok: 3 } as const;
  return people
    .flatMap((p) => (byScribe.get(p.id) ?? []).filter((r) => r.state !== "ok").map((r) => ({ ...r, scribeId: p.id, scribeName: p.name })))
    .sort((a, b) => order[a.state] - order[b.state] || (a.expiresOn ?? "").localeCompare(b.expiresOn ?? "") || a.scribeName.localeCompare(b.scribeName));
}

// ---- Onboarding (PEO2) ------------------------------------------------------

export async function onboardingBoard(d: DB, orgId: string, today: string): Promise<OnboardingCard[]> {
  const settings = await getAttendanceSettings(d, orgId);
  const rows = await d
    .select({ id: scribes.id, name: scribes.name, stage: scribes.onboardingStage, at: scribes.onboardingStageAt, startDate: scribes.startDate, soloFrom: scribes.soloFrom })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true), isNotNull(scribes.onboardingStage)))
    .orderBy(asc(scribes.name));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [{ types, byScribe }, shadow] = await Promise.all([
    scribeRequirementViews(d, orgId, ids, today),
    d.select({ id: ts.traineeScribeId, n: sql<number>`count(*)` }).from(ts).where(and(eq(ts.orgId, orgId), inArray(ts.traineeScribeId, ids))).groupBy(ts.traineeScribeId),
  ]);
  const startTypes = new Set(types.filter((t) => t.requiredForStart).map((t) => t.id));
  const shadowBy = new Map(shadow.map((s) => [s.id, Number(s.n)]));
  return rows.map((r) => {
    const stage = r.stage!;
    const since = r.at;
    return {
      scribeId: r.id,
      name: r.name,
      stage,
      since,
      daysInStage: since ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since.slice(0, 10)}T00:00:00Z`)) / DAY_MS)) : null,
      stalled: isStalled(stage, since, today, settings.stalledDays),
      startDate: r.startDate,
      soloFrom: r.soloFrom,
      shadowShifts: shadowBy.get(r.id) ?? 0,
      requirementsDue: (byScribe.get(r.id) ?? []).filter((q) => startTypes.has(q.typeId) && (q.state === "missing" || q.state === "expired")).length,
    };
  });
}

// ---- Offboarding (PEO4) -----------------------------------------------------

/** Starts the checklist for every Scribe with a confirmed Last Day Available that has none yet. */
export async function startOffboarding(d: DB, orgId: string): Promise<string[]> {
  const leaving = await d
    .select({ id: scribes.id })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), isNotNull(scribes.lastDayAvailable), isNotNull(scribes.ldaConfirmedAt)));
  if (!leaving.length) return [];
  const started = new Set(
    (await d.select({ id: ob.scribeId }).from(ob).where(and(eq(ob.orgId, orgId), inArray(ob.scribeId, leaving.map((l) => l.id))))).map((r) => r.id),
  );
  const fresh = leaving.filter((l) => !started.has(l.id)).map((l) => l.id);
  for (const scribeId of fresh) {
    await d
      .insert(ob)
      .values(OFFBOARDING_ITEMS.map((i) => ({ id: newId("obi"), orgId, scribeId, key: i.key })))
      .onConflictDoNothing();
  }
  return fresh;
}

export async function offboardingList(d: DB, orgId: string): Promise<OffboardingView[]> {
  await startOffboarding(d, orgId);
  const items = await d.select().from(ob).where(eq(ob.orgId, orgId));
  const ids = [...new Set(items.map((i) => i.scribeId))];
  if (!ids.length) return [];
  const people = await d
    .select({ id: scribes.id, name: scribes.name, lda: scribes.lastDayAvailable, active: scribes.active })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), inArray(scribes.id, ids)));
  const doneBy = [...new Set(items.map((i) => i.doneBy).filter((x): x is string => !!x))];
  const names = new Map(doneBy.length ? (await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, doneBy))).map((u) => [u.id, u.name]) : []);
  const since = new Date(Date.now() - 60 * DAY_MS).toISOString();
  const out: OffboardingView[] = [];
  for (const p of people) {
    if (!p.lda) continue;
    const ldaEnd = `${p.lda}T23:59:59Z`;
    const [after, provs] = await Promise.all([
      d
        .select({ n: sql<number>`count(*)` })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, p.id), eq(shifts.status, "assigned"), gte(shifts.startsAt, ldaEnd)))
        .get(),
      d
        .selectDistinct({ id: schema.providers.id, name: schema.providers.name, email: schema.providers.email })
        .from(shifts)
        .innerJoin(schema.providers, eq(schema.providers.id, shifts.providerId))
        .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, p.id), gte(shifts.startsAt, since))),
    ]);
    const mine = items.filter((i) => i.scribeId === p.id);
    out.push({
      scribeId: p.id,
      name: p.name,
      lastDayAvailable: p.lda,
      items: OFFBOARDING_ITEMS.map((def) => {
        const it = mine.find((i) => i.key === def.key);
        return { key: def.key, label: def.label, doneAt: it?.doneAt ?? null, doneByName: it?.doneBy ? (names.get(it.doneBy) ?? null) : null };
      }),
      shiftsAfterLastDay: Number(after?.n ?? 0),
      providers: provs,
    });
  }
  // Still to finish first, then by last day.
  const open = (v: OffboardingView) => v.items.some((i) => !i.doneAt);
  return out.sort((a, b) => Number(open(b)) - Number(open(a)) || a.lastDayAvailable.localeCompare(b.lastDayAvailable));
}

export async function setOffboardingItem(d: DB, orgId: string, scribeId: string, key: string, done: boolean, userId: string): Promise<boolean> {
  if (!OFFBOARDING_ITEMS.some((i) => i.key === key)) return false;
  const res = await d
    .update(ob)
    .set({ doneAt: done ? nowIso() : null, doneBy: done ? userId : null })
    .where(and(eq(ob.orgId, orgId), eq(ob.scribeId, scribeId), eq(ob.key, key)))
    .returning({ id: ob.id });
  return res.length > 0;
}

// ---- Notes (PEO5) -----------------------------------------------------------

export async function listNotes(d: DB, orgId: string, scribeId: string): Promise<ScribeNoteView[]> {
  return d
    .select({ id: scribeNotes.id, body: scribeNotes.body, authorName: scribeNotes.authorName, createdAt: scribeNotes.createdAt })
    .from(scribeNotes)
    .where(and(eq(scribeNotes.orgId, orgId), eq(scribeNotes.scribeId, scribeId)))
    .orderBy(desc(scribeNotes.createdAt))
    .limit(100);
}

// ---- Retention risk (PEO7) --------------------------------------------------

export async function retentionRows(d: DB, orgId: string, now = Date.now(), scribeIds?: string[]): Promise<RetentionRow[]> {
  const people = await d
    .select({ id: scribes.id, name: scribes.name })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true), scribeIds ? inArray(scribes.id, scribeIds) : undefined));
  if (!people.length) return [];
  const recentFrom = new Date(now - 28 * DAY_MS).toISOString();
  const priorFrom = new Date(now - 84 * DAY_MS).toISOString();
  const nowIsoStr = new Date(now).toISOString();
  const bucket = (col: Parameters<typeof sql>[1]) => sql<string>`CASE WHEN ${col} >= ${recentFrom} THEN 'recent' ELSE 'prior' END`;
  const [hours, posted, timeOff, callOuts] = await Promise.all([
    d
      .select({ id: shifts.scribeId, b: bucket(shifts.startsAt), h: sql<number>`sum((julianday(${shifts.endsAt}) - julianday(${shifts.startsAt})) * 24)` })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), gte(shifts.startsAt, priorFrom), lt(shifts.startsAt, nowIsoStr)))
      .groupBy(shifts.scribeId, bucket(shifts.startsAt)),
    d
      .select({ id: schema.dropRequests.scribeId, b: bucket(schema.dropRequests.createdAt), n: sql<number>`count(*)` })
      .from(schema.dropRequests)
      .where(and(eq(schema.dropRequests.orgId, orgId), gte(schema.dropRequests.createdAt, priorFrom)))
      .groupBy(schema.dropRequests.scribeId, bucket(schema.dropRequests.createdAt)),
    d
      .select({ id: schema.timeOffRequests.scribeId, b: bucket(schema.timeOffRequests.createdAt), n: sql<number>`count(*)` })
      .from(schema.timeOffRequests)
      .where(and(eq(schema.timeOffRequests.orgId, orgId), gte(schema.timeOffRequests.createdAt, priorFrom)))
      .groupBy(schema.timeOffRequests.scribeId, bucket(schema.timeOffRequests.createdAt)),
    d
      .select({ id: schema.callOuts.scribeId, b: bucket(schema.callOuts.createdAt), n: sql<number>`count(*)` })
      .from(schema.callOuts)
      .where(and(eq(schema.callOuts.orgId, orgId), gte(schema.callOuts.createdAt, priorFrom)))
      .groupBy(schema.callOuts.scribeId, bucket(schema.callOuts.createdAt)),
  ]);
  const facts = new Map<string, { recentHours: number; priorHours: number; recentDrops: number; priorDrops: number }>();
  const f = (id: string | null) => {
    const k = id ?? "";
    let x = facts.get(k);
    if (!x) facts.set(k, (x = { recentHours: 0, priorHours: 0, recentDrops: 0, priorDrops: 0 }));
    return x;
  };
  for (const h of hours) f(h.id)[h.b === "recent" ? "recentHours" : "priorHours"] += Number(h.h ?? 0);
  for (const list of [posted, timeOff, callOuts]) for (const r of list) f(r.id)[r.b === "recent" ? "recentDrops" : "priorDrops"] += Number(r.n);
  return people
    .map((p) => ({ scribeId: p.id, name: p.name, ...retentionRisk(facts.get(p.id) ?? { recentHours: 0, priorHours: 0, recentDrops: 0, priorDrops: 0 }) }))
    .filter((r) => r.level !== "none")
    .sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level === "high" ? -1 : 1));
}

// ---- Scribe profile ---------------------------------------------------------

export async function scribePeople(d: DB, orgId: string, scribeId: string): Promise<ScribePeopleView | null> {
  const zone = await orgZone(d, orgId);
  const s = await d.select().from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId))).get();
  if (!s) return null;
  const today = dateIn(new Date(), zone);
  const [{ byScribe }, notes, risk] = await Promise.all([scribeRequirementViews(d, orgId, [scribeId], today), listNotes(d, orgId, scribeId), retentionRows(d, orgId, Date.now(), [scribeId])]);
  return {
    scribeId,
    name: s.name,
    employeeId: s.employeeId,
    skills: s.skills ?? [],
    onboardingStage: s.onboardingStage,
    onboardingStageAt: s.onboardingStageAt,
    onProbation: s.onProbation,
    probationReason: s.probationReason,
    probationReviewOn: s.probationReviewOn,
    requirements: byScribe.get(scribeId) ?? [],
    notes,
    risk: risk[0] ? { level: risk[0].level, reasons: risk[0].reasons } : { level: "none", reasons: [] },
  };
}

// ---- Training schedule (PEO1) ------------------------------------------------

export async function trainingShiftViews(d: DB, orgId: string, from: string): Promise<TrainingShiftView[]> {
  const zone = await orgZone(d, orgId);
  const trainee = schema.scribes;
  const rows = await d
    .select({
      shiftId: ts.shiftId,
      traineeScribeId: ts.traineeScribeId,
      trainerScribeId: ts.trainerScribeId,
      kind: ts.kind,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      timezone: schema.sites.timezone,
      siteName: schema.sites.name,
      providerName: schema.providers.name,
      traineeName: trainee.name,
    })
    .from(ts)
    .innerJoin(shifts, eq(shifts.id, ts.shiftId))
    .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
    .innerJoin(schema.providers, eq(schema.providers.id, shifts.providerId))
    .innerJoin(trainee, eq(trainee.id, ts.traineeScribeId))
    .where(and(eq(ts.orgId, orgId), gte(shifts.endsAt, from), eq(shifts.status, "assigned")))
    .orderBy(asc(shifts.startsAt))
    .limit(300);
  const trainerIds = [...new Set(rows.map((r) => r.trainerScribeId))];
  const names = new Map(trainerIds.length ? (await d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(inArray(scribes.id, trainerIds))).map((s) => [s.id, s.name]) : []);
  return rows.map((r) => ({ ...r, timezone: r.timezone || zone, trainerName: names.get(r.trainerScribeId) ?? "" }));
}

/** Scribes In Training (Solo From in the future) or onboarding in training/shadowing, with Training Shift counts. */
export async function trainees(d: DB, orgId: string, today: string): Promise<TraineeView[]> {
  const rows = await d
    .select({ id: scribes.id, name: scribes.name, soloFrom: scribes.soloFrom, stage: scribes.onboardingStage })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true)))
    .orderBy(asc(scribes.name));
  const list = rows.filter((r) => (r.soloFrom && r.soloFrom > today) || r.stage === "training" || r.stage === "shadowing");
  if (!list.length) return [];
  const now = new Date().toISOString();
  const counts = await d
    .select({ id: ts.traineeScribeId, done: sql<number>`sum(CASE WHEN ${shifts.endsAt} <= ${now} THEN 1 ELSE 0 END)`, n: sql<number>`count(*)` })
    .from(ts)
    .innerJoin(shifts, eq(shifts.id, ts.shiftId))
    .where(and(eq(ts.orgId, orgId), eq(shifts.status, "assigned"), inArray(ts.traineeScribeId, list.map((l) => l.id))))
    .groupBy(ts.traineeScribeId);
  const by = new Map(counts.map((c) => [c.id, c]));
  return list.map((l) => {
    const c = by.get(l.id);
    const done = Number(c?.done ?? 0);
    return { scribeId: l.id, name: l.name, soloFrom: l.soloFrom, done, scheduled: Number(c?.n ?? 0) - done };
  });
}
