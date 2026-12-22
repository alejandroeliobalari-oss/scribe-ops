/**
 * Scribe directory and profiles (docs/adr/0023): who may edit which Scribe, applying edits,
 * Scribe Change Requests (send, approve, decline, withdraw), and the profile views for the
 * admin app and the scribe portal. Routes live in routes/scribe-profiles.ts and portal/extras.ts.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Context } from "hono";
import {
  allowed, canDecideScribeChange,
  canEditScribe,
  canSetScribeDivision,
  photoUrl,
  scribeChangeLines,
  scribeChangesFrom,
  ScribeChangeSet,
  type PortalDirectoryEntry,
  type PortalOnFile,
  type ScribeChangeField,
  type ScribeChangeRequestView,
  type ScribeProfileView,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { flagOn } from "../ops/flags";
import type { AppEnv, Bindings, SessionUser } from "../env";
import { OTHER_COMPANY_EMAIL, emailInOtherCompany } from "../company/email";

type C = Context<AppEnv>;
const { scribes, scribeDivisions, siteTrainings, sites, divisions, managerDivisions, users, shifts, providers, timeOffRequests: tor, scribeChangeRequests: scr } = schema;
const DAY_MS = 86_400_000;

type ScribeRow = typeof scribes.$inferSelect;

/** May the signed-in user edit this Scribe directly? Senior roles always; with the flag on, a Chief Scribe for Scribes in their Divisions. */
export async function mayEditScribe(c: C, scribeDivisionIds: string[]): Promise<boolean> {
  const u = c.var.user;
  if (allowed(u, "edit_directory")) return true;
  if (!(await flagOn(c, "scribe_profiles"))) return false;
  return canEditScribe(u.role, u.divisionIds, scribeDivisionIds);
}

export async function loadScribe(d: DB, orgId: string, id: string): Promise<ScribeRow | undefined> {
  return d.select().from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get();
}

/** A Scribe's Division ids (empty = senior roles only). */
export async function divisionIdsOf(d: DB, scribeId: string): Promise<string[]> {
  const rows = await d.select({ id: scribeDivisions.divisionId }).from(scribeDivisions).where(eq(scribeDivisions.scribeId, scribeId));
  return rows.map((r) => r.id).sort();
}

/** Division ids per Scribe, for lists. */
export async function divisionIdsBy(d: DB, scribeIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < scribeIds.length; i += 80) {
    const rows = await d.select().from(scribeDivisions).where(inArray(scribeDivisions.scribeId, scribeIds.slice(i, i + 80)));
    for (const r of rows) out.set(r.scribeId, [...(out.get(r.scribeId) ?? []), r.divisionId].sort());
  }
  return out;
}

/** True when every id is a Division of this org. */
export async function ownDivisions(d: DB, orgId: string, ids: string[]): Promise<boolean> {
  if (!ids.length) return true;
  const rows = await d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.orgId, orgId), inArray(divisions.id, ids)));
  return rows.length === new Set(ids).size;
}

/** Replace a Scribe's Divisions (senior roles only; check ownDivisions first). */
export async function replaceDivisions(d: DB, scribeId: string, ids: string[]): Promise<void> {
  await d.delete(scribeDivisions).where(eq(scribeDivisions.scribeId, scribeId));
  const unique = [...new Set(ids)];
  if (unique.length) await d.insert(scribeDivisions).values(unique.map((divisionId) => ({ scribeId, divisionId })));
}

async function divisionsNamed(d: DB, ids: string[]): Promise<{ id: string; name: string }[]> {
  if (!ids.length) return [];
  return d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(inArray(divisions.id, ids)).orderBy(asc(divisions.name));
}

/** Site ids that belong to the org, in the order given. */
export async function ownSiteIds(d: DB, orgId: string, siteIds: string[]): Promise<string[]> {
  if (siteIds.length === 0) return [];
  const rows = await d.select({ id: sites.id }).from(sites).where(and(eq(sites.orgId, orgId), inArray(sites.id, siteIds)));
  const ok = new Set(rows.map((r) => r.id));
  return siteIds.filter((id) => ok.has(id));
}

/** Replace a Scribe's Site Training; keeps the trained-on date of Sites already there. */
export async function replaceTrainings(d: DB, orgId: string, scribeId: string, siteIds: string[]): Promise<void> {
  const valid = await ownSiteIds(d, orgId, siteIds);
  const existing = await d.select().from(siteTrainings).where(eq(siteTrainings.scribeId, scribeId));
  const keep = new Set(valid);
  const toRemove = existing.filter((t) => !keep.has(t.siteId)).map((t) => t.siteId);
  const toAdd = valid.filter((s) => !existing.some((t) => t.siteId === s));
  if (toRemove.length) await d.delete(siteTrainings).where(and(eq(siteTrainings.scribeId, scribeId), inArray(siteTrainings.siteId, toRemove)));
  const today = new Date().toISOString().slice(0, 10);
  if (toAdd.length) await d.insert(siteTrainings).values(toAdd.map((siteId) => ({ scribeId, siteId, trainedOn: today })));
}

/** Apply field edits (not Site Training) to a Scribe. Changing the LDA by hand counts as a confirmation. */
export async function applyScribeFields(d: DB, orgId: string, current: ScribeRow, input: Partial<typeof scribes.$inferInsert>): Promise<void> {
  const set: Partial<typeof scribes.$inferInsert> = { ...input };
  if (input.workEmail) set.workEmail = input.workEmail.toLowerCase();
  if (input.lastDayAvailable !== undefined && input.lastDayAvailable !== current.lastDayAvailable) {
    set.ldaConfirmedAt = input.lastDayAvailable ? nowIso() : null;
  }
  delete set.id;
  delete set.orgId;
  if (Object.keys(set).length) await d.update(scribes).set(set).where(and(eq(scribes.id, current.id), eq(scribes.orgId, orgId)));
}

/** The Scribe as a ScribeChangeSet-shaped object, for diffs. */
async function currentValues(d: DB, row: ScribeRow): Promise<Record<ScribeChangeField, unknown>> {
  const t = await d.select({ siteId: siteTrainings.siteId }).from(siteTrainings).where(eq(siteTrainings.scribeId, row.id));
  return {
    name: row.name,
    workEmail: row.workEmail,
    personalEmail: row.personalEmail,
    phone: row.phone,
    startDate: row.startDate,
    lastDayAvailable: row.lastDayAvailable,
    active: row.active,
    soloFrom: row.soloFrom,
    onProbation: row.onProbation,
    languages: row.languages ?? [],
    gender: row.gender,
    siteIds: t.map((x) => x.siteId),
  };
}

/** Chief Scribes who manage any of these Divisions (not removed), once each. */
export async function chiefsOf(d: DB, orgId: string, divisionIds: string[]): Promise<{ userId: string; name: string }[]> {
  if (!divisionIds.length) return [];
  const rows = await d
    .selectDistinct({ userId: users.id, name: users.name })
    .from(managerDivisions)
    .innerJoin(users, eq(users.id, managerDivisions.userId))
    .where(and(inArray(managerDivisions.divisionId, divisionIds), eq(users.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  return rows;
}

// ---------------------------------------------------------------------------
// Change Requests.

export type CreateResult =
  | { ok: true; request: ScribeChangeRequestView }
  | { ok: false; status: 400 | 404 | 409; error: string; message?: string };

export async function createChangeRequest(
  env: Bindings,
  user: SessionUser,
  input: { scribeId: string; changes: ScribeChangeSet; note: string },
): Promise<CreateResult> {
  const d = db(env.DB);
  const row = await loadScribe(d, user.orgId, input.scribeId);
  if (!row) return { ok: false, status: 404, error: "not_found" };
  if (input.changes.siteIds) input.changes.siteIds = await ownSiteIds(d, user.orgId, input.changes.siteIds);
  const before = await currentValues(d, row);
  const changes = scribeChangesFrom(before, input.changes);
  if (Object.keys(changes).length === 0) return { ok: false, status: 400, error: "no_changes", message: "Nothing differs from what's on file." };
  if (changes.workEmail) {
    const taken = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, user.orgId), eq(scribes.workEmail, changes.workEmail))).get();
    if (taken && taken.id !== row.id) return { ok: false, status: 409, error: "duplicate_work_email" };
    if (await emailInOtherCompany(d, user.orgId, changes.workEmail)) return { ok: false, status: 409, error: "duplicate_work_email", message: OTHER_COMPANY_EMAIL };
  }
  const beforeSubset = Object.fromEntries(Object.keys(changes).map((k) => [k, before[k as ScribeChangeField] ?? null]));
  const id = newId("scq");
  await d.insert(scr).values({ id, orgId: user.orgId, scribeId: row.id, requestedBy: user.userId, changes, before: beforeSubset, note: input.note });
  const chiefs = await chiefsOf(d, user.orgId, await divisionIdsOf(d, row.id));
  await notify(env, {
    orgId: user.orgId,
    // The Chief Scribes of the Scribe's Divisions decide; with none, the senior roles do.
    to: chiefs.length ? { userIds: chiefs.map((x) => x.userId) } : SENIOR_MANAGERS,
    kind: "scribe_change_requested",
    title: `${user.name} asked to change ${row.name}`,
    body: scribeChangeLines(beforeSubset, changes).map((l) => l.label).join(", "),
    link: "/change-requests",
    dedupeKey: `scribe_change_requested:${id}`,
    exceptUserId: user.userId,
  });
  await emitLive(env, user.orgId, { entity: "scribe_change", id, op: "create" }).catch(() => undefined);
  const view = (await listChangeRequests(env, user, { id }))[0]!;
  return { ok: true, request: view };
}

export type DecideResult = { ok: true; request: ScribeChangeRequestView } | { ok: false; status: 403 | 404 | 409; error: string; message?: string };

export async function decideChangeRequest(env: Bindings, user: SessionUser, id: string, approve: boolean, note: string): Promise<DecideResult> {
  const d = db(env.DB);
  const req = await d.select().from(scr).where(and(eq(scr.id, id), eq(scr.orgId, user.orgId))).get();
  if (!req) return { ok: false, status: 404, error: "not_found" };
  if (req.status !== "pending") return { ok: false, status: 409, error: "already_decided" };
  const row = await loadScribe(d, user.orgId, req.scribeId);
  if (!row) return { ok: false, status: 404, error: "not_found" };
  // Decided by the Scribe's Divisions as they are now (they may have moved since).
  if (!canDecideScribeChange(user.role, user.divisionIds, { divisionIds: await divisionIdsOf(d, row.id) })) return { ok: false, status: 403, error: "forbidden" };
  if (approve) {
    const parsed = ScribeChangeSet.parse(req.changes);
    const { siteIds, ...fields } = parsed;
    if (fields.workEmail) {
      const taken = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, user.orgId), eq(scribes.workEmail, fields.workEmail))).get();
      if (taken && taken.id !== row.id) return { ok: false, status: 409, error: "duplicate_work_email" };
      if (await emailInOtherCompany(d, user.orgId, fields.workEmail)) return { ok: false, status: 409, error: "duplicate_work_email", message: OTHER_COMPANY_EMAIL };
    }
    await applyScribeFields(d, user.orgId, row, fields);
    if (siteIds) await replaceTrainings(d, user.orgId, row.id, siteIds);
  }
  // Only a still-pending request changes status (two approvers at once: the second gets 409).
  const res = await d
    .update(scr)
    .set({ status: approve ? "approved" : "declined", decidedBy: user.userId, decidedAt: nowIso(), decisionNote: note || null })
    .where(and(eq(scr.id, id), eq(scr.status, "pending")))
    .returning({ id: scr.id });
  if (!res[0]) return { ok: false, status: 409, error: "already_decided" };
  await notify(env, {
    orgId: user.orgId,
    to: { userIds: [req.requestedBy] },
    kind: "scribe_change_decided",
    title: `${user.name} ${approve ? "approved" : "declined"} your change to ${row.name}`,
    body: note || null,
    link: "/change-requests?box=sent",
    dedupeKey: `scribe_change_decided:${id}`,
    exceptUserId: user.userId,
  });
  await emitLive(env, user.orgId, { entity: "scribe_change", id, op: "update" }).catch(() => undefined);
  if (approve) await emitLive(env, user.orgId, { entity: "scribe", id: row.id, op: "update" }).catch(() => undefined);
  return { ok: true, request: (await listChangeRequests(env, user, { id }))[0]! };
}

export async function withdrawChangeRequest(env: Bindings, user: SessionUser, id: string): Promise<boolean> {
  const res = await db(env.DB)
    .update(scr)
    .set({ status: "withdrawn", decidedAt: nowIso() })
    .where(and(eq(scr.id, id), eq(scr.orgId, user.orgId), eq(scr.requestedBy, user.userId), eq(scr.status, "pending")))
    .returning({ id: scr.id });
  if (res[0]) await emitLive(env, user.orgId, { entity: "scribe_change", id, op: "update" }).catch(() => undefined);
  return !!res[0];
}

/**
 * Change Requests the user can see: ones they may decide, ones they sent, and (senior roles)
 * all of them. `box`: inbox = pending ones I may decide; sent = mine; all = everything visible.
 */
export async function listChangeRequests(
  env: Bindings,
  user: SessionUser,
  q: { box?: "inbox" | "sent" | "all"; scribeId?: string; id?: string } = {},
): Promise<ScribeChangeRequestView[]> {
  const d = db(env.DB);
  const where = [eq(scr.orgId, user.orgId)];
  if (q.id) where.push(eq(scr.id, q.id));
  if (q.scribeId) where.push(eq(scr.scribeId, q.scribeId));
  if (q.box === "sent") where.push(eq(scr.requestedBy, user.userId));
  if (q.box === "inbox") where.push(eq(scr.status, "pending"));
  const rows = await d
    .select({ r: scr, scribeName: scribes.name })
    .from(scr)
    .innerJoin(scribes, eq(scribes.id, scr.scribeId))
    .where(and(...where))
    .orderBy(desc(scr.createdAt))
    .limit(200);
  if (!rows.length) return [];
  const userIds = [...new Set(rows.flatMap(({ r }) => [r.requestedBy, r.decidedBy].filter((x): x is string => !!x)))];
  const names = new Map((await d.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds))).map((u) => [u.id, u.name]));
  const divsBy = await divisionIdsBy(d, [...new Set(rows.map(({ r }) => r.scribeId))]);
  const divs = new Map((await d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, user.orgId))).map((x) => [x.id, x.name]));
  const siteName = new Map((await d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, user.orgId))).map((x) => [x.id, x.name]));
  const out: ScribeChangeRequestView[] = [];
  for (const { r, scribeName } of rows) {
    const scribeDivisionIds = divsBy.get(r.scribeId) ?? [];
    const decider = canDecideScribeChange(user.role, user.divisionIds, { divisionIds: scribeDivisionIds });
    const mine = r.requestedBy === user.userId;
    // A Chief Scribe sees only requests they sent or may decide.
    if (!decider && !mine && user.role === "chief_scribe") continue;
    if (q.box === "inbox" && !decider) continue;
    const changes = r.changes as ScribeChangeSet;
    out.push({
      id: r.id,
      scribeId: r.scribeId,
      scribeName,
      divisionNames: scribeDivisionIds.map((id) => divs.get(id) ?? "").filter(Boolean).sort(),
      requestedBy: { userId: r.requestedBy, name: names.get(r.requestedBy) ?? "Someone" },
      changes,
      lines: scribeChangeLines(r.before as Record<string, unknown>, changes, (id) => siteName.get(id) ?? "Removed site"),
      note: r.note,
      status: r.status,
      decidedBy: r.decidedBy ? { userId: r.decidedBy, name: names.get(r.decidedBy) ?? "Someone" } : null,
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      createdAt: r.createdAt,
      canDecide: r.status === "pending" && decider,
      mine,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Profiles.

export async function scribeProfile(c: C, id: string, now = new Date()): Promise<ScribeProfileView | null> {
  const d = db(c.env.DB);
  const u = c.var.user;
  const row = await loadScribe(d, u.orgId, id);
  if (!row) return null;
  const divisionIds = await divisionIdsOf(d, id);
  const trained = await d
    .select({ id: sites.id, name: sites.name, trainedOn: siteTrainings.trainedOn })
    .from(siteTrainings)
    .innerJoin(sites, eq(sites.id, siteTrainings.siteId))
    .where(eq(siteTrainings.scribeId, id))
    .orderBy(asc(sites.name));
  const nowIsoStr = now.toISOString();
  const upcoming = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, siteName: sites.name, providerName: providers.name })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(shifts.orgId, u.orgId), eq(shifts.scribeId, id), eq(shifts.status, "assigned"), gte(shifts.endsAt, nowIsoStr)))
    .orderBy(asc(shifts.startsAt))
    .limit(8);
  const since30 = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const worked = await d
    .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt })
    .from(shifts)
    .where(and(eq(shifts.orgId, u.orgId), eq(shifts.scribeId, id), eq(shifts.status, "assigned"), gte(shifts.startsAt, since30), lt(shifts.endsAt, nowIsoStr)));
  const today = nowIsoStr.slice(0, 10);
  const since90 = new Date(now.getTime() - 90 * DAY_MS).toISOString().slice(0, 10);
  const in90 = new Date(now.getTime() + 90 * DAY_MS).toISOString().slice(0, 10);
  const callOuts = await d
    .select({ n: sql<number>`count(*)` })
    .from(tor)
    .where(and(eq(tor.orgId, u.orgId), eq(tor.scribeId, id), eq(tor.notice, "call_out"), gte(tor.startDate, since90), inArray(tor.status, ["approved", "finding_coverage"])))
    .get();
  const timeOff = await d
    .select({ startDate: tor.startDate, endDate: tor.endDate })
    .from(tor)
    .where(and(eq(tor.orgId, u.orgId), eq(tor.scribeId, id), eq(tor.status, "approved"), gte(tor.endDate, today), lt(tor.startDate, in90)))
    .orderBy(asc(tor.startDate));
  const pending = await d
    .select({ n: sql<number>`count(*)` })
    .from(scr)
    .where(and(eq(scr.orgId, u.orgId), eq(scr.scribeId, id), eq(scr.status, "pending")))
    .get();
  const hours = worked.reduce((h, s) => h + Math.max(0, Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000, 0);
  return {
    id: row.id,
    name: row.name,
    photoUrl: photoUrl(row.id, row.photoUpdatedAt),
    workEmail: row.workEmail,
    personalEmail: row.personalEmail,
    phone: row.phone,
    startDate: row.startDate,
    lastDayAvailable: row.lastDayAvailable,
    ldaConfirmedAt: row.ldaConfirmedAt,
    active: row.active,
    soloFrom: row.soloFrom,
    onProbation: row.onProbation,
    probationReason: row.probationReason,
    employeeId: row.employeeId,
    languages: row.languages ?? [],
    gender: row.gender,
    skills: row.skills ?? [],
    onboardingStage: row.onboardingStage,
    hasSignedIn: !!row.userId,
    divisions: await divisionsNamed(d, divisionIds),
    divisionChiefs: await chiefsOf(d, u.orgId, divisionIds),
    sites: trained.map((t) => ({ id: t.id, name: t.name, trainedOn: t.trainedOn })),
    upcomingShifts: upcoming,
    stats: { shifts30d: worked.length, hours30d: Math.round(hours * 10) / 10, callOuts90d: callOuts?.n ?? 0, upcomingTimeOff: timeOff },
    pendingRequests: pending?.n ?? 0,
    canEdit: await mayEditScribe(c, divisionIds),
    canSetDivision: canSetScribeDivision(u.role),
  };
}

/** The portal directory: active Scribes, nothing personal. */
export async function portalDirectory(env: Bindings, orgId: string, myScribeId: string | null): Promise<PortalDirectoryEntry[]> {
  const d = db(env.DB);
  const rows = await d
    .select({ id: scribes.id, name: scribes.name, workEmail: scribes.workEmail, phone: scribes.phone, phoneHidden: scribes.phoneHidden, languages: scribes.languages, photoUpdatedAt: scribes.photoUpdatedAt })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true)))
    .orderBy(asc(scribes.name));
  const trained = rows.length
    ? await d
        .select({ scribeId: siteTrainings.scribeId, name: sites.name })
        .from(siteTrainings)
        .innerJoin(sites, eq(sites.id, siteTrainings.siteId))
        .where(eq(sites.orgId, orgId))
        .orderBy(asc(sites.name))
    : [];
  const divsBy = await divisionIdsBy(d, rows.map((r) => r.id));
  const names = new Map((await d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, orgId))).map((x) => [x.id, x.name]));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    workEmail: r.workEmail,
    // Shown to colleagues unless the Scribe hid it; always shown on their own row.
    phone: r.phoneHidden && r.id !== myScribeId ? null : r.phone,
    divisionNames: (divsBy.get(r.id) ?? []).map((id) => names.get(id) ?? "").filter(Boolean).sort(),
    siteNames: trained.filter((t) => t.scribeId === r.id).map((t) => t.name),
    languages: r.languages ?? [],
    me: r.id === myScribeId,
    photoUrl: photoUrl(r.id, r.photoUpdatedAt),
  }));
}

/** What's on file about the signed-in Scribe (read-only). */
export async function portalOnFile(env: Bindings, orgId: string, scribeId: string): Promise<PortalOnFile | null> {
  const d = db(env.DB);
  const row = await loadScribe(d, orgId, scribeId);
  if (!row) return null;
  const divisionIds = await divisionIdsOf(d, scribeId);
  const trained = await d
    .select({ name: sites.name, trainedOn: siteTrainings.trainedOn })
    .from(siteTrainings)
    .innerJoin(sites, eq(sites.id, siteTrainings.siteId))
    .where(eq(siteTrainings.scribeId, scribeId))
    .orderBy(asc(sites.name));
  const chiefList = await chiefsOf(d, orgId, divisionIds);
  const phones = new Map(
    chiefList.length
      ? (
          await d
            .select({ userId: schema.notificationPrefs.userId, phone: schema.notificationPrefs.smsPhone })
            .from(schema.notificationPrefs)
            // Always shown to the chief's own scribes, so they can text them (Ale, issue #67).
            .where(inArray(schema.notificationPrefs.userId, chiefList.map((x) => x.userId)))
        ).map((p) => [p.userId, p.phone] as const)
      : [],
  );
  return {
    name: row.name,
    workEmail: row.workEmail,
    employeeId: row.employeeId,
    divisionNames: (await divisionsNamed(d, divisionIds)).map((x) => x.name),
    chiefs: chiefList.map((x) => x.name),
    chiefContacts: chiefList.map((x) => ({ name: x.name, phone: phones.get(x.userId) ?? null })),
    startDate: row.startDate,
    soloFrom: row.soloFrom,
    lastDayAvailable: row.lastDayAvailable,
    onProbation: row.onProbation,
    languages: row.languages ?? [],
    skills: row.skills ?? [],
    sites: trained,
  };
}
