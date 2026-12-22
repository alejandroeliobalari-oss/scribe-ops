/**
 * Client tools (ideas round three, workstream 5, docs/adr/0046). Mounted at /api/client-tools.
 *
 * Client logins (docs/adr/0036), always their own Client and never a Scribe's name:
 *   GET    /mine/home                      ClientHome: welcome done? monthly email on? satisfaction question due?
 *   POST   /mine/welcome                   { monthlyEmail } close the welcome (ONB6)
 *   PUT    /mine/monthly-email             { on } get the monthly email or not (CLI2)
 *   GET    /mine/upcoming                  next two weeks per provider per day (CLI1)
 *   GET    /mine/picks                     their providers and locations, names only, for the forms
 *   GET    /mine/asks                      their asks for coverage and how each is going (CLI3)
 *   POST   /mine/asks                      CoverageAskInput
 *   POST   /mine/satisfaction              SatisfactionInput: answer or skip this quarter (CLI6)
 * Concerns (CLI4) are /api/client-success/mine/concerns (docs/adr/0045).
 *
 * Managers, for a Client in their client scope (docs/adr/0035):
 *   GET    /clients/:id/upcoming           what the client sees under Next two weeks
 *   GET    /clients/:id/asks               the client's asks, with the Task each made
 *   PATCH  /clients/:id/asks/:askId        CoverageAskUpdate: status and what the client reads
 *   GET    /clients/:id/satisfaction       SatisfactionSummary
 *   GET    /clients/:id/email              ClientToolsDetail: drafts, sent emails, recipients, auto-send
 *   PUT    /clients/:id/email/settings     { autoSend } (edit_directory)
 *   POST   /clients/:id/email/draft        { month? } make or remake a month's draft (default last month)
 *   PATCH  /clients/:id/email/:emailId     MonthlyEmailEdit (drafts only)
 *   POST   /clients/:id/email/:emailId/send  send to every login who gets it
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { ClientMonthlyEmailPref, ClientWelcomeInput, CoverageAskInput, CoverageAskUpdate, MonthlyEmailEdit, MonthlyEmailSettingsInput, SatisfactionInput, previousMonth } from "@scribe-ops/shared";
import { z } from "zod";
import { requireManager, requireUser } from "../auth/session";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import type { AppEnv } from "../env";
import { clientScopeOf } from "../clients/wall";
import { InputError } from "../client-success/service";
import { clientPickLists, clientReach, loadUpcoming } from "../client-tools/load";
import {
  addCoverageAsk,
  answerSatisfaction,
  clientHome,
  clientToolsDetail,
  draftMonthlyEmail,
  editMonthlyEmail,
  listCoverageAsks,
  satisfactionSummary,
  sendMonthlyEmail,
  setClientPrefs,
  updateCoverageAsk,
} from "../client-tools/service";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { clients } = schema;
const notFound = (c: C) => c.json({ error: "not_found" }, 404);
const live = (c: C, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "site", id, op: "update" }));
const bad = (c: C, e: unknown) => {
  if (e instanceof InputError) return c.json({ error: e.code, message: e.message }, 400);
  throw e;
};
const DraftInput = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullish() });

/** The client login's own Client. */
const mine = (c: C) => {
  const u = c.var.user;
  return u.clientId ? { userId: u.userId, clientId: u.clientId } : null;
};

/** The Client, if it exists in my org and my client scope. */
async function myClient(c: C): Promise<{ id: string; name: string } | null> {
  const d = db(c.env.DB);
  const client = await d.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, c.req.param("id")!), eq(clients.orgId, c.var.user.orgId))).get();
  if (!client) return null;
  const scope = await clientScopeOf(d, c.var.user);
  return scope === "all" || scope.includes(client.id) ? client : null;
}

export const clientToolsRoutes = new Hono<AppEnv>()
  // ---- Client logins
  .get("/mine/home", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    return c.json(await clientHome(db(c.env.DB), c.var.user.orgId, me, (await todayOf(c))));
  })
  .post("/mine/welcome", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    const input = ClientWelcomeInput.parse(await c.req.json());
    await setClientPrefs(db(c.env.DB), c.var.user.orgId, me.userId, { welcomed: true, monthlyEmail: input.monthlyEmail });
    return c.json({ ok: true });
  })
  .put("/mine/monthly-email", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    const input = ClientMonthlyEmailPref.parse(await c.req.json());
    await setClientPrefs(db(c.env.DB), c.var.user.orgId, me.userId, { monthlyEmail: input.on });
    return c.json({ ok: true });
  })
  .get("/mine/upcoming", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    const up = await loadUpcoming(db(c.env.DB), c.var.user.orgId, me.clientId);
    return up ? c.json(up) : notFound(c);
  })
  .get("/mine/picks", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    const d = db(c.env.DB);
    const reach = await clientReach(d, c.var.user.orgId, me.clientId);
    return reach ? c.json(await clientPickLists(d, c.var.user.orgId, reach)) : notFound(c);
  })
  .get("/mine/asks", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    return c.json(await listCoverageAsks(db(c.env.DB), c.var.user.orgId, me.clientId, false));
  })
  .post("/mine/asks", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    const input = CoverageAskInput.parse(await c.req.json());
    try {
      const id = await addCoverageAsk(c.env, c.var.user.orgId, me.clientId, input, me.userId, (await todayOf(c)));
      setActivity(c, { entityId: me.clientId, summary: "Asked for coverage" });
      live(c, me.clientId);
      c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "task", id, op: "create" }));
      return c.json({ id }, 201);
    } catch (e) {
      return bad(c, e);
    }
  })
  .post("/mine/satisfaction", requireUser("client"), async (c) => {
    const me = mine(c);
    if (!me) return notFound(c);
    const input = SatisfactionInput.parse(await c.req.json());
    await answerSatisfaction(c.env, c.var.user.orgId, me, input, (await todayOf(c)));
    live(c, me.clientId);
    return c.json({ ok: true });
  })

  // ---- Managers
  .get("/clients/:id/upcoming", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const up = await loadUpcoming(db(c.env.DB), c.var.user.orgId, client.id);
    return up ? c.json(up) : notFound(c);
  })
  .get("/clients/:id/asks", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    return c.json(await listCoverageAsks(db(c.env.DB), c.var.user.orgId, client.id, true));
  })
  .patch("/clients/:id/asks/:askId", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = CoverageAskUpdate.parse(await c.req.json());
    if (!(await updateCoverageAsk(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("askId"), input))) return notFound(c);
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ ok: true });
  })
  .get("/clients/:id/satisfaction", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    return c.json(await satisfactionSummary(db(c.env.DB), c.var.user.orgId, client.id, (await todayOf(c))));
  })
  .get("/clients/:id/email", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    return c.json(await clientToolsDetail(db(c.env.DB), c.var.user.orgId, client.id));
  })
  .put("/clients/:id/email/settings", requireManager("edit_directory"), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = MonthlyEmailSettingsInput.parse(await c.req.json());
    await db(c.env.DB).update(clients).set({ monthlyEmailAuto: input.autoSend }).where(and(eq(clients.id, client.id), eq(clients.orgId, c.var.user.orgId)));
    setActivity(c, { entityId: client.id, subject: client.name, summary: `${input.autoSend ? "Turned on" : "Turned off"} sending ${client.name}'s monthly email without review` });
    live(c, client.id);
    return c.json({ ok: true });
  })
  .post("/clients/:id/email/draft", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = DraftInput.parse(await c.req.json().catch(() => ({})));
    const today = (await todayOf(c));
    const month = input.month && input.month <= today.slice(0, 7) ? input.month : previousMonth(today);
    const id = await draftMonthlyEmail(c.env, c.var.user.orgId, client.id, month);
    if (!id) return notFound(c);
    setActivity(c, { entityId: client.id, subject: client.name });
    live(c, client.id);
    return c.json({ id }, 201);
  })
  .patch("/clients/:id/email/:emailId", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    const input = MonthlyEmailEdit.parse(await c.req.json());
    if (!(await editMonthlyEmail(db(c.env.DB), c.var.user.orgId, client.id, c.req.param("emailId"), input))) return notFound(c);
    live(c, client.id);
    return c.json({ ok: true });
  })
  .post("/clients/:id/email/:emailId/send", requireManager(), async (c) => {
    const client = await myClient(c);
    if (!client) return notFound(c);
    try {
      const res = await sendMonthlyEmail(c.env, c.var.user.orgId, client.id, c.req.param("emailId"), c.var.user.userId);
      if (!res) return notFound(c);
      setActivity(c, { entityId: client.id, subject: client.name, summary: `Sent ${client.name}'s monthly email` });
      live(c, client.id);
      return c.json(res);
    } catch (e) {
      return bad(c, e);
    }
  });
