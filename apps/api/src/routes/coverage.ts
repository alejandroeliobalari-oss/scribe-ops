/**
 * Owned by workstream 4: Open shifts and coverage (docs/adr/0015). The managers' coverage tools.
 * Chief Scribes see and act on their Divisions' Providers only (auth/scope.ts).
 *
 * Mounted at /api/coverage:
 *   GET    /board?days=14 | ?from=&to=     unfilled Shifts in the next `days` days (default 14, max 90), or between two dates
 *                                           (past ones went unfilled; at most 90 days), standby list, swaps waiting (SCH7, OPE8, OPE9)
 *   GET    /shifts/:id/candidates          Smart Assign ranking for one Shift (SCH8)
 *   POST   /shifts/:id/standby             ask that day's standby Scribes (OPE5)
 *   GET    /call-outs                      call-outs waiting for a chief, and recent ones (OPE2)
 *   POST   /call-outs/:id/approve | /deny  approve posts the day's Shifts for coverage (no body)
 *   GET    /pairings/:providerId           who worked with a Provider, and preferred / do-not-pair (PRO1, PRO2)
 *   PUT    /pairings/:providerId           set or clear one Scribe's preference
 *   GET    /drafts                         proposed assignments from auto-draft (SCH9)
 *   POST   /drafts                         auto-draft a week: { weekStart }
 *   POST   /drafts/decide                  { ids, approve }
 *   GET    /swaps                          Shift Swaps waiting for a manager (OPE3)
 *   POST   /swaps/:id/approve | /deny
 *   GET    /settings                       Settings > Coverage
 *   PUT    /settings                       (settings permission)
 */
import { Hono, type Context } from "hono";
import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { AutoDraftInput, CoverageSettings, DraftDecisionInput, PairPrefInput, type PairingRow } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { assertProvider, assertShift, providerFilter } from "../auth/scope";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { notify } from "../notifications/notify";
import { setActivity } from "../activity/middleware";
import { shiftLabel } from "../activity/record";
import type { AppEnv } from "../env";
import { buildBoard } from "../coverage/board";
import { loadRanker, loadTarget, PAIRING_DAYS } from "../coverage/facts";
import { pingStandby } from "../coverage/alerts";
import { autoDraft, decideDrafts, listDrafts } from "../coverage/drafts";
import { applySwap, swapViews } from "../coverage/swaps";
import { approveCallOut, denyCallOut, listCallOuts } from "../coverage/call-out";
import { getCoverageSettings, saveCoverageSettings } from "../coverage/settings";

type C = Context<AppEnv>;
const { shifts, scribes, shiftSwaps: swaps, providerScribePrefs: prefs } = schema;
const DAY = 86_400_000;

const live = (c: C, entity: "shift" | "coverage", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
const err = (c: C, status: 400 | 403 | 404 | 409, error: string, message?: string) => c.json({ error, ...(message ? { message } : {}) }, status);

export const coverageRoutes = new Hono<AppEnv>()
  .get("/board", requireManager(), async (c) => c.json(await buildBoard(c.env, c.var.user.orgId, await providerFilter(c, shifts.providerId), { days: c.req.query("days"), from: c.req.query("from"), to: c.req.query("to") })))

  .get("/shifts/:id/candidates", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const target = await loadTarget(c.env, c.var.user.orgId, id);
    if (!target) return err(c, 404, "not_found");
    const ranker = await loadRanker(c.env, c.var.user.orgId, [target]);
    return c.json(ranker.rank(target).slice(0, 40));
  })

  .post("/shifts/:id/standby", requireManager(), async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const asked = await pingStandby(c.env, c.var.user.orgId, id, c.var.user.userId);
    live(c, "coverage", id);
    return c.json({ asked });
  })


  // ---- Call-outs (OPE2) -------------------------------------------------
  .get("/call-outs", requireManager(), async (c) => c.json(await listCallOuts(c.env, c.var.user.orgId, { scope: await providerFilter(c, shifts.providerId) })))

  // Plain POST with no body: the notification's one-tap Approve button calls it too (workstream 6).
  .post("/call-outs/:id/approve", requireManager(), async (c) => {
    const id = c.req.param("id");
    const row = await db(c.env.DB).select({ shiftId: schema.callOuts.shiftId }).from(schema.callOuts).where(and(eq(schema.callOuts.id, id), eq(schema.callOuts.orgId, c.var.user.orgId))).get();
    if (!row) return err(c, 404, "not_found");
    await assertShift(c, row.shiftId);
    const res = await approveCallOut(c.env, (p) => c.executionCtx.waitUntil(p), c.var.user.orgId, id, c.var.user.userId);
    if (!res.ok) return err(c, res.error === "not_found" ? 404 : 409, res.error);
    setActivity(c, { entityType: "shift", entityId: row.shiftId, summary: "Approved a call-out" });
    live(c, "coverage", id);
    live(c, "shift", row.shiftId);
    return c.json({ ok: true });
  })

  .post("/call-outs/:id/deny", requireManager(), async (c) => {
    const id = c.req.param("id");
    const row = await db(c.env.DB).select({ shiftId: schema.callOuts.shiftId }).from(schema.callOuts).where(and(eq(schema.callOuts.id, id), eq(schema.callOuts.orgId, c.var.user.orgId))).get();
    if (!row) return err(c, 404, "not_found");
    await assertShift(c, row.shiftId);
    if (!(await denyCallOut(c.env, c.var.user.orgId, id, c.var.user.userId))) return err(c, 409, "not_pending");
    setActivity(c, { entityType: "shift", entityId: row.shiftId, summary: "Denied a call-out" });
    live(c, "coverage", id);
    return c.body(null, 204);
  })

  // ---- Pairings (PRO1, PRO2) ---------------------------------------------
  .get("/pairings/:providerId", requireManager(), async (c) => {
    const providerId = c.req.param("providerId");
    await assertProvider(c, providerId);
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const since = new Date(Date.now() - PAIRING_DAYS * DAY).toISOString();
    const [counts, set] = await Promise.all([
      d
        .select({ scribeId: shifts.scribeId, name: scribes.name, n: sql<number>`count(*)`, last: sql<string>`max(${shifts.startsAt})` })
        .from(shifts)
        .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
        .where(and(eq(shifts.orgId, orgId), eq(shifts.providerId, providerId), eq(shifts.status, "assigned"), gte(shifts.startsAt, since), sql`julianday(${shifts.startsAt}) < julianday('now')`))
        .groupBy(shifts.scribeId, scribes.name),
      d
        .select({ scribeId: prefs.scribeId, name: scribes.name, kind: prefs.kind, note: prefs.note })
        .from(prefs)
        .innerJoin(scribes, eq(scribes.id, prefs.scribeId))
        .where(and(eq(prefs.orgId, orgId), eq(prefs.providerId, providerId))),
    ]);
    const rows = new Map<string, PairingRow>();
    for (const r of counts) if (r.scribeId) rows.set(r.scribeId, { scribeId: r.scribeId, name: r.name, count: Number(r.n), last: r.last, pref: null, note: null });
    for (const p of set) rows.set(p.scribeId, { ...(rows.get(p.scribeId) ?? { scribeId: p.scribeId, name: p.name, count: 0, last: null }), pref: p.kind, note: p.note });
    return c.json([...rows.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)));
  })

  .put("/pairings/:providerId", requireManager(), async (c) => {
    const providerId = c.req.param("providerId");
    await assertProvider(c, providerId);
    const input = PairPrefInput.parse(await c.req.json());
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const scribe = await d.select({ id: scribes.id }).from(scribes).where(and(eq(scribes.id, input.scribeId), eq(scribes.orgId, orgId))).get();
    if (!scribe) return err(c, 404, "not_found");
    if (input.kind === null) await d.delete(prefs).where(and(eq(prefs.providerId, providerId), eq(prefs.scribeId, input.scribeId)));
    else
      await d
        .insert(prefs)
        .values({ orgId, providerId, scribeId: input.scribeId, kind: input.kind, note: input.note ?? null, createdBy: userId })
        .onConflictDoUpdate({ target: [prefs.providerId, prefs.scribeId], set: { kind: input.kind, note: input.note ?? null, createdBy: userId } });
    setActivity(c, { entityType: "provider", entityId: providerId, summary: input.kind === null ? "Cleared a scribe pairing preference" : input.kind === "avoid" ? "Marked a scribe do-not-pair" : "Marked a preferred scribe" });
    live(c, "coverage", providerId);
    return c.json({ ok: true });
  })

  // ---- Auto-draft a week (SCH9) ------------------------------------------
  .get("/drafts", requireManager(), async (c) => c.json(await listDrafts(c.env, c.var.user.orgId, await providerFilter(c, shifts.providerId))))

  .post("/drafts", requireManager(), async (c) => {
    const { weekStart } = AutoDraftInput.parse(await c.req.json());
    const res = await autoDraft(c.env, c.var.user.orgId, weekStart, await providerFilter(c, shifts.providerId), c.var.user.userId);
    live(c, "coverage", "drafts", "create");
    return c.json(res, 201);
  })

  .post("/drafts/decide", requireManager(), async (c) => {
    const { ids, approve } = DraftDecisionInput.parse(await c.req.json());
    const { orgId, userId } = c.var.user;
    const res = await decideDrafts(c.env, orgId, ids, approve, await providerFilter(c, shifts.providerId));
    const ev = { env: c.env, orgId };
    for (const a of res.assigned) {
      publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId: a.shiftId, fromScribeId: null, toScribeId: a.scribeId, actorUserId: userId });
      publish(c.executionCtx, ev, { type: "shift.filled", shiftId: a.shiftId, scribeId: a.scribeId });
    }
    setActivity(c, { entityType: "shift", summary: approve ? `Approved ${res.assigned.length} drafted assignment${res.assigned.length === 1 ? "" : "s"}` : "Rejected drafted assignments" });
    live(c, "coverage", "drafts");
    if (res.assigned.length) live(c, "shift", "drafts");
    return c.json({ assigned: res.assigned.length, stale: res.stale });
  })

  // ---- Shift Swaps (OPE3) ------------------------------------------------
  .get("/swaps", requireManager(), async (c) => {
    const { orgId } = c.var.user;
    const scope = await providerFilter(c, shifts.providerId);
    const d = db(c.env.DB);
    // In scope when either Shift's Provider is.
    const inScope = scope ? d.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.orgId, orgId), scope)) : undefined;
    const rows = await d
      .select()
      .from(swaps)
      .where(and(eq(swaps.orgId, orgId), eq(swaps.status, "awaiting_manager"), inScope ? or(inArray(swaps.fromShiftId, inScope), inArray(swaps.toShiftId, inScope)) : undefined))
      .orderBy(desc(swaps.createdAt))
      .limit(50);
    return c.json(await swapViews(c.env, orgId, rows, true));
  })

  .post("/swaps/:id/approve", requireManager(), async (c) => {
    const { orgId, userId } = c.var.user;
    const id = c.req.param("id");
    const s = await db(c.env.DB).select().from(swaps).where(and(eq(swaps.id, id), eq(swaps.orgId, orgId))).get();
    if (!s) return err(c, 404, "not_found");
    // A manager must be responsible for both Shifts.
    await assertShift(c, s.fromShiftId);
    await assertShift(c, s.toShiftId);
    const res = await applySwap(c.env, orgId, id, userId);
    if (!res.ok) return err(c, res.error === "not_found" ? 404 : 409, res.error, res.message);
    const ev = { env: c.env, orgId };
    publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId: s.fromShiftId, fromScribeId: s.fromScribeId, toScribeId: s.toScribeId, actorUserId: userId });
    publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId: s.toShiftId, fromScribeId: s.toScribeId, toScribeId: s.fromScribeId, actorUserId: userId });
    tellScribes(c, [s.fromScribeId, s.toScribeId], "Your shift swap was approved", s.fromShiftId, `swap:${id}:approved`);
    setActivity(c, { entityType: "shift", entityId: s.fromShiftId, summary: "Approved a shift swap" });
    live(c, "coverage", id);
    live(c, "shift", s.fromShiftId);
    return c.json({ ok: true });
  })

  .post("/swaps/:id/deny", requireManager(), async (c) => {
    const { orgId, userId } = c.var.user;
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const s = await d.select().from(swaps).where(and(eq(swaps.id, id), eq(swaps.orgId, orgId))).get();
    if (!s) return err(c, 404, "not_found");
    await assertShift(c, s.fromShiftId);
    const res = await d
      .update(swaps)
      .set({ status: "denied", decidedBy: userId, decidedAt: nowIso() })
      .where(and(eq(swaps.id, id), eq(swaps.status, "awaiting_manager")))
      .returning({ id: swaps.id });
    if (!res[0]) return err(c, 409, "not_pending");
    tellScribes(c, [s.fromScribeId, s.toScribeId], "Your shift swap was not approved", s.fromShiftId, `swap:${id}:denied`);
    setActivity(c, { entityType: "shift", entityId: s.fromShiftId, summary: "Denied a shift swap" });
    live(c, "coverage", id);
    return c.body(null, 204);
  })

  // ---- Settings > Coverage -----------------------------------------------
  .get("/settings", requireManager(), async (c) => c.json(await getCoverageSettings(db(c.env.DB), c.var.user.orgId)))

  .put("/settings", requireManager("settings"), async (c) => {
    const input = CoverageSettings.parse(await c.req.json());
    await saveCoverageSettings(db(c.env.DB), c.var.user.orgId, input);
    setActivity(c, { entityType: "settings", summary: "Changed coverage settings" });
    live(c, "coverage", "settings");
    return c.json(input);
  });

function tellScribes(c: C, scribeIds: string[], title: string, shiftId: string, dedupeKey: string) {
  const { orgId } = c.var.user;
  c.executionCtx.waitUntil(
    (async () => {
      const body = ((await shiftLabel(db(c.env.DB), orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
      await notify(c.env, { orgId, to: { scribeIds }, kind: "swap", title, body, link: "/", dedupeKey });
    })(),
  );
}
