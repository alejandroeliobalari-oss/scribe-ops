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
  forYou,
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
import { blockOf, claimShift, requestShift, tellManagers, type Actor } from "../shift-tools/pickup";
import { holdsFor } from "../shift-tools/waitlist";
import { myFollows } from "../shift-tools/follows";
import { callOutsFromTimeOff } from "../coverage/call-out";
import { getTimeOffRules } from "../portal/rules";
import { checkTimeOff, timeOffKind } from "@scribe-ops/shared";
import { portalExtraRoutes } from "../portal/extras";
import type { AppEnv } from "../env";
import { loadWall, wallScopeOf } from "../clients/wall";
import { published } from "../shifts/published";
import { commuteMiles } from "../shift-tools/commute";
import { forYouFacts } from "../portal/for-you";
import { getTunables } from "../tunables/service";
import { todayOf } from "../org-zone";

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
const blockFor = (c: C, scribeId: string) => blockOf(c.env, c.var.user.orgId, scribeId);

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
        siteId: shifts.siteId,
        siteTimezone: sites.timezone,
        siteAddress: sites.address,
        siteParking: sites.parking,
        siteBadge: sites.badge,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        status: shifts.status,
        postedAt: shifts.postedAt,
        incentiveCents: shifts.incentiveCents,
        incentiveNote: shifts.incentiveNote,
        precharted: shifts.precharted,
        remote: shifts.remote,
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
    // POR16: who else is scribing at the same Site that day, names only (same Site = same Client).
    const siteIds = [...new Set(rows.map((r) => r.siteId))];
    const others = rows.length
      ? await db(c.env.DB)
          .select({ siteId: shifts.siteId, startsAt: shifts.startsAt, name: scribes.name, tz: sites.timezone })
          .from(shifts)
          .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
          .innerJoin(sites, eq(sites.id, shifts.siteId))
          .where(
            and(
              eq(shifts.orgId, c.var.user.orgId),
              inArray(shifts.siteId, siteIds),
              eq(shifts.status, "assigned"),
              ne(shifts.scribeId, scribeId),
              published(),
              sql`${shifts.startsAt} >= ${new Date(Date.parse(rows[0]!.startsAt) - 2 * 86_400_000).toISOString().slice(0, 10)}`,
              sql`${shifts.startsAt} <= ${rows[rows.length - 1]!.endsAt}`,
            ),
          )
          .limit(2000)
      : [];
    const team = new Map<string, Set<string>>();
    for (const o of others) {
      const k = `${o.siteId}|${dateIn(new Date(o.startsAt), o.tz)}`;
      team.set(k, (team.get(k) ?? new Set()).add(o.name));
    }
    const out: PortalShift[] = rows.map(({ timeOffStatus, siteId, ...r }) => ({
      ...shiftDetails(r),
      timeOff: r.timeOffRequestId && timeOffStatus ? { id: r.timeOffRequestId, status: timeOffStatus } : null,
      coworkers: [...(team.get(`${siteId}|${dateIn(new Date(r.startsAt), r.siteTimezone)}`) ?? [])].sort(),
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
        remote: shifts.remote,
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
        const scope = await wallScopeOf(d, c.var.user, wall);
        return all.filter((r) => siteInClientScope(wall.siteGroup.get(r.siteId), scope)).slice(0, 100);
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
    const [warnings, holds, follows, milesTo, fit] = await Promise.all([
      warningsForScribe(c.env, c.var.user.orgId, scribeId, ids),
      holdsFor(c.env, c.var.user.orgId, ids),
      myFollows(c.env, c.var.user.orgId, scribeId),
      // PRT7: distance from the Scribe's home ZIP centre (only when they saved one).
      commuteMiles(c.env, c.var.user.orgId, [...new Set(rows.map((r) => r.siteId))]),
      // SCR1 Shifts for you: my preferences and past work with each Provider.
      forYouFacts(c.env, c.var.user.orgId, scribeId, [...new Set(rows.map((r) => r.providerId))]),
    ]);
    // Pickup Waitlist (OPE6): while a reopened Shift is held for the waitlisted, only they see it.
    const visible = rows.filter((r) => {
      const h = holds.get(r.id);
      return !h || h.scribeIds.includes(scribeId);
    });
    const tun = await getTunables(db(c.env.DB), c.var.user.orgId);
    const miles = { near: tun["portal.nearMiles"], fairlyNear: tun["portal.fairlyNearMiles"] };
    const out: PortalPickup[] = visible.map(({ status, postedById, postedByName, ...r }) => ({
      ...shiftDetails(r),
      // A Posted Shift is asked for and a manager approves the handoff, except one Posted for
      // time off: the first Scribe to take it covers it (docs/adr/0012).
      fillMode: status === "assigned" ? (r.timeOffRequestId ? "first_claim" : "request") : r.fillMode,
      postedBy: status === "assigned" && postedById ? { scribeId: postedById, name: postedByName ?? "A scribe" } : null,
      myRequest: myReq.get(r.id) ?? null,
      warnings: warnings.get(r.id) ?? [],
      firstChanceUntil: holds.get(r.id)?.until ?? null,
      followed: follows.providers.has(r.providerId) || follows.sites.has(r.siteId),
      commuteMiles: r.remote ? null : milesTo(scribeId, r.siteId),
      forYou: forYou({
        followedProvider: follows.providers.has(r.providerId),
        followedSite: follows.sites.has(r.siteId),
        pastWithProvider: fit.pastWith.get(r.providerId) ?? 0,
        providerName: r.providerName,
        preferenceFit: fit.fit(r),
        commuteMiles: r.remote ? null : milesTo(scribeId, r.siteId),
        heldForMe: !!holds.get(r.id),
        conflict: (warnings.get(r.id) ?? []).some((w) => BLOCKING_WARNINGS.includes(w.kind)),
      }, miles),
    }));
    return c.json({ blocked: null, soloFrom, shifts: out } satisfies PortalPickups);
  })

  // Asking for and claiming share their rules with Reply YES texts (shift-tools/pickup.ts).
  .post("/pickups/:id/request", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const res = await requestShift(c.env, actor(c), scribeId, c.req.param("id"));
    if (!res.ok) return c.json({ error: res.error, ...(res.message ? { message: res.message } : {}) }, res.status);
    if (res.kind !== "requested") return c.json(res);
    return c.json({ id: res.requestId, status: "pending" as const }, res.existing ? 200 : 201);
  })

  .post("/pickups/:id/claim", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const shiftId = c.req.param("id");
    const res = await claimShift(c.env, actor(c), scribeId, shiftId);
    if (!res.ok) return c.json({ error: res.error, ...(res.message ? { message: res.message } : {}) }, res.status);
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
    tellManagers(c.env, actor(c), "shift_posted", `${c.var.user.name} posted a shift for pickup`, id, []);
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
    return c.json(await listTimeOff(db(c.env.DB), c.var.user.orgId, { scribeId, since: (await todayOf(c)) }));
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
    const problem = checkTimeOff(input, (await todayOf(c)));
    if (problem) return problem === "loa_required" ? err(c, 400, problem, LOA_MESSAGE) : err(c, 400, problem);
    // A Call-out goes to the Chief Scribe first (Settings > Coverage, docs/adr/0015).
    if (timeOffKind(input.startDate, (await todayOf(c)), await getTimeOffRules(db(c.env.DB), orgId)) === "call_out") {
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

/** The signed-in Scribe as the actor of a pickup (shift-tools/pickup.ts). */
function actor(c: C): Actor {
  const { orgId, userId, name } = c.var.user;
  return { orgId, userId, name, exec: c.executionCtx };
}
