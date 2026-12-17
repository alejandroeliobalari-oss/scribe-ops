/**
 * Division scoping (docs/adr/0011). A Division groups Providers: a Provider works at any
 * Location, on different days and schedules, so their Shifts follow the Provider, not the
 * Site. Senior roles see every Provider; a Chief Scribe only the Providers in the Divisions
 * they manage, and the Shifts, Weekly Patterns, requests and Tasks for them. Sites (locations)
 * and Scribes are shared by every Division. Out-of-scope rows answer 404, so a Chief Scribe
 * can't probe other Divisions.
 */
import { and, eq, inArray, sql, type Column, type SQL } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { providersInScope } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";

type C = Context<AppEnv>;
export type ProviderScope = "all" | string[];

const cache = new WeakMap<object, Promise<ProviderScope>>();

/** The Providers the signed-in user may see: "all", or a list of Provider ids (possibly empty). */
export function providerScope(c: C): Promise<ProviderScope> {
  const key = c.req.raw;
  let p = cache.get(key);
  if (!p) {
    const u = c.var.user;
    p = u.clientIds?.length
      ? limitedSeniorScope(c, u.orgId, u.clientIds)
      : u.divisionIds === null
        ? Promise.resolve(providersInScope(u.role, [], []))
        : db(c.env.DB)
            .select({ id: schema.providers.id, divisionId: schema.providers.divisionId })
            .from(schema.providers)
            .where(eq(schema.providers.orgId, u.orgId))
            .then((rows) => providersInScope(u.role, u.divisionIds ?? [], rows));
    cache.set(key, p);
  }
  return p;
}

/**
 * A Senior Chief Scribe assigned some Clients (docs/adr/0035): Providers whose Division is in
 * those Clients, plus Providers not placed in any Client yet (no Division, or a Division with no
 * Client), so nothing goes unmanaged while Clients are being set up.
 */
async function limitedSeniorScope(c: C, orgId: string, clientIds: string[]): Promise<ProviderScope> {
  const rows = await db(c.env.DB)
    .select({ id: schema.providers.id, clientId: schema.divisions.clientId })
    .from(schema.providers)
    .leftJoin(schema.divisions, eq(schema.divisions.id, schema.providers.divisionId))
    .where(eq(schema.providers.orgId, orgId));
  return rows.filter((r) => !r.clientId || clientIds.includes(r.clientId)).map((r) => r.id);
}

/** A WHERE condition limiting a Provider id column (e.g. shifts.provider_id) to the user's Providers; undefined when they see all. */
export async function providerFilter(c: C, providerColumn: Column): Promise<SQL | undefined> {
  const scope = await providerScope(c);
  if (scope === "all") return undefined;
  return scope.length ? inArray(providerColumn, scope) : sql`0`;
}

export async function providerInScope(c: C, providerId: string | null | undefined): Promise<boolean> {
  const scope = await providerScope(c);
  if (scope === "all") return true;
  return !!providerId && scope.includes(providerId);
}

const notFound = () => new HTTPException(404, { res: Response.json({ error: "not_found" }, { status: 404 }) });

/** Throws 404 unless the user may act on this Provider (and their Shifts and Weekly Patterns). */
export async function assertProvider(c: C, providerId: string | null | undefined): Promise<void> {
  if (!(await providerInScope(c, providerId))) throw notFound();
}

/** Throws 404 unless the Shift exists in the org and its Provider is in scope. */
export async function assertShift(c: C, shiftId: string): Promise<void> {
  const row = await db(c.env.DB)
    .select({ providerId: schema.shifts.providerId })
    .from(schema.shifts)
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, c.var.user.orgId)))
    .get();
  if (!row) throw notFound();
  await assertProvider(c, row.providerId);
}
