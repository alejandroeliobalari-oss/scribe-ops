/** Owned by workstream: AI assistant: LDA, inbox and Review Queue. Tasks CRUD. */
import { Hono } from "hono";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ChangeRequestInput, TaskInput, TaskUpdate, type TaskView } from "@scribe-ops/shared";
import type { Context } from "hono";
import { requireAdmin } from "../auth/session";
import { assertShift, siteScope } from "../auth/scope";
import { db, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv, Bindings } from "../env";
import { createTask } from "../assistant/apply";
import { SENIOR_MANAGERS, notify } from "../notifications/notify";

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

type TaskRow = typeof t.$inferSelect;

/**
 * Which Tasks a manager sees (docs/adr/0011). Senior roles see all. A Chief Scribe sees the
 * Tasks they created, and Tasks linked to a Shift at one of their Sites or (with no Shift)
 * to a Provider who works at one of their Sites.
 */
async function visibleTo(c: Context<AppEnv>, rows: TaskRow[]): Promise<TaskRow[]> {
  const scope = await siteScope(c);
  if (scope === "all") return rows;
  const sites = new Set(scope);
  const d = db(c.env.DB);
  const shiftIds = [...new Set(rows.flatMap((r) => (r.shiftId ? [r.shiftId] : [])))];
  const providerIds = [...new Set(rows.flatMap((r) => (!r.shiftId && r.providerId ? [r.providerId] : [])))];
  const shiftSite = new Map(
    (shiftIds.length ? await d.select({ id: schema.shifts.id, siteId: schema.shifts.siteId }).from(schema.shifts).where(inArray(schema.shifts.id, shiftIds)) : []).map(
      (r) => [r.id, r.siteId],
    ),
  );
  const providersHere = new Set(
    providerIds.length && scope.length
      ? (
          await d
            .select({ id: schema.providerSites.providerId })
            .from(schema.providerSites)
            .where(and(inArray(schema.providerSites.providerId, providerIds), inArray(schema.providerSites.siteId, scope)))
        ).map((r) => r.id)
      : [],
  );
  const me = c.var.user.userId;
  return rows.filter((r) => {
    if (r.createdBy === me) return true;
    if (r.shiftId) return sites.has(shiftSite.get(r.shiftId) ?? "");
    if (r.providerId) return providersHere.has(r.providerId);
    return false;
  });
}

/** The Task if this manager may change it: visible to them, and a Change Request only by a senior role or its author. */
async function editable(c: Context<AppEnv>, id: string): Promise<TaskRow | null> {
  const row = await db(c.env.DB).select().from(t).where(and(eq(t.id, id), eq(t.orgId, c.var.user.orgId))).get();
  if (!row) return null;
  const [seen] = await visibleTo(c, [row]);
  if (!seen) return null;
  if (row.source === "change_request" && c.var.user.divisionIds !== null && row.createdBy !== c.var.user.userId) return null;
  return row;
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
      .limit(500)
      .then((all) => visibleTo(c, all));
    const scribeIds = [...new Set(rows.flatMap((r) => (r.scribeId ? [r.scribeId] : [])))];
    const providerIds = [...new Set(rows.flatMap((r) => (r.providerId ? [r.providerId] : [])))];
    const scribes = scribeIds.length
      ? await d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(inArray(schema.scribes.id, scribeIds))
      : [];
    const providers = providerIds.length
      ? await d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(inArray(schema.providers.id, providerIds))
      : [];
    const authorIds = [...new Set(rows.flatMap((r) => (r.createdBy ? [r.createdBy] : [])))];
    const authors = authorIds.length
      ? await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, authorIds))
      : [];
    const sn = new Map(scribes.map((s) => [s.id, s.name]));
    const pn = new Map(providers.map((p) => [p.id, p.name]));
    const un = new Map(authors.map((u) => [u.id, u.name]));
    // Open tasks: dated ones first (soonest first), undated after.
    const sorted = status === "open" ? [...rows.filter((r) => r.dueDate), ...rows.filter((r) => !r.dueDate)] : rows;
    const body: TaskView[] = sorted.map((r) => ({
      ...r,
      details: r.details ?? undefined,
      scribeName: r.scribeId ? sn.get(r.scribeId) ?? null : null,
      providerName: r.providerId ? pn.get(r.providerId) ?? null : null,
      createdByName: r.createdBy ? un.get(r.createdBy) ?? null : null,
    }));
    return c.json(body);
  })
  .post("/", requireAdmin(), async (c) => {
    const input = TaskInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    if (input.shiftId) await assertShift(c, input.shiftId);
    const row = await createTask(c.env, orgId, input, "manual", null, c.var.user.userId);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  /**
   * Change Request: a manager without edit_directory (a Chief Scribe) asks for a change to
   * a Site, Provider or Scribe. Becomes an open Task for the senior roles.
   */
  .post("/change-requests", requireAdmin(), async (c) => {
    const input = ChangeRequestInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    const name = async (table: typeof schema.providers | typeof schema.scribes | typeof schema.sites, id?: string | null) =>
      id ? (await d.select({ name: table.name }).from(table).where(and(eq(table.id, id), eq(table.orgId, orgId))).get())?.name : undefined;
    const site = input.siteId ? await name(schema.sites, input.siteId) : undefined;
    if (input.siteId && !site) return c.json({ error: "invalid_link" }, 400);
    const subject =
      input.about === "provider" ? await name(schema.providers, input.providerId)
      : input.about === "scribe" ? await name(schema.scribes, input.scribeId)
      : input.about === "site" ? site
      : undefined;
    const firstLine = input.details.split("\n")[0]!.slice(0, 80);
    const row = await createTask(
      c.env,
      orgId,
      {
        title: (subject ? `Update ${subject}: ${firstLine}` : `Change request: ${firstLine}`).slice(0, 140),
        details: [site && input.about !== "site" ? `Site: ${site}` : null, input.details].filter(Boolean).join("\n"),
        providerId: input.about === "provider" ? input.providerId ?? null : null,
        scribeId: input.about === "scribe" ? input.scribeId ?? null : null,
      },
      "change_request",
      null,
      c.var.user.userId,
    );
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id: row.id, op: "create" }));
    c.executionCtx.waitUntil(
      notify(c.env, {
        orgId,
        to: SENIOR_MANAGERS,
        kind: "change_requested",
        title: `${c.var.user.name} suggested a change`,
        body: row.title,
        link: "/tasks",
        dedupeKey: `change_requested:${row.id}`,
        exceptUserId: c.var.user.userId,
      }),
    );
    return c.json(row, 201);
  })
  .patch("/:id", requireAdmin(), async (c) => {
    const input = TaskUpdate.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    if (!(await editable(c, id))) return c.json({ error: "not_found" }, 404);
    if (!(await checkLinks(c.env, orgId, input))) return c.json({ error: "invalid_link" }, 400);
    if (input.shiftId) await assertShift(c, input.shiftId);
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
    if (!(await editable(c, id))) return c.json({ error: "not_found" }, 404);
    const res = await db(c.env.DB).delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning({ id: t.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task", id, op: "delete" }));
    return c.body(null, 204);
  });
