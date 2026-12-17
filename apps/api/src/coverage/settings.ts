/** Settings > Coverage (docs/adr/0013). One row per org, created on first save; defaults until then. */
import { eq } from "drizzle-orm";
import { DEFAULT_COVERAGE_SETTINGS, type CoverageSettings } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

export async function getCoverageSettings(d: DB, orgId: string): Promise<CoverageSettings> {
  const row = await d.select().from(schema.coverageSettings).where(eq(schema.coverageSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_COVERAGE_SETTINGS;
  const { orgId: _o, ...rest } = row;
  return rest;
}

export async function saveCoverageSettings(d: DB, orgId: string, s: CoverageSettings): Promise<void> {
  await d.insert(schema.coverageSettings).values({ orgId, ...s }).onConflictDoUpdate({ target: schema.coverageSettings.orgId, set: s });
}
