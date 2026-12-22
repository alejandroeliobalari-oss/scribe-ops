/**
 * Senior Chief and leadership tools (round-three ideas WS7, docs/adr/0048), mounted at
 * /api/leadership for managers. Chief Scribes see their own Divisions only.
 *
 *   GET    /goals?division=                 Division goal progress (SEN3)
 *   PUT    /goals                           { divisionId, metric, target, period }
 *   DELETE /goals/:id
 *   GET    /packs                           chiefs whose weekly check-in pack I can open (SEN1)
 *   GET    /packs/:userId                   one chief's pack
 *   POST   /topics                          { chiefUserId, text } a topic to raise at the check-in
 *   POST   /topics/:id/done
 *   GET    /board                           the regular scribe board (SEN2)
 *   PUT    /board/:providerId/regular       { scribeId|null } edits the Provider's current regular schedules
 *   PUT    /board/:providerId/backup        { scribeId|null }
 *   GET    /day-summaries/mine?date=        my end-of-day summary, or a fresh draft (SEN4)
 *   PUT    /day-summaries/mine              { date?, body, send }
 *   GET    /day-summaries?date=             every chief's summary for a day (senior roles)
 *   GET    /check-ins                       new scribe check-ins due (CHF4)
 *   POST   /check-ins/:id/done              { note? } saves the note to Manager Notes
 *   GET    /providers/:id/preference-summary   (CHF5)
 *   POST   /providers/:id/preference-summary   { text? | documentId? } makes a new draft
 *   PUT    /providers/:id/preference-summary   { points, approve }
 *   DELETE /providers/:id/preference-summary
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import {
  CheckInNoteInput,
  CheckInTopicInput,
  DaySummaryInput,
  DivisionGoalInput,
  orgToday,
  PreferencePointsInput,
  PreferenceSummaryInput,
  seesAllDivisions,
  SetBackupScribeInput,
  SetRegularInput,
} from "@scribe-ops/shared";
import { z } from "zod";
import { requireManager } from "../auth/session";
import { assertProvider, providerScope } from "../auth/scope";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { deleteGoal, goalProgress, setGoal } from "../leadership/goals";
import { buildPack, packChiefs } from "../leadership/pack";
import { loadBoard, setBackupScribe, setRegular } from "../leadership/board";
import { mySummary, saveSummary, summariesFor } from "../leadership/day-summary";
import { completeCheckIn, openCheckIns } from "../leadership/check-ins";
import { editSummary, getSummary, readDocument, saveDraft, summarizeSheet } from "../leadership/preferences";
import { visibleDivisions } from "../leadership/numbers";
import { getTunables } from "../tunables/service";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { checkInTopics, providers } = schema;
const live = (c: C, id: string, entity: "leadership" | "weekly_pattern" | "shift" | "task" = "leadership") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op: "update" }));
const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const viewer = (c: C) => ({ orgId: c.var.user.orgId, userId: c.var.user.userId, role: c.var.user.role, divisionIds: c.var.user.divisionIds, clientIds: c.var.user.clientIds });

const READ_ERRORS = {
  r2_off: [503, "Files can't be read until file storage (R2) is turned on. Paste the sheet's text instead."],
  not_found: [404, "That file isn't there any more."],
  unreadable: [422, "Roster couldn't read that file. Paste the sheet's text instead."],
} as const;

export const leadershipRoutes = new Hono<AppEnv>()
  // ---- Division goals (SEN3) ----
  .get("/goals", requireManager(), async (c) => {
    const division = c.req.query("division");
    return c.json(await goalProgress(db(c.env.DB), viewer(c), (await todayOf(c)), division ? [division] : undefined));
  })
  .put("/goals", requireManager(), async (c) => {
    const input = DivisionGoalInput.parse(await c.req.json());
    const res = await setGoal(db(c.env.DB), viewer(c), input);
    if (!res.ok) return c.json({ error: res.error, message: res.error === "forbidden" ? "You can set goals for your own divisions only." : "That division isn't there." }, res.error === "forbidden" ? 403 : 404);
    live(c, res.id);
    return c.json({ id: res.id });
  })
  .delete("/goals/:id", requireManager(), async (c) => {
    const ok = await deleteGoal(db(c.env.DB), viewer(c), c.req.param("id"));
    if (!ok) return c.json({ error: "not_found" }, 404);
    live(c, c.req.param("id"));
    return c.body(null, 204);
  })

  // ---- Weekly chief check-in pack (SEN1) ----
  .get("/packs", requireManager(), async (c) => c.json((await packChiefs(db(c.env.DB), viewer(c))).map(({ userId, name }) => ({ userId, name }))))
  .get("/packs/:userId", requireManager(), async (c) => {
    const pack = await buildPack(db(c.env.DB), c.env.AI, viewer(c), c.req.param("userId"), (await todayOf(c)));
    return pack ? c.json(pack) : c.json({ error: "not_found" }, 404);
  })
  .post("/topics", requireManager(), async (c) => {
    const input = CheckInTopicInput.parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await packChiefs(d, viewer(c))).some((x) => x.userId === input.chiefUserId)) return c.json({ error: "not_found" }, 404);
    const id = newId("cit");
    await d.insert(checkInTopics).values({ id, orgId: c.var.user.orgId, chiefUserId: input.chiefUserId, text: input.text, createdBy: c.var.user.userId, createdByName: c.var.user.name });
    live(c, id);
    return c.json({ id }, 201);
  })
  .post("/topics/:id/done", requireManager(), async (c) => {
    const d = db(c.env.DB);
    const t = await d.select().from(checkInTopics).where(and(eq(checkInTopics.id, c.req.param("id")), eq(checkInTopics.orgId, c.var.user.orgId))).get();
    if (!t || !(await packChiefs(d, viewer(c))).some((x) => x.userId === t.chiefUserId)) return c.json({ error: "not_found" }, 404);
    await d.update(checkInTopics).set({ doneAt: new Date().toISOString() }).where(eq(checkInTopics.id, t.id));
    live(c, t.id);
    return c.json({ ok: true });
  })

  // ---- Regular scribe board (SEN2) ----
  .get("/board", requireManager(), async (c) => c.json(await loadBoard(db(c.env.DB), c.var.user, await providerScope(c), (await todayOf(c)))))
  .put("/board/:providerId/regular", requireManager(), async (c) => {
    const providerId = c.req.param("providerId");
    await assertProvider(c, providerId);
    const { scribeId } = SetRegularInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const res = await setRegular(db(c.env.DB), orgId, providerId, scribeId, (await todayOf(c)));
    if (!res.ok) return c.json({ error: res.error, message: res.error === "no_patterns" ? "This provider has no regular schedule yet. Add one on Regular schedules first." : "That scribe isn't active." }, res.error === "no_patterns" ? 400 : 404);
    // Same announcements as editing a regular schedule (routes/patterns.ts): live updates and change notices.
    for (const r of res.outcomes) {
      if (r.touchedIds.length) live(c, r.touchedIds[0]!, "shift");
      for (const e of r.events) publish(c.executionCtx, { env: c.env, orgId }, e);
    }
    live(c, providerId, "weekly_pattern");
    live(c, providerId);
    const p = await db(c.env.DB).select({ name: providers.name }).from(providers).where(eq(providers.id, providerId)).get();
    setActivity(c, { entityType: "pattern", entityId: providerId, summary: scribeId ? "Changed a provider's regular scribe" : "Removed a provider's regular scribe", subject: p?.name });
    return c.json({ changed: res.changed, updated: res.outcomes.reduce((s, r) => s + r.updated + r.created, 0) });
  })
  .put("/board/:providerId/backup", requireManager(), async (c) => {
    const providerId = c.req.param("providerId");
    await assertProvider(c, providerId);
    const { scribeId } = SetBackupScribeInput.parse(await c.req.json());
    const ok = await setBackupScribe(db(c.env.DB), c.var.user.orgId, providerId, scribeId, c.var.user.userId);
    if (!ok) return c.json({ error: "not_found", message: "That scribe isn't active." }, 404);
    live(c, providerId);
    return c.json({ ok: true });
  })

  // ---- End-of-day summaries (SEN4) ----
  .get("/day-summaries/mine", requireManager(), async (c) => {
    const date = dateParam.catch((await todayOf(c))).parse(c.req.query("date") ?? (await todayOf(c)));
    const u = c.var.user;
    return c.json(await mySummary(db(c.env.DB), u.orgId, { userId: u.userId, name: u.name, divisionIds: u.divisionIds ?? [] }, date));
  })
  .put("/day-summaries/mine", requireManager(), async (c) => {
    const body = await c.req.json();
    const input = DaySummaryInput.parse(body);
    const today = (await todayOf(c));
    const date = dateParam.catch(today).parse((body as { date?: string }).date ?? today);
    if (date > today) return c.json({ error: "invalid_input", message: "Pick today or an earlier day." }, 400);
    const u = c.var.user;
    const summary = await saveSummary(c.env, u.orgId, { userId: u.userId, name: u.name, divisionIds: u.divisionIds ?? [] }, date, input.body, input.send);
    setActivity(c, { summary: input.send ? "Sent their end-of-day summary" : "Saved their end-of-day summary", subject: date });
    live(c, summary.id);
    return c.json(summary);
  })
  .get("/day-summaries", requireManager(), async (c) => {
    if (!seesAllDivisions(c.var.user.role)) return c.json({ error: "forbidden" }, 403);
    const date = dateParam.catch((await todayOf(c))).parse(c.req.query("date") ?? (await todayOf(c)));
    const d = db(c.env.DB);
    const limited = c.var.user.clientIds?.length ? new Set((await visibleDivisions(d, c.var.user)).map((x) => x.id)) : null;
    return c.json(await summariesFor(d, c.var.user.orgId, date, limited));
  })

  // ---- New scribe check-ins (CHF4) ----
  .get("/check-ins", requireManager(), async (c) => c.json(await openCheckIns(db(c.env.DB), c.var.user)))
  .post("/check-ins/:id/done", requireManager(), async (c) => {
    const { note } = CheckInNoteInput.parse(await c.req.json().catch(() => ({})));
    const res = await completeCheckIn(db(c.env.DB), c.var.user, c.req.param("id"), note);
    if (!res) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityType: "scribe", entityId: res.scribeId, summary: "Did a new scribe check-in", subject: res.label });
    live(c, c.req.param("id"));
    live(c, res.scribeId, "task");
    return c.json({ ok: true });
  })

  // ---- Preference sheet summary (CHF5) ----
  .get("/providers/:id/preference-summary", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    return c.json(await getSummary(db(c.env.DB), c.var.user.orgId, id));
  })
  .post("/providers/:id/preference-summary", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    const input = PreferenceSummaryInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const p = await d.select({ name: providers.name }).from(providers).where(and(eq(providers.id, id), eq(providers.orgId, c.var.user.orgId))).get();
    if (!p) return c.json({ error: "not_found" }, 404);
    let text = input.text ?? "";
    let fileName: string | null = null;
    if (input.documentId) {
      const read = await readDocument(c.env, c.var.user.orgId, id, input.documentId);
      if (!read.ok) {
        const [status, message] = READ_ERRORS[read.error];
        return c.json({ error: read.error, message }, status);
      }
      text = read.text;
      fileName = read.fileName;
    }
    if (!text.trim()) return c.json({ error: "invalid_input", message: "Paste the sheet's text or pick an uploaded file." }, 400);
    const { points, byAi } = await summarizeSheet(c.env.AI, p.name, text, (await getTunables(d, c.var.user.orgId))["lead.preferencePoints"]);
    if (!points.length) return c.json({ error: "unreadable", message: "Roster couldn't find anything to summarize. Paste the sheet's text instead." }, 422);
    const summary = await saveDraft(d, c.var.user.orgId, id, { points, byAi, source: input.documentId ? "file" : "text", documentId: input.documentId ?? null, fileName });
    setActivity(c, { entityType: "provider", entityId: id, summary: "Made a preference sheet summary", subject: p.name });
    live(c, id);
    return c.json(summary, 201);
  })
  .put("/providers/:id/preference-summary", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    const input = PreferencePointsInput.parse(await c.req.json());
    const maxPoints = (await getTunables(db(c.env.DB), c.var.user.orgId))["lead.preferencePoints"];
    if (input.points.length > maxPoints) return c.json({ error: "invalid_input", message: `A summary has at most ${maxPoints} points.` }, 400);
    const summary = await editSummary(db(c.env.DB), c.var.user.orgId, id, input.points, input.approve, { userId: c.var.user.userId, name: c.var.user.name });
    if (!summary) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityType: "provider", entityId: id, summary: input.approve ? "Approved a preference sheet summary" : "Edited a preference sheet summary" });
    live(c, id);
    return c.json(summary);
  })
  .delete("/providers/:id/preference-summary", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    await db(c.env.DB).delete(schema.preferenceSummaries).where(and(eq(schema.preferenceSummaries.providerId, id), eq(schema.preferenceSummaries.orgId, c.var.user.orgId)));
    live(c, id);
    return c.body(null, 204);
  });
