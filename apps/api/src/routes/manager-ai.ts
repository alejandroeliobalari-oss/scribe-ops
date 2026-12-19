/**
 * AI, automation and manager messaging (round two, workstream 7, docs/adr/0031). Mounted at /api/ai:
 *   GET  /today                 the Today page for the signed-in manager (MET1)
 *   GET  /today/overview        dashboard: glance, my tasks, coming up, open shifts ahead, metrics (docs/adr/0038)
 *   GET  /today/schedule        dashboard: today's Google Calendar and Roster events (docs/adr/0038)
 *   PUT  /start-page            { startPage: a nav item id, e.g. "today" or "coverage" }
 *   POST /ask                   { question } -> AskAnswer (AI2, read-only)
 *   GET  /shifts/:id/explain    Explain this shift (AI6)
 *   GET  /mentionable           managers anyone can @mention (COM5)
 *   POST /unusual/:id/dismiss   hide an unusual-pattern alert (AI4)
 */
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { AskInput, StartPage } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { assertShift } from "../auth/scope";
import { db, nowIso, schema } from "../db/client";
import type { AppEnv } from "../env";
import type { AiRunner } from "../assistant/extract";
import { setActivity } from "../activity/middleware";
import { buildToday, narrowToDivision } from "../manager-ai/today";
import { buildOverview } from "../manager-ai/dashboard";
import { buildSchedule } from "../manager-ai/schedule";
import { ask } from "../manager-ai/ask";
import { explainShift } from "../manager-ai/explain";
import { mentionables } from "../manager-ai/mentions";
import { viewerOf } from "../manager-ai/scope";

const ai = (env: AppEnv["Bindings"]) => (env.AI as unknown as AiRunner | undefined) ?? undefined;

export const managerAiRoutes = new Hono<AppEnv>()
  .get("/today", requireManager(), async (c) => {
    const v = await viewerOf(c);
    return c.json(await buildToday(db(c.env.DB), v, new Date(), c.req.query("division") || null));
  })
  .get("/today/overview", requireManager(), async (c) => {
    const { viewer, division } = await narrowToDivision(db(c.env.DB), await viewerOf(c), c.req.query("division") || null);
    return c.json(await buildOverview(c.env, c.var.user, viewer, division, new Date()));
  })
  .get("/today/schedule", requireManager(), async (c) => {
    const { viewer } = await narrowToDivision(db(c.env.DB), await viewerOf(c), c.req.query("division") || null);
    return c.json(await buildSchedule(c.env, c.var.user, viewer, new Date()));
  })
  .put("/start-page", requireManager(), async (c) => {
    const { startPage } = z.object({ startPage: StartPage }).parse(await c.req.json());
    const u = c.var.user;
    if (u.viewAsBy) return c.json({ error: "read_only" }, 403);
    await db(c.env.DB)
      .update(schema.users)
      .set({ startPage })
      .where(and(eq(schema.users.id, u.userId), eq(schema.users.orgId, u.orgId)));
    setActivity(c, { summary: startPage === "today" ? "Made Today their start page" : startPage === "calendar" ? "Made the Calendar their start page" : `Made ${startPage} their start page` });
    return c.json({ startPage });
  })
  .post("/ask", requireManager(), async (c) => {
    const { question } = AskInput.parse(await c.req.json());
    const v = await viewerOf(c);
    return c.json(await ask(db(c.env.DB), ai(c.env), v, question));
  })
  .get("/shifts/:id/explain", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const story = await explainShift(db(c.env.DB), ai(c.env), c.var.user.orgId, id);
    if (!story) return c.json({ error: "not_found" }, 404);
    return c.json(story);
  })
  .get("/mentionable", requireUser(), async (c) => {
    const rows = await mentionables(db(c.env.DB), c.var.user.orgId);
    return c.json(rows.map(({ userId, name, role }) => ({ userId, name, role })));
  })
  .post("/unusual/:id/dismiss", requireManager(), async (c) => {
    const u = c.var.user;
    const res = await db(c.env.DB)
      .update(schema.unusualAlerts)
      .set({ dismissedAt: nowIso(), dismissedBy: u.userId })
      .where(and(eq(schema.unusualAlerts.id, c.req.param("id")), eq(schema.unusualAlerts.orgId, u.orgId)))
      .returning({ id: schema.unusualAlerts.id, name: schema.unusualAlerts.subjectName });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    setActivity(c, { summary: `Dismissed an unusual-pattern alert for ${res[0].name}` });
    return c.json({ ok: true });
  });
