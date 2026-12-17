/**
 * Kudos (POR11, workstream 5): a manager's quick thank-you to a Scribe, usually for covering a
 * Shift. The Scribe sees it in the portal and gets a notification. Never patient information.
 *
 * Mounted at /api/kudos:
 *   POST   /      { scribeId, shiftId?, message }
 */
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { KudosInput } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { notify } from "../notifications/notify";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";

export const kudosRoutes = new Hono<AppEnv>().use("*", requireAdmin()).post("/", async (c) => {
  const input = KudosInput.parse(await c.req.json());
  const { orgId, userId, name } = c.var.user;
  const d = db(c.env.DB);
  const scribe = await d
    .select({ id: schema.scribes.id })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.id, input.scribeId), eq(schema.scribes.orgId, orgId)))
    .get();
  if (!scribe) return c.json({ error: "not_found" }, 404);
  if (input.shiftId) {
    const shift = await d.select({ id: schema.shifts.id }).from(schema.shifts).where(and(eq(schema.shifts.id, input.shiftId), eq(schema.shifts.orgId, orgId))).get();
    if (!shift) return c.json({ error: "not_found" }, 404);
  }
  const row = { id: newId("kud"), orgId, scribeId: input.scribeId, shiftId: input.shiftId ?? null, fromUserId: userId, fromName: name, message: input.message };
  await d.insert(schema.kudos).values(row);
  setActivity(c, { entityId: input.scribeId });
  c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id: input.scribeId, op: "update" }));
  c.executionCtx.waitUntil(
    notify(c.env, { orgId, to: { scribeIds: [input.scribeId] }, kind: "kudos", title: `${name} says thanks`, body: input.message, link: "/me", dedupeKey: `kudos:${row.id}` }),
  );
  return c.json({ id: row.id }, 201);
});
