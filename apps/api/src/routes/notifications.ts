/**
 * Notifications for every signed-in user (managers and Scribes): the bell, their own
 * notification settings, and web push devices (docs/adr/0013).
 *
 * Mounted at /api/notifications:
 *   GET  /                 my latest 50 and my unread count
 *   POST /:id/read         mark one read
 *   POST /:id/handled      mark one read and drop its one-tap actions (after Approve/Deny worked)
 *   POST /read             mark all read
 *   GET  /prefs            my channels (push, email, SMS) and muted kinds
 *   PUT  /prefs
 *   GET  /push/key         VAPID public key, or null while push isn't set up
 *   POST /push/subscribe   save this device's push subscription
 *   POST /push/unsubscribe { endpoint }
 *   POST /push/test        send myself a test notification
 *   POST /test             { title, body } send myself a sample of a notification or email (Settings "Send me a test")
 */
import { Hono } from "hono";
import { z } from "zod";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import {
  NotificationPrefs,
  PushSubscriptionInput,
  patientSafe,
  type NotificationKind,
  type NotificationList,
  type NotificationPrefsView,
} from "@scribe-ops/shared";
import { requireUser } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { notify } from "../notifications/notify";
import { getMessagingSettings, prefsFor, savePrefs } from "../notifications/settings";
import { smsConfigured, toE164 } from "../notifications/sms";
import { vapidFrom } from "../notifications/webpush";
import { smsFromNumber } from "../company/numbers";

const n = schema.notifications;
const subs = schema.pushSubscriptions;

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
        actions: r.actions ?? undefined,
        urgent: r.urgent || undefined,
      })),
    };
    return c.json(body);
  })
  .post("/read", async (c) => {
    await db(c.env.DB).update(n).set({ readAt: nowIso() }).where(and(eq(n.userId, c.var.user.userId), isNull(n.readAt)));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "notification", id: "read", op: "update" }));
    return c.body(null, 204);
  })

  // ---- My notification settings ------------------------------------------
  .get("/prefs", async (c) => {
    const { userId, orgId, email, scribeId } = c.var.user;
    const d = db(c.env.DB);
    const [prefs, settings, scribe, devices] = await Promise.all([
      prefsFor(c.env, [userId]),
      getMessagingSettings(c.env, orgId),
      scribeId ? d.select({ personalEmail: schema.scribes.personalEmail, phone: schema.scribes.phone }).from(schema.scribes).where(eq(schema.scribes.id, scribeId)).get() : null,
      d.select({ c: count() }).from(subs).where(eq(subs.userId, userId)).get(),
    ]);
    const smsAvailable = settings.smsOn && smsConfigured(c.env, settings.smsProvider, await smsFromNumber(c.env, c.var.user.orgId));
    const mine = prefs.get(userId)!;
    const body: NotificationPrefsView = {
      ...mine,
      emailTo: scribe?.personalEmail || email,
      smsTo: toE164(mine.smsPhone) ?? toE164(scribe?.phone),
      smsAvailable,
      pushAvailable: !!vapidFrom(c.env),
      pushDevices: devices?.c ?? 0,
    };
    return c.json(body);
  })
  .put("/prefs", async (c) => {
    const input = NotificationPrefs.parse(await c.req.json());
    await savePrefs(c.env, c.var.user.orgId, c.var.user.userId, input);
    return c.body(null, 204);
  })

  // ---- Web push ------------------------------------------------------------
  .get("/push/key", (c) => c.json({ publicKey: vapidFrom(c.env)?.publicKey ?? null }))
  .post("/push/subscribe", async (c) => {
    const input = PushSubscriptionInput.parse(await c.req.json());
    const { userId, orgId } = c.var.user;
    const row = { orgId, userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: c.req.header("user-agent")?.slice(0, 200) ?? null };
    // The same browser re-subscribing (or another user signing in on it) takes the row over.
    await db(c.env.DB)
      .insert(subs)
      .values({ id: newId("psb"), ...row })
      .onConflictDoUpdate({ target: subs.endpoint, set: row });
    return c.body(null, 204);
  })
  .post("/push/unsubscribe", async (c) => {
    const { endpoint } = z.object({ endpoint: z.string().url() }).parse(await c.req.json());
    await db(c.env.DB).delete(subs).where(and(eq(subs.endpoint, endpoint), eq(subs.userId, c.var.user.userId)));
    return c.body(null, 204);
  })
  .post("/push/test", async (c) => {
    const { userId, orgId } = c.var.user;
    if (!vapidFrom(c.env)) return c.json({ error: "push_not_configured" }, 409);
    const sent = await notify(c.env, {
      orgId,
      to: { userIds: [userId] },
      kind: c.var.user.role === "scribe" ? "notice" : "announcement_reminder",
      title: "Notifications are working",
      body: "This is a test from Roster.",
      link: "/",
      dedupeKey: `test:${Date.now()}`,
    });
    return c.json({ sent });
  })

  // STG9: "Send me a test" in Settings. Goes only to me, through my own channels, never to scribes.
  .post("/test", async (c) => {
    const { userId, orgId } = c.var.user;
    const input = z.object({ title: patientSafe(z.string().trim().min(1).max(120)), body: patientSafe(z.string().trim().max(400)) }).parse(await c.req.json());
    const sent = await notify(c.env, {
      orgId,
      to: { userIds: [userId] },
      kind: c.var.user.role === "scribe" ? "notice" : "announcement_reminder",
      title: `Test: ${input.title}`,
      body: input.body || "This is a test from Roster.",
      link: "/settings",
      dedupeKey: `test:${userId}:${Date.now()}`,
      noCovers: true,
    });
    return c.json({ sent });
  })

  .post("/:id/read", async (c) => {
    await db(c.env.DB)
      .update(n)
      .set({ readAt: nowIso() })
      .where(and(eq(n.id, c.req.param("id")), eq(n.userId, c.var.user.userId), isNull(n.readAt)));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "notification", id: "read", op: "update" }));
    return c.body(null, 204);
  })
  .post("/:id/handled", async (c) => {
    const now = nowIso();
    await db(c.env.DB)
      .update(n)
      .set({ actions: null, readAt: now })
      .where(and(eq(n.id, c.req.param("id")), eq(n.userId, c.var.user.userId)));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "notification", id: "read", op: "update" }));
    return c.body(null, 204);
  });
