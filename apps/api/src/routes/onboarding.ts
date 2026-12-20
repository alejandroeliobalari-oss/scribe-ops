/**
 * Round-three onboarding (docs/adr/0042). Managers, mounted at /api/onboarding:
 *   POST /new-hire                    New hire in one step (ONB3), senior roles (edit_directory)
 *   POST /new-chief                   New chief setup (ONB5), team permission
 *   GET  /runs?kind                   recent runs with each step's outcome
 *   POST /runs/:id/retry/:step        try one failed step again
 *   GET  /invites?divisionId          portal invite campaign status (SEC2)
 *   POST /invites/send                { scribeIds? | divisionId?, onlyNotInvited } at most 40 per call
 *   GET  /details?divisionId          who confirmed their details and who is overdue (TRU1)
 *   GET  /scribes/:id                 first week, invite and details for a Scribe's profile
 *   POST /scribes/:id/first-week      { pathId? } start (or restart) a Scribe on a training path (ONB4, docs/adr/0057)
 *   PUT  /scribes/:id/first-week      { item, done } tick any step for them (managers)
 *
 * Scribes, mounted at /api/portal/onboarding:
 *   GET  /first-week                  my checklist, or null
 *   PUT  /first-week                  { item, done }
 *   POST /installed                   the portal is running installed on this device
 *   GET  /details                     my contact details and whether a check is due
 *   POST /details/confirm             { phone?, personalEmail?, emergencyContactName?, emergencyContactPhone? }
 *
 * Lists respect the client wall and Divisions (visibleScribeIds).
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { allowed, FirstWeekTickInput, InviteSendInput, NEW_CHIEF_STEPS, NEW_HIRE_STEPS, NewChiefInput, StartPathInput, type OnboardingStepKey } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { visibleScribeIds } from "../clients/wall";
import { addManager } from "./team";
import type { AppEnv } from "../env";
import {
  confirmDetails,
  detailsRows,
  firstWeekView,
  inviteRows,
  myDetails,
  recentRuns,
  retryStep,
  runNewChief,
  runNewHire,
  scribeOnboarding,
  sendInvites,
  startFirstWeek,
  tickFirstWeek,
} from "../onboarding/service";

type C = Context<AppEnv>;
const actor = (c: C) => ({ userId: c.var.user.userId, name: c.var.user.name });
const scope = (c: C) => visibleScribeIds(db(c.env.DB), c.var.user);
const STEP = z.enum([...NEW_HIRE_STEPS, ...NEW_CHIEF_STEPS] as [OnboardingStepKey, ...OnboardingStepKey[]]);
const inScope = (v: "all" | Set<string>, id: string) => v === "all" || v.has(id);

export const onboardingRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .post("/new-hire", requireManager("edit_directory"), async (c) => {
    const res = await runNewHire(c.env, c.executionCtx, c.var.user.orgId, actor(c), await c.req.json());
    if ("error" in res) return c.json(res, 409);
    setActivity(c, { entityId: res.subjectId, subject: res.subjectName });
    return c.json(res, 201);
  })
  .post("/new-chief", requireManager("team"), async (c) => {
    const input = NewChiefInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const me = c.var.user;
    if (input.scribeId) {
      const s = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.id, input.scribeId), eq(schema.scribes.orgId, me.orgId))).get();
      if (!s) return c.json({ error: "not_found", message: "That scribe record wasn't found." }, 404);
    }
    const added = await addManager(d, me, { name: input.name, email: input.email, role: "chief_scribe", divisionIds: input.divisionIds });
    if ("error" in added) return c.json({ error: added.error, message: added.message }, added.status);
    c.executionCtx.waitUntil(emitLive(c.env, me.orgId, { entity: "team", id: added.userId, op: "create" }));
    const run = await runNewChief(c.env, me.orgId, actor(c), added.userId, input);
    setActivity(c, { entityId: added.userId, subject: input.name });
    return c.json(run, 201);
  })
  .get("/runs", async (c) => {
    const kind = c.req.query("kind");
    const k = kind === "new_hire" || kind === "new_chief" ? kind : undefined;
    return c.json(await recentRuns(db(c.env.DB), c.var.user.orgId, k, await scope(c)));
  })
  .post("/runs/:id/retry/:step", async (c) => {
    const key = STEP.parse(c.req.param("step"));
    const d = db(c.env.DB);
    const run = await d
      .select({ kind: schema.onboardingRuns.kind })
      .from(schema.onboardingRuns)
      .where(and(eq(schema.onboardingRuns.id, c.req.param("id")), eq(schema.onboardingRuns.orgId, c.var.user.orgId)))
      .get();
    if (!run) return c.json({ error: "not_found" }, 404);
    // Whoever may start a run may retry its steps.
    if (!allowed(c.var.user, run.kind === "new_hire" ? "edit_directory" : "team")) return c.json({ error: "forbidden" }, 403);
    const res = await retryStep(c.env, c.executionCtx, c.var.user.orgId, actor(c), c.req.param("id"), key);
    return res ? c.json(res) : c.json({ error: "not_found" }, 404);
  })
  .get("/invites", async (c) => c.json(await inviteRows(db(c.env.DB), c.var.user.orgId, await scope(c), c.req.query("divisionId") || undefined)))
  .post("/invites/send", async (c) => {
    const input = InviteSendInput.parse(await c.req.json());
    const res = await sendInvites(c.env, c.var.user.orgId, actor(c), await scope(c), input);
    setActivity(c, { subject: `${res.sent + res.manual.length} scribe${res.sent + res.manual.length === 1 ? "" : "s"}` });
    return c.json(res);
  })
  .get("/details", async (c) => c.json(await detailsRows(db(c.env.DB), c.var.user.orgId, await scope(c), c.req.query("divisionId") || undefined)))
  .get("/scribes/:id", async (c) => {
    if (!inScope(await scope(c), c.req.param("id"))) return c.json({ error: "not_found" }, 404);
    const v = await scribeOnboarding(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    return v ? c.json(v) : c.json({ error: "not_found" }, 404);
  })
  .post("/scribes/:id/first-week", async (c) => {
    const id = c.req.param("id");
    if (!inScope(await scope(c), id)) return c.json({ error: "not_found" }, 404);
    const d = db(c.env.DB);
    const s = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.id, id), eq(schema.scribes.orgId, c.var.user.orgId))).get();
    if (!s) return c.json({ error: "not_found" }, 404);
    const { pathId } = StartPathInput.parse(await c.req.json().catch(() => ({})));
    const res = await startFirstWeek(d, c.var.user.orgId, id, pathId);
    if (res === "not_found") return c.json({ error: "not_found", message: "That training path wasn't found." }, 404);
    if (res === "unpublished") return c.json({ error: "unpublished", message: "Publish that training path first, in Settings > Training steps." }, 409);
    setActivity(c, { entityId: id });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id, op: "update" }));
    return c.json(await firstWeekView(d, c.var.user.orgId, id), 201);
  })
  .put("/scribes/:id/first-week", async (c) => {
    const id = c.req.param("id");
    if (!inScope(await scope(c), id)) return c.json({ error: "not_found" }, 404);
    const { item, done } = FirstWeekTickInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const res = await tickFirstWeek(d, c.var.user.orgId, id, item, done, "manager");
    if (res !== "ok") return c.json({ error: res }, res === "forbidden" ? 403 : 404);
    setActivity(c, { entityId: id });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id, op: "update" }));
    return c.json(await firstWeekView(d, c.var.user.orgId, id));
  });

export const portalOnboardingRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/first-week", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return c.json(null);
    return c.json(await firstWeekView(db(c.env.DB), c.var.user.orgId, scribeId));
  })
  .put("/first-week", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return c.json({ error: "not_found" }, 404);
    const { item, done } = FirstWeekTickInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const res = await tickFirstWeek(d, c.var.user.orgId, scribeId, item, done, "worker");
    if (res !== "ok") return c.json({ error: res, message: res === "forbidden" ? "Your chief or trainer ticks that one." : undefined }, res === "forbidden" ? 403 : 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: scribeId, op: "update" }));
    return c.json(await firstWeekView(d, c.var.user.orgId, scribeId));
  })
  .post("/installed", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return c.json({ ok: false });
    const s = schema.scribes;
    const d = db(c.env.DB);
    const row = await d.select({ at: s.appInstalledAt }).from(s).where(and(eq(s.id, scribeId), eq(s.orgId, c.var.user.orgId))).get();
    if (row && !row.at) {
      await d.update(s).set({ appInstalledAt: nowIso() }).where(eq(s.id, scribeId));
      c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: scribeId, op: "update" }));
    }
    return c.json({ ok: true });
  })
  .get("/details", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return c.json({ error: "not_found" }, 404);
    const s = await db(c.env.DB).select().from(schema.scribes).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, c.var.user.orgId))).get();
    return s ? c.json(myDetails(s)) : c.json({ error: "not_found" }, 404);
  })
  .post("/details/confirm", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return c.json({ error: "not_found" }, 404);
    const s = await confirmDetails(db(c.env.DB), c.var.user.orgId, scribeId, await c.req.json());
    if (!s) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityId: scribeId });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: scribeId, op: "update" }));
    return c.json(myDetails(s));
  });
