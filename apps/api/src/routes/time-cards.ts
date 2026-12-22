/**
 * Time Card Corrections (docs/adr/0018).
 *
 * Scribe portal, mounted at /api/portal/time-cards (requireUser("scribe")):
 *   GET    /            the current pay period and cutoff, Shifts I can correct, my corrections
 *   POST   /            send one: { shiftId, clockIn, clockOut, breakMinutes, reason, note? }
 *   DELETE /:id         withdraw one still waiting for approval
 *
 * Managers, mounted at /api/time-cards. Chief Scribes see corrections for their Divisions'
 * Providers; senior roles see all:
 *   GET    /            ?status=pending|decided|all&from=&to= (work dates)
 *   POST   /:id/approve { note? }
 *   POST   /:id/deny    { note? }
 *   GET    /settings    reminder days before the cutoff and hour, with the current pay period
 *   PUT    /settings    senior roles only (settings permission)
 */
import { Hono, type Context } from "hono";
import { TimeCardCorrectionInput, TimeCardDecisionInput, TimeCardSettings, type PortalTimeCards } from "@scribe-ops/shared";
import { db } from "../db/client";
import { requireAdmin, requireManager, requireUser } from "../auth/session";
import { providerScope } from "../auth/scope";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import { emitLive } from "../live/hub";
import { getTimeOffRules } from "../portal/rules";
import {
  correctableShifts,
  createCorrection,
  decideCorrection,
  getTimeCardSettings,
  listCorrections,
  periodFor,
  saveTimeCardSettings,
  withdrawCorrection,
} from "../time-cards/service";
import type { AppEnv } from "../env";
import { todayOf, zoneOf } from "../org-zone";

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export const portalTimeCardRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/", async (c) => {
    const { orgId, scribeId } = c.var.user;
    const d = db(c.env.DB);
    const rules = await getTimeOffRules(d, orgId);
    const period = periodFor(await todayOf(c), rules, await zoneOf(c));
    if (!scribeId) return c.json({ period, shifts: [], corrections: [] } satisfies PortalTimeCards);
    const [shifts, corrections] = await Promise.all([correctableShifts(d, orgId, scribeId, rules), listCorrections(d, orgId, { scribeId, limit: 50 })]);
    return c.json({ period, shifts, corrections } satisfies PortalTimeCards);
  })
  .post("/", async (c) => {
    const { orgId, userId, name, scribeId } = c.var.user;
    if (!scribeId) return c.json({ error: "not_a_scribe" }, 403);
    const input = TimeCardCorrectionInput.parse(await c.req.json());
    const res = await createCorrection(c.env, (p) => c.executionCtx.waitUntil(p), { orgId, userId, name }, scribeId, input);
    if (!res.ok) return c.json({ error: res.error }, res.error === "already_sent" ? 409 : res.error === "unknown_shift" ? 404 : 400);
    setActivity(c, { entityId: res.correction.id });
    return c.json(res.correction, 201);
  })
  .delete("/:id", async (c) => {
    const { orgId, scribeId } = c.var.user;
    const id = c.req.param("id");
    if (!scribeId || !(await withdrawCorrection(c.env, orgId, id, scribeId))) return c.json({ error: "not_withdrawable" }, 409);
    setActivity(c, { entityId: id });
    return c.body(null, 204);
  });

export const timeCardRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/", async (c) => {
    const { orgId } = c.var.user;
    const status = c.req.query("status") ?? "pending";
    const from = c.req.query("from");
    const to = c.req.query("to");
    if ((from && !isoDate.test(from)) || (to && !isoDate.test(to))) return c.json({ error: "invalid_range" }, 400);
    const scope = await providerScope(c);
    const rows = await listCorrections(db(c.env.DB), orgId, {
      status: status === "pending" ? ["pending"] : status === "decided" ? ["approved", "denied"] : undefined,
      from: from || undefined,
      to: to || undefined,
      providerIds: scope === "all" ? undefined : scope,
    });
    return c.json(rows);
  })
  .get("/settings", async (c) => {
    const d = db(c.env.DB);
    const { orgId } = c.var.user;
    const [settings, rules] = await Promise.all([getTimeCardSettings(d, orgId), getTimeOffRules(d, orgId)]);
    return c.json({ ...settings, period: periodFor(await todayOf(c), rules, await zoneOf(c)) });
  })
  .put("/settings", requireManager("settings"), async (c) => {
    const input = TimeCardSettings.parse(await c.req.json());
    const { orgId } = c.var.user;
    await saveTimeCardSettings(db(c.env.DB), orgId, input);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "time_card", id: orgId, op: "update" }));
    return c.json(input);
  })
  .post("/:id/approve", (c) => decide(c, "approved"))
  .post("/:id/deny", (c) => decide(c, "denied"));

async function decide(c: Context<AppEnv>, outcome: "approved" | "denied") {
  const id = c.req.param("id")!;
  const { orgId, userId, name } = c.var.user;
  const { note } = TimeCardDecisionInput.parse(await c.req.json().catch(() => ({})));
  const [row] = await listCorrections(db(c.env.DB), orgId, { ids: [id] });
  const scope = await providerScope(c);
  if (!row || (scope !== "all" && (!row.providerId || !scope.includes(row.providerId)))) return c.json({ error: "not_found" }, 404);
  const res = await decideCorrection(c.env, { orgId, userId, name }, id, outcome, note);
  if (!res) return c.json({ error: "not_pending" }, 409);
  setActivity(c, { entityId: id });
  return c.json(res);
}
