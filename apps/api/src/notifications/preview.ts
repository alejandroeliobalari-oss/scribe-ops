/**
 * Provider Weekly Preview (COM2): once a week (Friday noon by default, Settings > Notifications
 * and messaging) each Provider with Shifts next week gets one email naming their Scribe for
 * each Shift. Sent from the Admin's Gmail like every automatic email; deduped per Provider
 * and week, so the hourly cron can run it as often as it likes.
 */
import { published } from "../shifts/published";
import { and, eq, gte, inArray, isNotNull, like, lt, ne } from "drizzle-orm";
import { addDays, formatShiftDate, formatShiftTimeRange, renderTemplate, weekdayOf, zonedParts, zonedTimeToUtc } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { ORG_TIMEZONE } from "../assistant/util";
import { adminName } from "../email/context";
import { deliver } from "../email/outbox";
import { getSystemTemplate } from "../email/templates";
import { getMessagingSettings } from "./settings";

/** Emails per org per run; the rest go out next hour (Workers cap outgoing requests). */
const MAX_PER_RUN = 15;

/** The Sunday-to-Saturday week after `today` (both YYYY-MM-DD). */
export function nextWeek(today: string): { from: string; to: string } {
  const from = addDays(today, 7 - weekdayOf(today));
  return { from, to: addDays(from, 6) };
}

/** Is the preview due right now? (the chosen weekday, at or after the chosen hour, org time) */
export function previewDue(now: Date, weekday: number, hour: number, timeZone = ORG_TIMEZONE): boolean {
  const p = zonedParts(now, timeZone);
  return weekdayOf(p.date) === weekday && Number(p.time.slice(0, 2)) >= hour;
}

export interface PreviewShift {
  startsAt: string;
  endsAt: string;
  siteName: string;
  timezone: string;
  scribeName: string | null;
}

/** One line per Shift: "Monday, Jan 4 · 8:00 AM – 5:00 PM · North Clinic · Taylor Kim". */
export function scheduleLines(shifts: PreviewShift[]): string {
  return [...shifts]
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((s) => `${formatShiftDate(s.startsAt, s.timezone)} · ${formatShiftTimeRange(s.startsAt, s.endsAt, s.timezone)} · ${s.siteName} · ${s.scribeName ?? "scribe not yet assigned"}`)
    .join("\n");
}

export function weekRange(from: string, to: string): string {
  const f = (d: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  return `${f(from)} – ${f(to)}`;
}

export async function runProviderPreviews(env: Bindings, now = new Date()): Promise<{ sent: number; manual: number }> {
  const d = db(env.DB);
  const s = schema;
  const tally = { sent: 0, manual: 0 };
  const orgs = await d.select({ id: s.orgs.id }).from(s.orgs);
  for (const org of orgs) {
    const settings = await getMessagingSettings(env, org.id);
    if (!settings.providerPreviewOn || !previewDue(now, settings.providerPreviewWeekday, settings.providerPreviewHour)) continue;
    const today = zonedParts(now, ORG_TIMEZONE).date;
    const week = nextWeek(today);
    const rows = await d
      .select({
        providerId: s.shifts.providerId,
        startsAt: s.shifts.startsAt,
        endsAt: s.shifts.endsAt,
        siteName: s.sites.name,
        timezone: s.sites.timezone,
        scribeName: s.scribes.name,
      })
      .from(s.shifts)
      .innerJoin(s.sites, eq(s.sites.id, s.shifts.siteId))
      .leftJoin(s.scribes, eq(s.scribes.id, s.shifts.scribeId))
      .where(
        and(
          eq(s.shifts.orgId, org.id),
          ne(s.shifts.status, "cancelled"),
          published(),
          gte(s.shifts.startsAt, zonedTimeToUtc(week.from, "00:00", ORG_TIMEZONE)),
          lt(s.shifts.startsAt, zonedTimeToUtc(addDays(week.to, 1), "00:00", ORG_TIMEZONE)),
        ),
      );
    if (!rows.length) continue;
    const providerIds = [...new Set(rows.map((r) => r.providerId))];
    const providers = await d
      .select({ id: s.providers.id, name: s.providers.name, email: s.providers.email })
      .from(s.providers)
      .where(and(eq(s.providers.orgId, org.id), inArray(s.providers.id, providerIds), isNotNull(s.providers.email)));
    // One query for who already got this week's preview, instead of one per Provider.
    const done = new Set(
      (
        await d
          .select({ key: s.emailOutbox.dedupeKey })
          .from(s.emailOutbox)
          .where(and(eq(s.emailOutbox.orgId, org.id), like(s.emailOutbox.dedupeKey, `provider_preview:%:${week.from}`)))
      ).map((r) => r.key),
    );
    const todo = providers.filter((p) => p.email && !done.has(`provider_preview:${p.id}:${week.from}`)).slice(0, MAX_PER_RUN);
    if (!todo.length) continue;
    const tpl = await getSystemTemplate(env, org.id, "provider_weekly_preview");
    const admin = await adminName(env, org.id);
    const range = weekRange(week.from, week.to);
    for (const p of todo) {
      const values = {
        "provider.name": p.name,
        "week.range": range,
        "week.schedule": scheduleLines(rows.filter((r) => r.providerId === p.id)),
        "admin.name": admin,
      };
      const res = await deliver(env, {
        orgId: org.id,
        kind: "provider_preview",
        to: p.email!,
        toName: p.name,
        subject: renderTemplate(tpl.subject, values).text,
        body: renderTemplate(tpl.body, values).text,
        templateId: tpl.id,
        subjectId: p.id,
        dedupeKey: `provider_preview:${p.id}:${week.from}`,
      });
      if (res.status === "sent") tally.sent++;
      else if (res.status === "needs_manual") tally.manual++;
    }
  }
  return tally;
}
