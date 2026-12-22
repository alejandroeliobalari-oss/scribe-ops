/**
 * Today's schedule on Today (docs/adr/0038): the manager's own Google Calendar for today (read
 * only, nothing stored) merged with Roster's own events: trainings on Shifts they see and booked
 * intro meetings with Scribes they see.
 */
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { zonedTimeToUtc, type CalendarState, type ScheduleItem, type TodaySchedule } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { addDays, dateIn} from "../assistant/util";
import { visibleScribeIds } from "../clients/wall";
import { ownCalendarFor } from "../task-rules/inbox";
import { inScope, type Viewer } from "./scope";
import { orgZone } from "../org-zone";

const CAL = "https://www.googleapis.com/calendar/v3";

interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  htmlLink?: string;
  hangoutLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
  eventType?: string;
}

/** Google events to schedule rows: skips cancelled and declined events, working-location and out-of-office markers. */
export function fromGoogle(events: GoogleEvent[]): ScheduleItem[] {
  const out: ScheduleItem[] = [];
  for (const e of events) {
    if (e.status === "cancelled") continue;
    if (e.eventType && e.eventType !== "default" && e.eventType !== "focusTime") continue;
    if (e.attendees?.some((a) => a.self && a.responseStatus === "declined")) continue;
    const allDay = !e.start?.dateTime;
    const start = e.start?.dateTime ?? (e.start?.date ? `${e.start.date}T00:00:00.000Z` : null);
    const end = e.end?.dateTime ?? (e.end?.date ? `${e.end.date}T00:00:00.000Z` : start);
    if (!start || !end) continue;
    const link = [e.hangoutLink, e.htmlLink].find((l) => l?.startsWith("https://")) ?? null;
    out.push({ id: `g:${e.id}`, start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay, title: e.summary?.trim() || "Busy", where: e.location?.trim() || null, source: "google", kind: "meeting", link });
  }
  return out;
}

async function readGoogle(env: Bindings, u: SessionUser, timeMin: string, timeMax: string): Promise<{ state: CalendarState; email: string | null; items: ScheduleItem[] }> {
  const cal = await ownCalendarFor(env, u.orgId, u.userId);
  if (!cal) return { state: "not_connected", email: null, items: [] };
  try {
    const q = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "50" });
    const res = await fetch(`${CAL}/calendars/primary/events?${q}`, { headers: { authorization: `Bearer ${await cal.token()}` } });
    // 403: connected before Roster asked for calendar access, or the box was unticked on Google's screen.
    if (res.status === 403 || res.status === 401) return { state: "needs_permission", email: cal.email, items: [] };
    if (!res.ok) return { state: "error", email: cal.email, items: [] };
    const json = (await res.json()) as { items?: GoogleEvent[] };
    return { state: "connected", email: cal.email, items: fromGoogle(json.items ?? []) };
  } catch (e) {
    const state: CalendarState = e instanceof Error && e.name === "GoogleNotConnectedError" ? "needs_permission" : "error";
    return { state, email: cal.email, items: [] };
  }
}

export async function buildSchedule(env: Bindings, u: SessionUser, v: Viewer, now: Date): Promise<TodaySchedule> {
  const zone = await orgZone(db(env.DB), u.orgId);
  const d = db(env.DB);
  const today = dateIn(now, zone);
  const timeMin = zonedTimeToUtc(today, "00:00", zone);
  const timeMax = zonedTimeToUtc(addDays(today, 1), "00:00", zone);
  const ts = schema.trainingShifts;
  const im = schema.introMeetings;
  const trainee = schema.scribes;
  const [google, trainings, intros, seen] = await Promise.all([
    readGoogle(env, u, timeMin, timeMax),
    d
      .select({ id: ts.shiftId, startsAt: schema.shifts.startsAt, endsAt: schema.shifts.endsAt, kind: ts.kind, traineeId: ts.traineeScribeId, trainee: trainee.name, provider: schema.providers.name, site: schema.sites.name })
      .from(ts)
      .innerJoin(schema.shifts, eq(schema.shifts.id, ts.shiftId))
      .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
      .innerJoin(schema.sites, eq(schema.sites.id, schema.shifts.siteId))
      .innerJoin(trainee, eq(trainee.id, ts.traineeScribeId))
      .where(and(eq(schema.shifts.orgId, u.orgId), gte(schema.shifts.startsAt, timeMin), lt(schema.shifts.startsAt, timeMax), inScope(v, schema.shifts.providerId)))
      .limit(30),
    d
      .select({ id: im.id, scribeId: im.scribeId, scribe: schema.scribes.name, startsAt: im.startsAt, endsAt: im.endsAt, meetLink: im.meetLink })
      .from(im)
      .innerJoin(schema.scribes, eq(schema.scribes.id, im.scribeId))
      .where(and(eq(im.orgId, u.orgId), inArray(im.status, ["booked"]), gte(im.startsAt, timeMin), lt(im.startsAt, timeMax)))
      .limit(30),
    visibleScribeIds(d, u),
  ]);
  const roster: ScheduleItem[] = [
    ...trainings.map((t) => ({
      id: `t:${t.id}`,
      start: t.startsAt,
      end: t.endsAt,
      allDay: false,
      title: `${t.kind === "reverse_shadow" ? "Reverse shadow" : "Training"}: ${t.trainee}`,
      where: `${t.provider} · ${t.site}`,
      source: "roster" as const,
      kind: "training" as const,
      link: `/?view=day&date=${today}&shift=${t.id}`,
    })),
    ...intros
      .filter((i) => i.startsAt && (seen === "all" || seen.has(i.scribeId)))
      .map((i) => ({
        id: `i:${i.id}`,
        start: i.startsAt!,
        end: i.endsAt ?? i.startsAt!,
        allDay: false,
        title: `Intro meeting: ${i.scribe}`,
        where: null,
        source: "roster" as const,
        kind: "intro" as const,
        link: i.meetLink?.startsWith("https://") ? i.meetLink : "/meetings",
      })),
  ];
  // The intro meeting is also on the shared calendar; show Roster's row once when it's the same time.
  const google2 = google.items.filter((g) => !roster.some((r) => r.kind === "intro" && r.start === g.start && /intro/i.test(g.title)));
  const items = [...google2, ...roster].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  return { calendar: google.state, email: google.email, items };
}
