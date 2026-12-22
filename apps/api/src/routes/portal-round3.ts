/**
 * Scribe portal, ideas round three (workstream 8, docs/adr/0049). On for everyone (no feature flags).
 *
 * Mounted at /api/portal/extra (the signed-in Scribe):
 *   GET    /more-hours                     SCR2 my "I want more hours" wish, or null
 *   PUT    /more-hours { on, from?, until?, maxExtraHours? }
 *   GET    /check-outs/pending             SCR3 my Shifts that just ended without a check-out
 *   POST   /check-outs/:shiftId { issues, note? }   empty issues = all good; issues tell the Shift's managers
 *   GET    /shout-outs/covered?scribeId=   SCR5 Shifts this colleague covered for me (last 60 days)
 *   POST   /shout-outs { scribeId, shiftId?, message }   thank a colleague I can see
 *
 * Mounted at /api/scribe-insights (managers; Chief Scribes see only their Divisions' Scribes and Shifts):
 *   GET    /more-hours                     Scribes who want more hours now, with this week's hours
 *   GET    /check-outs?from&to             SCR3 report: counts by issue and every check-out with an issue
 *   GET    /shout-outs?scribeId=           thank-yous on a Scribe's profile (kudos and shout-outs), hidden too
 *   POST   /shout-outs/:id/hide  POST /shout-outs/:id/show
 */
import { Hono, type Context } from "hono";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  CHECK_OUT_ISSUE_LABEL,
  CheckOutInput,
  MoreHoursInput,
  ShoutOutInput,
  countIssues,
  orgToday,
  sundayOf,
  addDays,
  wantsMoreHoursOn,
  type CheckOutIssue,
  type CheckOutReport,
  type CoveredShift,
  type MoreHours,
  type MoreHoursScribe,
  type PendingCheckOut,
  type ShoutOutView,
} from "@scribe-ops/shared";
import { z } from "zod";
import { requireAdmin, requireUser } from "../auth/session";
import { providerFilter } from "../auth/scope";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { notify } from "../notifications/notify";
import { setActivity } from "../activity/middleware";
import { shiftLabel } from "../activity/record";
import { visibleScribeIds } from "../clients/wall";
import { published } from "../shifts/published";
import type { AppEnv } from "../env";
import { getTunables } from "../tunables/service";
import { todayOf } from "../org-zone";

const { shifts, providers, sites, scribes, shiftCheckOuts: co, kudos, attendanceRecords: att, timeOffRequests: tor } = schema;
type C = Context<AppEnv>;
const HOUR = 3_600_000;
const Range = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

const scribeOf = (c: C) => c.var.user.scribeId;
const label = async (d: DB, orgId: string, shiftId: string | null) =>
  shiftId ? ((await shiftLabel(d, orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "") || null : null;

/** May the signed-in user see this Scribe (the client wall, docs/adr/0035)? */
async function canSee(d: DB, c: C, scribeId: string): Promise<boolean> {
  const seen = await visibleScribeIds(d, c.var.user);
  return seen === "all" || seen.has(scribeId);
}

// ---------------------------------------------------------------------------
// The Scribe's side.

export const portalRound3Routes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))

  // ---- SCR2 I want more hours ----------------------------------------------
  .get("/more-hours", async (c) => {
    const scribeId = scribeOf(c);
    if (!scribeId) return c.json(null);
    const row = await db(c.env.DB).select({ m: scribes.moreHours }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId))).get();
    return c.json((row?.m ?? null) as MoreHours | null);
  })
  .put("/more-hours", async (c) => {
    const scribeId = scribeOf(c);
    if (!scribeId) return c.json({ error: "not_a_scribe" }, 403);
    const input = MoreHoursInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const before = await d.select({ m: scribes.moreHours }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId))).get();
    const value: MoreHours | null = input.on
      ? { from: input.from, until: input.until, maxExtraHours: input.maxExtraHours, since: before?.m?.since ?? nowIso() }
      : null;
    await d.update(scribes).set({ moreHours: value }).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, c.var.user.orgId)));
    setActivity(c, { entityId: scribeId });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id: scribeId, op: "update" }));
    return c.json(value);
  })

  // ---- SCR3 End-of-shift check-out -----------------------------------------
  .get("/check-outs/pending", async (c) => {
    const scribeId = scribeOf(c);
    if (!scribeId) return c.json([] satisfies PendingCheckOut[]);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const since = new Date(Date.now() - (await getTunables(d, orgId))["portal.checkOutHours"] * HOUR).toISOString();
    // Ended in the window, or I clocked out of it in the window (left before the end).
    const clockedOut = d
      .select({ id: att.shiftId })
      .from(att)
      .where(and(eq(att.orgId, orgId), eq(att.scribeId, scribeId), isNotNull(att.shiftId), isNotNull(att.clockOutAt), gte(att.clockOutAt, since)));
    const rows = await d
      .select({
        shiftId: shifts.id,
        providerName: providers.name,
        siteName: sites.name,
        siteTimezone: sites.timezone,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
      })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .leftJoin(co, and(eq(co.shiftId, shifts.id), eq(co.scribeId, scribeId)))
      .where(
        and(
          eq(shifts.orgId, orgId),
          eq(shifts.scribeId, scribeId),
          eq(shifts.status, "assigned"),
          published(),
          isNull(co.id),
          or(
            and(sql`julianday(${shifts.endsAt}) <= julianday('now')`, sql`julianday(${shifts.endsAt}) > julianday(${since})`),
            inArray(shifts.id, clockedOut),
          ),
        ),
      )
      .orderBy(desc(shifts.endsAt))
      .limit(3);
    return c.json(rows satisfies PendingCheckOut[]);
  })
  .post("/check-outs/:shiftId", async (c) => {
    const scribeId = scribeOf(c);
    if (!scribeId) return c.json({ error: "not_a_scribe" }, 403);
    const input = CheckOutInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const { orgId, name } = c.var.user;
    const shiftId = c.req.param("shiftId");
    const shift = await d
      .select({ id: shifts.id, startsAt: shifts.startsAt, providerName: providers.name })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), ne(shifts.status, "cancelled")))
      .get();
    if (!shift) return c.json({ error: "not_found" }, 404);
    // Not before the Shift starts: there's nothing to check out of yet.
    if (Date.parse(shift.startsAt) > Date.now()) return c.json({ error: "not_started", message: "You can check out once the shift has started." }, 409);
    const row = { id: newId("cko"), orgId, shiftId, scribeId, issues: [...new Set(input.issues)], note: input.note };
    const done = await d.insert(co).values(row).onConflictDoNothing().returning({ id: co.id });
    if (!done.length) return c.json({ error: "already_checked_out", message: "You already checked out of this shift." }, 409);
    setActivity(c, { entityId: shiftId });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: shiftId, op: "update" }));
    if (row.issues.length) {
      const what = row.issues.map((i) => CHECK_OUT_ISSUE_LABEL[i as CheckOutIssue]).join(", ");
      c.executionCtx.waitUntil(
        notify(c.env, {
          orgId,
          to: { managersOfShift: shiftId },
          kind: "check_out_issue",
          title: `${name}: ${what}`,
          body: [`${shift.providerName}`, row.note].filter(Boolean).join(" · "),
          link: "/reports?tab=check-outs",
          dedupeKey: `check_out:${row.id}`,
          exceptUserId: c.var.user.userId,
        }),
      );
    }
    return c.json({ id: row.id }, 201);
  })

  // ---- SCR5 Peer shout-outs --------------------------------------------------
  .get("/shout-outs/covered", async (c) => {
    const me = scribeOf(c);
    const other = c.req.query("scribeId") ?? "";
    if (!me || !other) return c.json([] satisfies CoveredShift[]);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    if (!(await canSee(d, c, other))) return c.json({ error: "not_found" }, 404);
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
    // A Shift they hold now that came from my time off (my post for pickup leaves no trace once taken).
    const rows = await d
      .select({ id: shifts.id })
      .from(shifts)
      .innerJoin(tor, eq(tor.id, shifts.timeOffRequestId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, other), eq(tor.scribeId, me), gte(shifts.startsAt, since)))
      .orderBy(desc(shifts.startsAt))
      .limit(10);
    const out: CoveredShift[] = [];
    for (const r of rows) out.push({ shiftId: r.id, label: (await label(d, orgId, r.id)) ?? "A shift" });
    return c.json(out);
  })
  .post("/shout-outs", async (c) => {
    const me = scribeOf(c);
    if (!me) return c.json({ error: "not_a_scribe" }, 403);
    const input = ShoutOutInput.parse(await c.req.json());
    if (input.scribeId === me) return c.json({ error: "invalid_input", message: "Thank a colleague, not yourself." }, 400);
    const d = db(c.env.DB);
    const { orgId, userId, name } = c.var.user;
    const to = await d.select({ id: scribes.id, active: scribes.active }).from(scribes).where(and(eq(scribes.id, input.scribeId), eq(scribes.orgId, orgId))).get();
    if (!to || !to.active || !(await canSee(d, c, input.scribeId))) return c.json({ error: "not_found" }, 404);
    if (input.shiftId) {
      const s = await d.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.id, input.shiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, input.scribeId))).get();
      if (!s) return c.json({ error: "not_found" }, 404);
    }
    // Light limit: shout-outs a day from one Scribe (Settings > Scribe portal, default five).
    const perDay = (await getTunables(d, orgId))["portal.shoutOutsPerDay"];
    const today = new Date(Date.now() - 86_400_000).toISOString();
    const recent = await d.select({ n: sql<number>`count(*)` }).from(kudos).where(and(eq(kudos.orgId, orgId), eq(kudos.fromScribeId, me), gte(kudos.createdAt, today))).get();
    if (Number(recent?.n ?? 0) >= perDay) return c.json({ error: "too_many", message: `That's ${perDay} thank-you${perDay === 1 ? "" : "s"} today. Try again tomorrow.` }, 429);
    const row = { id: newId("kud"), orgId, scribeId: input.scribeId, shiftId: input.shiftId ?? null, fromUserId: userId, fromScribeId: me, fromName: name, message: input.message };
    await d.insert(kudos).values(row);
    setActivity(c, { entityId: input.scribeId });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id: input.scribeId, op: "update" }));
    c.executionCtx.waitUntil(
      notify(c.env, { orgId, to: { scribeIds: [input.scribeId] }, kind: "shout_out", title: `${name} gave you a shout-out`, body: input.message, link: "/me", dedupeKey: `shout_out:${row.id}` }),
    );
    return c.json({ id: row.id }, 201);
  });

// ---------------------------------------------------------------------------
// The managers' side.

export const scribeInsightRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())

  .get("/more-hours", async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const today = (await todayOf(c));
    const [rows, seen] = await Promise.all([
      d.select({ id: scribes.id, name: scribes.name, m: scribes.moreHours }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true), isNotNull(scribes.moreHours))),
      visibleScribeIds(d, c.var.user),
    ]);
    const wanting = rows.filter((r) => (seen === "all" || seen.has(r.id)) && (wantsMoreHoursOn(r.m, today) || (!!r.m?.from && r.m.from > today)));
    const week = sundayOf(today);
    const hours = wanting.length
      ? await d
          .select({ scribeId: shifts.scribeId, h: sql<number>`sum((julianday(${shifts.endsAt}) - julianday(${shifts.startsAt})) * 24)` })
          .from(shifts)
          .where(
            and(
              eq(shifts.orgId, orgId),
              inArray(shifts.scribeId, wanting.map((r) => r.id).slice(0, 90)),
              eq(shifts.status, "assigned"),
              gte(shifts.startsAt, `${week}T00:00:00Z`),
              lte(shifts.startsAt, `${addDays(week, 7)}T06:00:00Z`),
            ),
          )
          .groupBy(shifts.scribeId)
      : [];
    const byScribe = new Map(hours.map((h) => [h.scribeId, Math.round(Number(h.h) * 10) / 10]));
    const out: MoreHoursScribe[] = wanting
      .map((r) => ({ scribeId: r.id, name: r.name, moreHours: r.m!, weekHours: byScribe.get(r.id) ?? 0 }))
      .sort((a, b) => a.weekHours - b.weekHours || a.name.localeCompare(b.name));
    return c.json(out);
  })

  .get("/check-outs", async (c) => {
    const range = Range.parse({ from: c.req.query("from"), to: c.req.query("to") });
    if (range.from > range.to) return c.json({ error: "invalid_input", message: "From is after To" }, 400);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const scope = await providerFilter(c, shifts.providerId);
    const rows = await d
      .select({
        id: co.id,
        shiftId: co.shiftId,
        scribeId: co.scribeId,
        scribeName: scribes.name,
        providerName: providers.name,
        siteName: sites.name,
        startsAt: shifts.startsAt,
        siteTimezone: sites.timezone,
        issues: co.issues,
        note: co.note,
        createdAt: co.createdAt,
      })
      .from(co)
      .innerJoin(shifts, eq(shifts.id, co.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(scribes, eq(scribes.id, co.scribeId))
      .where(and(eq(co.orgId, orgId), gte(shifts.startsAt, `${range.from}T00:00:00Z`), lte(shifts.startsAt, `${addDays(range.to, 1)}T06:00:00Z`), scope))
      .orderBy(desc(shifts.startsAt))
      .limit(2000);
    const withIssues = rows.filter((r) => r.issues.length);
    const out: CheckOutReport = {
      ...range,
      total: rows.length,
      withIssues: withIssues.length,
      counts: countIssues(rows),
      rows: withIssues.slice(0, 300).map((r) => ({ ...r, issues: r.issues as CheckOutIssue[] })),
    };
    return c.json(out);
  })

  .get("/shout-outs", async (c) => {
    const scribeId = c.req.query("scribeId") ?? "";
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    if (!scribeId || !(await canSee(d, c, scribeId))) return c.json({ error: "not_found" }, 404);
    const rows = await d
      .select({ id: kudos.id, fromName: kudos.fromName, fromScribeId: kudos.fromScribeId, message: kudos.message, shiftId: kudos.shiftId, createdAt: kudos.createdAt, hiddenAt: kudos.hiddenAt })
      .from(kudos)
      .where(and(eq(kudos.orgId, orgId), eq(kudos.scribeId, scribeId)))
      .orderBy(desc(kudos.createdAt))
      .limit(50);
    const out: ShoutOutView[] = [];
    for (const r of rows) {
      out.push({ id: r.id, fromName: r.fromName, peer: !!r.fromScribeId, message: r.message, shiftLabel: await label(d, orgId, r.shiftId), createdAt: r.createdAt, hidden: !!r.hiddenAt });
    }
    return c.json(out);
  })
  .post("/shout-outs/:id/:act{hide|show}", async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const row = await d.select({ id: kudos.id, scribeId: kudos.scribeId }).from(kudos).where(and(eq(kudos.id, c.req.param("id")), eq(kudos.orgId, orgId))).get();
    if (!row || !(await canSee(d, c, row.scribeId))) return c.json({ error: "not_found" }, 404);
    const hide = c.req.param("act") === "hide";
    await d.update(kudos).set(hide ? { hiddenAt: nowIso(), hiddenBy: c.var.user.userId } : { hiddenAt: null, hiddenBy: null }).where(eq(kudos.id, row.id));
    setActivity(c, { entityId: row.scribeId });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "scribe", id: row.scribeId, op: "update" }));
    return c.json({ ok: true });
  });
