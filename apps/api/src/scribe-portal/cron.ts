/**
 * Scribe portal jobs (workstream 3, docs/adr/0027), run from the existing hourly EMAIL_CRON
 * (free plan: no new Cron Triggers) and kept light (10 ms CPU per invocation):
 * - Sunday, from the chosen hour: each Scribe's week by email (POR2), batched and deduped;
 * - the first three days of a month, from 10 am: the pulse question, once per Scribe (POR7);
 * - daily from 10 am: the exit survey, once per Scribe and Last Day Available (POR8).
 */
import { and, eq, gte, inArray, isNotNull, like, lt } from "drizzle-orm";
import { addDays, formatShiftDate, formatShiftTimeRange, pulsePeriodOf, weekAfterSunday, weeklyEmailDue, zonedParts, zonedTimeToUtc } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

import { deliver } from "../email/outbox";
import { notify } from "../notifications/notify";
import { published } from "../shifts/published";
import { weekRange } from "../notifications/preview";
import { exitSurveyCandidates, getPortalSettings } from "./service";
import { orgZonesForRun, orgsWithZones } from "../org-zone";
import { companyAppUrl } from "../company/identity";

/** Emails per org per run; the rest go out the next hour (Workers cap outgoing requests). */
export const WEEKLY_EMAILS_PER_RUN = 20;
/** Org-local hour from which the pulse and exit survey notifications go out. */
export const NUDGE_HOUR = 10;

export interface WeeklyShift {
  startsAt: string;
  endsAt: string;
  timezone: string;
  providerName: string;
  siteName: string;
  remote: boolean;
}

export function weeklyEmailText(name: string, range: string, list: WeeklyShift[], portalUrl: string): { subject: string; body: string } {
  const lines = [...list]
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((s) => `${formatShiftDate(s.startsAt, s.timezone)} · ${formatShiftTimeRange(s.startsAt, s.endsAt, s.timezone)} · ${s.providerName} · ${s.remote ? "Remote" : s.siteName}`);
  const first = name.trim().split(/\s+/)[0] ?? name;
  return {
    subject: `Your shifts this week (${range})`,
    body: [
      `Hi ${first},`,
      "",
      `Here are your shifts for ${range}:`,
      "",
      ...lines,
      "",
      `Changes show up in Roster right away: ${portalUrl}`,
      "",
      "Don't want these emails? Turn off \"Sunday schedule email\" under Me in Roster.",
    ].join("\n"),
  };
}

export async function runWeeklyScheduleEmails(env: Bindings, now = new Date()): Promise<{ sent: number; manual: number }> {
  const d = db(env.DB);
  const s = schema;
  const tally = { sent: 0, manual: 0 };
  const orgs = await orgsWithZones(d);
  for (const org of orgs) {
    // Each company's own day and hour (docs/adr/0068).
    const zone = org.tz;
    const p = zonedParts(now, zone);
    const hour = Number(p.time.slice(0, 2));
    const settings = await getPortalSettings(d, org.id);
    if (!weeklyEmailDue(p.date, hour, settings)) continue;
    const week = weekAfterSunday(p.date);
    const rows = await d
      .select({
        scribeId: s.shifts.scribeId,
        startsAt: s.shifts.startsAt,
        endsAt: s.shifts.endsAt,
        timezone: s.sites.timezone,
        providerName: s.providers.name,
        siteName: s.sites.name,
        remote: s.shifts.remote,
      })
      .from(s.shifts)
      .innerJoin(s.sites, eq(s.sites.id, s.shifts.siteId))
      .innerJoin(s.providers, eq(s.providers.id, s.shifts.providerId))
      .where(
        and(
          eq(s.shifts.orgId, org.id),
          eq(s.shifts.status, "assigned"),
          isNotNull(s.shifts.scribeId),
          published(),
          gte(s.shifts.startsAt, zonedTimeToUtc(week.from, "00:00", zone)),
          lt(s.shifts.startsAt, zonedTimeToUtc(addDays(week.to, 1), "00:00", zone)),
        ),
      );
    if (!rows.length) continue;
    const scribeIds = [...new Set(rows.map((r) => r.scribeId!))];
    const people = [];
    for (let i = 0; i < scribeIds.length; i += 80) {
      people.push(
        ...(await d
          .select({ id: s.scribes.id, name: s.scribes.name, email: s.scribes.personalEmail, off: s.scribes.weeklyEmailOff, active: s.scribes.active })
          .from(s.scribes)
          .where(and(eq(s.scribes.orgId, org.id), inArray(s.scribes.id, scribeIds.slice(i, i + 80))))),
      );
    }
    const done = new Set(
      (
        await d
          .select({ key: s.emailOutbox.dedupeKey })
          .from(s.emailOutbox)
          .where(and(eq(s.emailOutbox.orgId, org.id), like(s.emailOutbox.dedupeKey, `weekly_schedule:%:${week.from}`)))
      ).map((r) => r.key),
    );
    const todo = people.filter((x) => x.active && x.email && !x.off && !done.has(`weekly_schedule:${x.id}:${week.from}`)).slice(0, WEEKLY_EMAILS_PER_RUN);
    const range = weekRange(week.from, week.to);
    for (const x of todo) {
      const text = weeklyEmailText(x.name, range, rows.filter((r) => r.scribeId === x.id), await companyAppUrl(env, org.id));
      const res = await deliver(env, {
        orgId: org.id,
        kind: "weekly_schedule",
        to: x.email!,
        toName: x.name,
        subject: text.subject,
        body: text.body,
        subjectId: x.id,
        dedupeKey: `weekly_schedule:${x.id}:${week.from}`,
      });
      if (res.status === "sent") tally.sent++;
      else if (res.status === "needs_manual") tally.manual++;
    }
  }
  return tally;
}

/** Pulse (first three days of the month) and exit survey nudges, once each thanks to dedupe keys. */
export async function runPortalNudges(env: Bindings, now = new Date()): Promise<void> {
  const d = db(env.DB);
  const orgs = await orgZonesForRun(env, "portal-nudges");
  for (const org of orgs) {
    const p = zonedParts(now, org.tz);
    if (Number(p.time.slice(0, 2)) < NUDGE_HOUR) continue;
    const settings = await getPortalSettings(d, org.id);
    if (settings.pulseOn && Number(p.date.slice(8, 10)) <= 3) {
      const period = pulsePeriodOf(p.date);
      const scribes = await d
        .select({ id: schema.scribes.id })
        .from(schema.scribes)
        .where(and(eq(schema.scribes.orgId, org.id), eq(schema.scribes.active, true), isNotNull(schema.scribes.userId)));
      if (scribes.length)
        await notify(env, {
          orgId: org.id,
          to: { scribeIds: scribes.map((x) => x.id) },
          kind: "pulse",
          title: "One quick question for this month",
          body: "It's anonymous and takes five seconds.",
          link: "/",
          dedupeKey: `pulse:${period}`,
        });
    }
    if (settings.exitSurveyOn) {
      for (const x of await exitSurveyCandidates(d, org.id, p.date)) {
        await notify(env, {
          orgId: org.id,
          to: { scribeIds: [x.id] },
          kind: "exit_survey",
          title: "Before you go: three quick questions",
          body: "Tell leadership how your time here went. It takes a minute.",
          link: "/",
          dedupeKey: `exit_survey:${x.id}:${x.lastDayAvailable}`,
        });
      }
    }
  }
}
