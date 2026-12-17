/**
 * Restore deleted records (ADM9, workstream 8). Deleting a Shift, Provider or Task first keeps a
 * copy here (always, so turning the feature on later still finds recent deletes); a senior manager
 * restores it from Activity > Deleted. Copies are dropped after DELETED_KEEP_DAYS by the nightly job.
 */
import { and, eq, lt } from "drizzle-orm";
import type { Context } from "hono";
import { DELETED_KEEP_DAYS, type Restorable } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { AppEnv, Bindings } from "../env";

export async function rememberDeleted(c: Context<AppEnv>, entityType: Restorable, entityId: string, label: string, data: Record<string, unknown>): Promise<void> {
  const u = c.var.user;
  await db(c.env.DB)
    .insert(schema.deletedRecords)
    .values({ id: newId("del"), orgId: u.orgId, entityType, entityId, label: label.slice(0, 300), data, deletedBy: u.userId, deletedByName: u.name });
}

export class RestoreError extends Error {
  constructor(public code: "not_found" | "already_restored" | "exists" | "missing_parent", message: string) {
    super(message);
  }
}

/** Puts the record back as it was. Throws RestoreError when it can't. */
export async function restoreDeleted(d: DB, orgId: string, id: string): Promise<{ entityType: Restorable; entityId: string }> {
  const rec = await d.select().from(schema.deletedRecords).where(and(eq(schema.deletedRecords.id, id), eq(schema.deletedRecords.orgId, orgId))).get();
  if (!rec) throw new RestoreError("not_found", "Not found");
  if (rec.restoredAt) throw new RestoreError("already_restored", "Already restored");
  const data = rec.data as Record<string, unknown>;
  const row: Record<string, unknown> = { ...(data.row as Record<string, unknown>), orgId };
  try {
    if (rec.entityType === "shift") {
      if (await d.select({ id: schema.shifts.id }).from(schema.shifts).where(eq(schema.shifts.id, rec.entityId)).get()) throw new RestoreError("exists", "That shift is already there");
      const provider = await d.select({ id: schema.providers.id }).from(schema.providers).where(and(eq(schema.providers.id, String(row.providerId)), eq(schema.providers.orgId, orgId))).get();
      if (!provider) throw new RestoreError("missing_parent", "Its provider was deleted. Restore the provider first.");
      const scribe = row.scribeId ? await d.select({ id: schema.scribes.id }).from(schema.scribes).where(eq(schema.scribes.id, String(row.scribeId))).get() : null;
      await d.insert(schema.shifts).values({ ...(row as typeof schema.shifts.$inferInsert), scribeId: scribe ? (row.scribeId as string) : null, status: scribe || row.status !== "assigned" ? (row.status as "assigned") : "open" });
    } else if (rec.entityType === "provider") {
      if (await d.select({ id: schema.providers.id }).from(schema.providers).where(eq(schema.providers.id, rec.entityId)).get()) throw new RestoreError("exists", "That provider is already there");
      const division = row.divisionId ? await d.select({ id: schema.divisions.id }).from(schema.divisions).where(eq(schema.divisions.id, String(row.divisionId))).get() : null;
      await d.insert(schema.providers).values({ ...(row as typeof schema.providers.$inferInsert), divisionId: division ? (row.divisionId as string) : null });
      const siteIds = (data.siteIds as string[] | undefined) ?? [];
      for (const siteId of siteIds) {
        const site = await d.select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.id, siteId), eq(schema.sites.orgId, orgId))).get();
        if (site) await d.insert(schema.providerSites).values({ providerId: rec.entityId, siteId }).onConflictDoNothing();
      }
    } else {
      if (await d.select({ id: schema.tasks.id }).from(schema.tasks).where(eq(schema.tasks.id, rec.entityId)).get()) throw new RestoreError("exists", "That task is already there");
      const t = row as typeof schema.tasks.$inferInsert;
      // Links to records deleted since are dropped rather than failing the restore.
      const keep = async (table: typeof schema.shifts | typeof schema.scribes | typeof schema.providers, v: unknown) =>
        v ? ((await d.select({ id: table.id }).from(table).where(eq(table.id, String(v))).get()) ? (v as string) : null) : null;
      await d.insert(schema.tasks).values({ ...t, shiftId: await keep(schema.shifts, t.shiftId), scribeId: await keep(schema.scribes, t.scribeId), providerId: await keep(schema.providers, t.providerId) });
    }
  } catch (e) {
    if (e instanceof RestoreError) throw e;
    throw new RestoreError("exists", "Couldn't put it back: something it depends on changed.");
  }
  await d.update(schema.deletedRecords).set({ restoredAt: new Date().toISOString() }).where(eq(schema.deletedRecords.id, rec.id));
  return { entityType: rec.entityType, entityId: rec.entityId };
}

/** Nightly: drop copies older than DELETED_KEEP_DAYS. */
export async function purgeDeleted(env: Bindings, now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - DELETED_KEEP_DAYS * 86_400_000).toISOString();
  await db(env.DB).delete(schema.deletedRecords).where(lt(schema.deletedRecords.createdAt, cutoff));
}
