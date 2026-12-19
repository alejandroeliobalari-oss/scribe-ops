/** Chief daily operations settings (docs/adr/0047). One row per org, created on first save; defaults until then. */
import { and, eq, inArray } from "drizzle-orm";
import { ChiefOpsSettings, DEFAULT_CHIEF_OPS_SETTINGS } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import type { SessionUser } from "../env";

export async function getChiefOpsSettings(d: DB, orgId: string): Promise<ChiefOpsSettings> {
  const row = await d.select().from(schema.chiefOpsSettings).where(eq(schema.chiefOpsSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_CHIEF_OPS_SETTINGS;
  const { orgId: _o, ...rest } = row;
  return rest;
}

export async function saveChiefOpsSettings(d: DB, orgId: string, s: ChiefOpsSettings): Promise<void> {
  if (s.officeStart >= s.officeEnd) throw new Error("office_hours");
  await d.insert(schema.chiefOpsSettings).values({ orgId, ...s }).onConflictDoUpdate({ target: schema.chiefOpsSettings.orgId, set: s });
}

/**
 * The Divisions a manager looks after (docs/adr/0011, 0035): their own (and those of chiefs they
 * cover), every Division for senior roles, or only their Clients' Divisions (plus unplaced ones)
 * for a Senior Chief Scribe with assigned Clients.
 */
export async function divisionsFor(d: DB, u: Pick<SessionUser, "orgId" | "divisionIds" | "clientIds">): Promise<{ id: string; name: string }[]> {
  const { divisions } = schema;
  if (u.divisionIds !== null) {
    if (!u.divisionIds.length) return [];
    return d
      .select({ id: divisions.id, name: divisions.name })
      .from(divisions)
      .where(and(eq(divisions.orgId, u.orgId), inArray(divisions.id, u.divisionIds)))
      .orderBy(divisions.name);
  }
  const rows = await d
    .select({ id: divisions.id, name: divisions.name, clientId: divisions.clientId })
    .from(divisions)
    .where(eq(divisions.orgId, u.orgId))
    .orderBy(divisions.name);
  return rows.filter((r) => !u.clientIds?.length || !r.clientId || u.clientIds.includes(r.clientId)).map(({ id, name }) => ({ id, name }));
}
