/**
 * The scribe portal's API (docs/adr/0009). Everything a Scribe can do lives here, behind
 * requireUser("scribe"); every other route is admin-only. Kept small and JSON-only so the
 * same API can serve simple iOS and Android apps later.
 *
 * Mounted at /api/portal:
 *   GET    /shifts                   my upcoming Shifts, with Posted state and pending Time-Off Request
 *   GET    /pickups                  Open Shifts and other Scribes' Posted Shifts, unless I'm In Training or On Probation
 *   POST   /pickups/:id/request      ask for one (Request mode, or any Posted Shift); the Admin picks
 *   POST   /pickups/:id/claim        take an Open Shift in First Claim mode (atomic)
 *   DELETE /requests/:id             withdraw my pending Shift Request
 *   POST   /shifts/:id/post          Post my Shift for another Scribe to take; I keep it until then
 *   DELETE /shifts/:id/post          take my Shift back off the board
 *   POST   /shifts/:id/time-off      ask for time off (a Drop Request; same day = call-out)
 *   DELETE /time-off/:id             withdraw my pending Time-Off Request
 *   GET    /unavailability           my upcoming unavailable days
 *   POST   /unavailability           mark days I can't work
 *   DELETE /unavailability/:id
 *
 * A pickup that would overlap one of my Shifts is refused (409 conflict); overtime and
 * Unavailability only warn, and the managers see the warnings in their notification.
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import {
  BLOCKING_WARNINGS,
  isSameDayCallOut,
  pickupBlock,
  TimeOffInput,
  UnavailabilityInput,
  type PortalPickup,
  type PortalPickups,
  type PortalShift,
  type ShiftWarning,
} from "@scribe-ops/shared";
import { warningsFor, warningsForScribe } from "../shifts/warnings";
import { notify } from "../notifications/notify";
import { notifyOpenShift } from "../notifications/subscribers";
import { shiftLabel } from "../activity/record";
import { addUnavailability, listUnavailability } from "./availability";
import { dateIn } from "../assistant/util";
import { requireUser } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";

const { shifts, shiftRequests: reqs, dropRequests: drops, sites, providers, scribes } = schema;
type C = Context<AppEnv>;

const live = (c: C, entity: "shift" | "shift_request" | "drop_request", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
const err = (c: C, status: 400 | 403 | 404 | 409, error: string) => c.json({ error }, status);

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
        timeOffId: sql<string | null>`(select dr."id" from "drop_requests" dr where dr."shift_id" = ${S("id")} and dr."scribe_id" = ${scribeId} and dr."status" = 'pending' limit 1)`,
        timeOffCallOut: sql<number | null>`(select dr."is_call_out" from "drop_requests" dr where dr."shift_id" = ${S("id")} and dr."scribe_id" = ${scribeId} and dr."status" = 'pending' limit 1)`,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), notOver))
      .orderBy(byStart)
      .limit(120);
    const out: PortalShift[] = rows.map(({ timeOffId, timeOffCallOut, ...r }) => ({
      ...r,
      timeOff: timeOffId ? { id: timeOffId, isCallOut: !!timeOffCallOut } : null,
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
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), pickable(scribeId), notOver))
      .orderBy(byStart)
      .limit(100);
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
      ...r,
      // A Posted Shift is always asked for, never claimed: the Admin approves handoffs.
      fillMode: status === "assigned" ? "request" : r.fillMode,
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
      })
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
      .get();
    if (!shift) return err(c, 404, "not_found");
    const posted = shift.status === "assigned" && !!shift.postedAt && shift.scribeId !== scribeId;
    if ((shift.status !== "open" && !posted) || hasEnded(shift.endsAt)) return err(c, 409, "not_open");
    if (shift.status === "open" && shift.fillMode !== "request") return err(c, 409, "wrong_fill_mode");
    const { block } = await blockFor(c, scribeId);
    if (block) return err(c, 403, block);

    const existing = await d
      .select({ id: reqs.id })
      .from(reqs)
      .where(and(eq(reqs.shiftId, shiftId), eq(reqs.scribeId, scribeId), eq(reqs.status, "pending")))
      .get();
    if (existing) return c.json({ id: existing.id, status: "pending" });
    const warnings = await warningsFor(c.env, orgId, scribeId, shiftId);
    if (warnings.some((w) => BLOCKING_WARNINGS.includes(w.kind))) return err(c, 409, "conflict");
    const row = { id: newId("srq"), orgId, shiftId, scribeId, status: "pending" as const };
    await d.insert(reqs).values(row);
    live(c, "shift_request", row.id, "create");
    tellManagers(c, "pickup_requested", `${c.var.user.name} asked to pick up a shift`, shiftId, warnings);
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
    const warnings = await warningsFor(c.env, orgId, scribeId, shiftId);
    if (warnings.some((w) => BLOCKING_WARNINGS.includes(w.kind))) return err(c, 409, "conflict");
    // One statement: open + First Claim + not over. The first claim wins; later ones match no row.
    const claimed = await d
      .update(shifts)
      .set({ scribeId, status: "assigned", filledAt: nowIso(), postedAt: null })
      .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId), eq(shifts.status, "open"), eq(shifts.fillMode, "first_claim"), notOver))
      .returning({ id: shifts.id });
    if (!claimed[0]) {
      const s = await d
        .select({ status: shifts.status, fillMode: shifts.fillMode })
        .from(shifts)
        .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
        .get();
      if (!s) return err(c, 404, "not_found");
      if (s.status !== "open") return err(c, 409, "already_filled");
      if (s.fillMode !== "first_claim") return err(c, 409, "wrong_fill_mode");
      return err(c, 409, "not_open");
    }
    await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, shiftId), eq(reqs.status, "pending")));
    const ev = { env: c.env, orgId };
    publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId, fromScribeId: null, toScribeId: scribeId, actorUserId: c.var.user.userId });
    publish(c.executionCtx, ev, { type: "shift.filled", shiftId, scribeId });
    publish(c.executionCtx, ev, { type: "shift.picked_up", shiftId, scribeId, fromScribeId: null });
    live(c, "shift", shiftId);
    tellManagers(c, "shift_claimed", `${c.var.user.name} picked up an open shift`, shiftId, warnings);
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
      .where(and(eq(shifts.id, id), eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), notOver))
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
      .where(and(eq(shifts.id, id), eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId)))
      .returning({ id: shifts.id });
    if (!res[0]) return err(c, 409, "not_your_shift");
    // Anyone who asked for it is told no.
    await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, id), eq(reqs.status, "pending")));
    live(c, "shift", id);
    live(c, "shift_request", id);
    return c.json({ id, posted: false });
  })

  // ---- Time off -----------------------------------------------------------
  .post("/shifts/:id/time-off", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const input = TimeOffInput.parse(await c.req.json().catch(() => ({})));
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const shift = await d
      .select({ id: shifts.id, scribeId: shifts.scribeId, status: shifts.status, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.id, c.req.param("id")), eq(shifts.orgId, orgId)))
      .get();
    if (!shift) return err(c, 404, "not_found");
    if (shift.scribeId !== scribeId || shift.status !== "assigned") return err(c, 403, "not_your_shift");
    if (hasEnded(shift.endsAt)) return err(c, 409, "shift_over");
    const existing = await d
      .select({ id: drops.id, isCallOut: drops.isCallOut })
      .from(drops)
      .where(and(eq(drops.shiftId, shift.id), eq(drops.scribeId, scribeId), eq(drops.status, "pending")))
      .get();
    if (existing) return c.json({ id: existing.id, status: "pending", isCallOut: existing.isCallOut });
    const row = {
      id: newId("drq"),
      orgId,
      shiftId: shift.id,
      scribeId,
      reason: input.reason || null,
      isCallOut: isSameDayCallOut(shift.startsAt, new Date(), shift.tz),
      status: "pending" as const,
    };
    await d.insert(drops).values(row);
    live(c, "drop_request", row.id, "create");
    tellManagers(
      c,
      "time_off_requested",
      row.isCallOut ? `${c.var.user.name} called out for today` : `${c.var.user.name} asked for time off`,
      shift.id,
      [],
    );
    return c.json({ id: row.id, status: row.status, isCallOut: row.isCallOut }, 201);
  })

  .delete("/time-off/:id", async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(drops)
      .set({ status: "withdrawn" })
      .where(and(eq(drops.id, id), eq(drops.orgId, c.var.user.orgId), eq(drops.scribeId, me(c) ?? ""), eq(drops.status, "pending")))
      .returning({ id: drops.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "drop_request", id);
    return c.body(null, 204);
  })

  // ---- Unavailability -----------------------------------------------------
  .get("/unavailability", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return c.json([]);
    return c.json(await listUnavailability(db(c.env.DB), c.var.user.orgId, { scribeId, from: dateIn(new Date()) }));
  })
  .post("/unavailability", async (c) => {
    const scribeId = me(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const input = UnavailabilityInput.parse(await c.req.json());
    if (input.endDate < dateIn(new Date())) return err(c, 400, "in_the_past");
    const id = await addUnavailability(db(c.env.DB), c.var.user.orgId, scribeId, input);
    setActivity(c, { entityId: id });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "unavailability", id, op: "create" }));
    return c.json({ id }, 201);
  })
  .delete("/unavailability/:id", async (c) => {
    const scribeId = me(c);
    const id = c.req.param("id");
    const u = schema.unavailability;
    const res = await db(c.env.DB)
      .delete(u)
      .where(and(eq(u.id, id), eq(u.orgId, c.var.user.orgId), eq(u.scribeId, scribeId ?? "")))
      .returning({ id: u.id, startDate: u.startDate, endDate: u.endDate });
    if (!res[0]) return err(c, 404, "not_found");
    const r = res[0];
    setActivity(c, { subject: `${c.var.user.name}: ${r.startDate === r.endDate ? r.startDate : `${r.startDate} to ${r.endDate}`}` });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "unavailability", id, op: "delete" }));
    return c.body(null, 204);
  });

/** Tells the managers what a Scribe did, with any Shift Warnings (e.g. overtime). */
function tellManagers(
  c: C,
  kind: "pickup_requested" | "shift_claimed" | "shift_posted" | "time_off_requested",
  title: string,
  shiftId: string,
  warnings: ShiftWarning[],
) {
  const { orgId } = c.var.user;
  const link = kind === "shift_claimed" ? "/" : "/open-shifts";
  c.executionCtx.waitUntil(
    (async () => {
      const label = ((await shiftLabel(db(c.env.DB), orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
      const warn = warnings.length ? ` ⚠ ${warnings.map((w) => w.message).join("; ")}` : "";
      await notify(c.env, { orgId, to: { managersOfShift: shiftId }, kind, title, body: `${label}${warn}`, link, dedupeKey: `${kind}:${shiftId}:${c.var.user.userId}:${Date.now()}` });
    })(),
  );
}
