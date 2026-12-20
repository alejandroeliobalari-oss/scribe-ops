/**
 * Owned by workstream 4 (round two): time off, attendance and payroll (docs/adr/0028).
 *
 * Mounted at /api/payroll (managers):
 *   GET    /policy, PUT /policy          early clock-in rule, clock-out nudge, attendance points (settings permission to change)
 *   GET    /holidays?year=               pay holidays (TIM4)
 *   POST   /holidays                     { date, name }                  (settings permission)
 *   POST   /holidays/us                  { year } add the US federal holidays  (settings permission)
 *   DELETE /holidays/:id                                                    (settings permission)
 *   GET    /points                       attendance points per Scribe (TIM5), when turned on
 *   GET    /close?date=                  pay period close checklist (TIM3): a Chief Scribe sees their own group
 *   POST   /close/sign                   { periodEnd, signed } sign off my checklist
 */
import { Hono } from "hono";
import { z } from "zod";
import { AttendancePolicy, PayHolidayInput, SignOffInput } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { providerScope } from "../auth/scope";
import { db } from "../db/client";
import { dateIn } from "../assistant/util";
import { emitLive } from "../live/hub";
import {
  addPayHolidays,
  addUsHolidays,
  closeChecklist,
  closePeriod,
  deletePayHoliday,
  getAttendancePolicy,
  listPayHolidays,
  missingPunches,
  pointsBoard,
  saveAttendancePolicy,
  signOff,
} from "../payroll/service";
import type { AppEnv } from "../env";
import { todayOf } from "../org-zone";

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export const payrollRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/policy", async (c) => c.json(await getAttendancePolicy(db(c.env.DB), c.var.user.orgId)))
  .put("/policy", requireManager("settings"), async (c) => {
    const input = AttendancePolicy.parse(await c.req.json());
    await saveAttendancePolicy(db(c.env.DB), c.var.user.orgId, input);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "time_card", id: c.var.user.orgId, op: "update" }));
    return c.json(input);
  })

  // ---- Pay holidays (TIM4) ----------------------------------------------------
  .get("/holidays", async (c) => {
    const year = Number(c.req.query("year")) || Number((await todayOf(c)).slice(0, 4));
    return c.json(await listPayHolidays(db(c.env.DB), c.var.user.orgId, `${year}-01-01`, `${year + 1}-12-31`));
  })
  .post("/holidays", requireManager("settings"), async (c) => {
    const input = PayHolidayInput.parse(await c.req.json());
    const added = await addPayHolidays(db(c.env.DB), c.var.user.orgId, [input]);
    if (!added) return c.json({ error: "duplicate", message: "There's already a holiday on that day." }, 409);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "time_card", id: input.date, op: "create" }));
    return c.json({ added }, 201);
  })
  .post("/holidays/us", requireManager("settings"), async (c) => {
    const { year } = z.object({ year: z.number().int().min(2020).max(2100) }).parse(await c.req.json());
    const added = await addUsHolidays(db(c.env.DB), c.var.user.orgId, year);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "time_card", id: String(year), op: "create" }));
    return c.json({ added }, 201);
  })
  .delete("/holidays/:id", requireManager("settings"), async (c) => {
    if (!(await deletePayHoliday(db(c.env.DB), c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "time_card", id: c.req.param("id"), op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Attendance points (TIM5) -----------------------------------------------
  .get("/points", async (c) => {
    const d = db(c.env.DB);
    const policy = await getAttendancePolicy(d, c.var.user.orgId);
    if (!policy.pointsEnabled) return c.json({ enabled: false, policy, scribes: [] });
    return c.json({ enabled: true, policy, scribes: await pointsBoard(d, c.var.user.orgId, (await todayOf(c)), policy) });
  })

  // ---- Pay period close checklist (TIM3) ----------------------------------------
  .get("/close", async (c) => {
    const date = c.req.query("date");
    const day = date && isoDate.test(date) ? date : (await todayOf(c));
    const d = db(c.env.DB);
    const u = c.var.user;
    const chief = u.divisionIds !== null;
    const list = await closeChecklist(d, u.orgId, day, chief ? u.userId : undefined);
    // The punches to fix, limited to the viewer's Providers.
    const scope = await providerScope(c);
    const punches = (await missingPunches(d, u.orgId, list.period)).filter((p) => scope === "all" || scope.includes(p.providerId)).slice(0, 200);
    return c.json({ ...list, punches: punches.map(({ providerId: _p, ...p }) => p) });
  })
  .post("/close/sign", async (c) => {
    const input = SignOffInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const u = c.var.user;
    const period = await closePeriod(d, u.orgId, input.periodEnd);
    if (period.end !== input.periodEnd) return c.json({ error: "not_a_period_end" }, 400);
    await signOff(d, u.orgId, { userId: u.userId, name: u.name }, input.periodEnd, input.signed);
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "time_card", id: input.periodEnd, op: "update" }));
    return c.json({ ok: true });
  });
