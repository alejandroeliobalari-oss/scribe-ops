/**
 * Senior Account Manager tools (ideas round three, workstream 4, docs/adr/0045). Mounted at
 * /api/client-success. Managers see only the Clients in their client scope (docs/adr/0035):
 * the Senior Account Manager every Client, a Senior Chief Scribe their assigned Clients, a
 * Chief Scribe the Clients of their Divisions (and staffing risk for their own Divisions only).
 *
 *   GET    /overview                              every Client I see: hours, coverage, trend, concerns, health (SAM1, SAM2)
 *   GET    /clients/:id                           one Client: health, staffing risk, concerns, meetings, pipeline (SAM1-7)
 *   PUT    /clients/:id/dates                     { renewalOn, nextReviewOn } (edit_directory, SAM6)
 *   POST   /clients/:id/concerns                  ConcernInput (SAM3)
 *   PATCH  /clients/:id/concerns/:concernId       ConcernUpdate
 *   DELETE /clients/:id/concerns/:concernId
 *   POST   /clients/:id/meetings                  MeetingInput; a follow-up date adds a Task (SAM4)
 *   DELETE /clients/:id/meetings/:meetingId
 *   POST   /clients/:id/pipeline                  PipelineInput (edit_directory, SAM5)
 *   PATCH  /clients/:id/pipeline/:entryId         PipelineUpdate (edit_directory)
 *   DELETE /clients/:id/pipeline/:entryId         (edit_directory)
 *
 * Client logins (docs/adr/0036), for CLI4 in workstream 5:
 *   GET    /mine/concerns                         concerns my Client raised: title, status, shared resolution
 *   POST   /mine/concerns                         ClientConcernInput: raise one (source "client")
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { ClientConcernInput, ClientDatesInput, ConcernInput, ConcernUpdate, MeetingInput, PipelineInput, PipelineUpdate, type ClientSuccessDetail } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import type { AppEnv } from "../env";
import { clientScopeOf, visibleScribeIds } from "../clients/wall";
import { loadClientFacts, loadOverview, overviewRow } from "../client-success/load";
import {
  InputError,
  addConcern,
  addMeeting,
  addPipeline,
  clientConcernsForClient,
  clientManagers,
  deleteConcern,
  deleteMeeting,
  deletePipeline,
  listConcerns,
  listMeetings,
  listPipeline,
  raiseClientConcern,
  setClientDates,
  updateConcern,
  updatePipeline,
} from "../client-success/service";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { clients, providers, providerSites, clientSites, sites, divisions } = schema;
const notFound = (c: C) => c.json({ error: "not_found" }, 404);
const live = (c: C, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "site", id, op: "update" }));
const bad = (c: C, e: unknown) => {
  if (e instanceof InputError) return c.json({ error: e.code, message: e.message }, 400);
  throw e;
};

/** The Client, if it exists in my org and my client scope. */
async function myClient(c: C): Promise<{ id: string; name: string } | null> {
  const d = db(c.env.DB);
  const client = await d.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, c.req.param("id")!), eq(clients.orgId, c.var.user.orgId))).get();
  if (!client) return null;
  const scope = await clientScopeOf(d, c.var.user);
  return scope === "all" || scope.includes(client.id) ? client : null;
}

export const clientSuccessRoutes = new Hono<AppEnv>()
  // ---- Client logins (CLI4): only their own Client, only what is shared with them.
  .get("/mine/concerns", requireUser("client"), async (c) => {
    const u = c.var.user;
    if (!u.clientId) return notFound(c);
    return c.json(await clientConcernsForClient(db(c.env.DB), u.orgId, u.clientId));
  })
  .post("/mine/concerns", requireUser("client"), async (c) => {
    const u = c.var.user;
    if (!u.clientId) return notFound(c);
    const input = ClientConcernInput.parse(await c.req.json());
    try {
      const id = await raiseClientConcern(c.env, u.orgId, u.clientId, input, u.userId);
      setActivity(c, { entityId: u.clientId, summary: "Raised a client concern" });
      live(c, u.clientId);
      return c.json({ id }, 201);
    } catch (e) {
      return bad(c, e);
    }
  })

  // ---- Managers
  .get("/overview", requireManager(), async (c) => {
    const d = db(c.env.DB);
    const scope = await clientScopeOf(d, c.var.user);
    return c.json(await loadOverview(d, c.var.user.orgId, scope === "all" ? null : scope));
  })
  .get("/clients/:id", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const u = c.var.user;
    const d = db(c.env.DB);
    const now = new Date();
    const today = (await todayOf(c, now));
    const cf = await loadClientFacts(d, u.orgId, [client.id], now);
    const row = overviewRow(cf, cf.clients[0]!, now.toISOString());
    let risks = cf.risks.get(client.id) ?? [];
    if (u.role === "chief_scribe") {
      // A Chief Scribe sees the risk count, but the names only for their own Divisions' people.
      const [seen, mine] = await Promise.all([
        visibleScribeIds(d, u),
        d.select({ id: providers.id }).from(providers).where(and(eq(providers.orgId, u.orgId), inArray(providers.divisionId, u.divisionIds?.length ? u.divisionIds : ["-"]))),
      ]);
      const myProviders = new Set(mine.map((p) => p.id));
      risks = risks.filter((r) => (r.provider ? myProviders.has(r.provider.id) : !!r.scribe && (seen === "all" || seen.has(r.scribe.id))));
    }
    const [siteRows, divRows] = await Promise.all([
      d.select({ id: sites.id, name: sites.name }).from(clientSites).innerJoin(sites, eq(sites.id, clientSites.siteId)).where(and(eq(clientSites.orgId, u.orgId), eq(clientSites.clientId, client.id))).orderBy(asc(sites.name)),
      d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(and(eq(divisions.orgId, u.orgId), eq(divisions.clientId, client.id))).orderBy(asc(divisions.name)),
    ]);
    const siteIds = siteRows.map((s) => s.id);
    const divIds = divRows.map((v) => v.id);
    const atMySites = siteIds.length ? d.select({ id: providerSites.providerId }).from(providerSites).where(inArray(providerSites.siteId, siteIds)) : null;
    const providerRows =
      siteIds.length || divIds.length
        ? await d
            .select({ id: providers.id, name: providers.name })
            .from(providers)
            .where(and(eq(providers.orgId, u.orgId), or(divIds.length ? inArray(providers.divisionId, divIds) : undefined, atMySites ? inArray(providers.id, atMySites) : undefined)))
            .orderBy(asc(providers.name))
        : [];
    const [concerns, meetings, pipeline, owners] = await Promise.all([
      listConcerns(d, u.orgId, client.id, today),
      listMeetings(d, u.orgId, client.id),
      listPipeline(d, u.orgId, client.id, today),
      clientManagers(d, u.orgId, client.id),
    ]);
    const body: ClientSuccessDetail = {
      row,
      risks,
      concerns,
      meetings,
      pipeline,
      providers: providerRows,
      sites: siteRows,
      divisions: divRows,
      owners: owners.map(({ id, name }) => ({ id, name })),
    };
    return c.json(body);
  })
  .put("/clients/:id/dates", requireManager("edit_directory"), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = ClientDatesInput.parse(await c.req.json());
    await setClientDates(db(c.env.DB), c.var.user.orgId, client.id, input);
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  })

  // ---- Concerns (SAM3)
  .post("/clients/:id/concerns", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = ConcernInput.parse(await c.req.json());
    try {
      const id = await addConcern(db(c.env.DB), c.var.user.orgId, client.id, input, c.var.user.userId, (await todayOf(c)));
      setActivity(c, { entityId: client.id, subject: client.name });
      live(c, client.id);
      return c.json({ id }, 201);
    } catch (e) {
      return bad(c, e);
    }
  })
  .patch("/clients/:id/concerns/:concernId", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = ConcernUpdate.parse(await c.req.json());
    try {
      if (!(await updateConcern(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("concernId"), input, (await todayOf(c))))) return notFound(c);
    } catch (e) {
      return bad(c, e);
    }
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  })
  .delete("/clients/:id/concerns/:concernId", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    if (!(await deleteConcern(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("concernId")))) return notFound(c);
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  })

  // ---- Meeting log (SAM4)
  .post("/clients/:id/meetings", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = MeetingInput.parse(await c.req.json());
    const r = await addMeeting(db(c.env.DB), c.var.user.orgId, client.id, client.name, input, { userId: c.var.user.userId, role: c.var.user.role });
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    if (r.taskId) c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "task", id: r.taskId, op: "create" }));
    return c.json(r, 201);
  })
  .delete("/clients/:id/meetings/:meetingId", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    if (!(await deleteMeeting(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("meetingId")))) return notFound(c);
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  })

  // ---- New provider pipeline (SAM5)
  .post("/clients/:id/pipeline", requireManager("edit_directory"), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = PipelineInput.parse(await c.req.json());
    try {
      const id = await addPipeline(db(c.env.DB), c.var.user.orgId, client.id, input, c.var.user.userId, (await todayOf(c)));
      setActivity(c, { entityId: client.id, subject: client.name });
      live(c, client.id);
      return c.json({ id }, 201);
    } catch (e) {
      return bad(c, e);
    }
  })
  .patch("/clients/:id/pipeline/:entryId", requireManager("edit_directory"), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = PipelineUpdate.parse(await c.req.json());
    try {
      if (!(await updatePipeline(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("entryId"), input, (await todayOf(c))))) return notFound(c);
    } catch (e) {
      return bad(c, e);
    }
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  })
  .delete("/clients/:id/pipeline/:entryId", requireManager("edit_directory"), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    if (!(await deletePipeline(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("entryId")))) return notFound(c);
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  });
