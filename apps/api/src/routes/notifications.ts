/**
 * In-app notifications (the bell), for every signed-in user: Admins and Scribes.
 *
 * Mounted at /api/notifications:
 *   GET  /            my latest 50 and my unread count
 *   POST /:id/read    mark one read
 *   POST /read        mark all read
 */
import { Hono } from "hono";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { NotificationKind, NotificationList } from "@scribe-ops/shared";
import { requireUser } from "../auth/session";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";

const n = schema.notifications;

export const notificationRoutes = new Hono<AppEnv>()
  .use("*", requireUser())
  .get("/", async (c) => {
    const d = db(c.env.DB);
    const mine = eq(n.userId, c.var.user.userId);
    const [items, unread] = await Promise.all([
      d.select().from(n).where(mine).orderBy(desc(n.createdAt)).limit(50),
      d.select({ c: count() }).from(n).where(and(mine, isNull(n.readAt))).get(),
    ]);
    const body: NotificationList = {
      unread: unread?.c ?? 0,
      items: items.map((r) => ({
        id: r.id,
        kind: r.kind as NotificationKind,
        title: r.title,
        body: r.body,
        link: r.link,
        readAt: r.readAt,
        createdAt: r.createdAt,
      })),
    };
    return c.json(body);
  })
  .post("/read", async (c) => {
    await db(c.env.DB).update(n).set({ readAt: nowIso() }).where(and(eq(n.userId, c.var.user.userId), isNull(n.readAt)));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "notification", id: "read", op: "update" }));
    return c.body(null, 204);
  })
  .post("/:id/read", async (c) => {
    await db(c.env.DB)
      .update(n)
      .set({ readAt: nowIso() })
      .where(and(eq(n.id, c.req.param("id")), eq(n.userId, c.var.user.userId), isNull(n.readAt)));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "notification", id: "read", op: "update" }));
    return c.body(null, 204);
  });
