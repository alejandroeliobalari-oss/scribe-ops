/**
 * The Activity Log, read side (admin). Entries are written by activity/middleware.ts
 * and activity/record.ts.
 *
 * Mounted at /api/activity:
 *   GET /   newest first; filter by entityType, entityId, actorType or text; page with ?before=
 */
import { Hono } from "hono";
import { and, desc, eq, like, lt, or, type SQL } from "drizzle-orm";
import { ActivityQuery, type ActivityEntity, type ActivityPage } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";

const a = schema.activityLog;

export const activityRoutes = new Hono<AppEnv>().get("/", requireManager("team"), async (c) => {
  // The whole org's log: senior roles only (docs/adr/0011).
  const q = ActivityQuery.parse(c.req.query());
  const where: (SQL | undefined)[] = [eq(a.orgId, c.var.user.orgId)];
  if (q.entityType) where.push(eq(a.entityType, q.entityType));
  if (q.entityId) where.push(eq(a.entityId, q.entityId));
  if (q.actorType) where.push(eq(a.actorType, q.actorType));
  if (q.before) where.push(lt(a.createdAt, q.before));
  if (q.q) {
    const pat = `%${q.q.replace(/[%_]/g, "")}%`;
    where.push(or(like(a.summary, pat), like(a.subject, pat), like(a.actorName, pat)));
  }
  const rows = await db(c.env.DB)
    .select()
    .from(a)
    .where(and(...where))
    .orderBy(desc(a.createdAt), desc(a.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const body: ActivityPage = {
    entries: page.map((r) => ({
      id: r.id,
      at: r.createdAt,
      actorType: r.actorType,
      actorName: r.actorName,
      action: r.action,
      entityType: r.entityType as ActivityEntity,
      entityId: r.entityId,
      summary: r.summary,
      subject: r.subject,
      fields: r.fields ?? [],
    })),
    nextBefore: rows.length > q.limit ? page[page.length - 1]!.createdAt : null,
  };
  return c.json(body);
});
