/**
 * Owned by workstream: Open shifts, requests and WhatsApp. Open Shifts, Shift Requests, Drop Requests, Fill Modes, Announcement drafts.
 *
 * Mounted at /api/open-shifts:
 *   GET    /                         Open Shifts (admin: all upcoming; scribe: only Sites they have Site Training for)
 *   GET    /requests                 admin: pending Shift Requests on upcoming Open Shifts
 *   GET    /requests/mine            scribe: own Shift Requests on upcoming Shifts
 *   PATCH  /:id/fill-mode            admin: set Fill Mode
 *   POST   /:id/requests             scribe: request an Open Shift (Request mode)
 *   POST   /:id/claim                scribe: claim an Open Shift (First Claim mode, atomic)
 *   DELETE /requests/:id             scribe: withdraw own pending Shift Request
 *   POST   /requests/:id/approve     admin: assign the Scribe; other pending requests are auto-declined
 *   POST   /requests/:id/deny        admin
 *   GET    /drops                    admin: pending Drop Requests; scribe: own Drop Requests
 *   GET    /drops/mine               scribe: upcoming assigned Shifts they can ask to drop
 *   POST   /drops                    scribe: ask to drop own Shift (same-day = call-out)
 *   DELETE /drops/:id                scribe: withdraw own pending Drop Request
 *   POST   /drops/:id/approve        admin: unassign the Scribe; the Shift becomes an Open Shift
 *   POST   /drops/:id/deny           admin
 *   POST   /announcements            admin: record that an Announcement was drafted (metrics)
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  AnnouncementInput,
  DropRequestInput,
  FillModeInput,
  isSameDayCallOut,
  type DropRequestView,
  type MyDroppableShift,
  type MyShiftRequest,
  type OpenShiftView,
  type ShiftRequestView,
} from "@scribe-ops/shared";
import { requireAdmin, requireUser } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";

const { shifts, shiftRequests: reqs, dropRequests: drops, sites, providers, scribes, automationLog } = schema;

type C = Context<AppEnv>;

const live = (c: C, entity: "shift" | "shift_request" | "drop_request", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));

const err = (c: C, status: 400 | 403 | 404 | 409, error: string) => c.json({ error }, status);

/** Scribe-only routes: signed in as a scribe with a linked Scribe record. */
const requireScribe = () => requireUser("scribe");
function scribeIdOf(c: C): string | null {
  return c.var.user.scribeId;
}

/**
 * Raw SQL fragments refer to Shift columns fully qualified: Drizzle leaves columns
 * unqualified in single-table selects and updates, and inside a subquery an
 * unqualified "site_id" would bind to the subquery's own table.
 */
const S = (col: string) => sql.raw(`"shifts"."${col}"`);

/**
 * Times are ISO strings that may carry different offsets (Z or -05:00), so compare and
 * sort them as instants with julianday(), never as text.
 */
const notOver = sql`julianday(${S("ends_at")}) > julianday('now')`;
const byStart = sql`julianday(${S("starts_at")})`;
const hasEnded = (endsAt: string) => Date.parse(endsAt) <= Date.now();

/** Trained for the Shift's Site: correlated EXISTS used inside atomic writes. */
const trainedFor = (scribeId: string) =>
  sql`exists (select 1 from "site_trainings" st where st."scribe_id" = ${scribeId} and st."site_id" = ${S("site_id")})`;

export const openShiftRoutes = new Hono<AppEnv>()
  // ---- Open Shifts --------------------------------------------------------
  .get("/", requireUser(), async (c) => {
    const { orgId, role } = c.var.user;
    const scribeId = scribeIdOf(c);
    const d = db(c.env.DB);
    if (role === "scribe" && !scribeId) return c.json([] satisfies OpenShiftView[]);

    const conds = [eq(shifts.orgId, orgId), eq(shifts.status, "open"), notOver];
    if (role === "scribe" && scribeId) conds.push(trainedFor(scribeId));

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
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(...conds))
      .orderBy(byStart);

    return c.json(rows satisfies OpenShiftView[]);
  })

  .get("/requests", requireAdmin(), async (c) => {
    const rows: ShiftRequestView[] = await db(c.env.DB)
      .select({
        id: reqs.id,
        shiftId: reqs.shiftId,
        scribeId: reqs.scribeId,
        scribeName: scribes.name,
        status: reqs.status,
        createdAt: reqs.createdAt,
      })
      .from(reqs)
      .innerJoin(scribes, eq(scribes.id, reqs.scribeId))
      .innerJoin(shifts, eq(shifts.id, reqs.shiftId))
      .where(and(eq(reqs.orgId, c.var.user.orgId), eq(reqs.status, "pending"), eq(shifts.status, "open"), notOver))
      .orderBy(asc(reqs.createdAt));
    return c.json(rows);
  })

  .get("/requests/mine", requireScribe(), async (c) => {
    const rows: MyShiftRequest[] = await db(c.env.DB)
      .select({ id: reqs.id, shiftId: reqs.shiftId, status: reqs.status })
      .from(reqs)
      .innerJoin(shifts, eq(shifts.id, reqs.shiftId))
      .where(and(eq(reqs.orgId, c.var.user.orgId), eq(reqs.scribeId, scribeIdOf(c) ?? ""), ne(reqs.status, "withdrawn"), notOver))
      .orderBy(asc(reqs.createdAt));
    return c.json(rows);
  })

  .patch("/:id/fill-mode", requireAdmin(), async (c) => {
    const { fillMode } = FillModeInput.parse(await c.req.json());
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(shifts)
      .set({ fillMode })
      .where(and(eq(shifts.id, id), eq(shifts.orgId, c.var.user.orgId)))
      .returning({ id: shifts.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "shift", id);
    return c.json({ id, fillMode });
  })

  // ---- Shift Requests (Request mode) -------------------------------------
  .post("/:id/requests", requireScribe(), async (c) => {
    const scribeId = scribeIdOf(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId } = c.var.user;
    const shiftId = c.req.param("id");
    const d = db(c.env.DB);

    const shift = await d
      .select({ id: shifts.id, status: shifts.status, fillMode: shifts.fillMode, endsAt: shifts.endsAt, trained: trainedFor(scribeId).mapWith(Boolean) })
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
      .get();
    if (!shift) return err(c, 404, "not_found");
    if (shift.status !== "open" || hasEnded(shift.endsAt)) return err(c, 409, "not_open");
    if (shift.fillMode !== "request") return err(c, 409, "wrong_fill_mode");
    if (!shift.trained) return err(c, 403, "not_trained_for_site");

    const existing = await d
      .select({ id: reqs.id })
      .from(reqs)
      .where(and(eq(reqs.shiftId, shiftId), eq(reqs.scribeId, scribeId), eq(reqs.status, "pending")))
      .get();
    if (existing) return c.json({ id: existing.id, status: "pending" });

    const row = { id: newId("srq"), orgId, shiftId, scribeId, status: "pending" as const };
    await d.insert(reqs).values(row);
    live(c, "shift_request", row.id, "create");
    return c.json({ id: row.id, status: row.status }, 201);
  })

  .delete("/requests/:id", requireScribe(), async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(reqs)
      .set({ status: "withdrawn" })
      .where(and(eq(reqs.id, id), eq(reqs.orgId, c.var.user.orgId), eq(reqs.scribeId, scribeIdOf(c) ?? ""), eq(reqs.status, "pending")))
      .returning({ id: reqs.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "shift_request", id);
    return c.body(null, 204);
  })

  .post("/requests/:id/approve", requireAdmin(), async (c) => {
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const req = await d
      .select({ id: reqs.id, shiftId: reqs.shiftId, scribeId: reqs.scribeId, status: reqs.status })
      .from(reqs)
      .where(and(eq(reqs.id, c.req.param("id")), eq(reqs.orgId, orgId)))
      .get();
    if (!req) return err(c, 404, "not_found");
    if (req.status !== "pending") return err(c, 409, "not_pending");

    const now = nowIso();
    // Conditional update: only one approval (or claim) can fill the Shift.
    const filled = await d
      .update(shifts)
      .set({ scribeId: req.scribeId, status: "assigned", filledAt: now })
      .where(and(eq(shifts.id, req.shiftId), eq(shifts.orgId, orgId), eq(shifts.status, "open")))
      .returning({ id: shifts.id });
    if (!filled[0]) return err(c, 409, "already_filled");

    await d.batch([
      d.update(reqs).set({ status: "approved" }).where(eq(reqs.id, req.id)),
      d
        .update(reqs)
        .set({ status: "denied" })
        .where(and(eq(reqs.shiftId, req.shiftId), eq(reqs.status, "pending"), ne(reqs.id, req.id))),
    ]);
    afterFilled(c, req.shiftId, req.scribeId);
    live(c, "shift_request", req.id);
    return c.json({ shiftId: req.shiftId, scribeId: req.scribeId });
  })

  .post("/requests/:id/deny", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(reqs)
      .set({ status: "denied" })
      .where(and(eq(reqs.id, id), eq(reqs.orgId, c.var.user.orgId), eq(reqs.status, "pending")))
      .returning({ id: reqs.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "shift_request", id);
    return c.body(null, 204);
  })

  // ---- First Claim --------------------------------------------------------
  .post("/:id/claim", requireScribe(), async (c) => {
    const scribeId = scribeIdOf(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const { orgId } = c.var.user;
    const shiftId = c.req.param("id");
    const d = db(c.env.DB);
    const now = nowIso();

    // One statement: open + First Claim + trained + not over. The first claim wins; later ones match no row.
    const claimed = await d
      .update(shifts)
      .set({ scribeId, status: "assigned", filledAt: now })
      .where(
        and(
          eq(shifts.id, shiftId),
          eq(shifts.orgId, orgId),
          eq(shifts.status, "open"),
          eq(shifts.fillMode, "first_claim"),
          notOver,
          trainedFor(scribeId),
        ),
      )
      .returning({ id: shifts.id });

    if (!claimed[0]) {
      const s = await d
        .select({ status: shifts.status, fillMode: shifts.fillMode, trained: trainedFor(scribeId).mapWith(Boolean) })
        .from(shifts)
        .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId)))
        .get();
      if (!s) return err(c, 404, "not_found");
      if (s.status !== "open") return err(c, 409, "already_filled");
      if (s.fillMode !== "first_claim") return err(c, 409, "wrong_fill_mode");
      if (!s.trained) return err(c, 403, "not_trained_for_site");
      return err(c, 409, "not_open");
    }
    // Any requests left from when the Shift was in Request mode are declined.
    await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, shiftId), eq(reqs.status, "pending")));
    afterFilled(c, shiftId, scribeId);
    return c.json({ shiftId, scribeId });
  })

  // ---- Drop Requests ------------------------------------------------------
  .get("/drops", requireUser(), async (c) => {
    const { orgId, role } = c.var.user;
    const conds = [eq(drops.orgId, orgId)];
    if (role === "admin") conds.push(eq(drops.status, "pending"));
    else conds.push(eq(drops.scribeId, scribeIdOf(c) ?? ""), notOver);
    const rows: DropRequestView[] = await db(c.env.DB)
      .select({
        id: drops.id,
        shiftId: drops.shiftId,
        scribeId: drops.scribeId,
        scribeName: scribes.name,
        providerName: providers.name,
        siteName: sites.name,
        siteTimezone: sites.timezone,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        reason: drops.reason,
        isCallOut: drops.isCallOut,
        status: drops.status,
        createdAt: drops.createdAt,
      })
      .from(drops)
      .innerJoin(shifts, eq(shifts.id, drops.shiftId))
      .innerJoin(scribes, eq(scribes.id, drops.scribeId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(...conds))
      .orderBy(byStart);
    return c.json(rows);
  })

  .get("/drops/mine", requireScribe(), async (c) => {
    const scribeId = scribeIdOf(c);
    if (!scribeId) return c.json([] satisfies MyDroppableShift[]);
    const d = db(c.env.DB);
    const rows = await d
      .select({
        id: shifts.id,
        providerName: providers.name,
        siteName: sites.name,
        siteTimezone: sites.timezone,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        pendingDropId: sql<string | null>`(select dr."id" from "drop_requests" dr where dr."shift_id" = ${S("id")} and dr."scribe_id" = ${scribeId} and dr."status" = 'pending' limit 1)`,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, c.var.user.orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), notOver))
      .orderBy(byStart)
      .limit(60);
    return c.json(rows satisfies MyDroppableShift[]);
  })

  .post("/drops", requireScribe(), async (c) => {
    const scribeId = scribeIdOf(c);
    if (!scribeId) return err(c, 403, "not_a_scribe");
    const input = DropRequestInput.parse(await c.req.json());
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const shift = await d
      .select({ id: shifts.id, scribeId: shifts.scribeId, status: shifts.status, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.id, input.shiftId), eq(shifts.orgId, orgId)))
      .get();
    if (!shift) return err(c, 404, "not_found");
    if (shift.scribeId !== scribeId || shift.status !== "assigned") return err(c, 403, "not_your_shift");
    if (hasEnded(shift.endsAt)) return err(c, 409, "shift_over");

    const existing = await d
      .select({ id: drops.id })
      .from(drops)
      .where(and(eq(drops.shiftId, shift.id), eq(drops.scribeId, scribeId), eq(drops.status, "pending")))
      .get();
    if (existing) return c.json({ id: existing.id, status: "pending" });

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
    return c.json({ id: row.id, status: row.status, isCallOut: row.isCallOut }, 201);
  })

  .delete("/drops/:id", requireScribe(), async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(drops)
      .set({ status: "withdrawn" })
      .where(and(eq(drops.id, id), eq(drops.orgId, c.var.user.orgId), eq(drops.scribeId, scribeIdOf(c) ?? ""), eq(drops.status, "pending")))
      .returning({ id: drops.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "drop_request", id);
    return c.body(null, 204);
  })

  .post("/drops/:id/approve", requireAdmin(), async (c) => {
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const drop = await d
      .select({ id: drops.id, shiftId: drops.shiftId, scribeId: drops.scribeId, status: drops.status })
      .from(drops)
      .where(and(eq(drops.id, c.req.param("id")), eq(drops.orgId, orgId)))
      .get();
    if (!drop) return err(c, 404, "not_found");
    if (drop.status !== "pending") return err(c, 409, "not_pending");

    // Only unassign if the Scribe still holds the Shift.
    const opened = await d
      .update(shifts)
      .set({ scribeId: null, status: "open", openedAt: nowIso(), filledAt: null })
      .where(and(eq(shifts.id, drop.shiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, drop.scribeId), eq(shifts.status, "assigned")))
      .returning({ id: shifts.id });

    await d.update(drops).set({ status: opened[0] ? "approved" : "denied" }).where(eq(drops.id, drop.id));
    live(c, "drop_request", drop.id);
    if (!opened[0]) return err(c, 409, "no_longer_assigned");

    const ev = { env: c.env, orgId };
    publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId: drop.shiftId, fromScribeId: drop.scribeId, toScribeId: null });
    publish(c.executionCtx, ev, { type: "shift.opened", shiftId: drop.shiftId });
    live(c, "shift", drop.shiftId);
    return c.json({ shiftId: drop.shiftId });
  })

  .post("/drops/:id/deny", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(drops)
      .set({ status: "denied" })
      .where(and(eq(drops.id, id), eq(drops.orgId, c.var.user.orgId), eq(drops.status, "pending")))
      .returning({ id: drops.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "drop_request", id);
    return c.body(null, 204);
  })

  // ---- Announcements ------------------------------------------------------
  .post("/announcements", requireAdmin(), async (c) => {
    const { shiftIds } = AnnouncementInput.parse(await c.req.json());
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const valid = await d
      .select({ id: shifts.id })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, shiftIds)));
    if (!valid.length) return err(c, 404, "not_found");
    // One row per Announcement; the metrics dashboard counts these as automated work.
    await d.insert(automationLog).values({ id: newId("aut"), orgId, kind: "announcement", subjectId: valid.map((v) => v.id).join(",") });
    return c.json({ logged: true, shiftCount: valid.length }, 201);
  });

/** After a Shift is filled from an Open Shift: domain events for Provider Notices, and live updates. */
function afterFilled(c: C, shiftId: string, scribeId: string) {
  const ev = { env: c.env, orgId: c.var.user.orgId };
  publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId, fromScribeId: null, toScribeId: scribeId });
  publish(c.executionCtx, ev, { type: "shift.filled", shiftId, scribeId });
  live(c, "shift", shiftId);
}
