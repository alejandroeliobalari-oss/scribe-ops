/**
 * Feature flags in the web app (packages/shared/src/flags.ts, docs/adr/0015). Settings > Features
 * was removed (Ale, 2026-12-17): every feature is on, so this always answers true. It stays so
 * code that still names a feature keeps working; new code doesn't need it.
 */
import type { FeatureFlagKey } from "@scribe-ops/shared";

export function useFlag(_key: FeatureFlagKey): boolean {
  return true;
}
