/**
 * Owned by workstream: Shift calendar and weekly patterns. Shifts CRUD, My Shifts.
 * Publishes shift.scribe_changed / shift.opened / shift.filled via events/bus when a Shift's Scribe changes.
 */
import { zoneOf } from "../org-zone";
import { Hono } from "hono";
import { rememberDeleted } from "../admin/restore";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { CANCEL_REASON_LABELS, ShiftInput, ShiftPatch, ShiftQuery, localDate, type CalendarLookups, dateFormat } from "@scribe-ops/shared";
import { notify } from "../notifications/notify";
import { publishedThroughOf } from "../shifts/generate";
import { startsAsDraft } from "../shifts/published";
import { setActivity } from "../activity/middleware";
import { shiftLabel } from "../activity/record";
import { closureWarnings, needsOf, warningsForCandidates } from "../shifts/warnings";
import { requireAdmin } from "../auth/session";
import { assertProvider, assertShift, providerFilter } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";
import { assertNoHardBlock } from "../shift-rules/service";
import { assertRefs, badRequest, getShiftView, listShifts, scribeChangeEvents, toUtcIso, updateShift } from "../shifts/service";

const t = schema.shifts;
const DAY_MS = 86_400_000;

export const shiftRoutes = new Hono<AppEnv>()
  /** Admin calendar: Shifts overlapping [from, to), filtered by site/provider/scribe ("open" = no Scribe). */
  .get("/", requireAdmin(), async (c) => {
    const raw = ShiftQuery.parse(c.req.query());
    const q = { ...raw, from: toUtcIso(raw.from), to: toUtcIso(raw.to) };
    if (Date.parse(q.to) - Date.parse(q.from) > 62 * DAY_MS) badRequest("Range too long (max 62 days).");
    return c.json(await listShifts(db(c.env.DB), c.var.user.orgId, q, await providerFilter(c, t.providerId)));
  })
  /** Sites, providers and scribes for the calendar filters and edit forms. */
  .get("/lookups", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    // Chief Scribes get their Divisions' Providers; every Site (location) and Scribe stays listed.
    const providerScope = await providerFilter(c, schema.providers.id);
    const [sites, providers, providerSites, scribes, trainings] = await Promise.all([
      d.select({ id: schema.sites.id, name: schema.sites.name, timezone: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.orgId, orgId)).orderBy(asc(schema.sites.name)),
      d.select({ id: schema.providers.id, name: schema.providers.name, specialty: schema.providers.specialty }).from(schema.providers).where(and(eq(schema.providers.orgId, orgId), providerScope)).orderBy(asc(schema.providers.name)),
      d.select({ providerId: schema.providerSites.providerId, siteId: schema.providerSites.siteId }).from(schema.providerSites)
        .innerJoin(schema.providers, eq(schema.providers.id, schema.providerSites.providerId)).where(eq(schema.providers.orgId, orgId)),
      d.select({ id: schema.scribes.id, name: schema.scribes.name, active: schema.scribes.active, phone: schema.scribes.phone }).from(schema.scribes).where(eq(schema.scribes.orgId, orgId)).orderBy(asc(schema.scribes.name)),
      d.select({ scribeId: schema.siteTrainings.scribeId, siteId: schema.siteTrainings.siteId }).from(schema.siteTrainings)
        .innerJoin(schema.scribes, eq(schema.scribes.id, schema.siteTrainings.scribeId)).where(eq(schema.scribes.orgId, orgId)),
    ]);
    const group = (rows: { key: string; siteId: string }[]) => {
      const m = new Map<string, string[]>();
      for (const r of rows) m.set(r.key, [...(m.get(r.key) ?? []), r.siteId]);
      return m;
    };
    const ps = group(providerSites.map((r) => ({ key: r.providerId, siteId: r.siteId })));
    const st = group(trainings.map((r) => ({ key: r.scribeId, siteId: r.siteId })));
    const body: CalendarLookups = {
      sites,
      providers: providers.map((p) => ({ ...p, siteIds: ps.get(p.id) ?? [] })),
      scribes: scribes.map((s) => ({ ...s, siteIds: st.get(s.id) ?? [] })),
    };
    return c.json(body);
  })
  /**
   * Shift Warnings (conflicts, Unavailability, overtime) for giving a Shift to a Scribe.
   * Works for a Shift being edited (shiftId) or one not saved yet.
   */
  .get("/warnings", requireAdmin(), async (c) => {
    const q = z
      .object({ scribeId: z.string().min(1), siteId: z.string().min(1), startsAt: z.string().min(1), endsAt: z.string().min(1), shiftId: z.string().optional(), providerId: z.string().optional(), remote: z.enum(["1", "0"]).optional() })
      .parse(c.req.query());
    const orgId = c.var.user.orgId;
    const site = await db(c.env.DB)
      .select({ tz: schema.sites.timezone })
      .from(schema.sites)
      .where(and(eq(schema.sites.id, q.siteId), eq(schema.sites.orgId, orgId)))
      .get();
    if (!site) return c.json({ error: "not_found" }, 404);
    const id = q.shiftId ?? "new";
    // A saved Shift's own language/gender override wins over its Provider's.
    const own = q.shiftId
      ? await db(c.env.DB)
          .select({ language: schema.shifts.language, genderPreference: schema.shifts.genderPreference })
          .from(schema.shifts)
          .where(and(eq(schema.shifts.id, q.shiftId), eq(schema.shifts.orgId, orgId)))
          .get()
      : undefined;
    const needs = await needsOf(db(c.env.DB), orgId, q.providerId, own ?? {});
    const candidate = { id, startsAt: toUtcIso(q.startsAt), endsAt: toUtcIso(q.endsAt), timezone: site.tz || (await zoneOf(c)), siteId: q.siteId, needs, providerId: q.providerId, remote: q.remote === "1" };
    const res = await warningsForCandidates(c.env, orgId, q.scribeId, [candidate]);
    return c.json([...(res.get(id) ?? []), ...(await closureWarnings(db(c.env.DB), orgId, { ...candidate, providerId: q.providerId }))]);
  })
  .get("/:id", requireAdmin(), async (c) => {
    await assertShift(c, c.req.param("id"));
    const row = await getShiftView(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    return row ? c.json(row) : c.json({ error: "not_found" }, 404);
  })
  /** A one-off Shift, not from a Weekly Pattern. */
  .post("/", requireAdmin(), async (c) => {
    const parsed = ShiftInput.parse(await c.req.json());
    const input = { ...parsed, startsAt: toUtcIso(parsed.startsAt), endsAt: toUtcIso(parsed.endsAt) };
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    await assertRefs(d, orgId, input);
    await assertProvider(c, input.providerId);
    if (input.endsAt <= input.startsAt) badRequest("A shift must end after it starts.");
    await assertNoHardBlock(d, orgId, input.scribeId, { id: "new", ...input });
    const now = nowIso();
    const [through, site] = await Promise.all([
      publishedThroughOf(d, orgId),
      d.select({ tz: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.id, input.siteId)).get(),
    ]);
    const row = {
      id: newId("shf"),
      orgId,
      ...input,
      draft: startsAsDraft(localDate(input.startsAt, site?.tz || (await zoneOf(c))), through),
      notes: input.notes ?? null,
      incentiveCents: input.incentiveCents ?? null,
      incentiveNote: input.incentiveNote || null,
      precharted: input.precharted ?? false,
      remote: input.remote ?? false,
      language: input.language || null,
      genderPreference: input.genderPreference ?? null,
      status: (input.scribeId ? "assigned" : "open") as "assigned" | "open",
      openedAt: input.scribeId ? null : now,
      filledAt: input.scribeId ? now : null,
    };
    await d.insert(t).values(row);
    setActivity(c, { entityId: row.id });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: row.id, op: "create" }));
    // Draft Shifts raise no domain events until published (docs/adr/0013).
    for (const e of row.draft ? [] : scribeChangeEvents(row.id, null, row.scribeId).filter((e) => e.type !== "shift.filled")) {
      publish(c.executionCtx, { env: c.env, orgId }, e);
    }
    return c.json(row, 201);
  })
  /** Edit or clear one Shift. Clearing = { scribeId: null } (the Shift opens); cancel = { state: "cancelled" }. */
  .patch("/:id", requireAdmin(), async (c) => {
    const patch = ShiftPatch.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    await assertShift(c, c.req.param("id"));
    if (patch.providerId) await assertProvider(c, patch.providerId);
    const before = patch.state === "cancelled" ? await db(c.env.DB).select({ status: t.status }).from(t).where(and(eq(t.id, c.req.param("id")), eq(t.orgId, orgId))).get() : undefined;
    const res = await updateShift(db(c.env.DB), orgId, c.req.param("id"), patch);
    if (!res) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: res.row.id, op: "update" }));
    // Cancelled with a reason (the Cancel shift step): tell the Scribe who had it, urgently when it's today.
    const r = res.row;
    if (before && before.status !== "cancelled" && patch.cancelReason && r.scribeId && !r.draft && r.startsAt > nowIso()) {
      const site = await db(c.env.DB).select({ tz: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.id, r.siteId)).get();
      const tz = site?.tz || (await zoneOf(c));
      const today = localDate(new Date(), tz) === localDate(r.startsAt, tz);
      const when = dateFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz }).format(new Date(r.startsAt));
      c.executionCtx.waitUntil(
        notify(c.env, {
          orgId,
          to: { scribeIds: [r.scribeId] },
          kind: "shift_cancelled",
          urgent: today,
          title: today ? "Today's shift was cancelled" : "A shift was cancelled",
          body: `${when}: ${patch.cancelReason === "provider_cancelled" ? "the provider cancelled their clinic" : CANCEL_REASON_LABELS[patch.cancelReason].toLowerCase()}.`,
          link: "/",
          dedupeKey: `shift-cancelled:${r.id}:${r.cancelledAt}`,
          exceptUserId: c.var.user.userId,
        }).catch(() => undefined),
      );
    }
    // Who made the change, so overtime approval knows a senior role's own assignment (docs/adr/0019).
    for (const e of res.events) publish(c.executionCtx, { env: c.env, orgId }, e.type === "shift.scribe_changed" ? { ...e, actorUserId: c.var.user.userId } : e);
    return c.json(res.row);
  })
  /**
   * Deletes a one-off Shift. A generated Shift is cancelled instead, so the
   * generator does not bring it back.
   */
  .delete("/:id", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const id = c.req.param("id");
    await assertShift(c, id);
    const row = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    setActivity(c, { subject: await shiftLabel(d, orgId, id) });
    if (row.patternId) {
      await updateShift(d, orgId, id, { state: "cancelled" });
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id, op: "update" }));
    } else {
      // Kept for Restore deleted records (ADM9, workstream 8).
      await rememberDeleted(c, "shift", id, (await shiftLabel(d, orgId, id)) ?? "A shift", { row });
      await d.delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId)));
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id, op: "delete" }));
    }
    return c.body(null, 204);
  });
