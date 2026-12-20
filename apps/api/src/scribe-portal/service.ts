/**
 * Scribe portal, round two (workstream 3, docs/adr/0027): data access for handoff notes,
 * documents, the pulse, the exit survey, work history, photos, the pay calendar and settings.
 * Every query filters on org_id. Rules live in packages/shared/src/scribe-portal.ts.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  DEFAULT_PORTAL_SETTINGS,
  EXIT_SURVEY_GRACE_DAYS,
  HANDOFF_WORKED_DAYS,
  addDays,
  cutoffAt,
  exitSurveyDue,
  firstName,
  hoursBetween,
  payCalendar,
  pulseGroup,
  pulsePeriodOf,
  summarizeExitSurveys,
  zonedParts,
  type ExitSurveyInput,
  type ExitSurveyRow,
  type ExitSurveySummary,
  type HandoffNoteView,
  type MyExitSurvey,
  type MyHandoffProvider,
  type MyPulse,
  type PayCalendar,
  type PortalDocumentInput,
  type PortalDocumentView,
  type PortalSettings,
  type PulseMonthResult,
  type WorkHistory,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { dateIn } from "../assistant/util";
import { getTimeOffRules } from "../portal/rules";
import { published } from "../shifts/published";
import { divisionIdsOf } from "../scribe-profiles/service";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, handoffNotes: notes, portalDocuments: docs, pulseQuestions, pulseTallies, pulseResponders, exitSurveys, scribePhotos, attendanceRecords, divisions } = schema;

// ---- Settings --------------------------------------------------------------

export async function getPortalSettings(d: DB, orgId: string): Promise<PortalSettings> {
  const row = await d.select().from(schema.portalSettings).where(eq(schema.portalSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_PORTAL_SETTINGS;
  const { orgId: _o, updatedAt: _u, ...s } = row;
  return s;
}

export async function savePortalSettings(d: DB, orgId: string, s: PortalSettings): Promise<void> {
  const set = { ...s, updatedAt: nowIso() };
  await d.insert(schema.portalSettings).values({ orgId, ...set }).onConflictDoUpdate({ target: schema.portalSettings.orgId, set });
}

// ---- POR1 Handoff notes ----------------------------------------------------

/** Providers this Scribe worked with in the last HANDOFF_WORKED_DAYS days or is scheduled with, and the last day worked. */
export async function myProviders(d: DB, orgId: string, scribeId: string, now = new Date()): Promise<Map<string, { name: string; lastWorked: string | null }>> {
  const zone = await orgZone(d, orgId);
  const since = new Date(now.getTime() - HANDOFF_WORKED_DAYS * 86_400_000).toISOString();
  const rows = await d
    .select({ providerId: shifts.providerId, name: providers.name, startsAt: shifts.startsAt, endsAt: shifts.endsAt })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), ne(shifts.status, "cancelled"), published(), gte(shifts.endsAt, since)))
    .limit(500);
  const out = new Map<string, { name: string; lastWorked: string | null }>();
  const nowIsoStr = now.toISOString();
  for (const r of rows) {
    const cur = out.get(r.providerId) ?? { name: r.name, lastWorked: null };
    if (r.endsAt <= nowIsoStr) {
      const day = dateIn(new Date(r.startsAt), zone);
      if (!cur.lastWorked || day > cur.lastWorked) cur.lastWorked = day;
    }
    out.set(r.providerId, cur);
  }
  return out;
}

type NoteRow = typeof notes.$inferSelect & { providerName: string; authorName: string };

function noteView(r: NoteRow, viewer: { scribeId: string | null; manager: boolean }): HandoffNoteView {
  return {
    id: r.id,
    providerId: r.providerId,
    providerName: r.providerName,
    scribeId: r.scribeId,
    authorName: viewer.manager ? r.authorName : firstName(r.authorName),
    body: r.body,
    mine: r.scribeId === viewer.scribeId,
    hidden: !!r.hiddenAt,
    hiddenByName: viewer.manager ? r.hiddenByName : null,
    updatedAt: r.updatedAt,
  };
}

const noteSelect = {
  id: notes.id,
  orgId: notes.orgId,
  providerId: notes.providerId,
  scribeId: notes.scribeId,
  body: notes.body,
  hiddenAt: notes.hiddenAt,
  hiddenBy: notes.hiddenBy,
  hiddenByName: notes.hiddenByName,
  updatedAt: notes.updatedAt,
  createdAt: notes.createdAt,
  providerName: providers.name,
  authorName: scribes.name,
};

/** Tips about one Provider: Scribes see the visible ones plus their own; managers see all. */
export async function notesForProvider(d: DB, orgId: string, providerId: string, viewer: { scribeId: string | null; manager: boolean }): Promise<HandoffNoteView[]> {
  const rows = await d
    .select(noteSelect)
    .from(notes)
    .innerJoin(providers, eq(providers.id, notes.providerId))
    .innerJoin(scribes, eq(scribes.id, notes.scribeId))
    .where(and(eq(notes.orgId, orgId), eq(notes.providerId, providerId)))
    .orderBy(desc(notes.updatedAt))
    .limit(50);
  return rows.filter((r) => viewer.manager || !r.hiddenAt || r.scribeId === viewer.scribeId).map((r) => noteView(r, viewer));
}

/** Managers' list: newest first, limited to Providers in scope. */
export async function notesForManagers(d: DB, orgId: string, scope: "all" | string[], opts: { providerId?: string; hiddenOnly?: boolean }): Promise<HandoffNoteView[]> {
  if (scope !== "all" && !scope.length) return [];
  const rows = await d
    .select(noteSelect)
    .from(notes)
    .innerJoin(providers, eq(providers.id, notes.providerId))
    .innerJoin(scribes, eq(scribes.id, notes.scribeId))
    .where(
      and(
        eq(notes.orgId, orgId),
        scope === "all" ? undefined : inArray(notes.providerId, scope),
        opts.providerId ? eq(notes.providerId, opts.providerId) : undefined,
        opts.hiddenOnly ? sql`${notes.hiddenAt} is not null` : undefined,
      ),
    )
    .orderBy(desc(notes.updatedAt))
    .limit(200);
  return rows.map((r) => noteView(r, { scribeId: null, manager: true }));
}

export async function myHandoffProviders(d: DB, orgId: string, scribeId: string): Promise<MyHandoffProvider[]> {
  const mine = await myProviders(d, orgId, scribeId);
  if (!mine.size) return [];
  const rows = await d
    .select(noteSelect)
    .from(notes)
    .innerJoin(providers, eq(providers.id, notes.providerId))
    .innerJoin(scribes, eq(scribes.id, notes.scribeId))
    .where(and(eq(notes.orgId, orgId), eq(notes.scribeId, scribeId)));
  const byProvider = new Map(rows.map((r) => [r.providerId, noteView(r, { scribeId, manager: false })]));
  return [...mine]
    .map(([providerId, p]) => ({ providerId, providerName: p.name, lastWorked: p.lastWorked, note: byProvider.get(providerId) ?? null }))
    .sort((a, b) => (b.lastWorked ?? "9999").localeCompare(a.lastWorked ?? "9999") || a.providerName.localeCompare(b.providerName));
}

export async function saveMyNote(d: DB, orgId: string, scribeId: string, providerId: string, body: string): Promise<string> {
  const existing = await d.select({ id: notes.id }).from(notes).where(and(eq(notes.orgId, orgId), eq(notes.providerId, providerId), eq(notes.scribeId, scribeId))).get();
  if (existing) {
    // An edit keeps a chief's hide: changing the words doesn't put a hidden tip back.
    await d.update(notes).set({ body, updatedAt: nowIso() }).where(eq(notes.id, existing.id));
    return existing.id;
  }
  const id = newId("hnt");
  await d.insert(notes).values({ id, orgId, providerId, scribeId, body });
  return id;
}

// ---- POR5 Document centre --------------------------------------------------

const docView = (r: typeof docs.$inferSelect, withBody: boolean): PortalDocumentView => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  category: r.category,
  url: r.url,
  summary: r.summary,
  ...(withBody ? { body: r.body } : {}),
  pinned: r.pinned,
  updatedAt: r.updatedAt,
  updatedByName: r.updatedByName,
});

export async function listDocuments(d: DB, orgId: string, withBody = false): Promise<PortalDocumentView[]> {
  const rows = await d
    .select()
    .from(docs)
    .where(and(eq(docs.orgId, orgId), isNull(docs.archivedAt)))
    .orderBy(desc(docs.pinned), asc(docs.category), asc(docs.title));
  return rows.map((r) => docView(r, withBody));
}

export async function getDocument(d: DB, orgId: string, id: string): Promise<PortalDocumentView | null> {
  const row = await d.select().from(docs).where(and(eq(docs.orgId, orgId), eq(docs.id, id), isNull(docs.archivedAt))).get();
  return row ? docView(row, true) : null;
}

export function documentValues(input: PortalDocumentInput) {
  return {
    kind: input.kind,
    title: input.title,
    category: input.category,
    url: input.kind === "link" ? input.url : null,
    body: input.kind === "page" ? input.body : null,
    summary: input.summary ?? null,
    pinned: input.pinned ?? false,
  };
}

// ---- POR7 Pulse -------------------------------------------------------------

/** This month's question, made from the settings the first time anyone needs it. */
export async function currentQuestion(d: DB, orgId: string, settings: PortalSettings, now = new Date()): Promise<{ id: string; period: string; question: string }> {
  const zone = await orgZone(d, orgId);
  const period = pulsePeriodOf(dateIn(now, zone));
  const found = await d.select().from(pulseQuestions).where(and(eq(pulseQuestions.orgId, orgId), eq(pulseQuestions.period, period))).get();
  if (found) return found;
  await d.insert(pulseQuestions).values({ id: newId("plq"), orgId, period, question: settings.pulseQuestion }).onConflictDoNothing();
  return (await d.select().from(pulseQuestions).where(and(eq(pulseQuestions.orgId, orgId), eq(pulseQuestions.period, period))).get())!;
}

export async function myPulse(d: DB, orgId: string, scribeId: string, now = new Date()): Promise<MyPulse | null> {
  const settings = await getPortalSettings(d, orgId);
  if (!settings.pulseOn) return null;
  const q = await currentQuestion(d, orgId, settings, now);
  const answered = !!(await d.select().from(pulseResponders).where(and(eq(pulseResponders.questionId, q.id), eq(pulseResponders.scribeId, scribeId))).get());
  return { questionId: q.id, period: q.period, question: q.question, answered };
}

/** Records one answer: the responder (no score) and +1 on each of the Scribe's Division tallies and the org total ("*"). */
export async function answerPulse(d: DB, orgId: string, scribeId: string, score: number, now = new Date()): Promise<"ok" | "off" | "already"> {
  const settings = await getPortalSettings(d, orgId);
  if (!settings.pulseOn) return "off";
  const q = await currentQuestion(d, orgId, settings, now);
  const claimed = await d.insert(pulseResponders).values({ questionId: q.id, scribeId }).onConflictDoNothing().returning({ q: pulseResponders.questionId });
  if (!claimed[0]) return "already";
  const divs = await divisionIdsOf(d, scribeId);
  const keys = ["*", ...(divs.length ? divs : [""])];
  for (const divisionId of keys) {
    await d
      .insert(pulseTallies)
      .values({ questionId: q.id, divisionId, score, count: 1 })
      .onConflictDoUpdate({ target: [pulseTallies.questionId, pulseTallies.divisionId, pulseTallies.score], set: { count: sql`${pulseTallies.count} + 1` } });
  }
  return "ok";
}

/** Results for the last `months` months. `divisionScope` null = every Division (senior roles). */
export async function pulseResults(d: DB, orgId: string, divisionScope: string[] | null, months: number): Promise<PulseMonthResult[]> {
  const settings = await getPortalSettings(d, orgId);
  const qs = await d.select().from(pulseQuestions).where(eq(pulseQuestions.orgId, orgId)).orderBy(desc(pulseQuestions.period)).limit(months);
  if (!qs.length) return [];
  const tallies = await d.select().from(pulseTallies).where(inArray(pulseTallies.questionId, qs.map((q) => q.id)));
  const names = new Map((await d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, orgId))).map((x) => [x.id, x.name]));
  return qs.map((q) => {
    const mine = tallies.filter((t) => t.questionId === q.id);
    const keys = [...new Set(mine.map((t) => t.divisionId))].filter((k) => k !== "*" && (divisionScope === null ? true : divisionScope.includes(k)));
    const tally = (key: string) => Object.fromEntries(mine.filter((t) => t.divisionId === key).map((t) => [t.score, t.count]));
    const groups = [
      pulseGroup("all", "Everyone", tally("*"), settings.pulseMinGroup),
      ...keys
        .map((k) => pulseGroup(k || null, k ? (names.get(k) ?? "Former division") : "No division", tally(k), settings.pulseMinGroup))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ];
    return { period: q.period, question: q.question, minGroup: settings.pulseMinGroup, groups };
  });
}

// ---- POR8 Exit survey -------------------------------------------------------

export async function myExitSurvey(d: DB, orgId: string, scribeId: string, now = new Date()): Promise<MyExitSurvey> {
  const zone = await orgZone(d, orgId);
  const settings = await getPortalSettings(d, orgId);
  const s = await d.select({ lastDayAvailable: scribes.lastDayAvailable, ldaConfirmedAt: scribes.ldaConfirmedAt }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.id, scribeId))).get();
  if (!s || !settings.exitSurveyOn) return { due: false, lastDayAvailable: null };
  const answered = (await d.select({ lda: exitSurveys.lastDayAvailable }).from(exitSurveys).where(eq(exitSurveys.scribeId, scribeId))).map((r) => r.lda);
  return { due: exitSurveyDue(s, dateIn(now, zone), answered), lastDayAvailable: s.lastDayAvailable };
}

export async function saveExitSurvey(d: DB, orgId: string, scribeId: string, lda: string, input: ExitSurveyInput): Promise<boolean> {
  const row = input.declined
    ? { declined: true }
    : { declined: false, reason: input.reason, recommend: input.recommend, change: input.change?.trim() || null };
  const res = await d
    .insert(exitSurveys)
    .values({ id: newId("exs"), orgId, scribeId, lastDayAvailable: lda, ...row })
    .onConflictDoNothing()
    .returning({ id: exitSurveys.id });
  return !!res[0];
}

/** `visible`: the Scribes this manager may see (the client wall, docs/adr/0035); "all" for everyone. */
export async function exitSurveySummary(d: DB, orgId: string, since: string, visible: "all" | Set<string> = "all"): Promise<ExitSurveySummary> {
  const all = await d
    .select({
      id: exitSurveys.id,
      scribeId: exitSurveys.scribeId,
      scribeName: scribes.name,
      lastDayAvailable: exitSurveys.lastDayAvailable,
      declined: exitSurveys.declined,
      reason: exitSurveys.reason,
      recommend: exitSurveys.recommend,
      change: exitSurveys.change,
      createdAt: exitSurveys.createdAt,
    })
    .from(exitSurveys)
    .innerJoin(scribes, eq(scribes.id, exitSurveys.scribeId))
    .where(and(eq(exitSurveys.orgId, orgId), gte(exitSurveys.createdAt, since)))
    .orderBy(desc(exitSurveys.createdAt))
    .limit(500);
  const rows = visible === "all" ? all : all.filter((r) => visible.has(r.scribeId));
  const answered: ExitSurveyRow[] = rows
    .filter((r) => !r.declined && r.reason && r.recommend)
    .map((r) => ({ id: r.id, scribeId: r.scribeId, scribeName: r.scribeName, lastDayAvailable: r.lastDayAvailable, reason: r.reason!, recommend: r.recommend!, change: r.change, createdAt: r.createdAt }));
  return summarizeExitSurveys(answered, rows.filter((r) => r.declined).length);
}

/** Scribes the exit survey should be offered to now: confirmed LDA, not yet answered, within the grace days. */
export async function exitSurveyCandidates(d: DB, orgId: string, today: string): Promise<{ id: string; lastDayAvailable: string }[]> {
  const rows = await d
    .select({ id: scribes.id, lastDayAvailable: scribes.lastDayAvailable, ldaConfirmedAt: scribes.ldaConfirmedAt })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), sql`${scribes.lastDayAvailable} is not null`, sql`${scribes.ldaConfirmedAt} is not null`, gte(scribes.lastDayAvailable, addDays(today, -EXIT_SURVEY_GRACE_DAYS))))
    .limit(200);
  if (!rows.length) return [];
  const answered = await d.select({ scribeId: exitSurveys.scribeId, lda: exitSurveys.lastDayAvailable }).from(exitSurveys).where(inArray(exitSurveys.scribeId, rows.map((r) => r.id)));
  return rows
    .filter((r) => exitSurveyDue(r, today, answered.filter((a) => a.scribeId === r.id).map((a) => a.lda)))
    .map((r) => ({ id: r.id, lastDayAvailable: r.lastDayAvailable! }));
}

// ---- POR10 Work history -------------------------------------------------------

export async function workHistory(d: DB, orgId: string, scribeId: string, from: string, to: string): Promise<WorkHistory> {
  // A day of slack either side for time zones; rows are filtered on the Site-local date below.
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      remote: shifts.remote,
      providerName: providers.name,
      siteName: sites.name,
      tz: sites.timezone,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.scribeId, scribeId),
        eq(shifts.status, "assigned"),
        published(),
        gte(shifts.startsAt, `${addDays(from, -1)}T00:00:00.000Z`),
        lt(shifts.startsAt, `${addDays(to, 2)}T00:00:00.000Z`),
        lt(shifts.startsAt, nowIso()),
      ),
    )
    .orderBy(asc(shifts.startsAt))
    .limit(1000);
  const punches = rows.length
    ? await d
        .select({ shiftId: attendanceRecords.shiftId, in: attendanceRecords.clockInAt, out: attendanceRecords.clockOutAt })
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.orgId, orgId), eq(attendanceRecords.scribeId, scribeId), gte(attendanceRecords.clockInAt, `${addDays(from, -1)}T00:00:00.000Z`)))
    : [];
  const clocked = new Map<string, number>();
  for (const p of punches) if (p.shiftId && p.in && p.out) clocked.set(p.shiftId, (clocked.get(p.shiftId) ?? 0) + hoursBetween(p.in, p.out));
  const out = rows
    .map((r) => {
      const s = zonedParts(r.startsAt, r.tz);
      const e = zonedParts(r.endsAt, r.tz);
      return {
        date: s.date,
        providerName: r.providerName,
        siteName: r.siteName,
        start: s.time,
        end: e.time,
        scheduledHours: hoursBetween(r.startsAt, r.endsAt),
        clockedHours: clocked.has(r.id) ? Math.round(clocked.get(r.id)! * 100) / 100 : null,
        remote: r.remote,
      };
    })
    .filter((r) => r.date >= from && r.date <= to);
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    from,
    to,
    rows: out,
    totalScheduled: round(out.reduce((a, r) => a + r.scheduledHours, 0)),
    totalClocked: round(out.reduce((a, r) => a + (r.clockedHours ?? 0), 0)),
  };
}

// ---- POR11 Photos -------------------------------------------------------------

export async function setPhoto(d: DB, orgId: string, scribeId: string, dataUrl: string | null): Promise<string | null> {
  const at = nowIso();
  if (dataUrl === null) {
    await d.delete(scribePhotos).where(and(eq(scribePhotos.orgId, orgId), eq(scribePhotos.scribeId, scribeId)));
    await d.update(scribes).set({ photoUpdatedAt: null }).where(and(eq(scribes.orgId, orgId), eq(scribes.id, scribeId)));
    return null;
  }
  await d.insert(scribePhotos).values({ scribeId, orgId, dataUrl, updatedAt: at }).onConflictDoUpdate({ target: scribePhotos.scribeId, set: { dataUrl, updatedAt: at } });
  await d.update(scribes).set({ photoUpdatedAt: at }).where(and(eq(scribes.orgId, orgId), eq(scribes.id, scribeId)));
  return at;
}

export async function getPhoto(d: DB, orgId: string, scribeId: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const row = await d.select({ dataUrl: scribePhotos.dataUrl }).from(scribePhotos).where(and(eq(scribePhotos.orgId, orgId), eq(scribePhotos.scribeId, scribeId))).get();
  if (!row) return null;
  const m = row.dataUrl.match(/^data:(image\/(?:jpeg|webp|png));base64,(.+)$/);
  if (!m) return null;
  const bin = atob(m[2]!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: m[1]! };
}

// ---- POR12 Pay calendar -------------------------------------------------------

export async function payCalendarFor(d: DB, orgId: string, now = new Date()): Promise<PayCalendar> {
  const zone = await orgZone(d, orgId);
  const [rules, settings] = await Promise.all([getTimeOffRules(d, orgId), getPortalSettings(d, orgId)]);
  const today = dateIn(now, zone);
  return { periods: payCalendar(today, rules, settings.payDayOffset, 6, (end) => cutoffAt(end, zone)), payDayOffset: settings.payDayOffset };
}
