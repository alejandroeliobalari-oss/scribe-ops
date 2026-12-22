/**
 * Workstream 8: AI insights and report previews.
 *   GET /scribes/:id/summary   Scribe history summary (AI7, flag scribe_summary)
 *   GET /briefing/preview      this week's Monday briefing for me (flag briefing_email)
 *   GET /monthly/preview       last month's leadership report (settings permission)
 */
import { Hono } from "hono";
import type { BriefingPreview } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { providerScope } from "../auth/scope";
import { requireFlag } from "../ops/flags";
import type { AppEnv } from "../env";
import { loadScribeFacts, summarizeScribe } from "../assistant/scribe-summary";
import { briefingFacts, briefingText, monthlyReportText } from "../assistant/briefing";
import { companyIdentity } from "../company/identity";

export const insightRoutes = new Hono<AppEnv>()
  .get("/scribes/:id/summary", requireAdmin(), requireFlag("scribe_summary"), async (c) => {
    const facts = await loadScribeFacts(c.env, c.var.user.orgId, c.req.param("id"));
    if (!facts) return c.json({ error: "not_found" }, 404);
    return c.json(await summarizeScribe(c.env.AI, facts));
  })
  .get("/briefing/preview", requireAdmin(), requireFlag("briefing_email"), async (c) => {
    const f = await briefingFacts(c.env, c.var.user.orgId, await providerScope(c));
    return c.json(briefingText(c.var.user.name, f, await companyIdentity(c.env, c.var.user.orgId)) satisfies BriefingPreview);
  })
  .get("/monthly/preview", requireManager("settings"), async (c) => {
    const { subject, body } = await monthlyReportText(c.env, c.var.user.orgId);
    return c.json({ subject, body } satisfies BriefingPreview);
  });
