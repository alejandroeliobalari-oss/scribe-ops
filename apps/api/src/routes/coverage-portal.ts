/**
 * Owned by workstream 4: Open shifts and coverage (docs/adr/0015). The scribe portal's coverage
 * actions, JSON-only like the rest of /api/portal (docs/adr/0009).
 *
 * Mounted at /api/portal/coverage (Scribes only):
 *   GET    /features                 which coverage tools are on (Settings > Coverage)
 *   GET    /standby                  my standby dates from today
 *   PUT    /standby                  replace them: { dates }
 *   GET    /call-outs                my recent call-outs
 *   POST   /call-out/:shiftId        "I can't make it" for a Shift today or tomorrow: { reason? }; the chief approves
 *   POST   /call-outs/:id/attest     after the wait, confirm I told my chief and the Provider: { toldChief, toldProvider }
 *   DELETE /call-outs/:id            withdraw while the chief hasn't answered
 *   GET    /swaps                    my Shift Swaps
 *   GET    /swaps/options/:shiftId   colleagues' Shifts I could swap this one for
 *   POST   /swaps                    propose: { myShiftId, theirShiftId, note? }
 *   POST   /swaps/:id/accept         the other Scribe agrees; a manager approves next
 *   POST   /swaps/:id/decline
 *   DELETE /swaps/:id                withdraw my proposal
 */
import { Hono, type Context } from "hono";
import { and, eq, gte, inArray } from "drizzle-orm";
import { AttestInput, CallOutInput, StandbyInput, SwapInput } from "@scribe-ops/shared";
import { requireUser } from "../auth/session";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { notify } from "../notifications/notify";
import { approvalActions } from "../notifications/actions";
import { setActivity } from "../activity/middleware";
import { shiftLabel } from "../activity/record";
import { addDays, dateIn } from "../assistant/util";
import type { AppEnv } from "../env";
import { getCoverageSettings } from "../coverage/settings";
import { attestCallOut, listCallOuts, requestCallOut, withdrawCallOut } from "../coverage/call-out";
import { createSwap, mySwaps, swapCheck, swapOptions } from "../coverage/swaps";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { standby, shiftSwaps: swaps } = schema;
/** How far ahead a Scribe can put themselves on standby. */
const STANDBY_DAYS = 28;

const live = (c: C, entity: "shift" | "coverage" | "time_off", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
const err = (c: C, status: 400 | 403 | 404 | 409, error: string, message?: string) => c.json({ error, ...(message ? { message } : {}) }, status);
const me = (c: C) => c.var.user.scribeId;

const label = async (c: C, shiftId: string) => ((await shiftLabel(db(c.env.DB), c.var.user.orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");

export const coveragePortalRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))

  .get("/features", async (c) => {
    const s = await getCoverageSettings(db(c.env.DB), c.var.user.orgId);
    return c.json({ standby: s.standbyOn, swaps: s.swapsOn, callOuts: s.callOutsOn });
  })

  // ---- Standby (OPE5) ----------------------------------------------------
  .get("/standby", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json({ dates: [] });
    const rows = await db(c.env.DB)
      .select({ date: standby.date })
      .from(standby)
      .where(and(eq(standby.scribeId, scribeId), gte(standby.date, (await todayOf(c)))));
    return c.json({ dates: rows.map((r) => r.date).sort() });
  })

  .put("/standby", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    if (!(await getCoverageSettings(d, orgId)).standbyOn) return err(c, 403, "off");
    const today = (await todayOf(c));
    const last = addDays(today, STANDBY_DAYS);
    const dates = [...new Set(StandbyInput.parse(await c.req.json()).dates)].filter((x) => x >= today && x <= last);
    await d.delete(standby).where(and(eq(standby.scribeId, scribeId), gte(standby.date, today)));
    if (dates.length) await d.insert(standby).values(dates.map((date) => ({ orgId, scribeId, date })));
    setActivity(c, { entityType: "scribe", entityId: scribeId, summary: dates.length ? `Set standby for ${dates.length} day${dates.length === 1 ? "" : "s"}` : "Cleared their standby days" });
    live(c, "coverage", scribeId);
    return c.json({ dates: dates.sort() });
  })

  // ---- Call-outs (OPE2) -------------------------------------------------
  .get("/call-outs", async (c) => {
    const scribeId = me(c);
    return c.json(scribeId ? await listCallOuts(c.env, c.var.user.orgId, { scribeId }) : []);
  })

  .post("/call-out/:shiftId", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId, userId, name } = c.var.user;
    if (!(await getCoverageSettings(db(c.env.DB), orgId)).callOutsOn) return err(c, 403, "off");
    const { reason } = CallOutInput.parse(await c.req.json().catch(() => ({})));
    const res = await requestCallOut(c.env, (p) => c.executionCtx.waitUntil(p), { orgId, userId, name }, scribeId, c.req.param("shiftId"), reason);
    if (!res.ok) return err(c, res.error === "not_your_shift" ? 404 : 409, res.error);
    setActivity(c, { entityType: "shift", entityId: c.req.param("shiftId"), summary: "Called out of a shift" });
    live(c, "coverage", res.id, "create");
    return c.json(res, 201);
  })

  .post("/call-outs/:id/attest", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    AttestInput.parse(await c.req.json());
    const res = await attestCallOut(c.env, (p) => c.executionCtx.waitUntil(p), c.var.user.orgId, scribeId, c.req.param("id"));
    if (!res.ok) return err(c, res.error === "not_found" ? 404 : 409, res.error);
    setActivity(c, { entityType: "time_off", summary: "Confirmed they told their chief scribe and provider about a call-out" });
    live(c, "coverage", c.req.param("id"));
    live(c, "time_off", c.req.param("id"));
    live(c, "shift", c.req.param("id"));
    return c.json({ ok: true });
  })

  .delete("/call-outs/:id", async (c) => {
    const ok = await withdrawCallOut(c.env, c.var.user.orgId, me(c) ?? "-", c.req.param("id"));
    if (!ok) return err(c, 404, "not_found");
    setActivity(c, { entityType: "shift", summary: "Withdrew a call-out" });
    live(c, "coverage", c.req.param("id"));
    return c.body(null, 204);
  })

  // ---- Shift Swaps (OPE3) ------------------------------------------------
  .get("/swaps", async (c) => {
    const scribeId = me(c);
    return c.json(scribeId ? await mySwaps(c.env, c.var.user.orgId, scribeId) : []);
  })

  .get("/swaps/options/:shiftId", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([]);
    return c.json(await swapOptions(c.env, c.var.user.orgId, scribeId, c.req.param("shiftId")));
  })

  .post("/swaps", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId } = c.var.user;
    if (!(await getCoverageSettings(db(c.env.DB), orgId)).swapsOn) return err(c, 403, "off");
    const input = SwapInput.parse(await c.req.json());
    const res = await createSwap(c.env, orgId, scribeId, input);
    if (!res.ok) return err(c, res.error === "not_your_shift" ? 404 : 409, res.error, res.message);
    const text = `${await label(c, input.myShiftId)} ⇄ ${await label(c, input.theirShiftId)}`;
    c.executionCtx.waitUntil(
      notify(c.env, { orgId, to: { scribeIds: [res.toScribeId] }, kind: "swap", title: `${c.var.user.name} wants to swap shifts with you`, body: text, link: "/", dedupeKey: `swap:${res.id}:asked` }),
    );
    setActivity(c, { entityType: "shift", entityId: input.myShiftId, summary: "Asked to swap shifts" });
    live(c, "coverage", res.id, "create");
    return c.json({ id: res.id }, 201);
  })

  .post("/swaps/:id/accept", async (c) => {
    const scribeId = me(c);
    const { orgId } = c.var.user;
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const s = await d.select().from(swaps).where(and(eq(swaps.id, id), eq(swaps.orgId, orgId), eq(swaps.toScribeId, scribeId ?? "-"))).get();
    if (!s) return err(c, 404, "not_found");
    if (s.status !== "awaiting_partner") return err(c, 409, "not_pending");
    const check = await swapCheck(c.env, orgId, s.fromShiftId, s.toShiftId);
    if (!check || check.fromScribeId !== s.fromScribeId || check.toScribeId !== s.toScribeId || !check.from.ok || !check.to.ok) {
      await d.update(swaps).set({ status: "expired", decidedAt: nowIso() }).where(eq(swaps.id, id));
      live(c, "coverage", id);
      return err(c, 409, "stale", "This swap no longer works (one of the shifts changed or now clashes), so it was closed.");
    }
    await d.update(swaps).set({ status: "awaiting_manager" }).where(and(eq(swaps.id, id), eq(swaps.status, "awaiting_partner")));
    const text = `${await label(c, s.fromShiftId)} ⇄ ${await label(c, s.toShiftId)}`;
    c.executionCtx.waitUntil(
      (async () => {
        for (const shiftId of [s.fromShiftId, s.toShiftId])
          await notify(c.env, { orgId, to: { managersOfShift: shiftId }, kind: "swap_requested", title: "Two scribes want to swap shifts", body: text, link: "/approvals", dedupeKey: `swap:${id}:manager`, actions: approvalActions(`/api/coverage/swaps/${id}`) });
        await notify(c.env, { orgId, to: { scribeIds: [s.fromScribeId] }, kind: "swap", title: `${c.var.user.name} agreed to swap. Waiting for a manager.`, body: text, link: "/", dedupeKey: `swap:${id}:accepted` });
      })(),
    );
    setActivity(c, { entityType: "shift", entityId: s.toShiftId, summary: "Agreed to a shift swap" });
    live(c, "coverage", id);
    return c.json({ ok: true });
  })

  .post("/swaps/:id/decline", async (c) => {
    const scribeId = me(c);
    const { orgId } = c.var.user;
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(swaps)
      .set({ status: "declined", decidedAt: nowIso() })
      .where(and(eq(swaps.id, id), eq(swaps.orgId, orgId), eq(swaps.toScribeId, scribeId ?? "-"), eq(swaps.status, "awaiting_partner")))
      .returning({ fromScribeId: swaps.fromScribeId, fromShiftId: swaps.fromShiftId });
    if (!res[0]) return err(c, 404, "not_found");
    const body = await label(c, res[0].fromShiftId);
    c.executionCtx.waitUntil(notify(c.env, { orgId, to: { scribeIds: [res[0].fromScribeId] }, kind: "swap", title: `${c.var.user.name} can't swap`, body, link: "/", dedupeKey: `swap:${id}:declined` }));
    setActivity(c, { entityType: "shift", entityId: res[0].fromShiftId, summary: "Declined a shift swap" });
    live(c, "coverage", id);
    return c.body(null, 204);
  })

  .delete("/swaps/:id", async (c) => {
    const scribeId = me(c);
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(swaps)
      .set({ status: "withdrawn", decidedAt: nowIso() })
      .where(and(eq(swaps.id, id), eq(swaps.orgId, c.var.user.orgId), eq(swaps.fromScribeId, scribeId ?? "-"), inArray(swaps.status, ["awaiting_partner", "awaiting_manager"])))
      .returning({ id: swaps.id, shiftId: swaps.fromShiftId });
    if (!res[0]) return err(c, 404, "not_found");
    setActivity(c, { entityType: "shift", entityId: res[0].shiftId, summary: "Withdrew a shift swap" });
    live(c, "coverage", id);
    return c.body(null, 204);
  });

