/**
 * Support access, the company's side (Settings > Security, docs/adr/0071): let Roster support look
 * around for a set time, end it early, and see everything they opened. Mounted at /api/support-access.
 */
import { Hono } from "hono";
import { SUPPORT_HOURS_LABEL, SupportGrantInput } from "@scribe-ops/shared";
import { setActivity } from "../activity/middleware";
import { requireManager } from "../auth/session";
import type { AppEnv } from "../env";
import { endGrants, grantSupport, supportGrantViews } from "../owner/support";

export const supportAccessRoutes = new Hono<AppEnv>()
  .use("*", requireManager("settings"))
  .get("/", async (c) => c.json(await supportGrantViews(c.env.DB, c.var.user.orgId)))
  .post("/", async (c) => {
    const input = SupportGrantInput.parse(await c.req.json());
    const u = c.var.user;
    await grantSupport(c.env.DB, u, input);
    setActivity(c, { entityType: "settings", entityId: null, summary: `Let Roster support look around for ${SUPPORT_HOURS_LABEL[input.hours]}`, subject: null });
    return c.json(await supportGrantViews(c.env.DB, u.orgId), 201);
  })
  .post("/end", async (c) => {
    const u = c.var.user;
    await endGrants(c.env.DB, u.orgId, u.name);
    setActivity(c, { entityType: "settings", entityId: null, summary: "Ended Roster support's access", subject: null });
    return c.json(await supportGrantViews(c.env.DB, u.orgId));
  });
