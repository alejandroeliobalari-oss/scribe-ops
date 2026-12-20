/**
 * Owned by workstream 7: attendance (docs/adr/0019). Behind the "attendance" flag; overtime
 * approval behind "overtime_approval".
 *
 * Mounted at /api/attendance (managers):
 *   GET    /?from&to                    Shifts with clock times and On time / Late / No-show / Not clocked in
 *   GET    /reliability?from&to         lateness and no-shows per Scribe
 *   POST   /shifts/:id/mark             { status, clockInAt?, clockOutAt?, note? } mark or fix one Shift
 *   GET    /timesheet?start&end         payroll timesheet for a pay period (default: the current one)
 *   GET    /free                        clock-ins with no Shift (staff meetings, training); last 30 days
 *   POST   /free/:id/review             { approve } mark one reviewed, or deny it (it stops counting)
 *   GET    /overtime                    Overtime Approvals
 *   POST   /overtime/:id/approve|deny   senior roles; deny takes the Scribe off the Shift
 *   GET    /settings, PUT /settings     Settings > Attendance (settings permission to change)
 *   GET    /time-codes                  Time Codes; POST, PATCH /:id, DELETE /:id (settings permission)
 *   PUT    /sites/:id/location          { latitude, longitude } | { clear: true }  (edit_directory)
 *
 * Mounted at /api/portal/clock (Scribes):
 *   GET    /                            what I can clock in to now
 *   POST   /shifts/:id/in|out           clock a Shift, with the phone's position when asked
 *   POST   /free/in                     { timeCodeId, providerId? } clock in with no Shift
 *   POST   /free/:id/out
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  allowed, AttendanceMarkInput,
  AttendanceSettings,
  ClockInput,
  FreeClockDecisionInput,
  TimeCodeInput,
  seesAllDivisions,
} from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { assertShift, providerFilter } from "../auth/scope";
import { requireFlag } from "../ops/flags";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { setActivity } from "../activity/middleware";
import { updateShift } from "../shifts/service";
import type { AppEnv } from "../env";
import {
  ClockError,
  attendanceList,
  clockIn,
  clockOut,
  undoClockIn,
  decideFreeClock,
  freeClockIn,
  freeClockOut,
  getAttendanceSettings,
  listFreeClocks,
  listTimeCodes,
  markAttendance,
  periodFor,
  portalClockShifts,
  reliability,
  saveAttendanceSettings,
  timesheet,
} from "../attendance/service";
import { listOvertime } from "../attendance/overtime";

type C = Context<AppEnv>;
const DAY_MS = 86_400_000;
const Range = z.object({ from: z.string().optional(), to: z.string().optional() });

function range(c: C): { from: string; to: string } {
  const q = Range.parse(c.req.query());
  const from = q.from ? new Date(q.from).toISOString() : new Date(new Date().setUTCHours(0, 0, 0, 0) - DAY_MS).toISOString();
  const to = q.to ? new Date(q.to).toISOString() : new Date(Date.parse(from) + 2 * DAY_MS).toISOString();
  if (Date.parse(to) - Date.parse(from) > 93 * DAY_MS) throw new Error("range");
  return { from, to };
}

const live = (c: C, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift", id, op: "update" }));

function clockError(c: C, e: unknown) {
  if (e instanceof ClockError) return c.json({ error: e.code, message: e.message }, e.code === "not_found" ? 404 : 409);
  throw e;
}

export const attendanceRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .get("/settings", requireFlag("attendance"), async (c) => c.json(await getAttendanceSettings(db(c.env.DB), c.var.user.orgId)))
  .put("/settings", requireManager("settings"), async (c) => {
    const input = AttendanceSettings.parse(await c.req.json());
    await saveAttendanceSettings(db(c.env.DB), c.var.user.orgId, input);
    return c.json(input);
  })
  .get("/time-codes", async (c) => c.json(await listTimeCodes(db(c.env.DB), c.var.user.orgId)))
  .post("/time-codes", requireManager("settings"), async (c) => {
    const input = TimeCodeInput.parse(await c.req.json());
    const id = newId("tcd");
    await db(c.env.DB).insert(schema.timeCodes).values({ id, orgId: c.var.user.orgId, ...input, sortOrder: 100 });
    return c.json({ id }, 201);
  })
  .patch("/time-codes/:id", requireManager("settings"), async (c) => {
    const input = TimeCodeInput.partial().parse(await c.req.json());
    const res = await db(c.env.DB)
      .update(schema.timeCodes)
      .set(input)
      .where(and(eq(schema.timeCodes.id, c.req.param("id")), eq(schema.timeCodes.orgId, c.var.user.orgId)))
      .returning({ id: schema.timeCodes.id });
    return res.length ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  })
  .delete("/time-codes/:id", requireManager("settings"), async (c) => {
    await db(c.env.DB).delete(schema.timeCodes).where(and(eq(schema.timeCodes.id, c.req.param("id")), eq(schema.timeCodes.orgId, c.var.user.orgId)));
    return c.body(null, 204);
  })
  .put("/sites/:id/location", requireManager("edit_directory"), async (c) => {
    const body = z
      .union([z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }), z.object({ clear: z.literal(true) })])
      .parse(await c.req.json());
    const set = "clear" in body ? { latitude: null, longitude: null } : body;
    const res = await db(c.env.DB)
      .update(schema.sites)
      .set(set)
      .where(and(eq(schema.sites.id, c.req.param("id")), eq(schema.sites.orgId, c.var.user.orgId)))
      .returning({ id: schema.sites.id });
    if (!res.length) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "site", id: c.req.param("id"), op: "update" }));
    return c.json({ ok: true });
  })
  .get("/", requireFlag("attendance"), async (c) => {
    let r;
    try {
      r = range(c);
    } catch {
      return c.json({ error: "invalid_input", message: "Range too long (max 93 days)." }, 400);
    }
    return c.json(await attendanceList(db(c.env.DB), c.var.user.orgId, r.from, r.to, await providerFilter(c, schema.shifts.providerId)));
  })
  .get("/reliability", requireFlag("attendance"), async (c) => {
    let r;
    try {
      r = range(c);
    } catch {
      return c.json({ error: "invalid_input", message: "Range too long (max 93 days)." }, 400);
    }
    const rows = await attendanceList(db(c.env.DB), c.var.user.orgId, r.from, r.to, await providerFilter(c, schema.shifts.providerId));
    return c.json(reliability(rows));
  })
  .post("/shifts/:id/mark", requireFlag("attendance"), async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const input = AttendanceMarkInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const shift = await d
      .select({ id: schema.shifts.id, scribeId: schema.shifts.scribeId, startsAt: schema.shifts.startsAt })
      .from(schema.shifts)
      .where(and(eq(schema.shifts.id, id), eq(schema.shifts.orgId, orgId)))
      .get();
    if (!shift?.scribeId) return c.json({ error: "invalid_input", message: "Nobody is on this shift." }, 400);
    const settings = await getAttendanceSettings(d, orgId);
    await markAttendance(d, orgId, { id, scribeId: shift.scribeId, startsAt: shift.startsAt }, input, c.var.user.userId, settings.lateGraceMinutes);
    setActivity(c, { entityId: id });
    live(c, id);
    return c.json({ ok: true });
  })
  .get("/timesheet", requireFlag("attendance"), async (c) => {
    const q = z.object({ start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(c.req.query());
    const period = await periodFor(db(c.env.DB), c.var.user.orgId, q.start, q.end);
    if (Date.parse(period.end) - Date.parse(period.start) > 62 * DAY_MS || period.end < period.start) return c.json({ error: "invalid_input", message: "Pick up to 62 days." }, 400);
    return c.json(await timesheet(c.env.DB, c.var.user.orgId, period, await providerFilter(c, schema.shifts.providerId)));
  })
  .get("/free", requireFlag("attendance"), async (c) => c.json(await listFreeClocks(db(c.env.DB), c.var.user.orgId)))
  .post("/free/:id/review", requireFlag("attendance"), async (c) => {
    const { approve } = FreeClockDecisionInput.parse(await c.req.json());
    const ok = await decideFreeClock(db(c.env.DB), c.var.user.orgId, c.req.param("id"), approve, c.var.user.userId);
    if (!ok) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift", id: c.req.param("id"), op: "update" }));
    return c.json({ ok: true });
  })
  .get("/overtime", requireFlag("overtime_approval"), async (c) => c.json(await listOvertime(db(c.env.DB), c.var.user.orgId)))
  .post("/overtime/:id/:decision{approve|deny}", requireFlag("overtime_approval"), async (c) => {
    if (!allowed(c.var.user, "approve_overtime")) return c.json({ error: "forbidden", message: "Only a manager whose role can approve overtime does this." }, 403);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const oa = schema.overtimeApprovals;
    const row = await d.select().from(oa).where(and(eq(oa.id, c.req.param("id")), eq(oa.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.status !== "pending") return c.json({ error: "already_decided", message: "Someone already decided this." }, 409);
    const approve = c.req.param("decision") === "approve";
    await d.update(oa).set({ status: approve ? "approved" : "denied", decidedBy: c.var.user.userId, decidedAt: new Date().toISOString() }).where(eq(oa.id, row.id));
    setActivity(c, { entityId: row.shiftId });
    if (!approve) {
      // Denied: the Scribe comes off the Shift, which reopens it (only if they're still on it).
      const shift = await d.select({ scribeId: schema.shifts.scribeId }).from(schema.shifts).where(eq(schema.shifts.id, row.shiftId)).get();
      if (shift?.scribeId === row.scribeId) {
        const res = await updateShift(d, orgId, row.shiftId, { scribeId: null });
        for (const e of res?.events ?? []) publish(c.executionCtx, { env: c.env, orgId }, e.type === "shift.scribe_changed" ? { ...e, actorUserId: c.var.user.userId } : e);
      }
    }
    live(c, row.shiftId);
    return c.json({ ok: true });
  });

/** The scribe portal's clock (docs/adr/0019). */
export const portalClockRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .use("*", requireFlag("attendance"))
  .get("/", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ mode: "tap", shifts: [], freeCodes: [], providers: [], free: [] });
    return c.json(await portalClockShifts(db(c.env.DB), c.var.user.orgId, me));
  })
  .post("/shifts/:id/:dir{in|out}", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ error: "not_found" }, 404);
    const input = ClockInput.parse(await c.req.json().catch(() => ({})));
    const d = db(c.env.DB);
    try {
      const res = c.req.param("dir") === "in" ? await clockIn(d, c.var.user.orgId, me, c.req.param("id"), input) : await clockOut(d, c.var.user.orgId, me, c.req.param("id"), input);
      setActivity(c, { entityId: c.req.param("id") });
      live(c, c.req.param("id"));
      return c.json(res);
    } catch (e) {
      return clockError(c, e);
    }
  })
  // PRT4: Undo a clock-in within a minute of the tap.
  .post("/shifts/:id/undo", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ error: "not_found" }, 404);
    try {
      const res = await undoClockIn(db(c.env.DB), c.var.user.orgId, me, c.req.param("id"));
      setActivity(c, { entityId: c.req.param("id") });
      live(c, c.req.param("id"));
      return c.json(res);
    } catch (e) {
      return clockError(c, e);
    }
  })
  .post("/free/in", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ error: "not_found" }, 404);
    const input = ClockInput.parse(await c.req.json());
    try {
      const res = await freeClockIn(db(c.env.DB), c.var.user.orgId, me, input);
      live(c, res.id);
      return c.json(res, 201);
    } catch (e) {
      return clockError(c, e);
    }
  })
  .post("/free/:id/out", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ error: "not_found" }, 404);
    try {
      const res = await freeClockOut(db(c.env.DB), c.var.user.orgId, me, c.req.param("id"));
      live(c, c.req.param("id"));
      return c.json(res);
    } catch (e) {
      return clockError(c, e);
    }
  });
