/**
 * Data retention (SEC4, docs/adr/0016): deletes old records nightly, per org, by the days in
 * Settings > Security. Preference Documents are never deleted here (managers remove them).
 */
import { purgeHandoffs } from "../company/handoff";
import { and, eq, isNotNull, lt } from "drizzle-orm";
import type { RetentionKind } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { getSecuritySettings } from "./settings";
import { orgRowsForRun } from "./org-batch";

const { notifications, processedEmails, emailOutbox, automationLog, activityLog } = schema;

export type RetentionTally = Partial<Record<RetentionKind, number>>;

export async function runRetention(env: Bindings, now = new Date()): Promise<Record<string, RetentionTally>> {
  const d = db(env.DB);
  const orgs = await orgRowsForRun(env, "retention");
  const out: Record<string, RetentionTally> = {};
  for (const { id: orgId } of orgs) {
    const { retention } = await getSecuritySettings(d, orgId);
    const before = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
    const tally: RetentionTally = {};
    const run = async (kind: RetentionKind, del: (cutoff: string) => Promise<{ meta: { changes?: number } }>) => {
      const days = retention[kind];
      if (days == null) return;
      const res = await del(before(days));
      if (res.meta.changes) tally[kind] = res.meta.changes;
    };
    await run("notifications", (c) => d.delete(notifications).where(and(eq(notifications.orgId, orgId), isNotNull(notifications.readAt), lt(notifications.createdAt, c))).run());
    await run("processedEmails", (c) => d.delete(processedEmails).where(and(eq(processedEmails.orgId, orgId), lt(processedEmails.processedAt, c))).run());
    await run("emailOutbox", (c) => d.delete(emailOutbox).where(and(eq(emailOutbox.orgId, orgId), lt(emailOutbox.createdAt, c))).run());
    await run("automationLog", (c) => d.delete(automationLog).where(and(eq(automationLog.orgId, orgId), lt(automationLog.createdAt, c))).run());
    await run("activityLog", (c) => d.delete(activityLog).where(and(eq(activityLog.orgId, orgId), lt(activityLog.createdAt, c))).run());
    out[orgId] = tally;
  }
  // Expired public-page counters (ops/rate-limit.ts).
  await d.delete(schema.rateLimits).where(lt(schema.rateLimits.expiresAt, now.getTime()));
  // Spent sign-in handoff and pick codes (docs/adr/0067).
  await purgeHandoffs(env.DB, now.getTime());
  // Ended owner console and support sign-ins (docs/adr/0071), every company's at once: they no longer open anything.
  await d.delete(schema.staffSessions).where(lt(schema.staffSessions.expiresAt, now.getTime()));
  await d.delete(schema.supportSessions).where(lt(schema.supportSessions.expiresAt, now.getTime())); // all orgId on purpose
  return out;
}
