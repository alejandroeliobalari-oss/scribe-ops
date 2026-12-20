/**
 * Scribe portal, round two (workstream 3, docs/adr/0027). On for everyone (no feature flags).
 *
 * Mounted at /api/portal/hub (the signed-in Scribe):
 *   GET    /me                         { weeklyEmailOn, weeklyEmailOff, photoUrl }
 *   PUT    /weekly-email { off }       POR2 opt out of the Sunday email
 *   GET    /handoff?providerId=        POR1 tips about a Provider I work with
 *   GET    /handoff/mine               Providers I can write a tip about, with mine
 *   PUT    /handoff/:providerId        { body } write or edit my tip
 *   DELETE /handoff/:providerId
 *   GET    /library  GET /library/:id  POR5 Document centre
 *   POST   /feedback                   POR6 becomes a Task for senior roles
 *   GET    /pulse  POST /pulse         POR7 this month's question (anonymous: never logged with me)
 *   GET    /exit-survey  POST /exit-survey   POR8
 *   GET    /history?from&to            POR10 my worked Shifts
 *   GET    /pay-calendar               POR12
 *   PUT    /photo { dataUrl }  DELETE /photo   POR11
 *
 * Mounted at /api/scribe-portal (managers):
 *   GET    /settings  PUT /settings    Settings > Scribe portal (settings permission)
 *   GET    /handoff?providerId=&hidden=1   tips about Providers in scope
 *   POST   /handoff/:id/hide  POST /handoff/:id/show
 *   GET    /documents  POST /documents  PUT /documents/:id  DELETE /documents/:id  (edit_directory to change)
 *   GET    /pulse?months=6             results by Division (Chief Scribes: their Divisions)
 *   GET    /exit-surveys?days=365      senior roles only
 *   DELETE /photos/:scribeId           remove a Scribe's photo (who may edit the Scribe)
 *
 * Mounted at /api/photos (anyone signed in): GET /:scribeId the image, for managers, the Scribe
 * themselves and colleagues the portal directory shows them.
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  ExitSurveyInput,
  FeedbackInput,
  HandoffNoteInput,
  PhotoInput,
  PortalDocumentInput,
  PortalSettings,
  ScribePulseInput,
  WorkHistoryQuery,
  addDays,
  feedbackTaskText,
  photoUrl,
  seesAllDivisions,
} from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { assertProvider, providerScope } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { createTask } from "../assistant/apply";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { dateIn } from "../assistant/util";
import { divisionIdsOf, mayEditScribe } from "../scribe-profiles/service";
import { visibleScribeIds } from "../clients/wall";
import type { AppEnv } from "../env";
import {
  answerPulse,
  documentValues,
  exitSurveySummary,
  getDocument,
  getPhoto,
  getPortalSettings,
  listDocuments,
  myExitSurvey,
  myHandoffProviders,
  myProviders,
  myPulse,
  notesForManagers,
  notesForProvider,
  payCalendarFor,
  pulseResults,
  saveExitSurvey,
  saveMyNote,
  savePortalSettings,
  setPhoto,
  workHistory,
} from "../scribe-portal/service";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { handoffNotes: notes, portalDocuments: docs, scribes, divisions } = schema;

const live = (c: C, entity: "scribe" | "portal" | "task" | "provider", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
const err = (c: C, status: 400 | 403 | 404 | 409, error: string) => c.json({ error }, status);

/** The signed-in Scribe's id, or null for an account without a Scribe record. */
const me = (c: C) => c.var.user.scribeId;

export const portalHubRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/me", async (c) => {
    const scribeId = me(c);
    const d = db(c.env.DB);
    const settings = await getPortalSettings(d, c.var.user.orgId);
    if (!scribeId) return c.json({ weeklyEmailOn: settings.weeklyEmailOn, weeklyEmailOff: false, photoUrl: null });
    const row = await d.select({ off: scribes.weeklyEmailOff, photo: scribes.photoUpdatedAt }).from(scribes).where(and(eq(scribes.orgId, c.var.user.orgId), eq(scribes.id, scribeId))).get();
    return c.json({ weeklyEmailOn: settings.weeklyEmailOn, weeklyEmailOff: !!row?.off, photoUrl: photoUrl(scribeId, row?.photo) });
  })
  .put("/weekly-email", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    const { off } = z.object({ off: z.boolean() }).parse(await c.req.json());
    await db(c.env.DB).update(scribes).set({ weeklyEmailOff: off }).where(and(eq(scribes.orgId, c.var.user.orgId), eq(scribes.id, scribeId)));
    setActivity(c, { entityType: "scribe", entityId: scribeId, summary: off ? "Turned off the Sunday schedule email" : "Turned on the Sunday schedule email" });
    live(c, "scribe", scribeId);
    return c.body(null, 204);
  })

  // ---- POR1 Handoff notes ----
  .get("/handoff/mine", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([]);
    return c.json(await myHandoffProviders(db(c.env.DB), c.var.user.orgId, scribeId));
  })
  .get("/handoff", async (c) => {
    const scribeId = me(c);
    const providerId = c.req.query("providerId") ?? "";
    if (!scribeId || !providerId) return c.json([]);
    const d = db(c.env.DB);
    // Only for Providers I work with, as preference documents (docs/adr/0014).
    if (!(await myProviders(d, c.var.user.orgId, scribeId)).has(providerId)) return c.json([]);
    return c.json(await notesForProvider(d, c.var.user.orgId, providerId, { scribeId, manager: false }));
  })
  .put("/handoff/:providerId", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    const providerId = c.req.param("providerId");
    const { body } = HandoffNoteInput.parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await myProviders(d, c.var.user.orgId, scribeId)).has(providerId)) return err(c, 404, "not_found");
    const id = await saveMyNote(d, c.var.user.orgId, scribeId, providerId, body);
    setActivity(c, { entityType: "provider", entityId: providerId, summary: "Wrote a provider tip" });
    live(c, "provider", providerId);
    return c.json({ id });
  })
  .delete("/handoff/:providerId", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    const providerId = c.req.param("providerId");
    await db(c.env.DB).delete(notes).where(and(eq(notes.orgId, c.var.user.orgId), eq(notes.providerId, providerId), eq(notes.scribeId, scribeId)));
    setActivity(c, { entityType: "provider", entityId: providerId, summary: "Removed a provider tip" });
    live(c, "provider", providerId);
    return c.body(null, 204);
  })

  // ---- POR5 Document centre ----
  .get("/library", async (c) => c.json(await listDocuments(db(c.env.DB), c.var.user.orgId)))
  .get("/library/:id", async (c) => {
    const doc = await getDocument(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    return doc ? c.json(doc) : err(c, 404, "not_found");
  })

  // ---- POR6 Feedback ----
  .post("/feedback", async (c) => {
    const input = FeedbackInput.parse(await c.req.json());
    const { orgId, name, scribeId } = c.var.user;
    const text = feedbackTaskText(name, input);
    const task = await createTask(c.env, orgId, { title: text.title, details: text.details, scribeId: scribeId ?? null }, "feedback");
    c.executionCtx.waitUntil(
      notify(c.env, { orgId, to: SENIOR_MANAGERS, kind: "portal_feedback", title: `Feedback from ${name}`, body: input.message.slice(0, 140), link: "/tasks", dedupeKey: `feedback:${task.id}` }),
    );
    setActivity(c, { entityType: "task", entityId: task.id, summary: "Sent feedback from the portal" });
    live(c, "task", task.id, "create");
    return c.json({ id: task.id }, 201);
  })

  // ---- POR7 Pulse (anonymous: this POST is kept out of the Activity Log) ----
  .get("/pulse", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json(null);
    return c.json(await myPulse(db(c.env.DB), c.var.user.orgId, scribeId));
  })
  .post("/pulse", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    const { score } = ScribePulseInput.parse(await c.req.json());
    const res = await answerPulse(db(c.env.DB), c.var.user.orgId, scribeId, score);
    if (res === "off") return err(c, 404, "not_found");
    if (res === "already") return err(c, 409, "already_answered");
    return c.body(null, 204);
  })

  // ---- POR8 Exit survey ----
  .get("/exit-survey", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json({ due: false, lastDayAvailable: null });
    return c.json(await myExitSurvey(db(c.env.DB), c.var.user.orgId, scribeId));
  })
  .post("/exit-survey", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    const input = ExitSurveyInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const mine = await myExitSurvey(d, c.var.user.orgId, scribeId);
    if (!mine.due || !mine.lastDayAvailable) return err(c, 409, "not_due");
    await saveExitSurvey(d, c.var.user.orgId, scribeId, mine.lastDayAvailable, input);
    setActivity(c, { entityType: "scribe", entityId: scribeId, summary: input.declined ? "Skipped the exit survey" : "Answered the exit survey" });
    return c.body(null, 204);
  })

  // ---- POR10 Work history ----
  .get("/history", async (c) => {
    const scribeId = me(c);
    const q = WorkHistoryQuery.parse({ from: c.req.query("from"), to: c.req.query("to") });
    if (!scribeId) return c.json({ from: q.from, to: q.to, rows: [], totalScheduled: 0, totalClocked: 0 });
    return c.json(await workHistory(db(c.env.DB), c.var.user.orgId, scribeId, q.from, q.to));
  })

  // ---- POR12 Pay calendar ----
  .get("/pay-calendar", async (c) => c.json(await payCalendarFor(db(c.env.DB), c.var.user.orgId)))

  // ---- POR11 Photo ----
  .put("/photo", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    const { dataUrl } = PhotoInput.parse(await c.req.json());
    const at = await setPhoto(db(c.env.DB), c.var.user.orgId, scribeId, dataUrl);
    setActivity(c, { entityType: "scribe", entityId: scribeId, summary: "Changed their profile photo" });
    live(c, "scribe", scribeId);
    return c.json({ photoUrl: photoUrl(scribeId, at) });
  })
  .delete("/photo", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 404, "not_found");
    await setPhoto(db(c.env.DB), c.var.user.orgId, scribeId, null);
    setActivity(c, { entityType: "scribe", entityId: scribeId, summary: "Removed their profile photo" });
    live(c, "scribe", scribeId);
    return c.body(null, 204);
  });

export const scribePortalAdminRoutes = new Hono<AppEnv>()
  .get("/settings", requireManager("settings"), async (c) => c.json(await getPortalSettings(db(c.env.DB), c.var.user.orgId)))
  .put("/settings", requireManager("settings"), async (c) => {
    const s = PortalSettings.parse(await c.req.json());
    await savePortalSettings(db(c.env.DB), c.var.user.orgId, s);
    setActivity(c, { entityType: "settings", summary: "Changed Scribe portal settings" });
    live(c, "scribe", "portal-settings");
    return c.json(s);
  })

  // ---- POR1 Handoff notes: a chief can hide one ----
  .get("/handoff", requireManager(), async (c) => {
    const providerId = c.req.query("providerId") || undefined;
    if (providerId) await assertProvider(c, providerId);
    return c.json(await notesForManagers(db(c.env.DB), c.var.user.orgId, await providerScope(c), { providerId, hiddenOnly: c.req.query("hidden") === "1" }));
  })
  .post("/handoff/:id/:action{hide|show}", requireManager(), async (c) => {
    const d = db(c.env.DB);
    const row = await d.select().from(notes).where(and(eq(notes.orgId, c.var.user.orgId), eq(notes.id, c.req.param("id")))).get();
    if (!row) return err(c, 404, "not_found");
    await assertProvider(c, row.providerId);
    const hide = c.req.param("action") === "hide";
    await d
      .update(notes)
      .set(hide ? { hiddenAt: nowIso(), hiddenBy: c.var.user.userId, hiddenByName: c.var.user.name } : { hiddenAt: null, hiddenBy: null, hiddenByName: null })
      .where(eq(notes.id, row.id));
    setActivity(c, { entityType: "provider", entityId: row.providerId, summary: hide ? "Hid a provider tip" : "Showed a provider tip again" });
    live(c, "provider", row.providerId);
    return c.body(null, 204);
  })

  // ---- POR5 Document centre ----
  .get("/documents", requireManager(), async (c) => c.json(await listDocuments(db(c.env.DB), c.var.user.orgId, true)))
  .post("/documents", requireManager("edit_directory"), async (c) => {
    const input = PortalDocumentInput.parse(await c.req.json());
    const id = newId("pdc");
    await db(c.env.DB)
      .insert(docs)
      .values({ id, orgId: c.var.user.orgId, ...documentValues(input), updatedBy: c.var.user.userId, updatedByName: c.var.user.name });
    setActivity(c, { entityType: "other", entityId: id, summary: `Added "${input.title}" to the Document centre` });
    live(c, "portal", id, "create");
    return c.json({ id }, 201);
  })
  .put("/documents/:id", requireManager("edit_directory"), async (c) => {
    const input = PortalDocumentInput.parse(await c.req.json());
    const res = await db(c.env.DB)
      .update(docs)
      .set({ ...documentValues(input), updatedBy: c.var.user.userId, updatedByName: c.var.user.name, updatedAt: nowIso() })
      .where(and(eq(docs.orgId, c.var.user.orgId), eq(docs.id, c.req.param("id"))))
      .returning({ id: docs.id });
    if (!res[0]) return err(c, 404, "not_found");
    setActivity(c, { entityType: "other", entityId: res[0].id, summary: `Edited "${input.title}" in the Document centre` });
    live(c, "portal", res[0].id);
    return c.json({ id: res[0].id });
  })
  .delete("/documents/:id", requireManager("edit_directory"), async (c) => {
    const res = await db(c.env.DB)
      .update(docs)
      .set({ archivedAt: nowIso() })
      .where(and(eq(docs.orgId, c.var.user.orgId), eq(docs.id, c.req.param("id"))))
      .returning({ id: docs.id, title: docs.title });
    if (!res[0]) return err(c, 404, "not_found");
    setActivity(c, { entityType: "other", entityId: res[0].id, summary: `Removed "${res[0].title}" from the Document centre` });
    live(c, "portal", res[0].id, "delete");
    return c.body(null, 204);
  })

  // ---- POR7 Pulse results ----
  .get("/pulse", requireManager(), async (c) => {
    const months = Math.min(12, Math.max(1, Number(c.req.query("months") ?? 6) || 6));
    const u = c.var.user;
    const d = db(c.env.DB);
    return c.json(await pulseResults(d, u.orgId, await pulseScope(d, u), months));
  })

  // ---- POR8 Exit survey summary, leadership only ----
  .get("/exit-surveys", requireManager(), async (c) => {
    if (!seesAllDivisions(c.var.user.role)) return err(c, 403, "forbidden");
    const days = Math.min(730, Math.max(30, Number(c.req.query("days") ?? 365) || 365));
    const since = `${addDays((await todayOf(c)), -days)}T00:00:00.000Z`;
    const d = db(c.env.DB);
    return c.json(await exitSurveySummary(d, c.var.user.orgId, since, await visibleScribeIds(d, c.var.user)));
  })

  // ---- POR11 Remove a photo ----
  .delete("/photos/:scribeId", requireManager(), async (c) => {
    const d = db(c.env.DB);
    const scribeId = c.req.param("scribeId");
    const row = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, c.var.user.orgId), eq(scribes.id, scribeId))).get();
    if (!row) return err(c, 404, "not_found");
    if (!(await mayEditScribe(c, await divisionIdsOf(d, scribeId)))) return err(c, 403, "forbidden");
    await setPhoto(d, c.var.user.orgId, scribeId, null);
    setActivity(c, { entityType: "scribe", entityId: scribeId, summary: "Removed a scribe's profile photo" });
    live(c, "scribe", scribeId);
    return c.body(null, 204);
  });

/**
 * Divisions whose pulse a manager sees: null = all. Chief Scribes: their own Divisions. A Senior
 * Chief Scribe limited to Clients (docs/adr/0035): Divisions in those Clients or in no Client yet.
 */
async function pulseScope(d: ReturnType<typeof db>, u: AppEnv["Variables"]["user"]): Promise<string[] | null> {
  if (!seesAllDivisions(u.role)) return u.divisionIds ?? [];
  if (!u.clientIds?.length) return null;
  const rows = await d.select({ id: divisions.id, clientId: divisions.clientId }).from(divisions).where(eq(divisions.orgId, u.orgId));
  return rows.filter((r) => !r.clientId || u.clientIds!.includes(r.clientId)).map((r) => r.id);
}

export const photoRoutes = new Hono<AppEnv>().use("*", requireUser()).get("/:scribeId", async (c) => {
  const u = c.var.user;
  const scribeId = c.req.param("scribeId");
  // Only people who may see this Scribe get the photo (the client wall, docs/adr/0035).
  if (u.scribeId !== scribeId) {
    const visible = await visibleScribeIds(db(c.env.DB), u);
    if (visible !== "all" && !visible.has(scribeId)) return err(c, 404, "not_found");
  }
  const photo = await getPhoto(db(c.env.DB), u.orgId, scribeId);
  if (!photo) return err(c, 404, "not_found");
  return new Response(photo.bytes, {
    headers: { "content-type": photo.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" },
  });
});

