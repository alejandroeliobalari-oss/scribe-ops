/**
 * Unavailability (days a Scribe can't work) and Settings > Schedule (overtime limits).
 * Scribes manage their own Unavailability in the portal (routes/portal.ts).
 *
 * Mounted at /api/unavailability and /api/schedule:
 *   GET    /unavailability           upcoming (or ?from=&to=), all Scribes or ?scribeId=
 *   POST   /unavailability           { scribeId, startDate, endDate, note? }
 *   DELETE /unavailability/:id
 *   GET    /schedule/settings
 *   PUT    /schedule/settings        { weeklyHoursLimit, dailyHoursLimit }
 */
import { Hono } from "hono";
import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { ScheduleSettings, UnavailabilityInput, type UnavailabilityView } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { db, newId, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { dateIn } from "../assistant/util";
import { setActivity } from "../activity/middleware";
import { getScheduleSettings } from "../shifts/warnings";
import type { AppEnv } from "../env";

const u = schema.unavailability;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Unavailability rows with Scribe names, ending on or after `from`. */
export async function listUnavailability(d: DB, orgId: string, opts: { scribeId?: string; from: string; to?: string }): Promise<UnavailabilityView[]> {
  const where: (SQL | undefined)[] = [eq(u.orgId, orgId), gte(u.endDate, opts.from)];
  if (opts.to) where.push(lte(u.startDate, opts.to));
  if (opts.scribeId) where.push(eq(u.scribeId, opts.scribeId));
  return d
    .select({
      id: u.id,
      scribeId: u.scribeId,
      scribeName: schema.scribes.name,
      startDate: u.startDate,
      endDate: u.endDate,
      note: u.note,
      createdAt: u.createdAt,
    })
    .from(u)
    .innerJoin(schema.scribes, eq(schema.scribes.id, u.scribeId))
    .where(and(...where))
    .orderBy(asc(u.startDate), asc(schema.scribes.name))
    .limit(500);
}

export async function addUnavailability(d: DB, orgId: string, scribeId: string, input: UnavailabilityInput): Promise<string> {
  const id = newId("una");
  await d.insert(u).values({ id, orgId, scribeId, startDate: input.startDate, endDate: input.endDate, note: input.note || null });
  return id;
}

export const unavailabilityRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/", async (c) => {
    const q = z.object({ scribeId: z.string().optional(), from: isoDate.optional(), to: isoDate.optional() }).parse(c.req.query());
    return c.json(await listUnavailability(db(c.env.DB), c.var.user.orgId, { ...q, from: q.from ?? dateIn(new Date()) }));
  })
  .post("/", async (c) => {
    const body = await c.req.json();
    const { scribeId } = z.object({ scribeId: z.string().min(1) }).parse(body);
    const input = UnavailabilityInput.parse(body);
    const d = db(c.env.DB);
    const { orgId } = c.var.user;
    const s = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, orgId))).get();
    if (!s) return c.json({ error: "not_found" }, 404);
    const id = await addUnavailability(d, orgId, scribeId, input);
    setActivity(c, { entityId: id });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "unavailability", id, op: "create" }));
    return c.json({ id }, 201);
  })
  .delete("/:id", async (c) => {
    const { orgId } = c.var.user;
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const [row] = await listUnavailability(d, orgId, { from: "0000-01-01" }).then((rows) => rows.filter((r) => r.id === id));
    const res = await d.delete(u).where(and(eq(u.id, id), eq(u.orgId, orgId))).returning({ id: u.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    if (row) setActivity(c, { subject: `${row.scribeName}: ${row.startDate === row.endDate ? row.startDate : `${row.startDate} to ${row.endDate}`}` });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "unavailability", id, op: "delete" }));
    return c.body(null, 204);
  });

export const scheduleRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/settings", async (c) => c.json(await getScheduleSettings(db(c.env.DB), c.var.user.orgId)))
  // Overtime limits are org-wide: senior roles only (docs/adr/0011).
  .put("/settings", requireManager("settings"), async (c) => {
    const input = ScheduleSettings.parse(await c.req.json());
    const { orgId } = c.var.user;
    const values = { weeklyHoursLimit: Math.round(input.weeklyHoursLimit), dailyHoursLimit: input.dailyHoursLimit == null ? null : Math.round(input.dailyHoursLimit) };
    await db(c.env.DB)
      .insert(schema.scheduleSettings)
      .values({ orgId, ...values })
      .onConflictDoUpdate({ target: schema.scheduleSettings.orgId, set: values });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "schedule_settings", id: orgId, op: "update" }));
    return c.json(values);
  });
