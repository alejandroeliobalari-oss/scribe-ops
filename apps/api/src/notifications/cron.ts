/**
 * Scheduled work for notifications and messaging, run from the Worker's scheduled() handler
 * on the existing crons (no new Cron Triggers):
 * - every 5 minutes: send queued push/email/SMS, and due send-later Announcement reminders;
 * - hourly: the Provider Weekly Preview (when due) and the bounce check.
 */
import { inActiveCompany } from "../company/active";
import { and, eq, isNull, lte } from "drizzle-orm";
import { db, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { drainQueue } from "./channels";
import { checkBounces } from "./delivery";
import { notify } from "./notify";
import { runProviderPreviews } from "./preview";

export async function runMessagingEvery5(env: Bindings, now = new Date()): Promise<void> {
  try {
    await sendDueReminders(env, now);
    const q = await drainQueue(env);
    if (q.sent || q.failed) console.log("notification queue", q);
  } catch (err) {
    console.error("messaging cron failed", err);
  }
}

export async function runMessagingHourly(env: Bindings, now = new Date()): Promise<void> {
  try {
    const p = await runProviderPreviews(env, now);
    if (p.sent || p.manual) console.log("provider previews", p);
  } catch (err) {
    console.error("provider previews failed", err);
  }
  try {
    await checkBounces(env, now);
  } catch (err) {
    console.error("bounce check failed", err);
  }
}

/** Send-later reminders (COM9): a notification to the manager, who then sends the Announcement in one tap. */
export async function sendDueReminders(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  const r = schema.announcementReminders;
  const due = await d.select().from(r).where(and(isNull(r.sentAt), lte(r.remindAt, now.toISOString()), inActiveCompany(r.orgId))).limit(20);
  for (const row of due) {
    // Claim it first so two overlapping runs can't both send it.
    const claimed = await d.update(r).set({ sentAt: nowIso() }).where(and(isNull(r.sentAt), lte(r.remindAt, now.toISOString()), eq(r.id, row.id))).returning({ id: r.id });
    if (!claimed[0]) continue;
    const n = row.shiftIds.length;
    await notify(env, {
      orgId: row.orgId,
      to: { userIds: [row.userId] },
      kind: "announcement_reminder",
      title: `Time to send the Announcement (${n} open shift${n === 1 ? "" : "s"})`,
      body: row.note ?? "Tap to open it, then send it to the WhatsApp group.",
      link: `/open-shifts?announce=${row.shiftIds.join(",")}`,
      dedupeKey: `reminder:${row.id}`,
      urgent: true,
    });
  }
  return due.length;
}
