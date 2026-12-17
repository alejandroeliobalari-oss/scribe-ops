/** Settings > Security, read with defaults (docs/adr/0014). */
import { eq } from "drizzle-orm";
import { DEFAULT_SECURITY_SETTINGS, RETENTION_KINDS, type SecuritySettings } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";

export async function getSecuritySettings(d: DB, orgId: string): Promise<SecuritySettings> {
  const row = await d.select().from(schema.securitySettings).where(eq(schema.securitySettings.orgId, orgId)).get();
  if (!row) return DEFAULT_SECURITY_SETTINGS;
  const saved = row.retention ?? {};
  const retention = Object.fromEntries(
    RETENTION_KINDS.map((k) => [k, k in saved ? (saved[k] ?? null) : DEFAULT_SECURITY_SETTINGS.retention[k]]),
  ) as SecuritySettings["retention"];
  return { idleTimeoutMinutes: row.idleTimeoutMinutes, retention, alertEmail: row.alertEmail };
}

export async function saveSecuritySettings(d: DB, orgId: string, s: SecuritySettings): Promise<void> {
  const values = { idleTimeoutMinutes: s.idleTimeoutMinutes, retention: s.retention, alertEmail: s.alertEmail };
  await d.insert(schema.securitySettings).values({ orgId, ...values }).onConflictDoUpdate({ target: schema.securitySettings.orgId, set: values });
}
