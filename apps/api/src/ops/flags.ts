/**
 * Feature flags on the API (packages/shared/src/flags.ts, docs/adr/0015). Settings > Features was
 * removed (Ale, 2026-12-17), so every feature is on and these all answer yes. They stay so code
 * that still names a feature keeps working; new code doesn't need them.
 */
import type { Context, MiddlewareHandler } from "hono";
import { resolveFlags, type FeatureFlagKey, type FlagOverride } from "@scribe-ops/shared";
import type { AppEnv, Bindings } from "../env";

type C = Context<AppEnv>;

/** Kept for older callers: no saved choices any more. */
export async function loadFlagOverrides(_env: Bindings, _orgId: string): Promise<FlagOverride[]> {
  return [];
}

/** Always true: every feature is on. */
export async function flagOn(_c: C, _key: FeatureFlagKey): Promise<boolean> {
  return true;
}

export async function flagsFor(_c: C): Promise<Record<string, boolean>> {
  return resolveFlags();
}

/** Always true: every feature is on. */
export async function orgFlagOn(_env: Bindings, _orgId: string, _key: FeatureFlagKey): Promise<boolean> {
  return true;
}

/** Only checks someone is signed in (as it always did first); every feature is on. */
export function requireFlag(_key: FeatureFlagKey): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.var.user) return c.json({ error: "unauthenticated" }, 401);
    await next();
  };
}
