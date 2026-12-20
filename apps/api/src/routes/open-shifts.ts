/**
 * Owned by workstream: Open shifts, requests and WhatsApp. The Admin's side of Open Shifts,
 * Posted Shifts, Shift Requests, Drop Requests (incl. Time-Off Requests), Fill Modes and
 * Announcement drafts. Scribes act through the scribe portal (routes/portal.ts).
 *
 * Mounted at /api/open-shifts (all managers; Chief Scribes only see Shifts for their Divisions' Providers):
 *   GET    /                         upcoming Open Shifts and Posted Shifts (postedBy set)
 *   GET    /requests                 pending Shift Requests on those
 *   PATCH  /:id/fill-mode            set Fill Mode
 *   POST   /requests/:id/approve     assign the Scribe (a Posted Shift moves from its poster); other pending requests are declined
 *   POST   /requests/:id/deny
 *   GET    /drops                    pending Drop Requests (Time-Off Requests from the portal)
 *   POST   /drops/:id/approve        unassign the Scribe; the Shift becomes an Open Shift
 *   POST   /drops/:id/deny
 *   POST   /announcements            record that an Announcement was drafted (metrics)
 */
import { assertNoHardBlock } from "../shift-rules/service";
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import {
  AnnouncementInput,
  FillModeInput,
  type DropRequestView,
  type OpenShiftView,
  type ShiftRequestView,
} from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { assertShift, providerFilter } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";
import { warningsForScribe } from "../shifts/warnings";
import { notify } from "../notifications/notify";
import { shiftLabel } from "../activity/record";
import { detailColumns, shiftDetails } from "../time-off/service";
import { logCoverage } from "../coverage/board";
import { splitShift } from "../shifts/split";
import { openReasons } from "../shift-tools/open-reason";
import { addToWaitlist, waitingCounts } from "../shift-tools/waitlist";

const { shifts, shiftRequests: reqs, dropRequests: drops, sites, providers, scribes, automationLog } = schema;

type C = Context<AppEnv>;

const live = (c: C, entity: "shift" | "shift_request" | "drop_request", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));

const err = (c: C, status: 400 | 403 | 404 | 409, error: string) => c.json({ error }, status);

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
/** Open, or Posted for pickup by its Scribe (scribe portal). */
const openOrPosted = or(eq(shifts.status, "open"), and(eq(shifts.status, "assigned"), isNotNull(shifts.postedAt)))!;

export const openShiftRoutes = new Hono<AppEnv>()
  // ---- Open Shifts --------------------------------------------------------
  .get("/", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const conds = [eq(shifts.orgId, c.var.user.orgId), openOrPosted, notOver, await providerFilter(c, shifts.providerId)];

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
        coverageOwner: schema.users.name,
        ...detailColumns,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
      .leftJoin(schema.users, eq(schema.users.id, shifts.coverageOwnerUserId))
      .where(and(...conds))
      .orderBy(byStart);

    // Why it's open (OPE7) and Pickup Waitlist sizes (OPE6), docs/adr/0026.
    const ids = rows.map((r) => r.id);
    const [reasons, waiting] = await Promise.all([openReasons(c.env, c.var.user.orgId, ids), waitingCounts(c.env, c.var.user.orgId, ids)]);
    const out: OpenShiftView[] = rows.map(({ status, postedById, postedByName, ...r }) => ({
      ...shiftDetails(r),
      postedBy: status === "assigned" && postedById ? { scribeId: postedById, name: postedByName ?? "A scribe" } : null,
      openReason: status === "open" ? reasons.get(r.id) : undefined,
      waitlist: waiting.get(r.id) ?? 0,
    }));
    return c.json(out);
  })

  .get("/requests", requireAdmin(), async (c) => {
    const rows = await db(c.env.DB)
      .select({
        id: reqs.id,
        shiftId: reqs.shiftId,
        scribeId: reqs.scribeId,
        scribeName: scribes.name,
        status: reqs.status,
        createdAt: reqs.createdAt,
        partStartsAt: reqs.partStartsAt,
        partEndsAt: reqs.partEndsAt,
      })
      .from(reqs)
      .innerJoin(scribes, eq(scribes.id, reqs.scribeId))
      .innerJoin(shifts, eq(shifts.id, reqs.shiftId))
      .where(and(eq(reqs.orgId, c.var.user.orgId), eq(reqs.status, "pending"), openOrPosted, notOver, await providerFilter(c, shifts.providerId)))
      .orderBy(asc(reqs.createdAt));
    // Shift Warnings per request, loading each Scribe's schedule once.
    const byScribe = new Map<string, string[]>();
    for (const r of rows) byScribe.set(r.scribeId, [...(byScribe.get(r.scribeId) ?? []), r.shiftId]);
    const warnings = new Map<string, Map<string, ShiftRequestView["warnings"]>>();
    await Promise.all(
      [...byScribe].map(async ([scribeId, ids]) => warnings.set(scribeId, await warningsForScribe(c.env, c.var.user.orgId, scribeId, ids))),
    );
    const body: ShiftRequestView[] = rows.map(({ partStartsAt, partEndsAt, ...r }) => ({
      ...r,
      warnings: warnings.get(r.scribeId)?.get(r.shiftId) ?? [],
      part: partStartsAt && partEndsAt ? { startsAt: partStartsAt, endsAt: partEndsAt } : null,
    }));
    return c.json(body);
  })

  .patch("/:id/fill-mode", requireAdmin(), async (c) => {
    const { fillMode } = FillModeInput.parse(await c.req.json());
    const id = c.req.param("id");
    await assertShift(c, id);
    const res = await db(c.env.DB)
      .update(shifts)
      .set({ fillMode })
      .where(and(eq(shifts.id, id), eq(shifts.orgId, c.var.user.orgId)))
      .returning({ id: shifts.id });
    if (!res[0]) return err(c, 404, "not_found");
    live(c, "shift", id);
    return c.json({ id, fillMode });
  })

  .post("/requests/:id/approve", requireAdmin(), async (c) => {
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const found = await d
      .select({ id: reqs.id, shiftId: reqs.shiftId, scribeId: reqs.scribeId, status: reqs.status, partStartsAt: reqs.partStartsAt, partEndsAt: reqs.partEndsAt })
      .from(reqs)
      .where(and(eq(reqs.id, c.req.param("id")), eq(reqs.orgId, orgId)))
      .get();
    if (!found) return err(c, 404, "not_found");
    await assertShift(c, found.shiftId);
    if (found.status !== "pending") return err(c, 409, "not_pending");
    const req = { ...found };

    // A hard-block shift rule (docs/adr/0064) stops this person getting the Shift.
    await assertNoHardBlock(d, orgId, found.scribeId, found.shiftId);

    // Partial Pickup (OPE11, docs/adr/0026): split the Open Shift and give the Scribe their part;
    // the rest stays open. Other requests were for the whole Shift, so they are turned down.
    let rest: string[] = [];
    if (found.partStartsAt && found.partEndsAt) {
      const open = await d.select({ status: shifts.status }).from(shifts).where(and(eq(shifts.id, found.shiftId), eq(shifts.orgId, orgId))).get();
      if (open?.status !== "open") return err(c, 409, "already_filled");
      const split = await splitShift(d, orgId, found.shiftId, { startsAt: found.partStartsAt, endsAt: found.partEndsAt });
      if (!split.ok) return err(c, 409, `part_${split.error}`);
      rest = [split.before, split.after].filter((x): x is string => !!x);
      req.shiftId = split.part;
      if (split.part !== found.shiftId) await d.update(reqs).set({ shiftId: split.part }).where(eq(reqs.id, found.id));
    }

    const before = await d
      .select({ status: shifts.status, scribeId: shifts.scribeId, postedAt: shifts.postedAt })
      .from(shifts)
      .where(and(eq(shifts.id, req.shiftId), eq(shifts.orgId, orgId)))
      .get();
    // A Posted Shift moves from the Scribe who posted it; an Open Shift has nobody to move from.
    const fromScribeId = before?.status === "assigned" && before.postedAt ? before.scribeId : null;
    const now = nowIso();
    // Conditional update: only one approval (or claim) can fill the Shift, and a Posted Shift
    // only while its Scribe still holds and posts it.
    const filled = await d
      .update(shifts)
      .set({ scribeId: req.scribeId, status: "assigned", filledAt: now, postedAt: null })
      .where(
        and(
          eq(shifts.id, req.shiftId),
          eq(shifts.orgId, orgId),
          fromScribeId
            ? and(eq(shifts.status, "assigned"), eq(shifts.scribeId, fromScribeId), isNotNull(shifts.postedAt))
            : eq(shifts.status, "open"),
        ),
      )
      .returning({ id: shifts.id });
    if (!filled[0]) return err(c, 409, "already_filled");

    const [, declined] = await d.batch([
      d.update(reqs).set({ status: "approved" }).where(eq(reqs.id, req.id)),
      d
        .update(reqs)
        .set({ status: "denied" })
        .where(and(eq(reqs.shiftId, req.shiftId), eq(reqs.status, "pending"), ne(reqs.id, req.id)))
        .returning({ scribeId: reqs.scribeId }),
    ]);
    // Requests for the whole Shift that was just split: turned down, and they can ask for what's left.
    const splitDeclined = rest.length
      ? await d.update(reqs).set({ status: "denied" }).where(and(eq(reqs.shiftId, found.shiftId), eq(reqs.status, "pending"))).returning({ scribeId: reqs.scribeId })
      : [];
    if (splitDeclined.length) tellDenied(c, splitDeclined.map((r) => r.scribeId), rest[0]!, "request_denied", "Part of that shift went to another scribe: the rest is still open");
    if (declined.length) {
      // Pickup Waitlist (OPE6): the others get the first chance if it opens again.
      c.executionCtx.waitUntil(addToWaitlist(c.env, orgId, req.shiftId, declined.map((r) => r.scribeId)));
      tellDenied(c, declined.map((r) => r.scribeId), req.shiftId, "request_denied", "Your pickup request went to another scribe. You're on the waitlist if it opens again");
    }
    afterFilled(c, req.shiftId, req.scribeId, fromScribeId);
    // The parts of a split Shift nobody took are Open Shifts in their own right.
    for (const id of rest) {
      publish(c.executionCtx, { env: c.env, orgId }, { type: "shift.opened", shiftId: id });
      live(c, "shift", id);
    }
    live(c, "shift_request", req.id);
    return c.json({ shiftId: req.shiftId, scribeId: req.scribeId });
  })

  .post("/requests/:id/deny", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const target = await db(c.env.DB).select({ shiftId: reqs.shiftId }).from(reqs).where(and(eq(reqs.id, id), eq(reqs.orgId, c.var.user.orgId))).get();
    if (!target) return err(c, 404, "not_found");
    await assertShift(c, target.shiftId);
    const res = await db(c.env.DB)
      .update(reqs)
      .set({ status: "denied" })
      .where(and(eq(reqs.id, id), eq(reqs.orgId, c.var.user.orgId), eq(reqs.status, "pending")))
      .returning({ id: reqs.id, scribeId: reqs.scribeId, shiftId: reqs.shiftId });
    if (!res[0]) return err(c, 404, "not_found");
    tellDenied(c, [res[0].scribeId], res[0].shiftId, "request_denied", "Your pickup request was not approved");
    live(c, "shift_request", id);
    return c.body(null, 204);
  })

  // ---- Drop Requests ------------------------------------------------------
  .get("/drops", requireAdmin(), async (c) => {
    const conds = [eq(drops.orgId, c.var.user.orgId), eq(drops.status, "pending"), await providerFilter(c, shifts.providerId)];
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

  .post("/drops/:id/approve", requireAdmin(), async (c) => {
    const { orgId } = c.var.user;
    const d = db(c.env.DB);
    const drop = await d
      .select({ id: drops.id, shiftId: drops.shiftId, scribeId: drops.scribeId, status: drops.status })
      .from(drops)
      .where(and(eq(drops.id, c.req.param("id")), eq(drops.orgId, orgId)))
      .get();
    if (!drop) return err(c, 404, "not_found");
    await assertShift(c, drop.shiftId);
    if (drop.status !== "pending") return err(c, 409, "not_pending");

    // Only unassign if the Scribe still holds the Shift.
    const opened = await d
      .update(shifts)
      .set({ scribeId: null, status: "open", openedAt: nowIso(), filledAt: null, postedAt: null })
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
    const target = await db(c.env.DB).select({ shiftId: drops.shiftId }).from(drops).where(and(eq(drops.id, id), eq(drops.orgId, c.var.user.orgId))).get();
    if (!target) return err(c, 404, "not_found");
    await assertShift(c, target.shiftId);
    const res = await db(c.env.DB)
      .update(drops)
      .set({ status: "denied" })
      .where(and(eq(drops.id, id), eq(drops.orgId, c.var.user.orgId), eq(drops.status, "pending")))
      .returning({ id: drops.id, scribeId: drops.scribeId, shiftId: drops.shiftId });
    if (!res[0]) return err(c, 404, "not_found");
    tellDenied(c, [res[0].scribeId], res[0].shiftId, "time_off_denied", "Your time-off request was not approved");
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
      .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, shiftIds), await providerFilter(c, shifts.providerId)));
    if (!valid.length) return err(c, 404, "not_found");
    // One row per Announcement; the metrics dashboard counts these as automated work.
    await d.insert(automationLog).values({ id: newId("aut"), orgId, kind: "announcement", subjectId: valid.map((v) => v.id).join(",") });
    // Announcement history per Shift (OPE9), shown on the Coverage board.
    await logCoverage(c.env, orgId, valid.map((v) => v.id), "announced", c.var.user.userId);
    return c.json({ logged: true, shiftCount: valid.length }, 201);
  });

/** After a Shift is filled from an Open Shift: domain events for Provider Notices, and live updates. */
function afterFilled(c: C, shiftId: string, scribeId: string, fromScribeId: string | null) {
  const ev = { env: c.env, orgId: c.var.user.orgId };
  publish(c.executionCtx, ev, { type: "shift.scribe_changed", shiftId, fromScribeId, toScribeId: scribeId, via: "pickup" });
  if (!fromScribeId) publish(c.executionCtx, ev, { type: "shift.filled", shiftId, scribeId });
  // The Scribe asked for this Shift: confirmation to them, and a note to whoever Posted it.
  publish(c.executionCtx, ev, { type: "shift.picked_up", shiftId, scribeId, fromScribeId });
  live(c, "shift", shiftId);
}

/** Tells Scribes their request was turned down. */
function tellDenied(c: C, scribeIds: string[], shiftId: string, kind: "request_denied" | "time_off_denied", title: string) {
  const { orgId } = c.var.user;
  c.executionCtx.waitUntil(
    (async () => {
      const label = ((await shiftLabel(db(c.env.DB), orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
      await notify(c.env, { orgId, to: { scribeIds }, kind, title, body: label, link: kind === "request_denied" ? "/open-shifts" : "/", dedupeKey: `${kind}:${shiftId}:${Date.now()}` });
    })(),
  );
}
