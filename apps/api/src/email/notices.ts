/**
 * Automatic emails about Shifts:
 * - Provider Notices when a Shift's Scribe changes or the Shift becomes unfilled (domain events).
 * - Shift Reminders to the Scribe's personal email the day before (hourly Cron Trigger).
 */
import { and, eq, gt, isNotNull, lt } from "drizzle-orm";
import { renderTemplate } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { adminName, loadShiftContext, shiftValues } from "./context";
import { deliver } from "./outbox";
import { getEmailSettings } from "./settings";
import { reminderDue } from "./schedule";
import { getSystemTemplate } from "./templates";

/** Unfilled notices only go out for Shifts this close, so generating Shifts weeks ahead doesn't email every Provider. */
export const UNFILLED_NOTICE_WINDOW_DAYS = 14;
const DEDUPE_BUCKET_MS = 5 * 60_000;

/**
 * Sends the right Provider Notice for a Shift's current state. Called from shift.scribe_changed,
 * shift.opened and shift.filled; the dedupe key collapses several events for one change.
 */
export async function sendProviderNotice(env: Bindings, orgId: string, shiftId: string, now = Date.now()): Promise<string> {
  const settings = await getEmailSettings(env, orgId);
  if (!settings.providerNoticesOn) return "off";
  const ctx = await loadShiftContext(env, orgId, shiftId);
  if (!ctx) return "no_shift";
  if (ctx.shift.status === "cancelled") return "cancelled";
  const startsAt = Date.parse(ctx.shift.startsAt);
  if (startsAt <= now) return "past";
  if (!ctx.provider.email) return "no_provider_email";

  const unfilled = !ctx.scribe;
  if (unfilled && startsAt - now > UNFILLED_NOTICE_WINDOW_DAYS * 86_400_000) return "too_far_ahead";

  const tpl = await getSystemTemplate(env, orgId, unfilled ? "provider_unfilled" : "provider_notice");
  const values = { ...shiftValues(ctx), "admin.name": await adminName(env, orgId) };
  const target = ctx.scribe?.id ?? "unfilled";
  const res = await deliver(env, {
    orgId,
    kind: "provider_notice",
    to: ctx.provider.email,
    toName: ctx.provider.name,
    subject: renderTemplate(tpl.subject, values).text,
    body: renderTemplate(tpl.body, values).text,
    templateId: tpl.id,
    subjectId: shiftId,
    dedupeKey: `provider_notice:${shiftId}:${target}:${Math.floor(now / DEDUPE_BUCKET_MS)}`,
  });
  return res.status;
}

/** Hourly: sends due Shift Reminders for every org. Safe to run more often (deduped per Shift start). */
export async function runShiftReminders(env: Bindings, now = Date.now()): Promise<{ sent: number; manual: number; skipped: number }> {
  const d = db(env.DB);
  const s = schema;
  const tally = { sent: 0, manual: 0, skipped: 0 };
  const orgs = await d.select({ id: s.orgs.id }).from(s.orgs);
  for (const org of orgs) {
    const settings = await getEmailSettings(env, org.id);
    if (!settings.shiftRemindersOn) continue;
    const rows = await d
      .select({ id: s.shifts.id, startsAt: s.shifts.startsAt, tz: s.sites.timezone })
      .from(s.shifts)
      .innerJoin(s.sites, eq(s.shifts.siteId, s.sites.id))
      .where(
        and(
          eq(s.shifts.orgId, org.id),
          eq(s.shifts.status, "assigned"),
          isNotNull(s.shifts.scribeId),
          gt(s.shifts.startsAt, new Date(now).toISOString()),
          lt(s.shifts.startsAt, new Date(now + 50 * 3_600_000).toISOString()),
        ),
      );
    const due = rows.filter((r) => reminderDue(r.startsAt, now, r.tz, settings.reminderHour));
    if (!due.length) continue;
    const tpl = await getSystemTemplate(env, org.id, "shift_reminder");
    const admin = await adminName(env, org.id);
    for (const r of due) {
      const ctx = await loadShiftContext(env, org.id, r.id);
      if (!ctx?.scribe?.personalEmail || !ctx.scribe.active) {
        tally.skipped++;
        continue;
      }
      const values = { ...shiftValues(ctx), "admin.name": admin };
      const res = await deliver(env, {
        orgId: org.id,
        kind: "shift_reminder",
        to: ctx.scribe.personalEmail,
        toName: ctx.scribe.name,
        subject: renderTemplate(tpl.subject, values).text,
        body: renderTemplate(tpl.body, values).text,
        templateId: tpl.id,
        subjectId: r.id,
        // Same Shift, same start, same Scribe: one reminder.
        dedupeKey: `shift_reminder:${r.id}:${r.startsAt}:${ctx.scribe.id}`,
      });
      if (res.status === "sent") tally.sent++;
      else if (res.status === "needs_manual") tally.manual++;
      else tally.skipped++;
    }
  }
  return tally;
}
