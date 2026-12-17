/**
 * Scheduling and calendar, round two (workstream 1, docs/adr/0025), mounted at /api/planning.
 *
 *   GET    /publish-check?through=YYYY-MM-DD   pre-publish check of the drafts (SCH1)
 *   GET    /health                             regular schedule health + Provider dates (SCH4, PRO5)
 *   GET    /departures                         departure replacement planner (SCH5)
 *   POST   /departures/apply                   hand a regular schedule to a replacement
 *   GET    /suggestions                        suggested regular schedules (SCH8)
 *   POST   /suggestions/accept                 turn one into a regular schedule
 *   POST   /suggestions/dismiss                hide one
 *   GET    /year?year=YYYY                     coverage year view (SCH10)
 *   GET    /day-notes?from&to                  Day Notes and the Daily Ops Log (SCH9, COM4)
 *   PUT    /day-notes                          save (or clear) a day's note
 *   POST   /day-notes/log                      add an ops log entry
 *   DELETE /day-notes/:id                      remove a note or entry
 *   PUT    /providers/:id/dates                Provider start and end dates (PRO5)
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { AcceptSuggestionInput, ApplyReplacementInput, DayNoteInput, OpsLogInput, ProviderDatesInput } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { assertProvider, providerFilter } from "../auth/scope";
import { setActivity } from "../activity/middleware";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";
import { generateAll, type SyncOutcome } from "../shifts/generate";
import { assertRefs, badRequest } from "../shifts/service";
import {
  acceptSuggestion,
  applyReplacement,
  departurePlans,
  dismissSuggestion,
  healthReport,
  patternSuggestions,
  prePublishReport,
  yearCoverage,
} from "../planning/service";
import { addLogEntry, canWrite, deleteNote, getNote, listDayNotes, saveDayNote } from "../planning/day-notes";

type C = Context<AppEnv>;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const forbidden = (message: string) => new HTTPException(403, { res: Response.json({ error: "forbidden", message }, { status: 403 }) });

function announce(c: C, ...outcomes: SyncOutcome[]) {
  const orgId = c.var.user.orgId;
  const touched = outcomes.flatMap((o) => o.touchedIds);
  if (touched.length) c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: touched[0]!, op: "update" }));
  for (const o of outcomes) for (const e of o.events) publish(c.executionCtx, { env: c.env, orgId }, e.type === "shift.scribe_changed" ? { ...e, actorUserId: c.var.user.userId } : e);
}

const viewer = (c: C) => ({ orgId: c.var.user.orgId, userId: c.var.user.userId, name: c.var.user.name, divisionIds: c.var.user.divisionIds });

export const planningRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())

  // ---- SCH1 Pre-publish check ------------------------------------------------
  .get("/publish-check", async (c) => {
    const { through } = z.object({ through: isoDate }).parse(c.req.query());
    return c.json(await prePublishReport(c.env, c.var.user.orgId, through, await providerFilter(c, schema.shifts.providerId)));
  })

  // ---- SCH4 Regular schedule health ------------------------------------------
  .get("/health", async (c) =>
    c.json(
      await healthReport(c.env, c.var.user.orgId, {
        patterns: await providerFilter(c, schema.weeklyPatterns.providerId),
        providers: await providerFilter(c, schema.providers.id),
      }),
    ),
  )

  // ---- SCH5 Departure replacement planner --------------------------------------
  .get("/departures", async (c) => c.json(await departurePlans(c.env, c.var.user.orgId, await providerFilter(c, schema.weeklyPatterns.providerId))))
  .post("/departures/apply", async (c) => {
    const input = ApplyReplacementInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const wp = schema.weeklyPatterns;
    const pattern = await d.select().from(wp).where(and(eq(wp.orgId, orgId), eq(wp.id, input.patternId))).get();
    if (!pattern) return c.json({ error: "not_found" }, 404);
    await assertProvider(c, pattern.providerId);
    if (!pattern.scribeId) badRequest("This regular schedule has no scribe.");
    const leaving = await d
      .select({ lda: schema.scribes.lastDayAvailable, name: schema.scribes.name })
      .from(schema.scribes)
      .where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.id, pattern.scribeId!)))
      .get();
    if (!leaving?.lda) badRequest("The scribe has no last day set.");
    if (input.scribeId === pattern.scribeId) badRequest("Pick someone other than the scribe who is leaving.");
    await assertRefs(d, orgId, { scribeId: input.scribeId });
    const res = await applyReplacement(d, orgId, pattern, leaving!.lda!, input.scribeId);
    setActivity(c, { entityId: pattern.id, subject: `Regular schedule handed over after ${leaving!.name}'s last day` });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "weekly_pattern", id: res.newPatternId, op: "create" }));
    announce(c, res.ended, res.started);
    return c.json({ patternId: res.newPatternId, created: res.started.created, removed: res.ended.removed });
  })

  // ---- SCH8 Suggested regular schedules ----------------------------------------
  .get("/suggestions", async (c) =>
    c.json(await patternSuggestions(c.env, c.var.user.orgId, { shifts: await providerFilter(c, schema.shifts.providerId) })),
  )
  .post("/suggestions/accept", async (c) => {
    const input = AcceptSuggestionInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const all = await patternSuggestions(c.env, orgId, { shifts: await providerFilter(c, schema.shifts.providerId) });
    const s = all.find((x) => x.key === input.key);
    if (!s) return c.json({ error: "not_found", message: "That suggestion is no longer there." }, 404);
    await assertProvider(c, s.providerId);
    const scribeId = input.scribeId === undefined ? s.scribeId : input.scribeId;
    const d = db(c.env.DB);
    await assertRefs(d, orgId, { scribeId });
    const res = await acceptSuggestion(d, orgId, s, scribeId);
    setActivity(c, { entityId: res.patternId, subject: `Regular schedule from repeating shifts: ${s.subject}` });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "weekly_pattern", id: res.patternId, op: "create" }));
    announce(c, res.sync);
    return c.json({ patternId: res.patternId, created: res.sync.created, joined: s.shiftIds.length }, 201);
  })
  .post("/suggestions/dismiss", async (c) => {
    const { key } = z.object({ key: z.string().min(1).max(200) }).parse(await c.req.json());
    await assertProvider(c, key.split("|")[0]);
    await dismissSuggestion(db(c.env.DB), c.var.user.orgId, key);
    return c.body(null, 204);
  })

  // ---- SCH10 Coverage year view -------------------------------------------------
  .get("/year", async (c) => {
    const { year } = z.object({ year: z.coerce.number().int().min(2020).max(2100) }).parse(c.req.query());
    return c.json(await yearCoverage(c.env, c.var.user.orgId, year, await providerFilter(c, schema.shifts.providerId)));
  })

  // ---- SCH9 Day Notes and COM4 Daily Ops Log -------------------------------------
  .get("/day-notes", async (c) => {
    const q = z.object({ from: isoDate, to: isoDate }).parse(c.req.query());
    return c.json(await listDayNotes(c.env, viewer(c), q.from, q.to));
  })
  .put("/day-notes", async (c) => {
    const input = DayNoteInput.parse(await c.req.json());
    const v = viewer(c);
    if (!canWrite(v, input.divisionId)) throw forbidden(input.divisionId ? "You can only write notes for your own Divisions." : "Notes for everyone are written by the Senior Chief Scribe or Account Manager.");
    if (input.divisionId) await assertDivision(c, input.divisionId);
    const id = await saveDayNote(c.env, v, input);
    setActivity(c, { entityId: id ?? undefined, subject: `Day note for ${input.date}` });
    c.executionCtx.waitUntil(emitLive(c.env, v.orgId, { entity: "day_note", id: id ?? input.date, op: "update" }));
    return c.json({ id });
  })
  .post("/day-notes/log", async (c) => {
    const input = OpsLogInput.parse(await c.req.json());
    const v = viewer(c);
    if (!canWrite(v, input.divisionId)) throw forbidden("You can only write in your own Divisions' ops log.");
    await assertDivision(c, input.divisionId);
    const id = await addLogEntry(c.env, v, input);
    setActivity(c, { entityId: id, subject: `Ops log for ${input.date}` });
    c.executionCtx.waitUntil(emitLive(c.env, v.orgId, { entity: "day_note", id, op: "create" }));
    return c.json({ id }, 201);
  })
  .delete("/day-notes/:id", async (c) => {
    const v = viewer(c);
    const row = await getNote(c.env, v.orgId, c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    const mayEdit = canWrite(v, row.divisionId) && (row.kind === "note" || row.authorUserId === v.userId || v.divisionIds === null);
    if (!mayEdit) throw forbidden("Only its author or a senior manager can remove this.");
    await deleteNote(c.env, v.orgId, row.id);
    c.executionCtx.waitUntil(emitLive(c.env, v.orgId, { entity: "day_note", id: row.id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---- PRO5 Provider start and end dates ------------------------------------------
  .put("/providers/:id/dates", async (c) => {
    const id = c.req.param("id");
    const input = ProviderDatesInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const p = schema.providers;
    const row = await d.select({ id: p.id, name: p.name }).from(p).where(and(eq(p.orgId, orgId), eq(p.id, id))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    await assertProvider(c, id);
    await d.update(p).set(input).where(and(eq(p.orgId, orgId), eq(p.id, id)));
    // Regular schedules follow the dates at once: no Shifts before the start or after the end.
    const gen = await generateAll(d, orgId);
    setActivity(c, { entityId: id, subject: `${row.name}: dates ${input.startDate ?? "open"} to ${input.endDate ?? "open"}` });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "provider", id, op: "update" }));
    announce(c, gen);
    return c.json({ ...input, created: gen.created, removed: gen.removed });
  });

async function assertDivision(c: C, divisionId: string) {
  const row = await db(c.env.DB)
    .select({ id: schema.divisions.id })
    .from(schema.divisions)
    .where(and(eq(schema.divisions.orgId, c.var.user.orgId), eq(schema.divisions.id, divisionId)))
    .get();
  if (!row) badRequest("Unknown division");
}
