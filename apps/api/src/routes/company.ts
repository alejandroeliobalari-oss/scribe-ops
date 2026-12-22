/**
 * The company's own settings (multi-company M2, docs/adr/0068). For now its time zone; the
 * company name, logo and sign-in rule join it in M6.
 *   GET /api/company/time-zone   { timezone } for any signed-in manager
 *   PUT /api/company/time-zone   { timezone } (settings permission)
 */
import { Hono } from "hono";
import { CompanyTimeZone, tzLabel } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db } from "../db/client";
import type { AppEnv } from "../env";
import { actorOf, recordActivity } from "../activity/record";
import { emitLive } from "../live/hub";
import { orgZone, setOrgZone } from "../org-zone";

export const companyRoutes = new Hono<AppEnv>()
  .get("/time-zone", requireManager(), async (c) => c.json({ timezone: await orgZone(db(c.env.DB), c.var.user.orgId) }))
  .put("/time-zone", requireManager("settings"), async (c) => {
    const parsed = CompanyTimeZone.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_input", message: "Pick a time zone from the list." }, 400);
    const u = c.var.user;
    const d = db(c.env.DB);
    const before = await orgZone(d, u.orgId);
    const { timezone } = parsed.data;
    if (timezone !== before) {
      await setOrgZone(d, u.orgId, timezone);
      c.executionCtx.waitUntil(
        Promise.all([
          recordActivity(c.env, { orgId: u.orgId, actor: actorOf(u), action: "settings.time_zone", entityType: "settings", entityId: null, subject: "Company time zone", summary: `changed the company time zone from ${tzLabel(before)} to ${tzLabel(timezone)}`, fields: ["timezone"] }),
          emitLive(c.env, u.orgId, { entity: "schedule_settings", id: "timezone", op: "update" }),
        ]),
      );
    }
    return c.json({ timezone });
  });
