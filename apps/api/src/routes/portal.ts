/**
 * The scribe portal's API (docs/adr/0009). Everything a Scribe can do lives here, behind
 * requireUser("scribe"); every other route is admin-only. Kept small and JSON-only so the
 * same API can serve simple iOS and Android apps later.
 *
 * Mounted at /api/portal:
 *   GET    /shifts                   my upcoming Shifts, with Posted state and any Time Off Request
 *   GET    /pickups                  Open Shifts and other Scribes' Posted Shifts, unless I'm In Training or On Probation
 *   POST   /pickups/:id/request      ask for one (Request mode, or any Posted Shift); the Admin picks
 *   POST   /pickups/:id/claim        take an Open Shift in First Claim mode, or a Shift Posted for time off (atomic)
 *   DELETE /requests/:id             withdraw my pending Shift Request
 *   POST   /shifts/:id/post          Post my Shift for another Scribe to take; I keep it until then
 *   DELETE /shifts/:id/post          take my Shift back off the board
 *   GET    /time-off                 my Time Off Requests (docs/adr/0012)
 *   POST   /time-off                 ask for time off: { startDate, endDate, reason?, shifts: [coverage details] }
 *   DELETE /time-off/:id             withdraw a request still finding coverage
 *   ...                              profile, preferences, prep card, hours, training, stats, kudos,
 *                                    weekly unavailability, time off preview: see portal/extras.ts
 *
 * A Shift Posted for a Short Notice Time Off Request is taken with /claim, no approval.
 * A pickup that would overlap one of my Shifts is refused (409 conflict), and so is one whose
 * Provider needs a language or gender I don't match (409 needs, ADR 0014); overtime and
 * time off only warn, and the managers see the warnings in their notification.
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  BLOCKING_WARNINGS,
  LOA_MESSAGE,
  pickupBlock,
  siteInClientScope,
  TimeOffInput,
  type PortalPickup,
  type PortalPickups,
  type PortalShift,
  type ShiftWarning,
  type NotificationAction,
} from "@scribe-ops/shared";
import { warningsFor, warningsForScribe } from "../shifts/warnings";
import { notify } from "../notifications/notify";
import { notifyOpenShift } from "../notifications/subscribers";
import { shiftLabel } from "../activity/record";
import { closeTimeOff, createLeave, createTimeOff, detailColumns, listTimeOff, shiftDetails } from "../time-off/service";
import { dateIn } from "../assistant/util";
import { requireUser } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { setActivity } from "../activity/middleware";
import { pickupProblem, recordClaim } from "../coverage/pickup-rules";
import { callOutsFromTimeOff } from "../coverage/call-out";
import { getTimeOffRules } from "../portal/rules";
import { checkTimeOff, timeOffKind } from "@scribe-ops/shared";
import { portalExtraRoutes } from "../portal/extras";
import type { AppEnv } from "../env";
import { clientScopeOf, loadWall } from "../clients/wall";
import { published } from "../shifts/published";

const { shifts, shiftRequests: reqs, sites, providers, scribes, users, timeOffRequests: tor } = schema;
type C = Context<AppEnv>;

const live = (c: C, entity: "shift" | "shift_request" | "drop_request", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
const err = (c: C, status: 400 | 403 | 404 | 409, error: string, message?: string) => c.json({ error, ...(message ? { message } : {}) }, status);

/** Shift columns qualified, so they bind correctly inside subqueries (see routes/open-shifts.ts). */
const S = (col: string) => sql.raw(`"shifts"."${col}"`);
const notOver = sql`julianday(${S("ends_at")}) > julianday('now')`;
const byStart = sql`julianday(${S("starts_at")})`;
const hasEnded = (endsAt: string) => Date.parse(endsAt) <= Date.now();
/** Open, or Posted by another Scribe: the Shifts a Scribe may ask for. */
const pickable = (scribeId: string) =>
  or(eq(shifts.status, "open"), and(eq(shifts.status, "assigned"), isNotNull(shifts.postedAt), ne(shifts.scribeId, scribeId)));

/** Signed in as a Scribe whose account is linked to a Scribe record. */
function me(c: C): string | null {
  return c.var.user.scribeId;
}

/**
 * Who may pick up shifts (Ale, 2026-12-17): any active Scribe, at any Site, except one still
 * In Training (before their first solo day) or On Probation. Site Training no longer limits it.
 */
async function blockFor(c: C, scribeId: string) {
  const s = await db(c.env.DB)
    .select({ active: scribes.active, soloFrom: scribes.soloFrom, onProbation: scribes.onProbation })
    .from(scribes)
    .where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)))
    .get();
  if (!s) return { block: "inactive" as const, soloFrom: null };
  return { block: pickupBlock(s, dateIn(new Date())), soloFrom: s.soloFrom };
}

export const portalRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .route("/", portalExtraRoutes)

  // ---- My schedule --------------------------------------------------------
  .get("/shifts", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([] satisfies PortalShift[]);
    const rows = await db(c.env.DB)
      .select({
        id: shifts.id,
        providerName: providers.name,
        siteName: sites.name,
        siteTimezone: sites.timezone,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        status: shifts.status,
        postedAt: shifts.postedAt,
        incentiveCents: shifts.incentiveCents,
        incentiveNote: shifts.incentiveNote,
        precharted: shifts.precharted,
        ...detailColumns,
        timeOffStatus: tor.status,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .leftJoin(tor, eq(tor.id, shifts.timeOffRequestId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), notOver, published()))
      .orderBy(byStart)
      .limit(120);
    const out: PortalShift[] = rows.map(({ timeOffStatus, ...r }) => ({
      ...shiftDetails(r),
      timeOff: r.timeOffRequestId && timeOffStatus ? { id: r.timeOffRequestId, status: timeOffStatus } : null,
    }));
    return c.json(out);
  })

  // ---- Pick up ------------------------------------------------------------
  .get("/pickups", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json({ blocked: "inactive", soloFrom: null, shifts: [] } satisfies PortalPickups);
    const { block, soloFrom } = await blockFor(c, scribeId);
    if (block) return c.json({ blocked: block, soloFrom, shifts: [] } satisfies PortalPickups);
    const d = db(c.env.DB);
    const rows = await d
      .select({
        id: shifts.id,
        providerId: shifts.providerId,
        providerName: providers.name,
        siteId: shifts.siteId,
        siteName: sites.name,
        siteTimezone: sites.timezone,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        fillMode: shifts.fillMode,
        openedAt: shifts.openedAt,
        incentiveCents: shifts.incentiveCents,
        incentiveNote: shifts.incentiveNote,
        precharted: shifts.precharted,
        status: shifts.status,
        postedById: shifts.scribeId,
        postedByName: scribes.name,
        coverageOwner: users.name,
        ...detailColumns,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
      .leftJoin(users, eq(users.id, shifts.coverageOwnerUserId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), pickable(scribeId), notOver, published()))
      .orderBy(byStart)
      .limit(300)
      // The client wall (docs/adr/0035): only Shifts at Sites of the Scribe's own Clients.
      .then(async (all) => {
        const wall = await loadWall(d, c.var.user.orgId);
        if (!wall.on) return all.slice(0, 100);
        const scope = await clientScopeOf(d, c.var.user, wall);
        return all.filter((r) => siteInClientScope(wall.siteClient.get(r.siteId), scope)).slice(0, 100);
      });
    const ids = rows.map((r) => r.id);
    const mine = ids.length
      ? await d
          .select({ id: reqs.id, shiftId: reqs.shiftId, status: reqs.status })
          .from(reqs)
          .where(and(eq(reqs.scribeId, scribeId), inArray(reqs.shiftId, ids), ne(reqs.status, "withdrawn")))
          .orderBy(asc(reqs.createdAt))
      : [];
    const myReq = new Map(mine.map((r) => [r.shiftId, { id: r.id, status: r.status }]));
    const warnings = await warningsForScribe(c.env, c.var.user.orgId, scribeId, ids);
    const out: PortalPickup[] = rows.map(({ status, postedById, postedByName, ...r }) => ({
      ...shiftDetails(r),
      // A Posted Shift is asked for and a manager approves the handoff, except one Posted for
      // time off: the first Scribe to take it covers it (docs/adr/0012).
      fillMode: status === "assigned" ? (r.timeOffRequestId ? "first_claim" : "request") : r.fillMode,
      postedBy: status === "assigned" && postedById ? { scribeId: postedById, name: postedByName ?? "A scribe" } : null,
      myRequest: myReq.get(r.id) ?? null,
      warnings: warnings.get(r.id) ?? [],
    }));
    return c.json({ blocked: null, soloFrom, shifts: out } satisfies PortalPickups);
  })

  .post("/pickups/:id/request", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId } = c.var.user;
    const shiftId = c.req.param("id");
    const d = db(c.env.DB);
    const shift = await d
      .select({
        status: shifts.status,
        fillMode: shifts.fillMode,
        endsAt: shifts.endsAt,
        scribeId: shifts.scribeId,
        postedAt: shifts.postedAt,
        timeOffRequestId: shifts.timeOffRequestId,
      })
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId), published()))
      .get();
    if (!shift) return err(c, 404, "not_found");
    const posted = shift.status === "assigned" && !!shift.postedAt && shift.scribeId !== scribeId;
    if ((shift.status !== "open" && !posted) || hasEnded(shift.endsAt)) return err(c, 409, "not_open");
    if (posted && shift.timeOffRequestId) return err(c, 409, "claim_instead");
    if (shift.status === "open" && shift.fillMode !== "request") return err(c, 409, "wrong_fill_mode");
    const { block } = await blockFor(c, scribeId);
    if (block) return err(c, 403, block);

    const existing = await d
      .select({ id: reqs.id })
      .from(reqs)
      .where(and(eq(reqs.shiftId, shiftId), eq(reqs.scribeId, scribeId), eq(reqs.status, "pending")))
      .get();
    if (existing) return c.json({ id: existing.id, status: "pending" });
    const problem = await pickupProblem(c.env, orgId, scribeId, shiftId, "request");
    if (problem) return err(c, problem.status, problem.error, problem.message);
    const warnings = await warningsFor(c.env, orgId, scribeId, shiftId);
    if (warnings.some((w) => BLOCKING_WARNINGS.includes(w.kind))) return err(c, 409, "conflict");
    // Provider needs (Spanish speaker, gender preference) limit portal pickups; admins can still assign anyone.
    const need = warnings.find((w) => w.kind === "needs");
    if (need) return err(c, 409, "needs", need.message);
    const row = { id: newId("srq"), orgId, shiftId, scribeId, status: "pending" as const };
    await d.insert(reqs).values(row);
    live(c, "shift_request", row.id, "create");
    // Approve or deny straight from the bell or the phone notification (MOB1).
    tellManagers(c, "pickup_requested", `${c.var.user.name} asked to pick up a shift`, shiftId, warnings, [
      { action: "approve", title: "Approve", path: `/api/open-shifts/requests/${row.id}/approve` },
      { action: "deny", title: "Deny", path: `/api/open-shifts/requests/${row.id}/deny` },
    ]);
    return c.json({ id: row.id, status: row.status }, 201);
  })

  .post("/pickups/:id/claim", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId } = c.var.user;
    const shiftId = c.req.param("id");
    const d = db(c.env.DB);
    const { block } = await blockFor(c, scribeId);
    if (block) return err(c, 403, block);
    const problem = await pickupProblem(c.env, orgId, scribeId, shiftId, "claim");
    if (problem) return err(c, problem.status, problem.error, problem.message);
    const warnings = await warningsFor(c.env, orgId, scribeId, shiftId);
    if (warnings.some((w) => BLOCKING_WARNINGS.includes(w.kind))) return err(c, 409, "conflict");
    // Provider needs (Spanish speaker, gender preference) limit portal pickups; admins can still assign anyone.
    const need = warnings.find((w) => w.kind === "needs");
    if (need) return err(c, 409, "needs", need.message);
    const target = await d
      .select({ status: shifts.status, fillMode: shifts.fillMode, scribeId: shifts.scribeId, postedAt: shifts.postedAt, torId: shifts.timeOffRequestId })
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
      .get();
    if (!target) return err(c, 404, "not_found");
    // A Shift Posted for time off: the poster still holds it until this claim moves it.
    const forTimeOff = target.status === "assigned" && !!target.postedAt && !!target.torId && !!target.scribeId && target.scribeId !== scribeId;
    const fromScribeId = forTimeOff ? target.scribeId : null;
    // One statement, so the first claim wins and later ones match no row.
    const claimed = await d
      .update(shifts)
      .set({ scribeId, status: "assigned", filledAt: nowIso(), postedAt: null })
      .where(
        and(
          eq(shifts.id, shiftId),
          eq(shifts.orgId, orgId),
          notOver,
          published(),
          fromScribeId
            ? and(eq(shifts.status, "assigned"), eq(shifts.scribeId, fromScribeId), isNotNull(shifts.postedAt), isNotNull(shifts.timeOffRequestId))
            : and(eq(shifts.status, "open"), eq(shifts.fillMode, "first_claim")),
        ),
      )
      .returning({ id: shifts.id });
    if (!claimed[0]) {
      if (!forTimeOff && target.status === "open" && target.fillMode !== "first_claim") return err(c, 409, "wrong_fill_mode");
      if (forTimeOff || target.status !== "open") return err(c, 409, "already_filled");
      return err(c, 409, "not_open");
    }
    await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, shiftId), eq(reqs.status, "pending")));
    const ev = { env: c.env, orgId };
    publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId, fromScribeId, toScribeId: scribeId, actorUserId: c.var.user.userId });
    if (!fromScribeId) publish(c.executionCtx, ev, { type: "shift.filled", shiftId, scribeId });
    if (!fromScribeId) c.executionCtx.waitUntil(recordClaim(c.env, orgId, scribeId, shiftId));
    publish(c.executionCtx, ev, { type: "shift.picked_up", shiftId, scribeId, fromScribeId });
    live(c, "shift", shiftId);
    tellManagers(c, "shift_claimed", fromScribeId ? `${c.var.user.name} covered a shift for time off` : `${c.var.user.name} picked up an open shift`, shiftId, warnings);
    return c.json({ shiftId, scribeId });
  })

  .delete("/requests/:id", async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(reqs)
      .set({ status: "withdrawn" })
      .where(and(eq(reqs.id, id), eq(reqs.orgId, c.var.user.orgId), eq(reqs.scribeId, me(c) ?? ""), eq(reqs.status, "pending")))
      .returning({ id: reqs.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "shift_request", id);
    return c.body(null, 204);
  })

  // ---- Post my shift for pickup ------------------------------------------
  .post("/shifts/:id/post", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(shifts)
      .set({ postedAt: nowIso() })
      .where(and(eq(shifts.id, id), eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), notOver, published()))
      .returning({ id: shifts.id });
    if (!res[0]) return err(c, 409, "not_your_shift");
    live(c, "shift", id);
    tellManagers(c, "shift_posted", `${c.var.user.name} posted a shift for pickup`, id, []);
    c.executionCtx.waitUntil(notifyOpenShift(c.env, c.var.user.orgId, id, scribeId));
    return c.json({ id, posted: true });
  })

  .delete("/shifts/:id/post", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const res = await d
      .update(shifts)
      .set({ postedAt: null })
      // A Shift Posted for time off comes back by withdrawing the Time Off Request.
      .where(and(eq(shifts.id, id), eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), isNull(shifts.timeOffRequestId)))
      .returning({ id: shifts.id });
    if (!res[0]) return err(c, 409, "not_your_shift");
    // Anyone who asked for it is told no.
    await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, id), eq(reqs.status, "pending")));
    live(c, "shift", id);
    live(c, "shift_request", id);
    return c.json({ id, posted: false });
  })

  // ---- Time off (docs/adr/0012) ------------------------------------------
  .get("/time-off", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([]);
    return c.json(await listTimeOff(db(c.env.DB), c.var.user.orgId, { scribeId, since: dateIn(new Date()) }));
  })

  .post("/time-off", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const input = TimeOffInput.parse(await c.req.json());
    const { orgId, userId, name } = c.var.user;
    // Leave of Absence (OFF4): recorded and handed to Workday; Shifts marked Pending leave.
    if (input.leave) {
      const lv = await createLeave(c.env, (p) => c.executionCtx.waitUntil(p), { orgId, userId, name }, scribeId, input);
      if (!lv.ok) return err(c, lv.error === "overlaps_time_off" ? 409 : 400, lv.error);
      setActivity(c, { entityId: lv.id });
      return c.json({ id: lv.id, notice: "leave" as const, status: "pending_leave" as const, shiftIds: lv.shiftIds }, 201);
    }
    const problem = checkTimeOff(input, dateIn(new Date()));
    if (problem) return problem === "loa_required" ? err(c, 400, problem, LOA_MESSAGE) : err(c, 400, problem);
    // A Call-out goes to the Chief Scribe first (Settings > Coverage, docs/adr/0015).
    if (timeOffKind(input.startDate, dateIn(new Date()), await getTimeOffRules(db(c.env.DB), orgId)) === "call_out") {
      const co = await callOutsFromTimeOff(c.env, (p) => c.executionCtx.waitUntil(p), { orgId, userId, name }, scribeId, input);
      if (co && !co.ok) return err(c, 409, co.error);
      if (co) {
        setActivity(c, { entityId: co.ids[0] });
        return c.json({ id: co.ids[0], notice: "call_out" as const, status: "awaiting_chief" as const, shiftIds: co.shiftIds }, 202);
      }
    }
    const res = await createTimeOff(c.env, (p) => c.executionCtx.waitUntil(p), { orgId, userId, name }, scribeId, input);
    if (!res.ok) {
      if (res.error === "loa_required") return err(c, 400, res.error, LOA_MESSAGE);
      if (res.error === "blackout" && res.blackout) return c.json({ error: res.error, blackout: res.blackout }, 409);
      return err(c, res.error === "overlaps_time_off" ? 409 : 400, res.error);
    }
    setActivity(c, { entityId: res.id });
    // Advance: the Shifts are Open Shifts now; the usual events tell eligible Scribes and Providers.
    const ev = { env: c.env, orgId };
    for (const shiftId of res.opened ?? []) {
      publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId, fromScribeId: scribeId, toScribeId: null, actorUserId: userId });
      publish(c.executionCtx, ev, { type: "shift.opened", shiftId });
    }
    // Short Notice and Call-outs: the Shifts are Posted; tell the Scribes who could take them.
    if (res.notice !== "advance") for (const shiftId of res.shiftIds) c.executionCtx.waitUntil(notifyOpenShift(c.env, orgId, shiftId, scribeId));
    const { opened: _opened, ok: _ok, ...body } = res;
    return c.json(body, 201);
  })

  .delete("/time-off/:id", async (c) => {
    const scribeId = me(c);
    const id = c.req.param("id");
    const res = await closeTimeOff(c.env, (p) => c.executionCtx.waitUntil(p), c.var.user.orgId, id, "withdrawn", scribeId ?? "-");
    if (!res) return err(c, 409, "not_withdrawable");
    setActivity(c, { entityId: id });
    return c.body(null, 204);
  });

/** Tells the managers what a Scribe did, with any Shift Warnings (e.g. overtime). */
function tellManagers(
  c: C,
  kind: "pickup_requested" | "shift_claimed" | "shift_posted" | "time_off_requested",
  title: string,
  shiftId: string,
  warnings: ShiftWarning[],
  actions?: NotificationAction[],
) {
  const { orgId } = c.var.user;
  const link = kind === "shift_claimed" ? "/" : "/open-shifts";
  c.executionCtx.waitUntil(
    (async () => {
      const label = ((await shiftLabel(db(c.env.DB), orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
      const warn = warnings.length ? ` ⚠ ${warnings.map((w) => w.message).join("; ")}` : "";
      await notify(c.env, { orgId, to: { managersOfShift: shiftId }, kind, title, body: `${label}${warn}`, link, dedupeKey: `${kind}:${shiftId}:${c.var.user.userId}:${Date.now()}`, actions });
    })(),
  );
}
