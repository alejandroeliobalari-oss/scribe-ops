/**
 * Sites: the reference implementation of a module. Copy this shape:
 * validate with a shared Zod schema, scope every query by org_id,
 * check roles server-side, and emitLive after every write.
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, eq } from "drizzle-orm";
import { SiteInput } from "@scribe-ops/shared";
import type { Context } from "hono";
import { requireAdmin, requireManager } from "../auth/session";
import { siteFilter } from "../auth/scope";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";

const t = schema.sites;

/** A Site's Division must belong to the same org. */
async function checkDivision(c: Context<AppEnv>, divisionId: string | null | undefined) {
  if (!divisionId) return;
  const row = await db(c.env.DB)
    .select({ id: schema.divisions.id })
    .from(schema.divisions)
    .where(and(eq(schema.divisions.id, divisionId), eq(schema.divisions.orgId, c.var.user.orgId)))
    .get();
  if (!row) throw new HTTPException(400, { res: Response.json({ error: "invalid_input", message: "Unknown division" }, { status: 400 }) });
}

export const siteRoutes = new Hono<AppEnv>()
  /** Sites in the user's Divisions (every Site for senior roles). */
  .get("/", requireAdmin(), async (c) => {
    const rows = await db(c.env.DB).select().from(t).where(and(eq(t.orgId, c.var.user.orgId), await siteFilter(c, t.id))).orderBy(asc(t.name));
    return c.json(rows);
  })
  .post("/", requireManager("edit_directory"), async (c) => {
    const input = SiteInput.parse(await c.req.json());
    await checkDivision(c, input.divisionId);
    const row = { id: newId("site"), orgId: c.var.user.orgId, ...input };
    await db(c.env.DB).insert(t).values(row);
    c.executionCtx.waitUntil(emitLive(c.env, row.orgId, { entity: "site", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .patch("/:id", requireManager("edit_directory"), async (c) => {
    const input = SiteInput.partial().parse(await c.req.json());
    await checkDivision(c, input.divisionId);
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const res = await db(c.env.DB).update(t).set(input).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning();
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "site", id, op: "update" }));
    return c.json(res[0]);
  })
  .delete("/:id", requireManager("edit_directory"), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const res = await db(c.env.DB).delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).returning({ id: t.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "site", id, op: "delete" }));
    return c.body(null, 204);
  });
