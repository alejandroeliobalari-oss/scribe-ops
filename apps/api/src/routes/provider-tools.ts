/**
 * Owned by workstream 7: provider tools (docs/adr/0019), behind "provider_tools" (pulse sending
 * also needs "provider_pulse"). Every manager reads (Chief Scribes their Divisions' Providers);
 * changes need edit_directory.
 *
 * Mounted at /api/provider-tools (managers):
 *   GET    /:providerId                     onboarding checklist, needed skills, link state, pulses
 *   PUT    /:providerId/onboarding          { key, done }
 *   PUT    /:providerId/skills              { neededSkills }
 *   POST   /:providerId/share-link          make a new read-only link (shown once); replaces the old one
 *   DELETE /:providerId/share-link          turn the link off
 *   POST   /:providerId/pulse               send this month's pulse now
 *   GET    /pulse/summary                   last 3 months' answers for every Provider in scope
 *
 * Mounted at /api/public (no sign-in; the token is the secret; rate limited):
 *   GET    /provider/:token                 the Provider's next 14 days, Scribe first names
 *   GET    /pulse/:token, POST /pulse/:token { rating, comment? }
 */
import { Hono, type Context } from "hono";
import { and, desc, eq, gte } from "drizzle-orm";
import { ProviderOnboardingInput, ProviderSkillsInput, PulseAnswerInput, pulsePeriod } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { assertProvider, providerFilter } from "../auth/scope";
import { requireFlag } from "../ops/flags";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import type { AppEnv } from "../env";
import { answerPulse, createShareLink, providerTools, publicPulse, publicSchedule, sendPulse } from "../attendance/providers";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { providers } = schema;
const live = (c: C, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "provider", id, op: "update" }));

export const providerToolRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .use("*", requireFlag("provider_tools"))
  .get("/pulse/summary", async (c) => {
    const d = db(c.env.DB);
    const since = pulsePeriod(new Date(Date.now() - 92 * 86_400_000).toISOString().slice(0, 10));
    const rows = await d
      .select({ providerId: schema.providerPulses.providerId, providerName: providers.name, period: schema.providerPulses.period, rating: schema.providerPulses.rating, comment: schema.providerPulses.comment, answeredAt: schema.providerPulses.answeredAt })
      .from(schema.providerPulses)
      .innerJoin(providers, eq(providers.id, schema.providerPulses.providerId))
      .where(and(eq(schema.providerPulses.orgId, c.var.user.orgId), gte(schema.providerPulses.period, since), await providerFilter(c, providers.id)))
      .orderBy(desc(schema.providerPulses.period));
    return c.json(rows);
  })
  .get("/:providerId", async (c) => {
    await assertProvider(c, c.req.param("providerId"));
    const v = await providerTools(db(c.env.DB), c.var.user.orgId, c.req.param("providerId"));
    return v ? c.json(v) : c.json({ error: "not_found" }, 404);
  })
  .put("/:providerId/onboarding", requireManager("edit_directory"), async (c) => {
    const { key, done } = ProviderOnboardingInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const p = await d.select({ onboarding: providers.onboarding }).from(providers).where(and(eq(providers.id, c.req.param("providerId")), eq(providers.orgId, c.var.user.orgId))).get();
    if (!p) return c.json({ error: "not_found" }, 404);
    const next = { ...(p.onboarding ?? {}) };
    if (done) next[key] = (await todayOf(c));
    else delete next[key];
    await d.update(providers).set({ onboarding: next }).where(eq(providers.id, c.req.param("providerId")));
    live(c, c.req.param("providerId"));
    return c.json({ ok: true });
  })
  .put("/:providerId/skills", requireManager("edit_directory"), async (c) => {
    const { neededSkills } = ProviderSkillsInput.parse(await c.req.json());
    const res = await db(c.env.DB)
      .update(providers)
      .set({ neededSkills: [...new Set(neededSkills)] })
      .where(and(eq(providers.id, c.req.param("providerId")), eq(providers.orgId, c.var.user.orgId)))
      .returning({ id: providers.id });
    if (!res.length) return c.json({ error: "not_found" }, 404);
    live(c, c.req.param("providerId"));
    return c.json({ ok: true });
  })
  .post("/:providerId/share-link", requireManager("edit_directory"), async (c) => {
    const url = await createShareLink(c.env, c.var.user.orgId, c.req.param("providerId"));
    if (!url) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityId: c.req.param("providerId") });
    live(c, c.req.param("providerId"));
    return c.json({ url }, 201);
  })
  .delete("/:providerId/share-link", requireManager("edit_directory"), async (c) => {
    await db(c.env.DB)
      .update(providers)
      .set({ shareTokenHash: null, shareTokenCreatedAt: null })
      .where(and(eq(providers.id, c.req.param("providerId")), eq(providers.orgId, c.var.user.orgId)));
    live(c, c.req.param("providerId"));
    return c.body(null, 204);
  })
  .post("/:providerId/pulse", requireFlag("provider_pulse"), async (c) => {
    await assertProvider(c, c.req.param("providerId"));
    const res = await sendPulse(c.env, c.var.user.orgId, c.req.param("providerId"), c.var.user.userId);
    if (!res) return c.json({ error: "no_email", message: "Add the provider's email first." }, 400);
    if (res.status === "answered") return c.json({ error: "answered", message: "They already answered this month." }, 409);
    live(c, c.req.param("providerId"));
    return c.json({ status: res.status });
  });

/** Public pages: no sign-in, the token is the secret. */
export const publicProviderRoutes = new Hono<AppEnv>()
  .get("/provider/:token", async (c) => {
    const v = await publicSchedule(c.env, c.req.param("token"));
    return v ? c.json(v) : c.json({ error: "not_found" }, 404);
  })
  .get("/pulse/:token", async (c) => {
    const v = await publicPulse(c.env, c.req.param("token"));
    return v ? c.json(v) : c.json({ error: "not_found" }, 404);
  })
  .post("/pulse/:token", async (c) => {
    const input = PulseAnswerInput.parse(await c.req.json());
    const res = await answerPulse(c.env, c.req.param("token"), input.rating, input.comment);
    if (res === "not_found") return c.json({ error: "not_found" }, 404);
    if (res === "answered") return c.json({ error: "answered" }, 409);
    return c.json({ ok: true });
  });
