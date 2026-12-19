/**
 * The provider portal (docs/adr/0051). Mounted at /api/provider-portal.
 *
 * Provider logins (role "provider"), for the Providers they're linked to only:
 *   GET    /mine/schedule                       next 14 days of Shifts and their Scribes' upcoming time off
 *   GET    /mine/scribes                        regular Scribes: photo, full name, work email and phone
 *   GET    /mine/requests                       requests, concerns and compliments they sent, with our replies
 *   POST   /mine/requests                       ProviderRequestInput: a Task for the Provider's Chief Scribe
 *   POST   /mine/feedback                       ProviderFeedbackInput: a concern or a compliment
 *   GET    /photos/:scribeId                    a Scribe's photo, only for one of their Scribes
 *
 * Managers:
 *   GET    /providers/:id/requests              schedule: what the Provider's team sent
 *   PATCH  /providers/:id/requests/:requestId   schedule: ProviderRequestUpdate, emails the sender
 *   GET    /providers/:id/logins                team (senior roles): who can sign in for this Provider
 *   POST   /providers/:id/logins                team: { name, email, providerIds } invite or link more Providers
 *   DELETE /providers/:id/logins/:userId        team: unlink; a login left with none is removed and signed out
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { ProviderFeedbackInput, ProviderLoginInput, ProviderRequestInput, ProviderRequestUpdate } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { assertProvider, providerInScope } from "../auth/scope";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { getPhoto } from "../scribe-portal/service";
import { linkedProviders, loadSchedule, loadScribes } from "../provider-portal/load";
import { PortalError, addFeedback, addLogin, addRequest, answerRequest, listRequests, loginsFor, removeLogin } from "../provider-portal/service";

type C = Context<AppEnv>;
const notFound = (c: C) => c.json({ error: "not_found" }, 404);
const portalError = (c: C, e: unknown) => {
  if (e instanceof PortalError) return c.json({ error: e.code, message: e.message }, e.status);
  throw e;
};

const mine = (c: C) => linkedProviders(db(c.env.DB), c.var.user.orgId, c.var.user.userId);

async function providerRow(c: C, id: string) {
  return db(c.env.DB).select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(and(eq(schema.providers.id, id), eq(schema.providers.orgId, c.var.user.orgId))).get();
}

export const providerPortalRoutes = new Hono<AppEnv>()
  // ---- Provider logins ----
  .get("/mine/schedule", requireUser("provider"), async (c) => c.json(await loadSchedule(db(c.env.DB), c.var.user.orgId, await mine(c))))
  .get("/mine/scribes", requireUser("provider"), async (c) => c.json(await loadScribes(db(c.env.DB), c.var.user.orgId, await mine(c))))
  .get("/mine/requests", requireUser("provider"), async (c) => {
    const ps = await mine(c);
    return c.json(await listRequests(db(c.env.DB), c.var.user.orgId, ps.map((p) => p.id)));
  })
  .post("/mine/requests", requireUser("provider"), async (c) => {
    const u = c.var.user;
    const input = ProviderRequestInput.parse(await c.req.json());
    const provider = (await mine(c)).find((p) => p.id === input.providerId);
    if (!provider) return notFound(c);
    const id = await addRequest(c.env, { orgId: u.orgId, userId: u.userId, name: u.name }, provider, input);
    setActivity(c, { entityType: "task", entityId: id, summary: `${provider.name}'s team sent a request`, subject: provider.name });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "task", id, op: "create" }));
    return c.json({ id }, 201);
  })
  .post("/mine/feedback", requireUser("provider"), async (c) => {
    const u = c.var.user;
    const input = ProviderFeedbackInput.parse(await c.req.json());
    const provider = (await mine(c)).find((p) => p.id === input.providerId);
    if (!provider) return notFound(c);
    try {
      const id = await addFeedback(c.env, { orgId: u.orgId, userId: u.userId, name: u.name }, provider, input);
      setActivity(c, { entityType: "task", entityId: id, summary: input.kind === "compliment" ? `${provider.name}'s team thanked a scribe` : `${provider.name}'s team raised a concern`, subject: provider.name });
      c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: input.kind === "compliment" ? "scribe" : "task", id, op: "create" }));
      return c.json({ id }, 201);
    } catch (e) {
      return portalError(c, e);
    }
  })
  .get("/photos/:scribeId", requireUser("provider"), async (c) => {
    const u = c.var.user;
    const scribeId = c.req.param("scribeId");
    const d = db(c.env.DB);
    // Only a Scribe who works with one of their Providers.
    if (!(await loadScribes(d, u.orgId, await mine(c))).some((s) => s.id === scribeId)) return notFound(c);
    const photo = await getPhoto(d, u.orgId, scribeId);
    if (!photo) return notFound(c);
    return new Response(photo.bytes, { headers: { "content-type": photo.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  })

  // ---- Managers ----
  .get("/providers/:id/requests", requireManager("schedule"), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    if (!(await providerRow(c, id))) return notFound(c);
    return c.json(await listRequests(db(c.env.DB), c.var.user.orgId, [id]));
  })
  .patch("/providers/:id/requests/:requestId", requireManager("schedule"), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    const input = ProviderRequestUpdate.parse(await c.req.json());
    const u = c.var.user;
    const ok = await answerRequest(c.env, u.orgId, id, c.req.param("requestId"), input, u.userId);
    if (!ok) return notFound(c);
    setActivity(c, { entityType: "task", entityId: c.req.param("requestId"), summary: "Answered a provider portal request" });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "task", id: c.req.param("requestId"), op: "update" }));
    return c.json({ ok: true });
  })
  .get("/providers/:id/logins", requireManager("team"), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    if (!(await providerRow(c, id))) return notFound(c);
    return c.json(await loginsFor(db(c.env.DB), c.var.user.orgId, id));
  })
  .post("/providers/:id/logins", requireManager("team"), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    const provider = await providerRow(c, id);
    if (!provider) return notFound(c);
    const raw = ProviderLoginInput.parse(await c.req.json());
    const input = { ...raw, providerIds: [...new Set([id, ...raw.providerIds])] };
    for (const pid of input.providerIds) if (!(await providerInScope(c, pid))) return notFound(c);
    const u = c.var.user;
    try {
      const res = await addLogin(c.env, u.orgId, input, u.userId);
      setActivity(c, { entityType: "settings", entityId: res.userId, summary: `Gave ${input.name} a provider portal login for ${provider.name}`, subject: `${input.name} · Provider team` });
      c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "team", id: res.userId, op: res.created ? "create" : "update" }));
      return c.json((await loginsFor(db(c.env.DB), u.orgId, id)).find((l) => l.userId === res.userId), res.created ? 201 : 200);
    } catch (e) {
      return portalError(c, e);
    }
  })
  .delete("/providers/:id/logins/:userId", requireManager("team"), async (c) => {
    const id = c.req.param("id");
    await assertProvider(c, id);
    const u = c.var.user;
    const res = await removeLogin(db(c.env.DB), u.orgId, id, c.req.param("userId"));
    if (!res) return notFound(c);
    setActivity(c, { entityType: "settings", entityId: c.req.param("userId"), summary: res.removed ? `Removed ${res.name}'s provider portal login` : `Removed ${res.name}'s access to a provider` });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "team", id: c.req.param("userId"), op: "delete" }));
    return c.body(null, 204);
  });
