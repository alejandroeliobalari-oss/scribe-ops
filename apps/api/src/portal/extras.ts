/**
 * Scribe portal extras (workstream 5), mounted into /api/portal by routes/portal.ts. Plain
 * JSON for the future phone apps (docs/adr/0009). Every route acts on the signed-in Scribe.
 *
 *   GET    /profile                   my contact details, preferences and calendar feed URL
 *   PATCH  /profile                   { phone, personalEmail, phoneHidden? } (POR5; phoneHidden: docs/adr/0023)
 *   PUT    /preferences               ScribePreferences (POR3)
 *   POST   /calendar-feed             turn on, or reset, my private calendar feed (POR1)
 *   DELETE /calendar-feed             turn it off
 *   GET    /sites                     Site names, for the preferences picker
 *   GET    /prep                      prep card for my next Shift (POR2, POR9)
 *   GET    /documents/:id             a preference document of a Provider I work with (POR2)
 *   GET    /hours                     hours this week and pay period (POR4)
 *   GET    /training                  training progress (POR7)
 *   GET    /stats                     my record, last 90 days (POR10)
 *   GET    /kudos                     thank-yous from managers (POR11)
 *   GET    /unavailability            my Recurring Unavailability (OFF6)
 *   POST   /unavailability            add one
 *   DELETE /unavailability/:id
 *   POST   /time-off/preview          { startDate, endDate } what a request would do (OFF1)
 *   GET    /time-off/rules            notice and Call-out windows, upcoming blackouts
 *   GET    /directory                 active colleagues, nothing personal (scribe_profiles flag, docs/adr/0023)
 *   GET    /on-file                   everything on file about me, read-only (scribe_profiles flag)
 */
import { flagOn } from "../ops/flags";
import { preferenceUpdated } from "@scribe-ops/shared";
import { lastShiftEndWith } from "../attendance/providers";
import { Hono, type Context } from "hono";
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  addDays,
  parsePreferences,
  payPeriodOf,
  PortalProfileInput,
  RecurringUnavailabilityInput,
  RELIABILITY_DAYS,
  ScribePreferences,
  sundayOf,
  TimeOffPreviewInput,
  zonedParts,
  type KudosView,
  type PortalHours,
  type PortalProfile,
  type PrepCard,
  type ReliabilityStats,
  type TrainingProgress,
} from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { newToken } from "../auth/session";
import { dateIn} from "../assistant/util";
import { setActivity } from "../activity/middleware";
import { shiftLabel } from "../activity/record";
import { getScheduleSettings } from "../shifts/warnings";
import { leaveSteps, previewTimeOff } from "../time-off/service";
import { portalDirectory, portalOnFile } from "../scribe-profiles/service";
import { getTimeOffRules, listBlackouts } from "./rules";
import type { AppEnv } from "../env";
import { visibleScribeIds, visibleSiteIds } from "../clients/wall";
import { approvedPoints } from "../leadership/preferences";
import { published } from "../shifts/published";
import { orgZone } from "../org-zone";

const { scribes, shifts, sites, providers, preferenceDocuments: docs, kudos, recurringUnavailability: ru, timeOffRequests: tor, shiftRequests: reqs } = schema;
type C = Context<AppEnv>;
const DAY_MS = 86_400_000;

const notFound = (c: C) => c.json({ error: "not_found" }, 404);
function me(c: C): string | null {
  return c.var.user.scribeId;
}
const live = (c: C, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id, op: "update" }));

/** Public URL of a calendar feed (served by portal/feed.ts). */
export const feedUrl = (apiUrl: string, token: string) => `${apiUrl.replace(/\/$/, "")}/api/feeds/scribe/${token}.ics`;

async function profile(c: C, scribeId: string): Promise<PortalProfile | null> {
  const s = await db(c.env.DB)
    .select({ name: scribes.name, workEmail: scribes.workEmail, phone: scribes.phone, phoneHidden: scribes.phoneHidden, personalEmail: scribes.personalEmail, preferences: scribes.preferences, token: scribes.calendarFeedToken })
    .from(scribes)
    .where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)))
    .get();
  if (!s) return null;
  return {
    name: s.name,
    workEmail: s.workEmail,
    phone: s.phone,
    phoneHidden: s.phoneHidden,
    personalEmail: s.personalEmail,
    preferences: parsePreferences(s.preferences),
    calendarFeedUrl: s.token ? feedUrl(c.env.API_URL, s.token) : null,
  };
}

/** My assigned Shifts whose Site-local date falls in [from, to]. */
async function myShiftsBetween(d: DB, orgId: string, scribeId: string, from: string, to: string) {
  const zone = await orgZone(d, orgId);
  const rows = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.scribeId, scribeId),
        eq(shifts.status, "assigned"),
        published(),
        gte(shifts.startsAt, `${addDays(from, -1)}T00:00:00`),
        lt(shifts.startsAt, `${addDays(to, 2)}T00:00:00`),
      ),
    );
  return rows.filter((r) => {
    const day = zonedParts(r.startsAt, r.tz || zone).date;
    return day >= from && day <= to;
  });
}
const hoursOf = (s: { startsAt: string; endsAt: string }) => Math.max(0, Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;
const round1 = (n: number) => Math.round(n * 10) / 10;

export const portalExtraRoutes = new Hono<AppEnv>()
  // ---- Scribe directory and what's on file (docs/adr/0023) -------------------
  .get("/directory", async (c) => {
    if (!me(c) || !(await flagOn(c, "scribe_profiles"))) return notFound(c);
    // The client wall (docs/adr/0035): only Scribes who share a Client with me.
    const [all, seen] = await Promise.all([portalDirectory(c.env, c.var.user.orgId, me(c)), visibleScribeIds(db(c.env.DB), c.var.user)]);
    return c.json(seen === "all" ? all : all.filter((s) => seen.has(s.id)));
  })
  .get("/on-file", async (c) => {
    const scribeId = me(c);
    if (!scribeId || !(await flagOn(c, "scribe_profiles"))) return notFound(c);
    const p = await portalOnFile(c.env, c.var.user.orgId, scribeId);
    return p ? c.json(p) : notFound(c);
  })
  // ---- Profile, preferences and calendar feed -------------------------------
  .get("/profile", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const p = await profile(c, scribeId);
    return p ? c.json(p) : notFound(c);
  })
  .patch("/profile", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const input = PortalProfileInput.parse(await c.req.json());
    await db(c.env.DB)
      .update(scribes)
      .set({ phone: input.phone || null, personalEmail: input.personalEmail || null, ...(input.phoneHidden !== undefined ? { phoneHidden: input.phoneHidden } : {}) })
      .where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)));
    setActivity(c, { entityId: scribeId });
    live(c, scribeId);
    return c.json(await profile(c, scribeId));
  })
  .put("/preferences", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const prefs = ScribePreferences.parse(await c.req.json());
    // Only Sites of this org count.
    if (prefs.siteIds.length) {
      const ok = await db(c.env.DB).select({ id: sites.id }).from(sites).where(and(eq(sites.orgId, c.var.user.orgId), inArray(sites.id, prefs.siteIds)));
      prefs.siteIds = ok.map((s) => s.id);
    }
    await db(c.env.DB).update(scribes).set({ preferences: JSON.stringify(prefs) }).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)));
    setActivity(c, { entityId: scribeId });
    live(c, scribeId);
    return c.json(prefs);
  })
  .post("/calendar-feed", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    // A new token every time: resetting revokes the old link.
    const token = newToken();
    await db(c.env.DB).update(scribes).set({ calendarFeedToken: token }).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)));
    setActivity(c, { entityId: scribeId });
    live(c, scribeId);
    return c.json({ url: feedUrl(c.env.API_URL, token) });
  })
  .delete("/calendar-feed", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    await db(c.env.DB).update(scribes).set({ calendarFeedToken: null }).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)));
    setActivity(c, { entityId: scribeId });
    live(c, scribeId);
    return c.body(null, 204);
  })
  .get("/sites", async (c) => {
    const d = db(c.env.DB);
    const [rows, seen] = await Promise.all([
      d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, c.var.user.orgId)).orderBy(asc(sites.name)),
      visibleSiteIds(d, c.var.user),
    ]);
    return c.json(seen === "all" ? rows : rows.filter((r) => seen.has(r.id)));
  })

  // ---- Prep card for the next Shift (POR2, POR9) ----------------------------
  .get("/prep", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json(null);
    const d = db(c.env.DB);
    const next = await d
      .select({
        shiftId: shifts.id,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        providerId: providers.id,
        providerName: providers.name,
        specialty: providers.specialty,
        shiftLanguage: shifts.language,
        providerLanguage: providers.language,
        shiftGender: shifts.genderPreference,
        providerGender: providers.genderPreference,
        precharted: shifts.precharted,
        remote: shifts.remote,
        postNote: shifts.postNote,
        siteName: sites.name,
        siteTimezone: sites.timezone,
        address: sites.address,
        entrance: sites.entrance,
        parking: sites.parking,
        badge: sites.badge,
        clinicContact: sites.clinicContact,
        ehr: sites.ehr,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), published(), sql`julianday(${shifts.endsAt}) > julianday('now')`))
      .orderBy(sql`julianday(${shifts.startsAt})`)
      .limit(1)
      .get();
    if (!next) return c.json(null);
    const rawDocs = await d
      .select({ id: docs.id, fileName: docs.fileName, sizeBytes: docs.sizeBytes, createdAt: docs.createdAt })
      .from(docs)
      .where(and(eq(docs.orgId, c.var.user.orgId), eq(docs.providerId, next.providerId)))
      .orderBy(desc(docs.createdAt));
    // "Updated" badge (PRO3, workstream 7): changed since my last finished Shift with this Provider.
    const lastWith = (await flagOn(c, "provider_tools")) ? await lastShiftEndWith(d, c.var.user.orgId, scribeId, next.providerId) : undefined;
    const documents = rawDocs.map(({ createdAt, ...doc }) => (lastWith === undefined ? doc : { ...doc, updated: preferenceUpdated(createdAt, lastWith, Date.now()) }));
    const out: PrepCard = {
      shiftId: next.shiftId,
      providerId: next.providerId,
      startsAt: next.startsAt,
      endsAt: next.endsAt,
      providerName: next.providerName,
      specialty: next.specialty,
      language: next.shiftLanguage ?? next.providerLanguage ?? null,
      genderPreference: next.shiftGender ?? next.providerGender ?? null,
      precharted: next.precharted,
      remote: next.remote,
      postNote: next.postNote,
      siteName: next.siteName,
      siteTimezone: next.siteTimezone,
      site: { address: next.address, entrance: next.entrance, parking: next.parking, badge: next.badge, clinicContact: next.clinicContact, ehr: next.ehr },
      documents,
      // Preference sheet summary (CHF5, docs/adr/0048): only once a chief approved it.
      preferencePoints: await approvedPoints(d, c.var.user.orgId, next.providerId),
    };
    return c.json(out);
  })
  .get("/documents/:id", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const doc = await d.select().from(docs).where(and(eq(docs.id, c.req.param("id")), eq(docs.orgId, orgId))).get();
    if (!doc) return notFound(c);
    // Only for a Provider I'm scheduled with, from a week ago on (docs/adr/0014).
    const since = new Date(Date.now() - 7 * DAY_MS).toISOString();
    const works = await d
      .select({ id: shifts.id })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.providerId, doc.providerId), ne(shifts.status, "cancelled"), published(), gte(shifts.endsAt, since)))
      .get();
    if (!works) return notFound(c);
    const obj = await c.env.DOCS?.get(doc.r2Key);
    if (!obj) return notFound(c);
    return new Response(obj.body, {
      headers: {
        "content-type": doc.contentType,
        "content-length": String(doc.sizeBytes),
        "content-disposition": `inline; filename="${doc.fileName.replace(/"/g, "")}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  })

  // ---- Hours this week and pay period (POR4) --------------------------------
  .get("/hours", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const zone = await orgZone(d, orgId);
    const today = dateIn(new Date(), zone);
    const [rules, limits] = await Promise.all([getTimeOffRules(d, orgId), getScheduleSettings(d, orgId)]);
    const week = { start: sundayOf(today), end: addDays(sundayOf(today), 6) };
    const period = payPeriodOf(today, rules.payPeriodAnchor, rules.payPeriodDays);
    const from = week.start < period.start ? week.start : period.start;
    const to = week.end > period.end ? week.end : period.end;
    const mine = await myShiftsBetween(d, orgId, scribeId, from, to);
    const now = Date.now();
    const sum = (a: string, b: string, onlyWorked = false) =>
      round1(
        mine
          .filter((s) => {
            const day = zonedParts(s.startsAt, s.tz || zone).date;
            return day >= a && day <= b && (!onlyWorked || Date.parse(s.endsAt) <= now);
          })
          .reduce((h, s) => h + hoursOf(s), 0),
      );
    const out: PortalHours = {
      week: { ...week, hours: sum(week.start, week.end), worked: sum(week.start, week.end, true), limit: limits.weeklyHoursLimit },
      payPeriod: { ...period, hours: sum(period.start, period.end), worked: sum(period.start, period.end, true) },
    };
    return c.json(out);
  })

  // ---- Training progress (POR7) ---------------------------------------------
  .get("/training", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const zone = await orgZone(d, orgId);
    const s = await d.select({ soloFrom: scribes.soloFrom }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId))).get();
    if (!s) return notFound(c);
    const today = dateIn(new Date(), zone);
    const trained = await d
      .select({ name: sites.name })
      .from(schema.siteTrainings)
      .innerJoin(sites, eq(sites.id, schema.siteTrainings.siteId))
      .where(eq(schema.siteTrainings.scribeId, scribeId))
      .orderBy(asc(sites.name));
    let shadowDone = 0;
    let shadowScheduled = 0;
    if (s.soloFrom) {
      const before = await d
        .select({ endsAt: shifts.endsAt })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), published(), lt(shifts.startsAt, `${s.soloFrom}T00:00:00`)));
      const now = Date.now();
      shadowDone = before.filter((r) => Date.parse(r.endsAt) <= now).length;
      shadowScheduled = before.length - shadowDone;
    }
    const out: TrainingProgress = {
      inTraining: !!s.soloFrom && s.soloFrom > today,
      soloFrom: s.soloFrom,
      shadowDone,
      shadowScheduled,
      sitesTrained: trained.map((t) => t.name),
    };
    return c.json(out);
  })

  // ---- My record (POR10) ----------------------------------------------------
  .get("/stats", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const since = new Date(Date.now() - RELIABILITY_DAYS * DAY_MS).toISOString();
    const nowIso = new Date().toISOString();
    const [worked, claims, approved, covered, off, thanks] = await Promise.all([
      d
        .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), published(), gte(shifts.startsAt, since), lt(shifts.endsAt, nowIso))),
      d
        .select({ n: sql<number>`count(*)` })
        .from(schema.activityLog)
        .where(and(eq(schema.activityLog.orgId, orgId), eq(schema.activityLog.actorUserId, userId), eq(schema.activityLog.action, "portal.pickup.claim"), gte(schema.activityLog.createdAt, since)))
        .get(),
      d
        .select({ n: sql<number>`count(*)` })
        .from(reqs)
        .where(and(eq(reqs.orgId, orgId), eq(reqs.scribeId, scribeId), eq(reqs.status, "approved"), gte(reqs.createdAt, since)))
        .get(),
      // Shifts I took over for someone else's time off.
      d
        .select({ n: sql<number>`count(*)` })
        .from(shifts)
        .innerJoin(tor, eq(tor.id, shifts.timeOffRequestId))
        .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), ne(tor.scribeId, scribeId), gte(shifts.startsAt, since)))
        .get(),
      d
        .select({ notice: tor.notice })
        .from(tor)
        .where(and(eq(tor.orgId, orgId), eq(tor.scribeId, scribeId), gte(tor.createdAt, since), inArray(tor.status, ["finding_coverage", "approved"]))),
      d.select({ n: sql<number>`count(*)` }).from(kudos).where(and(eq(kudos.orgId, orgId), eq(kudos.scribeId, scribeId), gte(kudos.createdAt, since))).get(),
    ]);
    const out: ReliabilityStats = {
      days: RELIABILITY_DAYS,
      worked: worked.length,
      hours: round1(worked.reduce((h, s) => h + hoursOf(s), 0)),
      pickedUp: Number(claims?.n ?? 0) + Number(approved?.n ?? 0),
      covered: Number(covered?.n ?? 0),
      timeOffRequests: off.filter((o) => o.notice !== "call_out").length,
      callOuts: off.filter((o) => o.notice === "call_out").length,
      kudos: Number(thanks?.n ?? 0),
    };
    return c.json(out);
  })

  // ---- Kudos (POR11) --------------------------------------------------------
  .get("/kudos", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([]);
    const d = db(c.env.DB);
    const rows = await d
      .select({ id: kudos.id, fromName: kudos.fromName, fromScribeId: kudos.fromScribeId, message: kudos.message, shiftId: kudos.shiftId, createdAt: kudos.createdAt })
      .from(kudos)
      // A shout-out a manager hid (SCR5) no longer shows.
      .where(and(eq(kudos.orgId, c.var.user.orgId), eq(kudos.scribeId, scribeId), isNull(kudos.hiddenAt)))
      .orderBy(desc(kudos.createdAt))
      .limit(30);
    const out: KudosView[] = [];
    for (const r of rows) {
      const label = r.shiftId ? ((await shiftLabel(d, c.var.user.orgId, r.shiftId)) ?? "").replace(/ · [^·]+$/, "") || null : null;
      out.push({ id: r.id, fromName: r.fromName, message: r.message, shiftLabel: label, createdAt: r.createdAt, peer: !!r.fromScribeId });
    }
    return c.json(out);
  })

  // ---- Recurring Unavailability (OFF6, Ale: warning only) -------------------
  .get("/unavailability", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([]);
    return c.json(
      await db(c.env.DB)
        .select({ id: ru.id, scribeId: ru.scribeId, weekday: ru.weekday, startTime: ru.startTime, endTime: ru.endTime, note: ru.note })
        .from(ru)
        .where(and(eq(ru.orgId, c.var.user.orgId), eq(ru.scribeId, scribeId)))
        .orderBy(asc(ru.weekday), asc(ru.startTime)),
    );
  })
  .post("/unavailability", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const input = RecurringUnavailabilityInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const count = await d.select({ n: sql<number>`count(*)` }).from(ru).where(eq(ru.scribeId, scribeId)).get();
    if (Number(count?.n ?? 0) >= 14) return c.json({ error: "too_many" }, 400);
    const row = { id: newId("una"), orgId: c.var.user.orgId, scribeId, weekday: input.weekday, startTime: input.startTime, endTime: input.endTime, note: input.note || null };
    await d.insert(ru).values(row);
    setActivity(c, { entityId: scribeId });
    live(c, scribeId);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "time_off", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .delete("/unavailability/:id", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .delete(ru)
      .where(and(eq(ru.id, id), eq(ru.orgId, c.var.user.orgId), eq(ru.scribeId, scribeId)))
      .returning({ id: ru.id });
    if (!res[0]) return notFound(c);
    setActivity(c, { entityId: scribeId });
    live(c, scribeId);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "time_off", id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Time off preview and rules (OFF1, OFF2, OFF3) -------------------------
  .post("/time-off/preview", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notFound(c);
    const input = TimeOffPreviewInput.parse(await c.req.json());
    return c.json(await previewTimeOff(c.env, c.var.user.orgId, scribeId, input.startDate, input.endDate, input));
  })
  .get("/time-off/rules", async (c) => {
    const { orgId } = c.var.user;
    const [rules, blackouts, steps] = await Promise.all([
      getTimeOffRules(db(c.env.DB), orgId),
      listBlackouts(c.env.DB, orgId, dateIn(new Date(), await orgZone(db(c.env.DB), orgId)), "9999-12-31"),
      leaveSteps(db(c.env.DB), orgId),
    ]);
    return c.json({ advanceNoticeMonths: rules.advanceNoticeMonths, callOutDays: rules.callOutDays, blackouts, leaveSteps: steps });
  });
