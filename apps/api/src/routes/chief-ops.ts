/**
 * Chief daily operations (round-three ideas WS6, docs/adr/0047). Mounted at /api/chief-ops for
 * managers (Chief Scribes see their Divisions only, auth/scope.ts) and /api/portal/chief-ops for
 * Scribes.
 *
 * Managers:
 *   GET  /settings                     Settings > Filling shifts, "Chief daily operations"
 *   PUT  /settings                     (settings permission)
 *   GET  /on-call?week=YYYY-MM-DD      the rota for the week containing that date (CHF1)
 *   PUT  /on-call                      { dates, divisionIds, userId|null }
 *   POST /on-call/repeat               { weekStart, weeks, divisionIds?, overwrite? }
 *   GET  /on-call/now                  who is on call now (or tonight), per Division
 *   GET  /backups                      backups and days off (SEN5)
 *   PUT  /backups                      { userId?, backupUserId|null }
 *   PUT  /days-off                     { userId?, dates, off }
 *   GET  /tomorrow?date=&division=     tomorrow's shifts with risks (CHF2)
 *   GET  /unconfirmed                  unconfirmed shifts in the next "warn" days (SEC3)
 *   GET  /shifts/:id/call-list         ranked call list with phones and outcomes (CHF3)
 *   POST /shifts/:id/call-list         { scribeId, outcome, note? }
 * Scribes:
 *   GET  /confirmations                my shifts to confirm (SEC3)
 *   POST /confirmations                { shiftIds? } (none = all)
 *   POST /confirmations/all            the notification's one-tap "Confirm all"
 *   GET  /on-call/:shiftId             the on-call chief for my Shift, outside office hours
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { addDays, BackupInput, CALL_OUTCOME_LABEL, CallOutcomeInput, ChiefOpsSettings, ConfirmShiftsInput, DayOffInput, OnCallRepeatInput, OnCallSetInput, orgToday } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { assertShift, providerScope } from "../auth/scope";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { getChiefOpsSettings, saveChiefOpsSettings } from "../chief-ops/settings";
import { onCallForShift, onCallNow, onCallWeek, repeatOnCall, setOnCall } from "../chief-ops/on-call";
import { backupRows, setBackup, setDaysOff } from "../chief-ops/backup";
import { risksOn } from "../chief-ops/risks";
import { confirmShifts, portalConfirmations, unconfirmedSoon } from "../chief-ops/confirmations";
import { callList, recordOutcome } from "../chief-ops/call-list";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const live = (c: C, entity: "coverage" | "shift", id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op: "update" }));
const ERRORS: Record<string, [400 | 403 | 404, string]> = {
  not_your_division: [403, "You can only change the rota for your own divisions."],
  not_a_manager: [400, "Pick a manager on the team."],
  cant_cover_division: [400, "That chief doesn't look after one of those divisions. Pick someone who does, or a senior manager."],
  forbidden: [403, "Only senior managers can change someone else's backup or days off."],
  same_person: [400, "Pick someone else as the backup."],
};
const fail = (c: C, error: string) => {
  const [status, message] = ERRORS[error] ?? [400, "That didn't work."];
  return c.json({ error, message }, status);
};

export const chiefOpsRoutes = new Hono<AppEnv>()
  .get("/settings", requireManager(), async (c) => c.json(await getChiefOpsSettings(db(c.env.DB), c.var.user.orgId)))
  .put("/settings", requireManager("settings"), async (c) => {
    const s = ChiefOpsSettings.parse(await c.req.json());
    if (s.officeStart >= s.officeEnd) return c.json({ error: "invalid_input", message: "Office hours must end after they start." }, 400);
    await saveChiefOpsSettings(db(c.env.DB), c.var.user.orgId, s);
    live(c, "coverage", "chief-ops-settings");
    return c.json(s);
  })

  // ---- On-call chief rota (CHF1) ----
  .get("/on-call", requireManager(), async (c) => c.json(await onCallWeek(db(c.env.DB), c.var.user, c.req.query("week") || (await todayOf(c)))))
  .get("/on-call/now", requireManager(), async (c) => c.json(await onCallNow(db(c.env.DB), c.var.user)))
  .put("/on-call", requireManager(), async (c) => {
    const input = OnCallSetInput.parse(await c.req.json());
    const res = await setOnCall(db(c.env.DB), c.var.user, input);
    if (!res.ok) return fail(c, res.error);
    setActivity(c, { summary: input.userId ? "Changed the on-call rota" : "Cleared on-call days", subject: `${input.dates[0]}${input.dates.length > 1 ? ` and ${input.dates.length - 1} more days` : ""}` });
    live(c, "coverage", "on-call");
    return c.json(res);
  })
  .post("/on-call/repeat", requireManager(), async (c) => {
    const input = OnCallRepeatInput.parse(await c.req.json());
    const res = await repeatOnCall(db(c.env.DB), c.var.user, input);
    if (!res.ok) return fail(c, res.error);
    setActivity(c, { summary: `Repeated the on-call rota for ${input.weeks} week${input.weeks === 1 ? "" : "s"}`, subject: `From the week of ${input.weekStart}` });
    live(c, "coverage", "on-call");
    return c.json(res);
  })

  // ---- Chief backup on days off (SEN5) ----
  .get("/backups", requireManager(), async (c) => c.json(await backupRows(db(c.env.DB), c.var.user, (await todayOf(c)))))
  .put("/backups", requireManager(), async (c) => {
    const input = BackupInput.parse(await c.req.json());
    const res = await setBackup(db(c.env.DB), c.var.user, input.userId ?? c.var.user.userId, input.backupUserId);
    if (!res.ok) return fail(c, res.error);
    setActivity(c, { summary: input.backupUserId ? "Named a backup for days off" : "Removed a backup for days off" });
    live(c, "coverage", "backups");
    return c.json({ ok: true });
  })
  .put("/days-off", requireManager(), async (c) => {
    const input = DayOffInput.parse(await c.req.json());
    const today = (await todayOf(c));
    if (input.off && input.dates.some((x) => x < today || x > addDays(today, 365))) return c.json({ error: "invalid_input", message: "Pick days from today to a year ahead." }, 400);
    const res = await setDaysOff(db(c.env.DB), c.var.user, input.userId ?? c.var.user.userId, input.dates, input.off);
    if (!res.ok) return fail(c, res.error);
    setActivity(c, { summary: input.off ? "Marked days off" : "Removed days off", subject: input.dates.join(", ").slice(0, 120) });
    live(c, "coverage", "backups");
    return c.json({ ok: true });
  })

  // ---- Tomorrow risk check (CHF2) and unconfirmed shifts (SEC3) ----
  .get("/tomorrow", requireManager(), async (c) => {
    const date = c.req.query("date") || addDays((await todayOf(c)), 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: "invalid_input" }, 400);
    const division = c.req.query("division");
    const res = await risksOn(db(c.env.DB), c.var.user.orgId, date, await providerScope(c));
    if (division) {
      res.shifts = res.shifts.filter((s) => s.divisionId === division);
      res.counts = Object.fromEntries(Object.keys(res.counts).map((k) => [k, res.shifts.filter((s) => s.risks.includes(k as never)).length])) as typeof res.counts;
    }
    return c.json(res);
  })
  .get("/unconfirmed", requireManager(), async (c) => c.json(await unconfirmedSoon(db(c.env.DB), c.var.user.orgId, await providerScope(c))))

  // ---- Call-out call list (CHF3) ----
  .get("/shifts/:id/call-list", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const list = await callList(c.env, c.var.user.orgId, id);
    return list ? c.json(list) : c.json({ error: "not_found" }, 404);
  })
  .post("/shifts/:id/call-list", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const input = CallOutcomeInput.parse(await c.req.json());
    const name = await recordOutcome(db(c.env.DB), c.var.user.orgId, id, input, c.var.user.userId);
    if (!name) return c.json({ error: "not_found" }, 404);
    // Lands on the Shift's history, so "Explain this shift" and the timeline tell it.
    setActivity(c, { entityType: "shift", entityId: id, summary: `Called ${name}: ${CALL_OUTCOME_LABEL[input.outcome].toLowerCase()}`, subject: name });
    live(c, "coverage", id);
    return c.json({ ok: true }, 201);
  });

export const portalChiefOpsRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/confirmations", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ on: false, daysAhead: 0, shifts: [] });
    return c.json(await portalConfirmations(db(c.env.DB), c.var.user.orgId, me));
  })
  .post("/confirmations", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ error: "not_found" }, 404);
    const input = ConfirmShiftsInput.parse(await c.req.json().catch(() => ({})));
    const confirmed = await confirmShifts(db(c.env.DB), c.var.user.orgId, me, input.shiftIds, "portal");
    setActivity(c, { subject: `${confirmed} shift${confirmed === 1 ? "" : "s"}` });
    live(c, "coverage", "confirmations");
    return c.json({ confirmed });
  })
  .post("/confirmations/all", async (c) => {
    const me = c.var.user.scribeId;
    if (!me) return c.json({ error: "not_found" }, 404);
    const confirmed = await confirmShifts(db(c.env.DB), c.var.user.orgId, me, undefined, "notification");
    setActivity(c, { subject: `${confirmed} shift${confirmed === 1 ? "" : "s"}` });
    live(c, "coverage", "confirmations");
    return c.json({ confirmed });
  })
  .get("/on-call/:shiftId", async (c) => {
    const shiftId = c.req.param("shiftId");
    const own = await db(c.env.DB)
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, c.var.user.orgId), eq(schema.shifts.scribeId, c.var.user.scribeId ?? "")))
      .get();
    if (!own) return c.json({ error: "not_found" }, 404);
    const on = await onCallForShift(c.env, c.var.user.orgId, shiftId);
    return c.json({ offHours: !!on, name: on?.name ?? null, phone: on?.phone ?? null });
  });
