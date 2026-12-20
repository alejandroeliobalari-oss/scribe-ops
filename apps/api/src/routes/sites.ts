/**
 * Sites: the reference implementation of a module. Copy this shape:
 * validate with a shared Zod schema, scope every query by org_id,
 * check roles server-side, and emitLive after every write.
 */
import { Hono } from "hono";
import { and, asc, eq } from "drizzle-orm";
import { SiteInput } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { visibleSiteIds } from "../clients/wall";
import { zoneOf } from "../org-zone";

const t = schema.sites;

export const siteRoutes = new Hono<AppEnv>()
  /** Sites (locations): shared by every Division of a Client (docs/adr/0011), behind the client wall (docs/adr/0035). */
  .get("/", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const [rows, seen] = await Promise.all([d.select().from(t).where(eq(t.orgId, c.var.user.orgId)).orderBy(asc(t.name)), visibleSiteIds(d, c.var.user)]);
    return c.json(seen === "all" ? rows : rows.filter((r) => seen.has(r.id)));
  })
  .post("/", requireManager("edit_directory"), async (c) => {
    const input = SiteInput.parse(await c.req.json());
    const row = { id: newId("site"), orgId: c.var.user.orgId, ...input, timezone: input.timezone ?? (await zoneOf(c)) };
    await db(c.env.DB).insert(t).values(row);
    c.executionCtx.waitUntil(emitLive(c.env, row.orgId, { entity: "site", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .patch("/:id", requireManager("edit_directory"), async (c) => {
    const input = SiteInput.partial().parse(await c.req.json());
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
