/**
 * Feature flags on the API (packages/shared/src/flags.ts, docs/adr/0015).
 *   app.get("/thing", requireFlag("my_flag"), handler)   -> 404 not_found when the flag is off
 *   if (await flagOn(c, "my_flag")) { ... }
 * Cron jobs and other code with no signed-in user: orgFlagOn(env, orgId, key) (org choice or default).
 */
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { resolveFlag, resolveFlags, seesAllDivisions, type FeatureFlagKey, type FlagOverride, type FlagScope } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { AppEnv, Bindings, SessionUser } from "../env";

type C = Context<AppEnv>;
const cache = new WeakMap<object, Promise<FlagOverride[]>>();

export async function loadFlagOverrides(env: Bindings, orgId: string): Promise<FlagOverride[]> {
  const rows = await db(env.DB)
    .select({ flag: schema.featureFlags.flag, divisionId: schema.featureFlags.divisionId, enabled: schema.featureFlags.enabled })
    .from(schema.featureFlags)
    .where(eq(schema.featureFlags.orgId, orgId));
  return rows.map((r) => ({ flag: r.flag, divisionId: r.divisionId || null, enabled: r.enabled }));
}

function overridesFor(c: C): Promise<FlagOverride[]> {
  let p = cache.get(c.req.raw);
  if (!p) {
    p = loadFlagOverrides(c.env, c.var.user.orgId);
    cache.set(c.req.raw, p);
  }
  return p;
}

export function flagScopeOf(u: SessionUser): FlagScope {
  if (seesAllDivisions(u.role)) return "all";
  return u.divisionIds ?? [];
}

/** Whether a flag is on for the signed-in user. Needs requireUser()/requireManager() first. */
export async function flagOn(c: C, key: FeatureFlagKey): Promise<boolean> {
  return resolveFlag(key, await overridesFor(c), flagScopeOf(c.var.user));
}

export async function flagsFor(c: C): Promise<Record<string, boolean>> {
  return resolveFlags(await overridesFor(c), flagScopeOf(c.var.user));
}

/** For crons and public pages: the org-wide choice, or the default. */
export async function orgFlagOn(env: Bindings, orgId: string, key: FeatureFlagKey): Promise<boolean> {
  return resolveFlag(key, await loadFlagOverrides(env, orgId), []);
}

/** Route guard: answers 404 while the flag is off for this user, as if the route didn't exist. */
export function requireFlag(key: FeatureFlagKey): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.var.user) return c.json({ error: "unauthenticated" }, 401);
    if (!(await flagOn(c, key))) return c.json({ error: "not_found" }, 404);
    await next();
  };
}
