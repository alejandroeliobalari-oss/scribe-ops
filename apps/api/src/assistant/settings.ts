/** Owned by workstream: AI assistant. Per-org assistant settings (row created on first read). */
import { eq } from "drizzle-orm";
import type { AssistantSettingsInput } from "@scribe-ops/shared";
import { db, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";

const t = schema.assistantSettings;
export type AssistantSettingsRow = typeof t.$inferSelect;

export async function getSettings(env: Bindings, orgId: string): Promise<AssistantSettingsRow> {
  const d = db(env.DB);
  const row = await d.select().from(t).where(eq(t.orgId, orgId)).get();
  if (row) return row;
  await d.insert(t).values({ orgId }).onConflictDoNothing();
  return (await d.select().from(t).where(eq(t.orgId, orgId)).get())!;
}

export async function updateSettings(
  env: Bindings,
  orgId: string,
  patch: Partial<AssistantSettingsInput & Pick<AssistantSettingsRow, "inboxCursor" | "lastInboxRunAt" | "lastInboxError">>,
): Promise<AssistantSettingsRow> {
  await getSettings(env, orgId);
  const res = await db(env.DB).update(t).set({ ...patch, updatedAt: nowIso() }).where(eq(t.orgId, orgId)).returning();
  return res[0]!;
}
