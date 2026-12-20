/**
 * Time Off Requests, the managers' side (docs/adr/0012, docs/adr/0014). Scribes ask from the
 * portal (routes/portal.ts). Chief Scribes see requests touching their Divisions' Providers.
 *
 * Mounted at /api/time-off:
 *   GET    /                 current and upcoming requests (?all=1 includes past ones)
 *   GET    /:id/impact       which Shifts it takes and who could cover each (OFF1)
 *   POST   /:id/approve      OK a Short Notice request: the Scribe keeps finding coverage (COM2, docs/adr/0033)
 *   POST   /:id/deny         deny a planned request still finding coverage; Call-outs can't be denied
 *   GET    /calendar         ?from=&to= time off, Recurring Unavailability and blackouts for the calendar (OFF4)
 *   GET    /blackouts        Blackout Dates (OFF3)
 *   POST   /blackouts        add one (Chief Scribes: for their own Division only)
 *   DELETE /blackouts/:id
 *   GET    /rules            notice and Call-out windows, pay period (OFF2, OFF5, POR4)
 *   PUT    /rules            senior roles only
 *   GET    /planning         advance-notice reminders and Workday leave steps (OFF3, OFF4)
 *   PUT    /planning         senior roles only
 *   POST   /:id/leave        record Workday's answer on a Leave of Absence { approved } (OFF4)
 *   GET    /reasons          ?from=&to= requests and days off by reason category, senior roles (OFF5)
 */
import { Hono } from "hono";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  BlackoutInput,
  daysInclusive,
  LeaveDecisionInput,
  TimeOffPlanning,
  TimeOffRules,
  type CalendarTimeOff,
  type TimeOffReasonRow,
} from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import { requireAdmin, requireManager } from "../auth/session";
import { providerScope } from "../auth/scope";
import { dateIn } from "../assistant/util";
import { setActivity } from "../activity/middleware";
import { notify } from "../notifications/notify";
import { emitLive } from "../live/hub";
import { closeTimeOff, decideLeave, leaveSteps, listTimeOff, okTimeOff } from "../time-off/service";
import { publish } from "../events/bus";
import { coverageFor } from "../time-off/impact";
import { getTimeOffRules, listBlackouts } from "../portal/rules";
import type { AppEnv } from "../env";
import { todayOf } from "../org-zone";

const { timeOffRequests: tor, scribes, blackoutDates: bo, divisions, recurringUnavailability: ru } = schema;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export const timeOffRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/", async (c) => {
    const d = db(c.env.DB);
    const since = c.req.query("all") ? undefined : (await todayOf(c));
    const rows = await listTimeOff(d, c.var.user.orgId, { since });
    const scope = await providerScope(c);
    if (scope === "all") return c.json(rows);
    return c.json(rows.filter((r) => r.shifts.some((s) => scope.includes(s.providerId))));
  })

  // ---- Calendar overlay (OFF4) ------------------------------------------------
  .get("/calendar", async (c) => {
    const from = c.req.query("from") ?? "";
    const to = c.req.query("to") ?? "";
    if (!isoDate.test(from) || !isoDate.test(to) || to < from) return c.json({ error: "invalid_range" }, 400);
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const [rows, weekly, blackouts] = await Promise.all([
      d
        .select({ id: tor.id, scribeId: tor.scribeId, scribeName: scribes.name, startDate: tor.startDate, endDate: tor.endDate, kind: tor.notice, status: tor.status })
        .from(tor)
        .innerJoin(scribes, eq(scribes.id, tor.scribeId))
        .where(and(eq(tor.orgId, orgId), inArray(tor.status, ["finding_coverage", "pending_leave", "approved"]), lte(tor.startDate, to), gte(tor.endDate, from)))
        .orderBy(asc(tor.startDate)),
      d
        .select({ id: ru.id, scribeId: ru.scribeId, scribeName: scribes.name, weekday: ru.weekday, startTime: ru.startTime, endTime: ru.endTime, note: ru.note })
        .from(ru)
        .innerJoin(scribes, eq(scribes.id, ru.scribeId))
        .where(and(eq(ru.orgId, orgId), eq(scribes.active, true)))
        .orderBy(asc(ru.weekday), asc(scribes.name)),
      listBlackouts(c.env.DB, orgId, from, to),
    ]);
    // Scribes are shared by every Division (docs/adr/0011), so everyone's time off shows:
    // that is what a Chief Scribe needs to see who is free.
    const out: CalendarTimeOff = {
      timeOff: rows.map((r) => ({ ...r, status: r.status as "finding_coverage" | "pending_leave" | "approved" })),
      unavailable: weekly,
      blackouts,
    };
    return c.json(out);
  })

  // ---- Blackout Dates (OFF3) --------------------------------------------------
  .get("/blackouts", async (c) => c.json(await listBlackouts(c.env.DB, c.var.user.orgId, (await todayOf(c)), "9999-12-31")))
  .post("/blackouts", async (c) => {
    const input = BlackoutInput.parse(await c.req.json());
    const u = c.var.user;
    // A Chief Scribe sets blackouts for a Division they manage; org-wide ones are for senior roles.
    if (u.divisionIds !== null && (!input.divisionId || !u.divisionIds.includes(input.divisionId))) return c.json({ error: "division_required" }, 403);
    if (input.divisionId) {
      const div = await db(c.env.DB).select({ id: divisions.id }).from(divisions).where(and(eq(divisions.id, input.divisionId), eq(divisions.orgId, u.orgId))).get();
      if (!div) return c.json({ error: "not_found" }, 404);
    }
    const row = { id: newId("blk"), orgId: u.orgId, startDate: input.startDate, endDate: input.endDate, label: input.label, divisionId: input.divisionId ?? null, createdBy: u.userId };
    await db(c.env.DB).insert(bo).values(row);
    setActivity(c, { entityId: row.id });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "time_off", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .delete("/blackouts/:id", async (c) => {
    const u = c.var.user;
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const row = await d.select({ divisionId: bo.divisionId }).from(bo).where(and(eq(bo.id, id), eq(bo.orgId, u.orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (u.divisionIds !== null && (!row.divisionId || !u.divisionIds.includes(row.divisionId))) return c.json({ error: "forbidden" }, 403);
    await d.delete(bo).where(and(eq(bo.id, id), eq(bo.orgId, u.orgId)));
    setActivity(c, { entityId: id });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "time_off", id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Rules (OFF2, OFF5, POR4) -----------------------------------------------
  .get("/rules", async (c) => c.json(await getTimeOffRules(db(c.env.DB), c.var.user.orgId)))
  .put("/rules", requireManager("settings"), async (c) => {
    const input = TimeOffRules.parse(await c.req.json());
    const { orgId } = c.var.user;
    await db(c.env.DB).insert(schema.timeOffRules).values({ orgId, ...input }).onConflictDoUpdate({ target: schema.timeOffRules.orgId, set: input });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "time_off", id: orgId, op: "update" }));
    return c.json(input);
  })

  // ---- Planning: advance reminders and leave steps (OFF3, OFF4) ---------------
  .get("/planning", async (c) => {
    const d = db(c.env.DB);
    const { orgId } = c.var.user;
    const row = await d.select({ days: schema.timeOffRules.advanceReminderDays }).from(schema.timeOffRules).where(eq(schema.timeOffRules.orgId, orgId)).get();
    const out: TimeOffPlanning = { advanceReminderDays: row?.days ?? 7, leaveSteps: await leaveSteps(d, orgId) };
    return c.json(out);
  })
  .put("/planning", requireManager("settings"), async (c) => {
    const input = TimeOffPlanning.parse(await c.req.json());
    const { orgId } = c.var.user;
    const set = { advanceReminderDays: input.advanceReminderDays, leaveSteps: input.leaveSteps };
    await db(c.env.DB).insert(schema.timeOffRules).values({ orgId, ...set }).onConflictDoUpdate({ target: schema.timeOffRules.orgId, set });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "time_off", id: orgId, op: "update" }));
    return c.json(input);
  })

  // ---- Reason categories report (OFF5): senior roles, counts only -------------
  .get("/reasons", requireManager("settings"), async (c) => {
    const from = c.req.query("from") ?? "";
    const to = c.req.query("to") ?? "";
    if (!isoDate.test(from) || !isoDate.test(to) || to < from) return c.json({ error: "invalid_range" }, 400);
    const rows = await db(c.env.DB)
      .select({ startDate: tor.startDate, endDate: tor.endDate, category: tor.reasonCategory })
      .from(tor)
      .where(and(eq(tor.orgId, c.var.user.orgId), inArray(tor.status, ["finding_coverage", "pending_leave", "approved"]), gte(tor.startDate, from), lte(tor.startDate, to)));
    const m = new Map<string, TimeOffReasonRow>();
    for (const r of rows) {
      const month = r.startDate.slice(0, 7);
      const category = r.category ?? "none";
      const key = `${month}|${category}`;
      const x = m.get(key) ?? { month, category, requests: 0, days: 0 };
      x.requests += 1;
      x.days += daysInclusive(r.startDate, r.endDate);
      m.set(key, x);
    }
    return c.json([...m.values()].sort((a, b) => a.month.localeCompare(b.month) || b.days - a.days));
  })

  // ---- One request ------------------------------------------------------------
  .post("/:id/leave", async (c) => {
    const id = c.req.param("id");
    const { orgId, userId } = c.var.user;
    const { approved } = LeaveDecisionInput.parse(await c.req.json());
    const [row] = await listTimeOff(db(c.env.DB), orgId, { ids: [id] });
    if (!row || row.notice !== "leave") return c.json({ error: "not_found" }, 404);
    const scope = await providerScope(c);
    if (scope !== "all" && row.shifts.length && !row.shifts.some((s) => scope.includes(s.providerId))) return c.json({ error: "not_found" }, 404);
    const res = await decideLeave(c.env, (p) => c.executionCtx.waitUntil(p), orgId, id, approved, userId);
    if (!res) return c.json({ error: "not_pending" }, 409);
    setActivity(c, { entityId: id });
    const ev = { env: c.env, orgId };
    for (const shiftId of res.opened) {
      publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId, fromScribeId: res.scribeId, toScribeId: null, actorUserId: userId });
      publish(c.executionCtx, ev, { type: "shift.opened", shiftId });
    }
    return c.json({ opened: res.opened.length, released: res.released.length });
  })
  .get("/:id/impact", async (c) => {
    const id = c.req.param("id");
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const [row] = await listTimeOff(d, orgId, { ids: [id] });
    if (!row) return c.json({ error: "not_found" }, 404);
    const scope = await providerScope(c);
    if (scope !== "all" && !row.shifts.some((s) => scope.includes(s.providerId))) return c.json({ error: "not_found" }, 404);
    const shifts = await coverageFor(d, orgId, row.shifts.map((s) => s.id), row.scribeId);
    return c.json({ kind: row.notice, problem: null, blackout: null, shifts, uncoverable: shifts.filter((s) => !s.coveredBy && !s.candidates).length });
  })
  .post("/:id/approve", async (c) => {
    const id = c.req.param("id");
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const [row] = await listTimeOff(d, orgId, { ids: [id] });
    if (!row) return c.json({ error: "not_found" }, 404);
    const scope = await providerScope(c);
    if (scope !== "all" && !row.shifts.some((s) => scope.includes(s.providerId))) return c.json({ error: "not_found" }, 404);
    if (!(await okTimeOff(d, orgId, id, userId))) return c.json({ error: "not_pending" }, 409);
    setActivity(c, { entityId: id, summary: `OK'd ${row.scribeName}'s time off` });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "time_off", id, op: "update" }));
    return c.body(null, 204);
  })
  .post("/:id/deny", async (c) => {
    const id = c.req.param("id");
    const { orgId } = c.var.user;
    const [row] = await listTimeOff(db(c.env.DB), orgId, { ids: [id] });
    if (!row) return c.json({ error: "not_found" }, 404);
    const scope = await providerScope(c);
    if (scope !== "all" && !row.shifts.some((s) => scope.includes(s.providerId))) {
      return c.json({ error: "not_found" }, 404);
    }
    // Someone calling out sick today isn't asking permission (OFF2).
    if (row.notice === "call_out") return c.json({ error: "call_out_not_deniable" }, 409);
    // A leave is decided in Workday: record that answer with POST /:id/leave.
    if (row.notice === "leave") return c.json({ error: "use_leave_decision" }, 409);
    const res = await closeTimeOff(c.env, (p) => c.executionCtx.waitUntil(p), orgId, id, "denied");
    if (!res) return c.json({ error: "not_pending" }, 409);
    setActivity(c, { entityId: id });
    const range = row.startDate === row.endDate ? row.startDate : `${row.startDate} to ${row.endDate}`;
    c.executionCtx.waitUntil(
      notify(c.env, {
        orgId,
        to: { scribeIds: [row.scribeId] },
        kind: "time_off_denied",
        title: `Your time off ${range} was not approved`,
        body: res.released.length ? "The shifts nobody picked up are back on your schedule." : null,
        link: "/time-off",
        dedupeKey: `tor-denied:${id}`,
      }),
    );
    return c.body(null, 204);
  });
