/**
 * Training steps (readiness WS4, docs/adr/0057). Paths of ordered steps kept in versions: managers
 * edit a draft, preview who it affects, then publish. A person's progress row (first_week_checklists)
 * points at the version they started on and keeps it after later publishes.
 *
 * Each org's "New scribe" path is seeded on first use from what Roster did before (the six
 * first-week items, booking training shifts and the trainer sign-off from Settings > People), with
 * fixed ids so two requests can't seed it twice. Progress rows from before this have no version:
 * they read as that first version.
 */
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  DEFAULT_PATH_NAME,
  DEFAULT_PEOPLE_SETTINGS,
  TrainingStepsInput,
  defaultScribeSteps,
  diffSteps,
  localDate,
  stepProgress,
  type PathProgressView,
  type PublishPreview,
  type StepFacts,
  type TrainingPathView,
  type TrainingStep,
  type TrainingVersionView,
} from "@scribe-ops/shared";
import { newId, nowIso, schema, type DB } from "../db/client";
import { orgZone } from "../org-zone";

const { trainingPaths: paths, trainingPathVersions: versions, firstWeekChecklists: fw, scribes } = schema;
type VersionRow = typeof versions.$inferSelect;
type PathRow = typeof paths.$inferSelect;
type ProgressRow = typeof fw.$inferSelect;

export const defaultPathId = (orgId: string) => `tpath_default_${orgId}`;
const firstVersionId = (orgId: string) => `tpv_default_${orgId}_1`;
const today = async (d: DB, orgId: string) => localDate(nowIso(), await orgZone(d, orgId));
const stepsOf = (v: Pick<VersionRow, "steps">) => v.steps as unknown as TrainingStep[];

async function signoffSettings(d: DB, orgId: string): Promise<{ items: string[]; needed: number }> {
  const r = await d.select({ items: schema.peopleSettings.signoffItems, needed: schema.peopleSettings.signoffsForSolo }).from(schema.peopleSettings).where(eq(schema.peopleSettings.orgId, orgId)).get();
  return { items: r?.items?.length ? r.items : [...DEFAULT_PEOPLE_SETTINGS.signoffItems], needed: r?.needed ?? DEFAULT_PEOPLE_SETTINGS.signoffsForSolo };
}

/** Seeds the org's "New scribe" path (version 1, published) the first time anything asks for it. */
export async function ensurePaths(d: DB, orgId: string): Promise<void> {
  const have = await d.select({ id: paths.id }).from(paths).where(eq(paths.orgId, orgId)).limit(1).get();
  if (have) return;
  const steps = defaultScribeSteps(await signoffSettings(d, orgId));
  await d.insert(paths).values({ id: defaultPathId(orgId), orgId, name: DEFAULT_PATH_NAME, isDefault: true }).onConflictDoNothing();
  await d
    .insert(versions)
    .values({ id: firstVersionId(orgId), orgId, pathId: defaultPathId(orgId), number: 1, status: "published", steps: steps as unknown as Record<string, unknown>[], publishedAt: nowIso(), publishedByName: "Roster" })
    .onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// Paths and versions

function versionView(v: VersionRow): TrainingVersionView {
  return { id: v.id, number: v.number, status: v.status, steps: stepsOf(v), publishedAt: v.publishedAt, publishedByName: v.publishedByName, updatedAt: v.updatedAt };
}

/** The version a progress row is on (rows from before versions read as the org's first one). */
const versionIdOf = (orgId: string, r: Pick<ProgressRow, "versionId">) => r.versionId ?? firstVersionId(orgId);

async function runningCounts(d: DB, orgId: string): Promise<Map<string, number>> {
  const rows = await d
    .select({ versionId: fw.versionId, n: sql<number>`count(*)` })
    .from(fw)
    .innerJoin(scribes, eq(scribes.id, fw.scribeId))
    .where(and(eq(fw.orgId, orgId), isNull(fw.completedAt), eq(scribes.active, true)))
    .groupBy(fw.versionId);
  const out = new Map<string, number>();
  for (const r of rows) {
    const id = versionIdOf(orgId, r);
    out.set(id, (out.get(id) ?? 0) + Number(r.n));
  }
  return out;
}

export async function listPaths(d: DB, orgId: string): Promise<TrainingPathView[]> {
  await ensurePaths(d, orgId);
  const [ps, vs, running] = await Promise.all([
    d.select().from(paths).where(and(eq(paths.orgId, orgId), isNull(paths.archivedAt))).orderBy(desc(paths.isDefault), asc(paths.name)),
    d.select().from(versions).where(eq(versions.orgId, orgId)).orderBy(desc(versions.number)),
    runningCounts(d, orgId),
  ]);
  return ps.map((p) => {
    const mine = vs.filter((v) => v.pathId === p.id);
    const published = mine.find((v) => v.status === "published");
    const draft = mine.find((v) => v.status === "draft");
    return {
      id: p.id,
      name: p.name,
      isDefault: p.isDefault,
      published: published ? versionView(published) : null,
      draft: draft ? versionView(draft) : null,
      history: mine.filter((v) => v.status === "retired").map((v) => ({ id: v.id, number: v.number, publishedAt: v.publishedAt, publishedByName: v.publishedByName })),
      running: mine.filter((v) => running.get(v.id)).map((v) => ({ versionNumber: v.number, count: running.get(v.id)! })),
    };
  });
}

export async function pathOf(d: DB, orgId: string, pathId: string): Promise<PathRow | undefined> {
  return d.select().from(paths).where(and(eq(paths.id, pathId), eq(paths.orgId, orgId), isNull(paths.archivedAt))).get();
}

/** A new path starts as a draft copy of the default path's steps. */
export async function createPath(d: DB, orgId: string, name: string): Promise<string> {
  await ensurePaths(d, orgId);
  const base = await d
    .select({ steps: versions.steps })
    .from(versions)
    .innerJoin(paths, eq(paths.id, versions.pathId))
    .where(and(eq(versions.orgId, orgId), eq(paths.isDefault, true), eq(versions.status, "published")))
    .get();
  const id = newId("tpath");
  await d.insert(paths).values({ id, orgId, name, isDefault: false });
  await d.insert(versions).values({ id: newId("tpv"), orgId, pathId: id, number: 1, status: "draft", steps: base?.steps ?? [], updatedAt: nowIso() });
  return id;
}

export async function updatePath(d: DB, orgId: string, pathId: string, patch: { name?: string; isDefault?: boolean }): Promise<"ok" | "not_found" | "unpublished"> {
  const p = await pathOf(d, orgId, pathId);
  if (!p) return "not_found";
  if (patch.isDefault) {
    const pub = await d.select({ id: versions.id }).from(versions).where(and(eq(versions.pathId, pathId), eq(versions.status, "published"))).get();
    if (!pub) return "unpublished";
    await d.update(paths).set({ isDefault: false }).where(and(eq(paths.orgId, orgId), ne(paths.id, pathId)));
  }
  await d
    .update(paths)
    .set({ ...(patch.name ? { name: patch.name } : {}), ...(patch.isDefault ? { isDefault: true } : {}) })
    .where(eq(paths.id, pathId));
  return "ok";
}

/** Archived paths drop off the list; people on them keep their progress. The default can't be archived. */
export async function archivePath(d: DB, orgId: string, pathId: string): Promise<"ok" | "not_found" | "default"> {
  const p = await pathOf(d, orgId, pathId);
  if (!p) return "not_found";
  if (p.isDefault) return "default";
  await d.update(paths).set({ archivedAt: nowIso() }).where(eq(paths.id, pathId));
  await d.delete(versions).where(and(eq(versions.pathId, pathId), eq(versions.status, "draft")));
  return "ok";
}

async function versionsOf(d: DB, pathId: string) {
  return d.select().from(versions).where(eq(versions.pathId, pathId)).orderBy(desc(versions.number));
}

/** Saves the path's draft (making one if there is none). Requirement types must be this org's. */
export async function saveDraft(d: DB, orgId: string, pathId: string, raw: unknown): Promise<TrainingVersionView | "not_found" | { error: string }> {
  if (!(await pathOf(d, orgId, pathId))) return "not_found";
  const steps = TrainingStepsInput.parse(raw);
  const reqIds = [...new Set(steps.flatMap((s) => (s.requirementTypeId ? [s.requirementTypeId] : [])))];
  if (reqIds.length) {
    const own = await d.select({ id: schema.requirementTypes.id }).from(schema.requirementTypes).where(and(eq(schema.requirementTypes.orgId, orgId), inArray(schema.requirementTypes.id, reqIds)));
    if (own.length !== reqIds.length) return { error: "That requirement no longer exists." };
  }
  const all = await versionsOf(d, pathId);
  const draft = all.find((v) => v.status === "draft");
  const value = steps as unknown as Record<string, unknown>[];
  if (draft) {
    await d.update(versions).set({ steps: value, updatedAt: nowIso() }).where(eq(versions.id, draft.id));
    return versionView({ ...draft, steps: value, updatedAt: nowIso() });
  }
  const row = { id: newId("tpv"), orgId, pathId, number: (all[0]?.number ?? 0) + 1, status: "draft" as const, steps: value, updatedAt: nowIso() };
  await d.insert(versions).values(row);
  return versionView({ ...row, publishedAt: null, publishedBy: null, publishedByName: null, createdAt: nowIso() });
}

export async function discardDraft(d: DB, orgId: string, pathId: string): Promise<boolean> {
  if (!(await pathOf(d, orgId, pathId))) return false;
  await d.delete(versions).where(and(eq(versions.pathId, pathId), eq(versions.status, "draft")));
  return true;
}

/** What publishing the draft changes, and who keeps the version they're on. */
export async function previewPublish(d: DB, orgId: string, pathId: string): Promise<PublishPreview | "not_found" | "no_draft"> {
  if (!(await pathOf(d, orgId, pathId))) return "not_found";
  const all = await versionsOf(d, pathId);
  const draft = all.find((v) => v.status === "draft");
  if (!draft) return "no_draft";
  const published = all.find((v) => v.status === "published");
  const byId = new Map(all.map((v) => [v.id, v]));
  const people = await d
    .select({ versionId: fw.versionId, name: scribes.name })
    .from(fw)
    .innerJoin(scribes, eq(scribes.id, fw.scribeId))
    .where(and(eq(fw.orgId, orgId), isNull(fw.completedAt), eq(scribes.active, true)))
    .orderBy(asc(scribes.name));
  const keep = new Map<number, string[]>();
  for (const p of people) {
    const v = byId.get(versionIdOf(orgId, p));
    if (!v || v.status === "draft") continue;
    keep.set(v.number, [...(keep.get(v.number) ?? []), p.name]);
  }
  return {
    changes: diffSteps(published ? stepsOf(published) : [], stepsOf(draft)),
    keepTheirs: [...keep.entries()].sort((a, b) => b[0] - a[0]).map(([versionNumber, names]) => ({ versionNumber, count: names.length, names: names.slice(0, 20) })),
    nextNumber: draft.number,
  };
}

export async function publishDraft(d: DB, orgId: string, pathId: string, by: { userId: string; name: string }): Promise<TrainingVersionView | "not_found" | "no_draft"> {
  if (!(await pathOf(d, orgId, pathId))) return "not_found";
  const all = await versionsOf(d, pathId);
  const draft = all.find((v) => v.status === "draft");
  if (!draft) return "no_draft";
  const at = nowIso();
  await d.update(versions).set({ status: "retired" }).where(and(eq(versions.pathId, pathId), eq(versions.status, "published")));
  await d.update(versions).set({ status: "published", publishedAt: at, publishedBy: by.userId, publishedByName: by.name, updatedAt: at }).where(eq(versions.id, draft.id));
  return versionView({ ...draft, status: "published", publishedAt: at, publishedByName: by.name, updatedAt: at });
}

// ---------------------------------------------------------------------------
// A person's progress

async function factsFor(d: DB, orgId: string, s: typeof scribes.$inferSelect): Promise<StepFacts> {
  const [push, meeting, reqs, shifts, signoffs] = await Promise.all([
    s.userId ? d.select({ id: schema.pushSubscriptions.userId }).from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, s.userId)).limit(1).get() : undefined,
    d
      .select({ id: schema.introMeetings.id })
      .from(schema.introMeetings)
      .where(and(eq(schema.introMeetings.orgId, orgId), eq(schema.introMeetings.scribeId, s.id), inArray(schema.introMeetings.status, ["booked", "done"])))
      .get(),
    d
      .select({ typeId: schema.scribeRequirements.typeId, completedOn: schema.scribeRequirements.completedOn })
      .from(schema.scribeRequirements)
      .where(and(eq(schema.scribeRequirements.orgId, orgId), eq(schema.scribeRequirements.scribeId, s.id))),
    d
      .select({ n: sql<number>`count(*)` })
      .from(schema.trainingShifts)
      .where(and(eq(schema.trainingShifts.orgId, orgId), eq(schema.trainingShifts.traineeScribeId, s.id)))
      .get(),
    d
      .select({ items: schema.trainingSignoffs.items })
      .from(schema.trainingSignoffs)
      .where(and(eq(schema.trainingSignoffs.orgId, orgId), eq(schema.trainingSignoffs.traineeScribeId, s.id))),
  ]);
  return {
    installed: !!s.appInstalledAt,
    pushOn: !!push,
    hasPhone: !!s.phone,
    introMeeting: !!meeting,
    signedIn: !!s.userId,
    detailsConfirmed: !!s.detailsConfirmedAt,
    requirementTypeIds: new Set(reqs.filter((r) => r.completedOn).map((r) => r.typeId)),
    trainingShifts: Number(shifts?.n ?? 0),
    fullSignoffs: signoffs.filter((r) => r.items.length && r.items.every((i) => i.checked)).length,
  };
}

async function versionFor(d: DB, orgId: string, row: ProgressRow) {
  return d.select().from(versions).where(and(eq(versions.id, versionIdOf(orgId, row)), eq(versions.orgId, orgId))).get();
}

export async function progressView(d: DB, orgId: string, scribeId: string): Promise<PathProgressView | null> {
  await ensurePaths(d, orgId);
  const row = await d.select().from(fw).where(and(eq(fw.scribeId, scribeId), eq(fw.orgId, orgId))).get();
  if (!row) return null;
  const [s, v] = await Promise.all([d.select().from(scribes).where(eq(scribes.id, scribeId)).get(), versionFor(d, orgId, row)]);
  if (!s || !v) return null;
  const [p, latest] = await Promise.all([
    d.select({ name: paths.name }).from(paths).where(eq(paths.id, v.pathId)).get(),
    d.select({ number: versions.number }).from(versions).where(and(eq(versions.pathId, v.pathId), eq(versions.status, "published"))).get(),
  ]);
  const startOn = s.startDate && s.startDate >= row.startedAt.slice(0, 10) ? s.startDate : row.startedAt.slice(0, 10);
  const items = stepProgress(stepsOf(v), row.ticks ?? {}, await factsFor(d, orgId, s), startOn, await today(d, orgId));
  const worker = items.filter((i) => i.who === "worker");
  const workerDone = worker.filter((i) => i.done).length;
  let completedAt = row.completedAt;
  if (!completedAt && workerDone === worker.length) {
    completedAt = nowIso();
    await d.update(fw).set({ completedAt }).where(eq(fw.scribeId, scribeId));
  }
  return {
    scribeId,
    pathId: v.pathId,
    pathName: p?.name ?? DEFAULT_PATH_NAME,
    versionNumber: v.number,
    latestNumber: latest?.number ?? v.number,
    startedAt: row.startedAt,
    completedAt,
    done: items.filter((i) => i.done).length,
    total: items.length,
    worker: { done: workerDone, total: worker.length },
    items,
  };
}

/**
 * Ticks (or unticks) one step. Scribes may tick only their own self-tick steps; managers any step.
 * Unticking a scribe step reopens the portal card.
 */
export async function tickStep(d: DB, orgId: string, scribeId: string, key: string, done: boolean, as: "worker" | "manager"): Promise<"ok" | "not_found" | "forbidden"> {
  await ensurePaths(d, orgId);
  const row = await d.select().from(fw).where(and(eq(fw.scribeId, scribeId), eq(fw.orgId, orgId))).get();
  if (!row) return "not_found";
  const v = await versionFor(d, orgId, row);
  const step = v && stepsOf(v).find((s) => s.id === key);
  if (!step) return "not_found";
  if (as === "worker" && !(step.who === "worker" && step.selfTick)) return "forbidden";
  const ticks = { ...(row.ticks ?? {}) };
  if (done) ticks[key] ??= nowIso();
  else delete ticks[key];
  await d
    .update(fw)
    .set({ ticks, ...(!done && step.who === "worker" ? { completedAt: null } : {}) })
    .where(eq(fw.scribeId, scribeId));
  return "ok";
}

/** Starts (or restarts) a person on a path's published version: the default path when none is named. */
export async function startPath(d: DB, orgId: string, scribeId: string, pathId?: string): Promise<"ok" | "not_found" | "unpublished"> {
  await ensurePaths(d, orgId);
  const p = pathId ? await pathOf(d, orgId, pathId) : await d.select().from(paths).where(and(eq(paths.orgId, orgId), eq(paths.isDefault, true), isNull(paths.archivedAt))).get();
  if (!p) return "not_found";
  const v = await d.select({ id: versions.id }).from(versions).where(and(eq(versions.pathId, p.id), eq(versions.status, "published"))).get();
  if (!v) return "unpublished";
  await d
    .insert(fw)
    .values({ scribeId, orgId, pathId: p.id, versionId: v.id })
    .onConflictDoUpdate({ target: fw.scribeId, set: { ticks: {}, completedAt: null, startedAt: nowIso(), pathId: p.id, versionId: v.id } });
  return "ok";
}

/**
 * The trainer sign-off checklist for a trainee: the sign-off step of the version they're on, else
 * of the default path, else Settings > People (an org that removed the step keeps sign-offs working).
 */
export async function signoffFor(d: DB, orgId: string, scribeId: string): Promise<{ items: string[]; needed: number }> {
  await ensurePaths(d, orgId);
  const row = await d.select().from(fw).where(and(eq(fw.scribeId, scribeId), eq(fw.orgId, orgId))).get();
  const own = row ? await versionFor(d, orgId, row) : undefined;
  const fromOwn = own && stepsOf(own).find((s) => s.signoff)?.signoff;
  if (fromOwn) return fromOwn;
  return defaultSignoff(d, orgId);
}

export async function defaultSignoff(d: DB, orgId: string): Promise<{ items: string[]; needed: number }> {
  await ensurePaths(d, orgId);
  const v = await d
    .select({ steps: versions.steps })
    .from(versions)
    .innerJoin(paths, eq(paths.id, versions.pathId))
    .where(and(eq(versions.orgId, orgId), eq(paths.isDefault, true), eq(versions.status, "published")))
    .get();
  const step = v && stepsOf(v).find((s) => s.signoff)?.signoff;
  return step ?? signoffSettings(d, orgId);
}

/** Sign-off settings for many trainees at once (the Training page). */
export async function signoffsFor(d: DB, orgId: string, scribeIds: string[]): Promise<Map<string, { items: string[]; needed: number }>> {
  const out = new Map<string, { items: string[]; needed: number }>();
  if (!scribeIds.length) return out;
  const fallback = await defaultSignoff(d, orgId);
  const rows = await d.select({ scribeId: fw.scribeId, versionId: fw.versionId }).from(fw).where(and(eq(fw.orgId, orgId), inArray(fw.scribeId, scribeIds)));
  const vIds = [...new Set(rows.map((r) => versionIdOf(orgId, r)))];
  const vs = vIds.length ? await d.select({ id: versions.id, steps: versions.steps }).from(versions).where(inArray(versions.id, vIds)) : [];
  const byId = new Map(vs.map((v) => [v.id, stepsOf(v).find((s) => s.signoff)?.signoff ?? null]));
  for (const id of scribeIds) {
    const r = rows.find((x) => x.scribeId === id);
    out.set(id, (r && byId.get(versionIdOf(orgId, r))) || fallback);
  }
  return out;
}
