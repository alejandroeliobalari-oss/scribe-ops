/**
 * Client logins and the client metrics dashboard (docs/adr/0036). Mounted at /api/client-portal.
 *
 *   GET    /dashboard?preset&from&to&month       a Client login: their own Client's metrics
 *   GET    /dashboard?clientId&preset&from&to    managers: preview a Client they can see
 *   GET    /clients/:id/logins                   team: a Client's logins
 *   POST   /clients/:id/logins                   team: { name, email } add one (they sign in with Google)
 *   DELETE /clients/:id/logins/:userId           team: remove one and sign them out everywhere
 *
 * A Client login only reaches /dashboard here and /me, /security/sessions elsewhere: requireUser()
 * with no roles refuses them (auth/session.ts), so no other route leaks Scribe or schedule data.
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, isNull } from "drizzle-orm";
import { ClientDashboardQuery, ClientLoginInput, MANAGER_ROLES, type ClientLoginView } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { db, newId, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { clientScopeOf, loadWall } from "../clients/wall";
import { loadClientDashboard } from "../client-portal/load";
import { OTHER_COMPANY_EMAIL, emailInOtherCompany } from "../company/email";

const { users, sessions, clients } = schema;
type C = Context<AppEnv>;

const notFound = (c: C) => c.json({ error: "not_found" }, 404);

/** The Client, when it's in the org and the manager sees it (docs/adr/0035). */
async function visibleClient(c: C, clientId: string) {
  const u = c.var.user;
  const d = db(c.env.DB);
  const row = await d.select({ id: clients.id, name: clients.name, internal: clients.internal }).from(clients).where(and(eq(clients.id, clientId), eq(clients.orgId, u.orgId))).get();
  if (!row) return null;
  const scope = await clientScopeOf(d, u, await loadWall(d, u.orgId));
  return scope === "all" || scope.includes(row.id) ? row : null;
}

async function loginViews(d: DB, orgId: string, clientId: string): Promise<ClientLoginView[]> {
  const rows = await d
    .select({ userId: users.id, name: users.name, email: users.email, googleSub: users.googleSub, createdAt: users.createdAt })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.clientId, clientId), eq(users.role, "client"), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  return rows.map((r) => ({ userId: r.userId, name: r.name, email: r.email, hasSignedIn: !!r.googleSub, invitedAt: r.createdAt ?? null }));
}

export const clientPortalRoutes = new Hono<AppEnv>()
  .get("/dashboard", requireUser("client", ...MANAGER_ROLES), async (c) => {
    const u = c.var.user;
    const parsed = ClientDashboardQuery.safeParse({
      preset: c.req.query("preset") || undefined,
      from: c.req.query("from") || undefined,
      to: c.req.query("to") || undefined,
      month: c.req.query("month") || undefined,
    });
    if (!parsed.success) return c.json({ error: "invalid", message: parsed.error.issues[0]?.message ?? "Check the dates." }, 400);
    let clientId: string | null;
    if (u.role === "client") clientId = u.clientId ?? null;
    else {
      const asked = c.req.query("clientId");
      clientId = asked && (await visibleClient(c, asked)) ? asked : null;
    }
    if (!clientId) return notFound(c);
    const dash = await loadClientDashboard(db(c.env.DB), u.orgId, clientId, parsed.data);
    return dash ? c.json(dash) : notFound(c);
  })
  .get("/clients/:id/logins", requireManager("team"), async (c) => {
    const client = await visibleClient(c, c.req.param("id"));
    if (!client) return notFound(c);
    return c.json(await loginViews(db(c.env.DB), c.var.user.orgId, client.id));
  })
  .post("/clients/:id/logins", requireManager("team"), async (c) => {
    const client = await visibleClient(c, c.req.param("id"));
    if (!client) return notFound(c);
    // "Our own" locations get no client logins (docs/adr/0070).
    if (client.internal) return c.json({ error: "our_own", message: "Your own locations don't get client logins. Make it a real client first in Settings, Structure." }, 409);
    const input = ClientLoginInput.parse(await c.req.json());
    const me = c.var.user;
    const d = db(c.env.DB);
    const taken = await d.select({ id: users.id, orgId: users.orgId, role: users.role, removedAt: users.removedAt, clientId: users.clientId }).from(users).where(and(eq(users.orgId, me.orgId), eq(users.email, input.email))).get();
    // A removed Client login, or one whose Client was deleted, can be brought back (for this or another Client); anyone else keeps their account.
    if (taken && !((taken.removedAt || !taken.clientId) && taken.orgId === me.orgId && taken.role === "client")) {
      return c.json({ error: "email_taken", message: "Someone already signs in to Roster with that email. Use their work email at the client." }, 409);
    }
    const scribe = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.orgId, me.orgId), eq(schema.scribes.workEmail, input.email))).get();
    if (scribe) return c.json({ error: "email_taken", message: "That email belongs to a Scribe. Use the client contact's own email." }, 409);
    if (await emailInOtherCompany(d, me.orgId, input.email)) return c.json({ error: "email_taken", message: OTHER_COMPANY_EMAIL }, 409);
    const userId = taken?.id ?? newId("usr");
    if (taken) await d.update(users).set({ name: input.name, clientId: client.id, removedAt: null }).where(eq(users.id, userId));
    else await d.insert(users).values({ id: userId, orgId: me.orgId, email: input.email, name: input.name, role: "client", clientId: client.id, googleSub: null });
    setActivity(c, { entityType: "settings", entityId: userId, summary: `Gave ${input.name} a client login for ${client.name}`, subject: `${input.name} · Client` });
    c.executionCtx.waitUntil(emitLive(c.env, me.orgId, { entity: "team", id: userId, op: "create" }));
    return c.json((await loginViews(d, me.orgId, client.id)).find((l) => l.userId === userId), 201);
  })
  .delete("/clients/:id/logins/:userId", requireManager("team"), async (c) => {
    const client = await visibleClient(c, c.req.param("id"));
    if (!client) return notFound(c);
    const me = c.var.user;
    const d = db(c.env.DB);
    const target = await d
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.id, c.req.param("userId")), eq(users.orgId, me.orgId), eq(users.clientId, client.id), eq(users.role, "client"), isNull(users.removedAt)))
      .get();
    if (!target) return notFound(c);
    await d.batch([d.delete(sessions).where(eq(sessions.userId, target.id)), d.update(users).set({ removedAt: new Date().toISOString() }).where(eq(users.id, target.id))]);
    setActivity(c, { entityType: "settings", entityId: target.id, summary: `Removed ${target.name}'s client login for ${client.name}` });
    c.executionCtx.waitUntil(emitLive(c.env, me.orgId, { entity: "team", id: target.id, op: "delete" }));
    return c.body(null, 204);
  });
