/**
 * How far each company is through first-run setup, for the owner console (docs/adr/0071).
 * First-run setup (multi-company M4) records the progress and replaces this; until then no company
 * has any. A company without a setup record is left out of the map.
 */
import type { SetupProgress } from "@scribe-ops/shared";

export async function setupProgress(_DB: D1Database, _orgIds: string[]): Promise<Map<string, SetupProgress>> {
  return new Map();
}
