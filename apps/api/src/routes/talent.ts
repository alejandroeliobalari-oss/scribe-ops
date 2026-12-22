/**
 * Owned by workstream 5 (round two): people, training and quality (docs/adr/0029). On for
 * everyone (Ale removed feature switches, 2026-12-17). Every manager reads. Chart audits,
 * coaching goals and trainer sign-offs: any manager (Chief Scribes coach and audit). Trainers,
 * Solo From and bulk edits follow who may edit the Scribe (docs/adr/0023). Settings and the
 * cleanup run need the settings / edit_directory permissions.
 *
 * Mounted at /api/talent (managers):
 *   GET    /settings  PUT /settings                       Settings > People
 *   GET    /review/weekly?week=YYYY-MM-DD  /review/monthly?month=YYYY-MM   Division review numbers
 *   GET    /hiring?weeks=12                                PEO2 hires per Division and by when
 *   GET    /cohorts                                        PEO9 retention by hiring month, trainer, Site
 *   GET    /quality                                        PEO3 everyone's scores and provider ratings
 *   GET    /scribes/:id/quality                            audits, ratings and summary for one Scribe
 *   POST   /audits  DELETE /audits/:id                     PEO3
 *   GET    /signoffs?traineeId=   PUT /signoffs/:shiftId    PEO5 (managers can sign too)
 *   GET    /trainees                                       PEO5 sign-off progress and Solo From suggestions
 *   PUT    /trainees/:id/solo-from { soloFrom }            apply a suggestion
 *   GET    /trainers  PUT /trainers  DELETE /trainers/:id  PEO6
 *   GET    /matrix?kind=sites|providers&divisionId=        PEO7
 *   GET    /coaching?scribeId=&open=1  POST /coaching  PATCH /coaching/:id  DELETE /coaching/:id   PEO8
 *   POST   /bulk                                           ADM5
 *   GET    /cleanup  POST /cleanup/run                     ADM6
 *
 * Mounted at /api/portal/training (the trainer, a Scribe):
 *   GET    /                 my Training Shifts that ended in the last 30 days, with sign-off
 *   PUT    /:shiftId         { checked, note? }
 *
 * Mounted at /api/public/ratings (no sign-in; the provider's read-only link token is the secret):
 *   GET    /:token           scribes who worked with the provider this week
 *   POST   /:token           { ref, rating, comment? }
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  allowed, BulkScribeEdit,
  ChartAuditInput,
  CoachingGoalInput,
  CoachingUpdateInput,
  PeopleSettings,
  ScribeRatingInput,
  SignoffInput,
  TrainerInput,
  addDaysIso,
  canEditScribe,
  qualitySummary,
  qaaTotal,
  seesAllDivisions,
  validScore,
} from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import { getAttendanceSettings } from "../attendance/service";
import { divisionIdsOf } from "../scribe-profiles/service";
import type { AppEnv } from "../env";
import {
  auditsFor,
  monthlyReviewFor,
  weeklyReviewFor,
  type DivisionScope,
  bulkEdit,
  cleanupPreview,
  coachingGoals,
  cohorts,
  getPeopleSettings,
  hiringPlan,
  publicRateables,
  qualityRows,
  ratePublic,
  ratingsFor,
  runCleanup,
  saveSignoff,
  savePeopleSettings,
  signoffViews,
  skillsMatrix,
  traineeSignoffs,
  trainerViews,
  trainingShiftOf,
} from "../talent/service";
import { actorOf } from "../activity/record";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { scribes } = schema;
const DAY_MS = 86_400_000;
const live = (c: C, entity: "scribe" | "shift", id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op: "update" }));
const ownScribe = (d: DB, orgId: string, id: string) => d.select().from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get();

/** Senior roles always; a Chief Scribe for the Scribes of their Divisions (docs/adr/0023). */
async function mayEdit(c: C, scribeId: string): Promise<boolean> {
  const u = c.var.user;
  if (allowed(u, "edit_directory")) return true;
  return canEditScribe(u.role, u.divisionIds, await divisionIdsOf(db(c.env.DB), scribeId));
}
const forbidden = (c: C, message = "Only the scribe's Chief Scribe or a senior manager can change this.") => c.json({ error: "forbidden", message }, 403);

/** Divisions a manager reviews: Chief Scribes their own; a Senior Chief limited to some Clients (docs/adr/0035) those Clients' Divisions and Divisions with no Client; else all. */
async function reviewScope(c: Context<AppEnv>): Promise<DivisionScope> {
  const u = c.var.user;
  if (u.clientIds?.length) {
    const rows = await db(c.env.DB).select({ id: schema.divisions.id, clientId: schema.divisions.clientId }).from(schema.divisions).where(eq(schema.divisions.orgId, u.orgId));
    return rows.filter((r) => !r.clientId || u.clientIds!.includes(r.clientId)).map((r) => r.id);
  }
  return seesAllDivisions(u.role) ? "all" : (u.divisionIds ?? []);
}

export const talentRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .get("/settings", async (c) => c.json(await getPeopleSettings(db(c.env.DB), c.var.user.orgId)))
  .put("/settings", requireManager("settings"), async (c) => {
    const input = PeopleSettings.partial().parse(await c.req.json());
    return c.json(await savePeopleSettings(db(c.env.DB), c.var.user.orgId, input));
  })
  // Division review (Ale, 2026-12-17): Chief Scribes see their own Divisions.
  .get("/review/weekly", async (c) => {
    const week = c.req.query("week");
    const start = week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : (await todayOf(c));
    return c.json(await weeklyReviewFor(db(c.env.DB), c.var.user.orgId, start, (await todayOf(c)), await reviewScope(c)));
  })
  .get("/review/monthly", async (c) => {
    const month = c.req.query("month");
    const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : (await todayOf(c)).slice(0, 7);
    return c.json(await monthlyReviewFor(db(c.env.DB), c.var.user.orgId, m, (await todayOf(c)), await reviewScope(c)));
  })
  // PEO2, PEO9
  .get("/hiring", async (c) => {
    const weeks = Math.min(26, Math.max(4, Number(c.req.query("weeks")) || 12));
    return c.json({ settings: await getPeopleSettings(db(c.env.DB), c.var.user.orgId), divisions: await hiringPlan(db(c.env.DB), c.var.user.orgId, (await todayOf(c)), weeks) });
  })
  .get("/cohorts", async (c) => c.json(await cohorts(db(c.env.DB), c.var.user.orgId, (await todayOf(c)))))
  // PEO3, PEO4
  .get("/quality", async (c) => {
    const d = db(c.env.DB);
    return c.json({ settings: await getPeopleSettings(d, c.var.user.orgId), rows: await qualityRows(d, c.var.user.orgId, (await todayOf(c))) });
  })
  .get("/scribes/:id/quality", async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    if (!(await ownScribe(d, orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    const [settings, audits, ratings] = await Promise.all([getPeopleSettings(d, orgId), auditsFor(d, orgId, c.req.param("id")), ratingsFor(d, orgId, c.req.param("id"))]);
    return c.json({ settings, audits, ratings, summary: qualitySummary(audits, settings.qualityTarget, (await todayOf(c))) });
  })
  .post("/audits", async (c) => {
    const input = ChartAuditInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    if (!(await ownScribe(d, orgId, input.scribeId))) return c.json({ error: "not_found" }, 404);
    const { qualityScale } = await getPeopleSettings(d, orgId);
    if (input.score != null && !validScore(input.score, qualityScale)) return c.json({ error: "invalid_input", message: qualityScale === "percent" ? "Enter a score from 0 to 100." : "Enter a whole score from 1 to 5." }, 400);
    if (input.providerId && !(await d.select({ id: schema.providers.id }).from(schema.providers).where(and(eq(schema.providers.id, input.providerId), eq(schema.providers.orgId, orgId))).get()))
      return c.json({ error: "not_found" }, 404);
    const id = newId("cau");
    await d.insert(schema.chartAudits).values({
      id,
      orgId,
      scribeId: input.scribeId,
      auditedOn: input.auditedOn,
      score: input.score ?? null,
      charts: input.charts,
      counts: input.counts,
      deficiencies: qaaTotal(input.counts),
      providerId: input.providerId ?? null,
      note: input.note || null,
      auditorUserId: c.var.user.userId,
      auditorName: c.var.user.name,
    });
    setActivity(c, { entityId: input.scribeId, summary: "Logged a QAA Eval" });
    live(c, "scribe", input.scribeId);
    return c.json({ id }, 201);
  })
  .delete("/audits/:id", async (c) => {
    const d = db(c.env.DB);
    const a = schema.chartAudits;
    const row = await d.select().from(a).where(and(eq(a.id, c.req.param("id")), eq(a.orgId, c.var.user.orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.auditorUserId !== c.var.user.userId && !allowed(c.var.user, "edit_directory")) return forbidden(c, "Only who logged it or a senior manager can delete it.");
    await d.delete(a).where(eq(a.id, row.id));
    live(c, "scribe", row.scribeId);
    return c.body(null, 204);
  })
  // PEO5
  .get("/signoffs", async (c) => {
    const traineeId = c.req.query("traineeId") || undefined;
    const now = Date.now();
    return c.json(
      await signoffViews(db(c.env.DB), c.var.user.orgId, { traineeId, from: new Date(now - 120 * DAY_MS).toISOString(), to: new Date(now + 1 * DAY_MS).toISOString(), endedOnly: true }),
    );
  })
  .put("/signoffs/:shiftId", async (c) => {
    const input = SignoffInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const row = await trainingShiftOf(d, c.var.user.orgId, c.req.param("shiftId"));
    if (!row) return c.json({ error: "not_found" }, 404);
    await saveSignoff(d, c.var.user.orgId, row.t, input.checked, input.note, c.var.user);
    setActivity(c, { entityId: row.t.traineeScribeId, summary: "Signed off a training shift" });
    live(c, "shift", row.t.shiftId);
    return c.json({ ok: true });
  })
  .get("/trainees", async (c) => c.json(await traineeSignoffs(db(c.env.DB), c.var.user.orgId, (await todayOf(c)))))
  .put("/trainees/:id/solo-from", async (c) => {
    const { soloFrom } = z.object({ soloFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await ownScribe(d, c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    if (!(await mayEdit(c, c.req.param("id")))) return forbidden(c);
    await d.update(scribes).set({ soloFrom }).where(eq(scribes.id, c.req.param("id")));
    setActivity(c, { entityId: c.req.param("id"), summary: `Set Solo From to ${soloFrom}` });
    live(c, "scribe", c.req.param("id"));
    return c.json({ ok: true });
  })
  // PEO6
  .get("/trainers", async (c) => c.json((await trainerViews(db(c.env.DB), c.var.user.orgId)).map(({ traineeIds, ...t }) => ({ ...t, traineeIds }))))
  .put("/trainers", async (c) => {
    const input = TrainerInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    if (!(await ownScribe(d, orgId, input.scribeId))) return c.json({ error: "not_found" }, 404);
    if (!(await mayEdit(c, input.scribeId))) return forbidden(c);
    const values = { maxTrainees: input.maxTrainees, days: [...new Set(input.days)].sort(), note: input.note || null };
    await d.insert(schema.trainers).values({ scribeId: input.scribeId, orgId, ...values }).onConflictDoUpdate({ target: schema.trainers.scribeId, set: values });
    setActivity(c, { entityId: input.scribeId, summary: "Set trainer capacity" });
    live(c, "scribe", input.scribeId);
    return c.json({ ok: true });
  })
  .delete("/trainers/:id", async (c) => {
    const d = db(c.env.DB);
    if (!(await ownScribe(d, c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    if (!(await mayEdit(c, c.req.param("id")))) return forbidden(c);
    await d.delete(schema.trainers).where(and(eq(schema.trainers.scribeId, c.req.param("id")), eq(schema.trainers.orgId, c.var.user.orgId)));
    live(c, "scribe", c.req.param("id"));
    return c.body(null, 204);
  })
  // PEO7
  .get("/matrix", async (c) => {
    const kind = c.req.query("kind") === "providers" ? "providers" : "sites";
    const divisionId = c.req.query("divisionId") || null;
    if (divisionId && !(await db(c.env.DB).select({ id: schema.divisions.id }).from(schema.divisions).where(and(eq(schema.divisions.id, divisionId), eq(schema.divisions.orgId, c.var.user.orgId))).get()))
      return c.json({ error: "not_found" }, 404);
    return c.json(await skillsMatrix(db(c.env.DB), c.var.user.orgId, kind, divisionId));
  })
  // PEO8
  .get("/coaching", async (c) =>
    c.json(await coachingGoals(db(c.env.DB), c.var.user.orgId, (await todayOf(c)), { scribeId: c.req.query("scribeId") || undefined, openOnly: c.req.query("open") === "1" })),
  )
  .post("/coaching", async (c) => {
    const input = CoachingGoalInput.parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await ownScribe(d, c.var.user.orgId, input.scribeId))) return c.json({ error: "not_found" }, 404);
    const id = newId("cgl");
    await d.insert(schema.coachingGoals).values({ id, orgId: c.var.user.orgId, scribeId: input.scribeId, goal: input.goal, followUpOn: input.followUpOn, ownerUserId: c.var.user.userId, ownerName: c.var.user.name });
    setActivity(c, { entityId: input.scribeId, summary: "Added a coaching goal" });
    live(c, "scribe", input.scribeId);
    return c.json({ id }, 201);
  })
  .patch("/coaching/:id", async (c) => {
    const input = CoachingUpdateInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const g = schema.coachingGoals;
    const row = await d.select().from(g).where(and(eq(g.id, c.req.param("id")), eq(g.orgId, c.var.user.orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    const closing = input.status && input.status !== "open";
    await d
      .update(g)
      .set({
        ...(input.goal ? { goal: input.goal } : {}),
        ...(input.followUpOn ? { followUpOn: input.followUpOn } : {}),
        ...(input.status ? { status: input.status, closedAt: closing ? nowIso() : null } : {}),
        ...(input.outcome !== undefined ? { outcome: input.outcome || null } : {}),
      })
      .where(eq(g.id, row.id));
    live(c, "scribe", row.scribeId);
    return c.json({ ok: true });
  })
  .delete("/coaching/:id", async (c) => {
    const d = db(c.env.DB);
    const g = schema.coachingGoals;
    const row = await d.select().from(g).where(and(eq(g.id, c.req.param("id")), eq(g.orgId, c.var.user.orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.ownerUserId !== c.var.user.userId && !allowed(c.var.user, "edit_directory")) return forbidden(c, "Only who set the goal or a senior manager can delete it.");
    await d.delete(g).where(eq(g.id, row.id));
    live(c, "scribe", row.scribeId);
    return c.body(null, 204);
  })
  // ADM5
  .post("/bulk", async (c) => {
    const input = BulkScribeEdit.parse(await c.req.json());
    const d = db(c.env.DB);
    const settings = await getAttendanceSettings(d, c.var.user.orgId);
    const res = await bulkEdit(d, c.var.user, input, addDaysIso((await todayOf(c)), settings.probationDays));
    if ("error" in res) return c.json({ error: res.status === 404 ? "not_found" : "forbidden", message: res.error }, res.status);
    setActivity(c, { summary: `Bulk edited ${res.changed} scribe${res.changed === 1 ? "" : "s"}` });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: "bulk", op: "update" }));
    return c.json(res);
  })
  // ADM6
  .get("/cleanup", async (c) => c.json(await cleanupPreview(db(c.env.DB), c.var.user.orgId, (await todayOf(c)))))
  .post("/cleanup/run", requireManager("edit_directory"), async (c) => {
    const removed = await runCleanup(c.env, c.var.user.orgId, (await todayOf(c)), actorOf(c.var.user));
    if (removed) c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: "cleanup", op: "update" }));
    return c.json({ removed });
  });

/** The trainer's side of sign-off, in the scribe portal. */
export const portalTrainingRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ toSign: [], signed: [] });
    const now = Date.now();
    const list = await signoffViews(db(c.env.DB), c.var.user.orgId, { trainerId: me, from: new Date(now - 30 * DAY_MS).toISOString(), to: new Date(now).toISOString(), endedOnly: true });
    return c.json({ toSign: list.filter((s) => !s.signedAt), signed: list.filter((s) => s.signedAt).slice(0, 10) });
  })
  .put("/:shiftId", async (c) => {
    const input = SignoffInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const row = await trainingShiftOf(d, c.var.user.orgId, c.req.param("shiftId"));
    if (!row || row.t.trainerScribeId !== c.var.user.scribeId) return c.json({ error: "not_found" }, 404);
    if (row.endsAt > nowIso()) return c.json({ error: "not_ended", message: "Sign off once the shift is over." }, 409);
    await saveSignoff(d, c.var.user.orgId, row.t, input.checked, input.note, c.var.user);
    setActivity(c, { entityId: row.t.traineeScribeId, summary: "Signed off a training shift" });
    live(c, "shift", row.t.shiftId);
    return c.json({ ok: true });
  });

/** PEO4: the provider's read-only link page also rates this week's scribes. */
export const publicRatingRoutes = new Hono<AppEnv>()
  .get("/:token", async (c) => {
    const list = await publicRateables(c.env, c.req.param("token"));
    return list ? c.json(list) : c.json({ error: "not_found" }, 404);
  })
  .post("/:token", async (c) => {
    const input = ScribeRatingInput.parse(await c.req.json());
    const res = await ratePublic(c.env, c.req.param("token"), input.ref, input.rating, input.comment);
    return res === "ok" ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });
