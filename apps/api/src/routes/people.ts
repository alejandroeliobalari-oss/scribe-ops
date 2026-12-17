/**
 * Owned by workstream 7: people tools (docs/adr/0018), behind the "people_tools" flag.
 * Every manager reads; changing a Scribe's records needs edit_directory (senior roles),
 * except Manager Notes and onboarding moves, which every manager may add (Chief Scribes coach).
 *
 * Mounted at /api/people:
 *   GET    /scribes/:id                    profile: skills, employee id, onboarding, probation, requirements, notes, risk
 *   PATCH  /scribes/:id                    { skills?, employeeId? }
 *   PUT    /scribes/:id/probation          { onProbation, reason?, reviewOn? }
 *   PUT    /scribes/:id/onboarding         { stage | null }
 *   PUT    /scribes/:id/requirements       { typeId, completedOn, expiresOn? }
 *   POST   /scribes/:id/notes              { body }    DELETE /notes/:id (author or senior)
 *   GET    /onboarding                     the onboarding board
 *   GET    /requirements                   requirement types and what's due
 *   POST   /requirement-types, PATCH /requirement-types/:id, DELETE /requirement-types/:id   (settings)
 *   GET    /offboarding                    checklists for Scribes leaving
 *   PUT    /offboarding/:scribeId/:key     { done }
 *   GET    /retention                      Scribes at risk
 *   GET    /training                       trainees and upcoming Training Shifts
 *   GET    /training/trainer-shifts?trainerId   the trainer's upcoming Shifts to shadow
 *   POST   /training                       { traineeScribeId, trainerScribeId, trainerShiftIds, kind }
 *   DELETE /training/:shiftId              remove a Training Shift
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import {
  OffboardingItemInput,
  OnboardingMoveInput,
  ProbationInput,
  RequirementTypeInput,
  ScribeNoteInput,
  ScribePeopleInput,
  ScribeRequirementInput,
  TrainingPlanInput,
  addDaysIso,
  can,
  seesAllDivisions,
} from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { requireFlag } from "../ops/flags";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { setActivity } from "../activity/middleware";
import { dateIn, ORG_TIMEZONE } from "../assistant/util";
import { startsAsDraft } from "../shifts/published";
import { publishedThroughOf } from "../shifts/generate";
import { localDate } from "@scribe-ops/shared";
import type { AppEnv } from "../env";
import {
  listRequirementTypes,
  offboardingList,
  onboardingBoard,
  requirementsDue,
  retentionRows,
  scribePeople,
  setOffboardingItem,
  setRequirement,
  trainees,
  trainingShiftViews,
} from "../attendance/people";
import { getAttendanceSettings } from "../attendance/service";

type C = Context<AppEnv>;
const { scribes, shifts } = schema;

async function ownScribe(d: DB, orgId: string, id: string) {
  return d.select().from(scribes).where(and(eq(scribes.id, id), eq(scribes.orgId, orgId))).get();
}
const forbidden = (c: C) => c.json({ error: "forbidden", message: "Only a Senior Chief Scribe or Account Manager can change this." }, 403);
const live = (c: C, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id, op: "update" }));

export const peopleRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .use("*", requireFlag("people_tools"))
  .get("/scribes/:id", async (c) => {
    const v = await scribePeople(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    return v ? c.json(v) : c.json({ error: "not_found" }, 404);
  })
  .patch("/scribes/:id", requireManager("edit_directory"), async (c) => {
    const input = ScribePeopleInput.parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await ownScribe(d, c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    await d
      .update(scribes)
      .set({ ...(input.skills ? { skills: [...new Set(input.skills)] } : {}), ...(input.employeeId !== undefined ? { employeeId: input.employeeId || null } : {}) })
      .where(eq(scribes.id, c.req.param("id")));
    live(c, c.req.param("id"));
    return c.json({ ok: true });
  })
  .put("/scribes/:id/probation", requireManager("edit_directory"), async (c) => {
    const input = ProbationInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const s = await ownScribe(d, orgId, c.req.param("id"));
    if (!s) return c.json({ error: "not_found" }, 404);
    const settings = await getAttendanceSettings(d, orgId);
    // A review date always exists, so probation can't last forever (PEO8).
    const reviewOn = input.onProbation ? input.reviewOn || s.probationReviewOn || addDaysIso(dateIn(new Date()), settings.probationDays) : null;
    await d
      .update(scribes)
      .set({ onProbation: input.onProbation, probationReason: input.onProbation ? (input.reason ?? s.probationReason ?? null) : null, probationReviewOn: reviewOn })
      .where(eq(scribes.id, s.id));
    live(c, s.id);
    return c.json({ ok: true, reviewOn });
  })
  .put("/scribes/:id/onboarding", async (c) => {
    const { stage } = OnboardingMoveInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const s = await ownScribe(d, c.var.user.orgId, c.req.param("id"));
    if (!s) return c.json({ error: "not_found" }, 404);
    await d.update(scribes).set({ onboardingStage: stage, onboardingStageAt: stage ? nowIso() : null }).where(eq(scribes.id, s.id));
    live(c, s.id);
    return c.json({ ok: true });
  })
  .put("/scribes/:id/requirements", requireManager("edit_directory"), async (c) => {
    const input = ScribeRequirementInput.parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await ownScribe(d, c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    const ok = await setRequirement(d, c.var.user.orgId, c.req.param("id"), input, c.var.user.userId);
    if (!ok) return c.json({ error: "not_found" }, 404);
    live(c, c.req.param("id"));
    return c.json({ ok: true });
  })
  .post("/scribes/:id/notes", async (c) => {
    const { body } = ScribeNoteInput.parse(await c.req.json());
    const d = db(c.env.DB);
    if (!(await ownScribe(d, c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    const id = newId("snt");
    await d.insert(schema.scribeNotes).values({ id, orgId: c.var.user.orgId, scribeId: c.req.param("id"), authorUserId: c.var.user.userId, authorName: c.var.user.name, body });
    setActivity(c, { entityId: c.req.param("id") });
    live(c, c.req.param("id"));
    return c.json({ id }, 201);
  })
  .delete("/notes/:id", async (c) => {
    const d = db(c.env.DB);
    const n = schema.scribeNotes;
    const row = await d.select().from(n).where(and(eq(n.id, c.req.param("id")), eq(n.orgId, c.var.user.orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.authorUserId !== c.var.user.userId && !seesAllDivisions(c.var.user.role)) return forbidden(c);
    await d.delete(n).where(eq(n.id, row.id));
    live(c, row.scribeId);
    return c.body(null, 204);
  })
  .get("/onboarding", async (c) => c.json(await onboardingBoard(db(c.env.DB), c.var.user.orgId, dateIn(new Date()))))
  .get("/requirements", async (c) => {
    const d = db(c.env.DB);
    const [types, due] = await Promise.all([listRequirementTypes(d, c.var.user.orgId), requirementsDue(d, c.var.user.orgId, dateIn(new Date()))]);
    return c.json({ types, due });
  })
  .post("/requirement-types", requireManager("settings"), async (c) => {
    const input = RequirementTypeInput.parse(await c.req.json());
    const id = newId("rqt");
    await db(c.env.DB).insert(schema.requirementTypes).values({ id, orgId: c.var.user.orgId, ...input });
    return c.json({ id }, 201);
  })
  .patch("/requirement-types/:id", requireManager("settings"), async (c) => {
    const input = RequirementTypeInput.partial().parse(await c.req.json());
    const rt = schema.requirementTypes;
    const res = await db(c.env.DB).update(rt).set(input).where(and(eq(rt.id, c.req.param("id")), eq(rt.orgId, c.var.user.orgId))).returning({ id: rt.id });
    return res.length ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  })
  .delete("/requirement-types/:id", requireManager("settings"), async (c) => {
    const rt = schema.requirementTypes;
    await db(c.env.DB).delete(rt).where(and(eq(rt.id, c.req.param("id")), eq(rt.orgId, c.var.user.orgId)));
    return c.body(null, 204);
  })
  .get("/offboarding", async (c) => c.json(await offboardingList(db(c.env.DB), c.var.user.orgId)))
  .put("/offboarding/:scribeId/:key", async (c) => {
    const { done } = OffboardingItemInput.parse(await c.req.json());
    const ok = await setOffboardingItem(db(c.env.DB), c.var.user.orgId, c.req.param("scribeId"), c.req.param("key"), done, c.var.user.userId);
    if (!ok) return c.json({ error: "not_found" }, 404);
    live(c, c.req.param("scribeId"));
    return c.json({ ok: true });
  })
  .get("/retention", async (c) => c.json(await retentionRows(db(c.env.DB), c.var.user.orgId)))
  .get("/training", async (c) => {
    const d = db(c.env.DB);
    const today = dateIn(new Date());
    const [list, upcoming] = await Promise.all([trainees(d, c.var.user.orgId, today), trainingShiftViews(d, c.var.user.orgId, new Date(Date.now() - 7 * 86_400_000).toISOString())]);
    return c.json({ trainees: list, shifts: upcoming });
  })
  .get("/training/trainer-shifts", async (c) => {
    const trainerId = c.req.query("trainerId") ?? "";
    const d = db(c.env.DB);
    const rows = await d
      .select({
        id: shifts.id,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        providerName: schema.providers.name,
        siteName: schema.sites.name,
        timezone: schema.sites.timezone,
      })
      .from(shifts)
      .innerJoin(schema.providers, eq(schema.providers.id, shifts.providerId))
      .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, trainerId), eq(shifts.status, "assigned"), gte(shifts.startsAt, new Date().toISOString())))
      .orderBy(asc(shifts.startsAt))
      .limit(60);
    return c.json(rows.map((r) => ({ ...r, timezone: r.timezone || ORG_TIMEZONE })));
  })
  .post("/training", async (c) => {
    if (!can(c.var.user.role, "edit_directory") && c.var.user.role !== "chief_scribe") return forbidden(c);
    const input = TrainingPlanInput.parse(await c.req.json());
    if (input.traineeScribeId === input.trainerScribeId) return c.json({ error: "invalid_input", message: "Pick a different trainer." }, 400);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const people = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.orgId, orgId), inArray(scribes.id, [input.traineeScribeId, input.trainerScribeId])));
    if (people.length !== 2) return c.json({ error: "not_found" }, 404);
    const source = await d
      .select({ s: shifts, tz: schema.sites.timezone })
      .from(shifts)
      .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, input.trainerShiftIds), eq(shifts.scribeId, input.trainerScribeId), eq(shifts.status, "assigned")));
    if (!source.length) return c.json({ error: "not_found" }, 404);
    const through = await publishedThroughOf(d, orgId);
    const created: string[] = [];
    for (const { s, tz } of source) {
      const id = newId("shf");
      const draft = startsAsDraft(localDate(s.startsAt, tz || ORG_TIMEZONE), through);
      await d.insert(shifts).values({
        id,
        orgId,
        providerId: s.providerId,
        siteId: s.siteId,
        scribeId: input.traineeScribeId,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        status: "assigned",
        filledAt: nowIso(),
        draft,
        notes: `Training with ${(await d.select({ name: scribes.name }).from(scribes).where(eq(scribes.id, input.trainerScribeId)).get())?.name ?? "trainer"}`,
      });
      await d.insert(schema.trainingShifts).values({ shiftId: id, orgId, traineeScribeId: input.traineeScribeId, trainerScribeId: input.trainerScribeId, trainerShiftId: s.id, kind: input.kind });
      created.push(id);
      if (!draft) publish(c.executionCtx, { env: c.env, orgId }, { type: "shift.scribe_changed", shiftId: id, fromScribeId: null, toScribeId: input.traineeScribeId, actorUserId: c.var.user.userId });
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id, op: "create" }));
    }
    // Moving into training on the onboarding board, if they're on it earlier.
    await d
      .update(scribes)
      .set({ onboardingStage: "training", onboardingStageAt: nowIso() })
      .where(and(eq(scribes.id, input.traineeScribeId), inArray(scribes.onboardingStage, ["offer", "paperwork"])));
    return c.json({ created }, 201);
  })
  .delete("/training/:shiftId", async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const row = await d.select().from(schema.trainingShifts).where(and(eq(schema.trainingShifts.shiftId, c.req.param("shiftId")), eq(schema.trainingShifts.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    await d.delete(shifts).where(and(eq(shifts.id, row.shiftId), eq(shifts.orgId, orgId)));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: row.shiftId, op: "delete" }));
    return c.body(null, 204);
  });
