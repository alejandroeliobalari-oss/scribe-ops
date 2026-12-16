/** Google Calendar calls for Intro Meetings, as the Admin. */
import type { Bindings } from "../env";
import { googleFetch } from "../google/token";
import type { Interval } from "./slots";

const CAL = "https://www.googleapis.com/calendar/v3";

export async function getBusy(env: Bindings, orgId: string, timeMin: string, timeMax: string): Promise<Interval[]> {
  const res = await googleFetch(env, orgId, `${CAL}/freeBusy`, {
    method: "POST",
    body: JSON.stringify({ timeMin, timeMax, items: [{ id: "primary" }] }),
  });
  const json = (await res.json()) as { calendars?: Record<string, { busy?: { start: string; end: string }[] }> };
  const busy = json.calendars?.primary?.busy ?? [];
  return busy.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
}

export interface IntroEventInput {
  requestId: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  attendeeEmail: string;
  attendeeName: string;
  summary: string;
  description: string;
}

/** Creates the event with a Google Meet link; Google emails the calendar invite to the Scribe. */
export async function createIntroEvent(env: Bindings, orgId: string, input: IntroEventInput): Promise<{ id: string; meetLink: string | null }> {
  const res = await googleFetch(env, orgId, `${CAL}/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all`, {
    method: "POST",
    body: JSON.stringify({
      summary: input.summary,
      description: input.description,
      start: { dateTime: input.startsAt, timeZone: input.timeZone },
      end: { dateTime: input.endsAt, timeZone: input.timeZone },
      attendees: [{ email: input.attendeeEmail, displayName: input.attendeeName }],
      conferenceData: { createRequest: { requestId: input.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
    }),
  });
  const ev = (await res.json()) as {
    id: string;
    hangoutLink?: string;
    conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] };
  };
  const video = ev.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri;
  return { id: ev.id, meetLink: ev.hangoutLink ?? video ?? null };
}

export async function deleteEvent(env: Bindings, orgId: string, eventId: string): Promise<void> {
  await googleFetch(env, orgId, `${CAL}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=all`, { method: "DELETE" });
}
