/** Owned by workstream: Shift calendar and weekly patterns. Weekly Pattern CRUD and Shift generation. */
import { Hono } from "hono";
import { and, asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { WeeklyPatternInput, type WeeklyPatternView } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { assertProvider, providerFilter } from "../auth/scope";
import type { SQL } from "drizzle-orm";
import { db, newId, schema, type DB } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";
import { assertRefs, badRequest } from "../shifts/service";
import { generateAll, removePattern, syncPattern, type SyncOutcome } from "../shifts/generate";
import { previewPattern, type PatternRow } from "../shifts/pattern-preview";
import type { Context } from "hono";

const t = schema.weeklyPatterns;

const REPEAT_DEFAULTS = { repeat: "weekly", everyWeeks: 1, monthWeeks: [] as number[] } as const;

function validate(p: {
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string | null;
  repeat: "weekly" | "monthly";
  monthWeeks: readonly number[];
}) {
  if (p.startTime === p.endTime) badRequest("Start and end time can't be the same.");
  if (p.repeat === "monthly" && !p.monthWeeks.length) badRequest("Pick which weeks of the month (1st, 2nd, last...).");
  if (p.validUntil && p.validUntil < p.validFrom) badRequest("“Until” must be on or after “From”.");
}

/** Live events + domain events for a generator run. */
function announce(c: Context<AppEnv>, orgId: string, r: SyncOutcome) {
  if (r.touchedIds.length) {
    // One live event is enough: clients invalidate every "shift" query on any shift event.
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: r.touchedIds[0]!, op: "update" }));
  }
  for (const e of r.events) publish(c.executionCtx, { env: c.env, orgId }, e);
}

const summary = (r: SyncOutcome) => ({ created: r.created, updated: r.updated, removed: r.removed });

async function listViews(d: DB, orgId: string, scope?: SQL): Promise<WeeklyPatternView[]> {
  const scribe = alias(schema.scribes, "scribe");
  const rows = await d
    .select({
      id: t.id,
      providerId: t.providerId,
      providerName: schema.providers.name,
      siteId: t.siteId,
      siteName: schema.sites.name,
      scribeId: t.scribeId,
      scribeName: scribe.name,
      weekdays: t.weekdays,
      repeat: t.repeat,
      everyWeeks: t.everyWeeks,
      monthWeeks: t.monthWeeks,
      startTime: t.startTime,
      endTime: t.endTime,
      validFrom: t.validFrom,
      validUntil: t.validUntil,
      remote: t.remote,
    })
    .from(t)
    .innerJoin(schema.providers, eq(schema.providers.id, t.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
    .leftJoin(scribe, eq(scribe.id, t.scribeId))
    .where(and(eq(t.orgId, orgId), scope))
    .orderBy(asc(schema.sites.name), asc(schema.providers.name), asc(t.startTime));
  return rows;
}

export const patternRoutes = new Hono<AppEnv>()
  .get("/", requireAdmin(), async (c) => c.json(await listViews(db(c.env.DB), c.var.user.orgId, await providerFilter(c, t.providerId))))
  .post("/", requireAdmin(), async (c) => {
    const input = { ...REPEAT_DEFAULTS, ...WeeklyPatternInput.parse(await c.req.json()) };
    validate(input);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    await assertRefs(d, orgId, input);
    await assertProvider(c, input.providerId);
    const [row] = await d.insert(t).values({ id: newId("pat"), orgId, ...input }).returning();
    const r = await syncPattern(d, row!);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "weekly_pattern", id: row!.id, op: "create" }));
    announce(c, orgId, r);
    return c.json({ pattern: row, generated: summary(r) }, 201);
  })
  .patch("/:id", requireAdmin(), async (c) => {
    const input = WeeklyPatternInput.partial().parse(await c.req.json());
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const id = c.req.param("id");
    const before = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!before) return c.json({ error: "not_found" }, 404);
    await assertProvider(c, before.providerId);
    if (input.providerId) await assertProvider(c, input.providerId);
    validate({ ...before, ...input });
    await assertRefs(d, orgId, input);
    const [row] = await d.update(t).set(input).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
    const r = await syncPattern(d, row!, { previous: before });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "weekly_pattern", id, op: "update" }));
    announce(c, orgId, r);
    return c.json({ pattern: row, generated: summary(r) });
  })
  .delete("/:id", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const id = c.req.param("id");
    const row = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    await assertProvider(c, row.providerId);
    const gone = await removePattern(d, row);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "weekly_pattern", id, op: "delete" }));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: gone[0] ?? id, op: "delete" }));
    return c.body(null, 204);
  })
  /**
   * Pattern change preview (SCH11): the future Shifts a new or edited regular schedule would
   * add, move, reassign or remove, without saving anything. Body: the pattern fields, plus id when editing.
   */
  .post("/preview", requireAdmin(), async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id : null;
    const input = WeeklyPatternInput.partial().parse(body);
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const before = id ? await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get() : undefined;
    if (id && !before) return c.json({ error: "not_found" }, 404);
    if (before) await assertProvider(c, before.providerId);
    const full = before
      ? { ...before, ...input }
      : { ...REPEAT_DEFAULTS, ...WeeklyPatternInput.parse(body), id: "preview", orgId, createdAt: "" };
    if (full.providerId) await assertProvider(c, full.providerId);
    validate(full);
    await assertRefs(d, orgId, full);
    return c.json(await previewPattern(d, orgId, full as PatternRow, before));
  })
  /** Runs the generator for the whole org now (it also runs daily on the cron). Safe for any manager: it only fills in what patterns already say. */
  .post("/generate", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    const r = await generateAll(db(c.env.DB), orgId);
    announce(c, orgId, r);
    return c.json(summary(r));
  });
