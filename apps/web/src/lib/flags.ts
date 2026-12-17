/**
 * Feature flags in the web app (packages/shared/src/flags.ts, docs/adr/0013). The API resolves
 * them for the signed-in user into /api/me; a change in Settings > Features reaches every
 * open device through live sync.
 *
 *   const on = useFlag("my_flag");
 *   {on && <NewThing />}
 */
import type { FeatureFlagKey } from "@scribe-ops/shared";
import { useMe } from "./auth";

export function useFlag(key: FeatureFlagKey): boolean {
  return useMe().flags?.[key] ?? false;
}
