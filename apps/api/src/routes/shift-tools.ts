/**
 * Open shift and coverage tools, round two (workstream 2, docs/adr/0026).
 *
 * Managers, mounted at /api/shift-tools:
 *   GET    /late                       Running Late notices from the last 24 hours (OPE3)
 *   PATCH  /shifts/:id/open-reason     { reason | null } set or clear why a Shift is open (OPE7)
 *   GET    /open-reasons?from&to       Shifts opened in the range, by reason (OPE7 report)
 *   GET    /scribes                    Float flag and home ZIP for every Scribe (OPE8, PRO7)
 *   PATCH  /scribes/:id                { isFloat?, homeZip? }
 *   GET    /emergencies                Site Emergencies this week, with who has read them (COM1)
 *   POST   /emergencies                { siteId, message } close a Site for today
 *   POST   /emergencies/:id/remind     remind everyone who hasn't read it
 *
 * Scribes, mounted at /api/portal/shift-tools:
 *   GET    /late                       my Running Late notices for Shifts not over
 *   POST   /late/:shiftId              { minutes, tellClinic }
 *   GET    /follows                    what I follow, my alert choice, and what I could follow (OPE5)
 *   PUT    /follows                    { kind, targetId, on }
 *   PATCH  /follows/alerts             { alerts: "all" | "followed" }
 *   POST   /pickups/:id/partial        { startsAt, endsAt } offer to take part of an Open Shift (OPE11)
 *   GET    /home-zip, PATCH /home-zip  { homeZip | null } (PRO7)
 *   GET    /emergencies                Site Emergencies for my Shifts; POST /emergencies/:id/read
 *
 * Public: /api/public/emergency/:token (GET, POST) for Providers to confirm, and the inbound text
 * webhook /webhooks/sms (Reply YES, COM6).
 */
import { Hono, type Context } from "hono";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import {
  addDays,
  FollowInput,
  HomeZip,
  OpenReasonInput,
  OpenShiftAlerts,
  PartialPickupInput,
  RunningLateInput,
  ScribeCoverageInput,
  SiteEmergencyInput,
} from "@scribe-ops/shared";
import { requireAdmin, requireManager, requireUser } from "../auth/session";
import { assertShift, providerScope } from "../auth/scope";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { dateIn } from "../assistant/util";
import { setActivity } from "../activity/middleware";
import { lateNotices, myLateNotices, sayRunningLate } from "../shift-tools/late";
import { reasonCounts, setOpenReason } from "../shift-tools/open-reason";
import { locateZip } from "../shift-tools/commute";
import { declareEmergency, listEmergencies, myEmergencies, providerRead, providerView, remindUnread, scribeRead } from "../shift-tools/emergency";
import { followState, setAlerts, setFollow } from "../shift-tools/follows";
import { requestShift } from "../shift-tools/pickup";
import { handleReply, inboundProvider, sendReply, validTelnyxSignature, validTwilioSignature } from "../shift-tools/sms-reply";
import { todayOf } from "../org-zone";
import { toE164 } from "../notifications/sms";

type C = Context<AppEnv>;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const live = (c: C, entity: "coverage" | "shift" | "scribe" | "closure", id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op: "update" }));

// ---- Managers ---------------------------------------------------------------
export const shiftToolRoutes = new Hono<AppEnv>()
  .get("/late", requireAdmin(), async (c) => c.json(await lateNotices(c.env, c.var.user.orgId, await providerScope(c))))

  .patch("/shifts/:id/open-reason", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const { reason } = OpenReasonInput.parse(await c.req.json());
    await assertShift(c, id);
    await setOpenReason(c.env, c.var.user.orgId, id, reason);
    live(c, "shift", id);
    return c.json({ id, reason });
  })

  .get("/open-reasons", requireAdmin(), async (c) => {
    const today = (await todayOf(c));
    const from = isoDate.safeParse(c.req.query("from")).data ?? addDays(today, -90);
    const to = isoDate.safeParse(c.req.query("to")).data ?? today;
    if (from > to) return c.json({ error: "bad_range" }, 400);
    return c.json(await reasonCounts(c.env, c.var.user.orgId, from, to, await providerScope(c)));
  })

  .get("/scribes", requireAdmin(), async (c) =>
    c.json(
      await db(c.env.DB)
        .select({ id: schema.scribes.id, isFloat: schema.scribes.isFloat, homeZip: schema.scribes.homeZip })
        .from(schema.scribes)
        .where(eq(schema.scribes.orgId, c.var.user.orgId)),
    ),
  )

  .patch("/scribes/:id", requireManager("edit_directory"), async (c) => {
    const id = c.req.param("id");
    const input = ScribeCoverageInput.parse(await c.req.json());
    const set: { isFloat?: boolean; homeZip?: string | null } = {};
    if (input.isFloat !== undefined) set.isFloat = input.isFloat;
    if (input.homeZip !== undefined) set.homeZip = input.homeZip;
    if (!Object.keys(set).length) return c.json({ error: "nothing_to_change" }, 400);
    const res = await db(c.env.DB)
      .update(schema.scribes)
      .set(set)
      .where(and(eq(schema.scribes.id, id), eq(schema.scribes.orgId, c.var.user.orgId)))
      .returning({ id: schema.scribes.id, isFloat: schema.scribes.isFloat, homeZip: schema.scribes.homeZip });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    if (set.homeZip) c.executionCtx.waitUntil(locateZip(c.env, set.homeZip));
    live(c, "scribe", id);
    return c.json(res[0]);
  })

  .get("/emergencies", requireAdmin(), async (c) => c.json(await listEmergencies(c.env, c.var.user.orgId, (await todayOf(c)))))

  .post("/emergencies", requireAdmin(), async (c) => {
    const input = SiteEmergencyInput.parse(await c.req.json());
    const { orgId, userId, name } = c.var.user;
    const res = await declareEmergency(c.env, { orgId, userId, name }, input, await providerScope(c));
    if (!res.ok) return c.json({ error: res.error }, res.error === "not_found" ? 404 : 409);
    setActivity(c, { entityId: res.id });
    live(c, "coverage", res.id);
    live(c, "closure", res.id);
    live(c, "shift", res.id);
    return c.json(res, 201);
  })

  .post("/emergencies/:id/remind", requireAdmin(), async (c) => {
    const res = await remindUnread(c.env, c.var.user.orgId, c.req.param("id"));
    if (!res) return c.json({ error: "not_found" }, 404);
    return c.json(res);
  });

// ---- Scribes ------------------------------------------------------------------
const me = (c: C) => c.var.user.scribeId;
const notScribe = (c: C) => c.json({ error: "not_a_scribe" }, 403);

export const portalShiftToolRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/late", async (c) => {
    const scribeId = me(c);
    return c.json(scribeId ? await myLateNotices(c.env, c.var.user.orgId, scribeId) : []);
  })
  .post("/late/:shiftId", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    const input = RunningLateInput.parse(await c.req.json());
    const { orgId, userId, name } = c.var.user;
    const res = await sayRunningLate(c.env, { orgId, userId, name }, scribeId, c.req.param("shiftId"), input);
    if (!res.ok) return c.json({ error: res.error }, 409);
    setActivity(c, { entityId: c.req.param("shiftId") });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "coverage", id: res.id, op: "create" }));
    return c.json(res, 201);
  })

  .get("/follows", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    return c.json(await followState(c.env, c.var.user.orgId, scribeId));
  })
  .put("/follows", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    const input = FollowInput.parse(await c.req.json());
    if (!(await setFollow(c.env, c.var.user.orgId, scribeId, input))) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: scribeId, op: "update" }));
    return c.json(await followState(c.env, c.var.user.orgId, scribeId));
  })
  .patch("/follows/alerts", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    const { alerts } = z.object({ alerts: OpenShiftAlerts }).parse(await c.req.json());
    await setAlerts(c.env, c.var.user.orgId, scribeId, alerts);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: scribeId, op: "update" }));
    return c.json({ alerts });
  })

  .post("/pickups/:id/partial", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    const part = PartialPickupInput.parse(await c.req.json());
    const { orgId, userId, name } = c.var.user;
    const res = await requestShift(c.env, { orgId, userId, name, exec: c.executionCtx }, scribeId, c.req.param("id"), part);
    if (!res.ok) return c.json({ error: res.error, ...(res.message ? { message: res.message } : {}) }, res.status);
    return c.json(res, res.kind === "requested" && res.existing ? 200 : 201);
  })

  .get("/home-zip", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    const row = await db(c.env.DB).select({ homeZip: schema.scribes.homeZip }).from(schema.scribes).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, c.var.user.orgId))).get();
    return c.json({ homeZip: row?.homeZip ?? null });
  })
  .patch("/home-zip", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    const { homeZip } = z.object({ homeZip: HomeZip.nullable() }).parse(await c.req.json());
    await db(c.env.DB).update(schema.scribes).set({ homeZip }).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, c.var.user.orgId)));
    if (homeZip) c.executionCtx.waitUntil(locateZip(c.env, homeZip));
    return c.json({ homeZip });
  })

  .get("/emergencies", async (c) => {
    const scribeId = me(c);
    return c.json(scribeId ? await myEmergencies(c.env, c.var.user.orgId, scribeId, (await todayOf(c))) : []);
  })
  .post("/emergencies/:id/read", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return notScribe(c);
    if (!(await scribeRead(c.env, c.var.user.orgId, c.req.param("id"), scribeId))) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "coverage", id: c.req.param("id"), op: "update" }));
    return c.body(null, 204);
  });

// ---- Public: Providers confirm a Site Emergency email -----------------------------
export const publicEmergencyRoutes = new Hono<AppEnv>()
  .get("/:token", async (c) => {
    const v = await providerView(c.env, c.req.param("token"));
    if (!v) return c.json({ error: "not_found" }, 404);
    const { orgId: _o, emergencyId: _e, ...body } = v;
    return c.json(body);
  })
  // POST, not GET: mail scanners open links, and that mustn't count as read.
  .post("/:token", async (c) => {
    const res = await providerRead(c.env, c.req.param("token"));
    if (!res) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, res.orgId, { entity: "coverage", id: res.emergencyId, op: "update" }));
    return c.json({ read: true });
  });

// ---- Inbound texts (Reply YES) ---------------------------------------------------
export const smsWebhook = new Hono<AppEnv>().post("/", async (c) => {
  const provider = inboundProvider(c.env);
  if (!provider) return c.text("not found", 404);
  let from: string | undefined;
  let to: string | undefined;
  let text: string | undefined;
  if (provider === "twilio") {
    const params = Object.fromEntries(new URLSearchParams(await c.req.text())) as Record<string, string>;
    const url = `${c.env.API_URL.replace(/\/$/, "")}/webhooks/sms`;
    if (!(await validTwilioSignature(c.env.TWILIO_AUTH_TOKEN!, url, params, c.req.header("x-twilio-signature")))) return c.text("bad signature", 401);
    from = params.From;
    to = params.To;
    text = params.Body;
  } else {
    const raw = await c.req.text();
    if (!(await validTelnyxSignature(c.env.TELNYX_PUBLIC_KEY!, raw, c.req.header("telnyx-signature-ed25519"), c.req.header("telnyx-timestamp")))) return c.text("bad signature", 401);
    const body = (() => {
      try {
        return JSON.parse(raw) as { data?: { event_type?: string; payload?: { from?: { phone_number?: string }; to?: { phone_number?: string }[]; text?: string } } };
      } catch {
        return null;
      }
    })();
    if (body?.data?.event_type !== "message.received") return c.text("ok");
    from = body.data.payload?.from?.phone_number;
    to = body.data.payload?.to?.[0]?.phone_number;
    text = body.data.payload?.text;
  }
  if (!from || !text) return provider === "twilio" ? twiml(c) : c.text("ok");
  // Answer at once (providers retry slow webhooks); take the Shift and text back after.
  c.executionCtx.waitUntil(
    (async () => {
      const r = await handleReply(c.env, from, text, c.executionCtx, Date.now(), to ?? null);
      if (r.reply && r.orgId) await sendReply(c.env, r.orgId, from, r.reply, toE164(to));
    })().catch((e) => console.error("sms reply", e)),
  );
  return provider === "twilio" ? twiml(c) : c.text("ok");
});

const twiml = (c: C) => c.body("<Response></Response>", 200, { "Content-Type": "text/xml" });
