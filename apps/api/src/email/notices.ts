/**
 * Automatic emails about Shifts:
 * - Provider Notices (and copies to the Provider's team): shift open (with the reason), still open,
 *   coverage found, scribe changed. From domain events, plus an hourly pass for the dated ones.
 * - Shift Reminders to the Scribe's personal email the day before (hourly Cron Trigger).
 */
import { and, asc, desc, eq, gt, isNotNull, isNull, lt, notInArray } from "drizzle-orm";
import { OPEN_REASON_PHRASE, renderTemplate, type PlaceholderValues } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { adminName, loadShiftContext, shiftValues, type ShiftContext } from "./context";
import { openReasons } from "../shift-tools/open-reason";
import { deliver } from "./outbox";
import { getEmailSettings } from "./settings";
import { reminderDue } from "./schedule";
import { getSystemTemplate } from "./templates";

const DEDUPE_BUCKET_MS = 5 * 60_000;
const DAY = 86_400_000;
/** The free Workers plan allows 50 subrequests a run; each email is one or two Gmail calls. */
const MAX_PROVIDER_EMAILS_PER_RUN = 15;

type ProviderNoticeKey = "provider_notice" | "provider_unfilled" | "provider_still_open" | "provider_coverage_found";
const OPEN_KEYS = new Set<string>(["provider_unfilled", "provider_still_open"]);

/** The last automatic email the provider got about this Shift (any of the four Provider Notices). */
export async function lastProviderNotice(env: Bindings, orgId: string, shiftId: string) {
  const o = schema.emailOutbox;
  const t = schema.emailTemplates;
  return db(env.DB)
    .select({ id: o.id, key: t.systemKey, createdAt: o.createdAt })
    .from(o)
    .innerJoin(t, eq(o.templateId, t.id))
    .where(and(eq(o.orgId, orgId), eq(o.subjectId, shiftId), eq(o.kind, "provider_notice"), notInArray(o.status, ["failed", "dismissed"])))
    .orderBy(desc(o.createdAt), desc(o.id))
    .get();
}

/** {{open.reason}} for an open Shift: why Roster thinks it's open, in words. */
async function openReasonValue(env: Bindings, orgId: string, shiftId: string): Promise<string> {
  const reason = (await openReasons(env, orgId, [shiftId]).catch(() => new Map())).get(shiftId) ?? "other";
  return OPEN_REASON_PHRASE[reason as keyof typeof OPEN_REASON_PHRASE] ?? OPEN_REASON_PHRASE.other;
}

/**
 * Emails one Provider Notice to the Provider and, when Settings > Email allows it, to everyone on
 * the Provider's Team emails. Returns the Provider's own result (or the team's, with no Provider email).
 */
async function deliverProviderNotice(
  env: Bindings,
  orgId: string,
  ctx: ShiftContext,
  key: ProviderNoticeKey,
  values: PlaceholderValues,
  dedupeKey: string,
  teamCopies: boolean,
): Promise<string> {
  const tpl = await getSystemTemplate(env, orgId, key);
  const subject = renderTemplate(tpl.subject, values).text;
  const body = renderTemplate(tpl.body, values).text;
  const to = [
    ...(ctx.provider.email ? [{ email: ctx.provider.email, name: ctx.provider.name as string | null, suffix: "" }] : []),
    ...(teamCopies ? providerTeam(ctx.provider).filter((e) => e !== ctx.provider.email?.toLowerCase()).map((email) => ({ email, name: null, suffix: `:team:${email}` })) : []),
  ];
  if (!to.length) return "no_provider_email";
  let first: string | null = null;
  for (const r of to) {
    const res = await deliver(env, { orgId, kind: "provider_notice", to: r.email, toName: r.name, subject, body, templateId: tpl.id, subjectId: ctx.shift.id, dedupeKey: dedupeKey + r.suffix });
    first ??= res.status;
  }
  return first!;
}

/** A Provider's Team emails, cleaned (lowercase, no blanks or repeats). */
export function providerTeam(p: { teamEmails?: string[] | null }): string[] {
  return [...new Set((p.teamEmails ?? []).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];
}

/**
 * Sends the right Provider Notice for a Shift's current state. Called from shift.scribe_changed,
 * shift.opened, shift.filled and the hourly cron; the dedupe key collapses several events for one change.
 * - Open: "shift unfilled" with the reason, right away or once it's openNoticeDays away (cron), once per opening.
 * - Filled after an open notice: "coverage found". Filled otherwise: "scribe changed".
 */
export async function sendProviderNotice(env: Bindings, orgId: string, shiftId: string, now = Date.now()): Promise<string> {
  const settings = await getEmailSettings(env, orgId);
  const ctx = await loadShiftContext(env, orgId, shiftId);
  if (!ctx) return "no_shift";
  if (ctx.shift.status === "cancelled") return "cancelled";
  if (ctx.shift.draft) return "draft";
  const startsAt = Date.parse(ctx.shift.startsAt);
  if (startsAt <= now) return "past";
  const teamCopies = settings.providerTeamCopiesOn;
  if (!ctx.provider.email && !(teamCopies && providerTeam(ctx.provider).length)) return "no_provider_email";

  const last = await lastProviderNotice(env, orgId, shiftId);
  const toldOpen = !!last?.key && OPEN_KEYS.has(last.key);
  const base = { ...shiftValues(ctx), "admin.name": await adminName(env, orgId) };
  const bucket = Math.floor(now / DEDUPE_BUCKET_MS);

  if (!ctx.scribe) {
    if (!settings.providerOpenNoticesOn) return "off";
    if (toldOpen) return "already_told";
    if (settings.openNoticeTiming === "days_before" && startsAt - now > settings.openNoticeDays * DAY) return "not_yet";
    const values = { ...base, "open.reason": await openReasonValue(env, orgId, shiftId) };
    return deliverProviderNotice(env, orgId, ctx, "provider_unfilled", values, `provider_notice:${shiftId}:unfilled:${bucket}`, teamCopies);
  }

  const key: ProviderNoticeKey | null = toldOpen && settings.coverageFoundOn ? "provider_coverage_found" : settings.providerNoticesOn ? "provider_notice" : null;
  if (!key) return "off";
  const values = key === "provider_coverage_found" ? { ...base, "open.reason": await openReasonValue(env, orgId, shiftId) } : base;
  return deliverProviderNotice(env, orgId, ctx, key, values, `provider_notice:${shiftId}:${ctx.scribe.id}:${bucket}`, teamCopies);
}

/**
 * Hourly: Provider Notices that wait for a date.
 * - "N days before" timing: open Shifts that just came within openNoticeDays get their first notice.
 * - Still looking: a Provider told well before stillOpenReminderDays hears again if it's still open.
 */
export async function runProviderOpenNotices(env: Bindings, now = Date.now()): Promise<{ open: number; stillOpen: number }> {
  const d = db(env.DB);
  const s = schema;
  const tally = { open: 0, stillOpen: 0 };
  let budget = MAX_PROVIDER_EMAILS_PER_RUN;
  const orgs = await d.select({ id: s.orgs.id }).from(s.orgs);
  for (const org of orgs) {
    if (budget <= 0) break;
    const settings = await getEmailSettings(env, org.id);
    if (!settings.providerOpenNoticesOn) continue;
    const waits = settings.openNoticeTiming === "days_before";
    const reminds = settings.stillOpenReminderOn;
    if (!waits && !reminds) continue;
    const horizon = Math.max(waits ? settings.openNoticeDays : 0, reminds ? settings.stillOpenReminderDays : 0);
    const rows = await d
      .select({ id: s.shifts.id, startsAt: s.shifts.startsAt })
      .from(s.shifts)
      .where(
        and(
          eq(s.shifts.orgId, org.id),
          eq(s.shifts.status, "open"),
          isNull(s.shifts.scribeId),
          eq(s.shifts.draft, false),
          gt(s.shifts.startsAt, new Date(now).toISOString()),
          lt(s.shifts.startsAt, new Date(now + horizon * DAY).toISOString()),
        ),
      )
      .orderBy(asc(s.shifts.startsAt));
    for (const r of rows) {
      if (budget <= 0) break;
      const startsAt = Date.parse(r.startsAt);
      const last = await lastProviderNotice(env, org.id, r.id);
      const toldOpen = !!last?.key && OPEN_KEYS.has(last.key);
      if (!toldOpen) {
        if (!waits) continue; // right_away: the event already sent it (or the Provider has no email)
        const res = await sendProviderNotice(env, org.id, r.id, now);
        if (res === "sent" || res === "needs_manual") (tally.open++, budget--);
        continue;
      }
      const windowStart = startsAt - settings.stillOpenReminderDays * DAY;
      if (!reminds || last!.key !== "provider_unfilled" || now < windowStart || Date.parse(last!.createdAt) >= windowStart) continue;
      const ctx = await loadShiftContext(env, org.id, r.id);
      if (!ctx || ctx.scribe) continue;
      const values = { ...shiftValues(ctx), "admin.name": await adminName(env, org.id), "open.reason": await openReasonValue(env, org.id, r.id) };
      const res = await deliverProviderNotice(env, org.id, ctx, "provider_still_open", values, `provider_still_open:${r.id}:${last!.id}`, settings.providerTeamCopiesOn);
      if (res === "sent" || res === "needs_manual") (tally.stillOpen++, budget--);
    }
  }
  return tally;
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
