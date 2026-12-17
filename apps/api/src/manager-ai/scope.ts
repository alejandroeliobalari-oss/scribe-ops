/** What a manager may see, resolved once per request, for the workstream 7 services (docs/adr/0011). */
import { inArray, sql, type Column, type SQL } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { providerScope, type ProviderScope } from "../auth/scope";

export interface Viewer {
  orgId: string;
  userId: string;
  name: string;
  /** "all" for senior roles, else the Provider ids of the chief's Divisions. */
  providers: ProviderScope;
  /** Null for senior roles. */
  divisionIds: string[] | null;
}

export async function viewerOf(c: Context<AppEnv>): Promise<Viewer> {
  const u = c.var.user;
  return { orgId: u.orgId, userId: u.userId, name: u.name, providers: await providerScope(c), divisionIds: u.divisionIds };
}

/** A WHERE condition limiting a Provider id column to the viewer's Providers; undefined when they see all. */
export function inScope(v: Viewer, column: Column): SQL | undefined {
  if (v.providers === "all") return undefined;
  return v.providers.length ? inArray(column, v.providers) : sql`0`;
}

export function seesProvider(v: Viewer, providerId: string | null | undefined): boolean {
  return v.providers === "all" || (!!providerId && v.providers.includes(providerId));
}
