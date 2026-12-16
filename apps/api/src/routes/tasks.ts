/** Owned by workstream: AI assistant: LDA, inbox and Review Queue. Tasks CRUD. */
import { Hono } from "hono";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { TaskInput, TaskUpdate, type TaskView } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv, Bindings } from "../env";
import { createTask } from "../assistant/apply";

const t = schema.tasks;

/** Ensures linked scribe/provider/shift ids belong to this org. */
async function checkLinks(env: Bindings, orgId: string, input: { scribeId?: string | null; providerId?: string | null; shiftId?: string | null }) {
  const d = db(env.DB);
  const checks: [string | null | undefined, typeof schema.scribes | typeof schema.providers | typeof schema.shifts][] = [
    [input.scribeId, schema.scribes],
    [input.providerId, schema.providers],
    [input.shiftId, schema.shifts],
  ];
  for (const [id, table] of checks) {
    if (!id) continue;
    const row = await d.select({ id: table.id }).from(table).where(and(eq(table.id, id), eq(table.orgId, orgId))).get();
    if (!row) return false;
  }
  return true;
}

export const taskRoutes = new Hono<AppEnv>()
  .get("/", requireAdmin(), async (c) => {
    const status = z.enum(["open", "done", "dismissed"]).default("open").parse(c.req.query("status") ?? undefined);
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const rows = await d
      .select()
      .from(t)
      .where(and(eq(t.orgId, orgId), eq(t.status, status)))
      .orderBy(status === "open" ? asc(t.dueDate) : desc(t.completedAt), desc(t.createdAt))
      .limit(500);
    const scribeIds = [...new Set(rows.flatMap((r) => (r.scribeId ? [r.scribeId] : [])))];
    const providerIds = [...new Set(rows.flatMap((r) => (r.providerId ? [r.providerId] : [])))];
    const scribes = scribeIds.length
      ? await d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(inArray(schema.scribes.id, scribeIds))
      : [];
    const providers = providerIds.length
      ? await d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(inArray(schema.providers.id, providerIds))
      : [];
    const sn = new Map(scribes.map((s) => [s.id, s.name]));
    const pn = new Map(providers.map((p) => [p.id, p.name]));
    // Open tasks: dated ones first (soonest first), undated after.
    const sorted = status === "open" ? [...rows.filter((r) => r.dueDate), ...rows.filter((r) => !r.dueDate)] : rows;
    const body: TaskView[] = sorted.map((r) => ({
      ...r,
      details: r.details ?? undefined,
      scribeName: r.scribeId ? sn.get(r.scribeId) ?? null : null,
      providerName: r.providerId ? pn.get(r.providerId) ?? null : null,
    }));
    return c.json(body);
  })
  .post("/", requireAdmin(), async (c) => {
    const input = TaskInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    const row = await createTask(c.env, orgId, input, "manual");
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .patch("/:id", requireAdmin(), async (c) => {
    const input = TaskUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    const set: Partial<typeof t.$inferInsert> = { ...input };
    if (input.status) set.completedAt = input.status === "open" ? null : nowIso();
    const res = await db(c.env.DB).update(t).set(set).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id, op: "update" }));
    return c.json(res[0]);
  })
  .delete("/:id", requireAdmin(), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const res = await db(c.env.DB).delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning({ id: t.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id, op: "delete" }));
    return c.body(null, 204);
  });
