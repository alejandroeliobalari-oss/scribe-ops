/**
 * Division scoping (docs/adr/0010). Senior roles see every Site; a Chief Scribe only the
 * Sites in the Divisions they manage. Every admin route that reads or changes Site-bound data
 * (Shifts, Weekly Patterns, Open Shifts, requests, Tasks, Providers) filters with these.
 * Out-of-scope rows answer 404, so a Chief Scribe can't probe other Divisions.
 */
import { and, eq, inArray, sql, type Column, type SQL } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { sitesInScope } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";

type C = Context<AppEnv>;
export type SiteScope = "all" | string[];

const cache = new WeakMap<object, Promise<SiteScope>>();

/** The Sites the signed-in user may see: "all", or a list of Site ids (possibly empty). */
export function siteScope(c: C): Promise<SiteScope> {
  const key = c.req.raw;
  let p = cache.get(key);
  if (!p) {
    const u = c.var.user;
    p =
      u.divisionIds === null
        ? Promise.resolve(sitesInScope(u.role, [], []))
        : db(c.env.DB)
            .select({ id: schema.sites.id, divisionId: schema.sites.divisionId })
            .from(schema.sites)
            .where(eq(schema.sites.orgId, u.orgId))
            .then((sites) => sitesInScope(u.role, u.divisionIds ?? [], sites));
    cache.set(key, p);
  }
  return p;
}

/** A WHERE condition limiting `siteColumn` to the user's Sites, or undefined when they see all. */
export async function siteFilter(c: C, siteColumn: Column): Promise<SQL | undefined> {
  const scope = await siteScope(c);
  if (scope === "all") return undefined;
  return scope.length ? inArray(siteColumn, scope) : sql`0`;
}

export async function inScope(c: C, siteId: string | null | undefined): Promise<boolean> {
  const scope = await siteScope(c);
  if (scope === "all") return true;
  return !!siteId && scope.includes(siteId);
}

const notFound = () => new HTTPException(404, { res: Response.json({ error: "not_found" }, { status: 404 }) });

/** Throws 404 unless the user may act on this Site. */
export async function assertSite(c: C, siteId: string | null | undefined): Promise<void> {
  if (!(await inScope(c, siteId))) throw notFound();
}

/** Throws 404 unless the Shift exists in the org and its Site is in scope. */
export async function assertShift(c: C, shiftId: string): Promise<void> {
  const row = await db(c.env.DB)
    .select({ siteId: schema.shifts.siteId })
    .from(schema.shifts)
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, c.var.user.orgId)))
    .get();
  if (!row) throw notFound();
  await assertSite(c, row.siteId);
}

/**
 * Providers a Chief Scribe may see: those working at any of their Sites.
 * Undefined when the user sees all.
 */
export async function providerFilter(c: C, providerColumn: Column): Promise<SQL | undefined> {
  const scope = await siteScope(c);
  if (scope === "all") return undefined;
  if (!scope.length) return sql`0`;
  const ids = await db(c.env.DB)
    .selectDistinct({ id: schema.providerSites.providerId })
    .from(schema.providerSites)
    .where(inArray(schema.providerSites.siteId, scope));
  return ids.length ? inArray(providerColumn, ids.map((r) => r.id)) : sql`0`;
}

/** Throws 404 unless the Provider works at one of the user's Sites. */
export async function assertProvider(c: C, providerId: string): Promise<void> {
  const scope = await siteScope(c);
  if (scope === "all") return;
  const hit = scope.length
    ? await db(c.env.DB)
        .select({ id: schema.providerSites.providerId })
        .from(schema.providerSites)
        .where(and(eq(schema.providerSites.providerId, providerId), inArray(schema.providerSites.siteId, scope)))
        .get()
    : undefined;
  if (!hit) throw notFound();
}
