/**
 * Owned by workstream: Email automation and intro meetings.
 * Public Booking Link page (/book/:token). No sign-in: new Scribes may not have
 * their work Google account yet. Shows the Admin's free slots and books one. Once booked it says
 * who they'll meet, the time in the visitor's own time zone too, and offers Add to calendar (PUB8).
 */
import { dateFormat } from "@scribe-ops/shared";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarCheck, Download, Video } from "lucide-react";
import type { PublicBooking } from "@scribe-ops/shared";
import { AddressMark } from "@/features/company/company";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useDocumentTitle } from "@/lib/use-document-title";
import { GoogleCalendarMark } from "@/components/ui/brand-marks";

export function BookingPage({ token }: { token: string }) {
  const booking = useQuery({
    queryKey: ["public-booking", token],
    queryFn: () => get<PublicBooking>(`/api/booking/public/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [picked, setPicked] = useState<string | null>(null);
  useDocumentTitle("Book your intro meeting");
  const book = useMutation({
    mutationFn: (startsAt: string) => post<{ ok: true; startsAt: string; meetLink: string | null }>(`/api/booking/public/${encodeURIComponent(token)}`, { startsAt }),
    onSettled: () => booking.refetch(),
  });

  const tz = booking.data?.timezone;
  const days = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!booking.data || !tz) return out;
    const dayFmt = dateFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz });
    for (const s of booking.data.slots) {
      const k = dayFmt.format(new Date(s));
      out.set(k, [...(out.get(k) ?? []), s]);
    }
    return out;
  }, [booking.data, tz]);
  const timeFmt = tz ? dateFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }) : null;
  const fullFmt = tz ? dateFormat("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" }) : null;

  const bookError =
    book.error instanceof ApiError
      ? (book.error.body as { error?: string } | null)?.error === "slot_taken"
        ? "That time was just taken. Choose another."
        : "That time couldn't be booked. Choose another time or try again."
      : book.error
        ? "That didn't work. Check your connection and try again."
        : null;

  return (
    <div className="bg-background min-h-svh">
      <header className="bg-card flex h-16 items-center justify-center border-b px-4">
        <AddressMark className="text-3xl" />
      </header>
      <main className="mx-auto w-full max-w-form p-4 md:p-8">
        {booking.isPending && <Skeleton className="h-40" />}
        {booking.isError && (
          <Card>
            <CardHeader>
              <CardTitle><h1>This link doesn't work anymore</h1></CardTitle>
              <CardDescription>A newer link may have replaced it. Reply to the email you got and ask for a new one.</CardDescription>
            </CardHeader>
          </Card>
        )}
        {booking.data && fullFmt && timeFmt && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg leading-snug">
                <h1>Hi {booking.data.firstName}, pick a time for your intro meeting</h1>
              </CardTitle>
              <CardDescription>
                {booking.data.meetingMinutes} minutes on Google Meet{booking.data.hostName ? ` with ${booking.data.hostName}` : ""}. Times are shown in{" "}
                {booking.data.timezone.replace(/_/g, " ")}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {booking.data.status === "booked" && booking.data.startsAt && (
                <Booked
                  startsAt={booking.data.startsAt}
                  minutes={booking.data.meetingMinutes}
                  timezone={booking.data.timezone}
                  host={booking.data.hostName ?? null}
                  meetLink={booking.data.meetLink}
                />
              )}
              {(booking.data.status === "done" || booking.data.status === "cancelled") && (
                <p className="text-sm">This meeting can't be booked anymore. If you still need one, reply to the email you got and ask for a new link.</p>
              )}
              {booking.data.status === "link_sent" && !booking.data.calendarConnected && (
                <p className="text-sm">Booking isn't available just yet. Check back later, or reply to the email you received.</p>
              )}
              {booking.data.status === "link_sent" && booking.data.calendarConnected && (
                <>
                  {days.size === 0 && <p className="text-sm">No free times right now. Check back tomorrow.</p>}
                  {[...days.entries()].map(([day, slots]) => (
                    <fieldset key={day} className="space-y-1.5">
                      <legend className="mb-1.5 text-sm font-medium">{day}</legend>
                      <div className="grid grid-cols-3 gap-inner sm:grid-cols-4">
                        {slots.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setPicked(s)}
                            aria-pressed={picked === s}
                            className={cn(
                              "h-10 rounded-control border px-3 text-sm tabular-nums transition-colors",
                              picked === s ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-accent",
                            )}
                          >
                            {timeFmt.format(new Date(s))}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                  {bookError && <p role="alert" className="text-destructive text-sm">{bookError}</p>}
                  <div className="bg-card sticky bottom-0 -mx-5 flex flex-wrap items-center justify-between gap-stack border-t px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                    <span className="text-sm" aria-live="polite">{picked ? fullFmt.format(new Date(picked)) : "Choose a time above"}</span>
                    <Button disabled={!picked} loading={book.isPending} onClick={() => picked && book.mutate(picked)}>
                      {book.isPending ? "Booking…" : "Book this time"}
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}

const visitorZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** An .ics file for the booked meeting, for Apple Calendar, Outlook and others. */
function icsUrl(startsAt: string, minutes: number, title: string, link: string | null): string {
  const z = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + minutes * 60_000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Roster//Intro meeting//EN",
    "BEGIN:VEVENT",
    `UID:${z(start)}-intro@roster`,
    `DTSTAMP:${z(new Date())}`,
    `DTSTART:${z(start)}`,
    `DTEND:${z(end)}`,
    `SUMMARY:${title}`,
    ...(link ? [`LOCATION:${link}`, `URL:${link}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join("\r\n"))}`;
}

function Booked({ startsAt, minutes, timezone, host, meetLink }: { startsAt: string; minutes: number; timezone: string; host: string | null; meetLink: string | null }) {
  const at = new Date(startsAt);
  const fmt = (tz: string) =>
    dateFormat("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" }).format(at);
  const mine = visitorZone();
  const differs = !!mine && fmt(mine) !== fmt(timezone);
  const title = host ? `Intro meeting with ${host}` : "Intro meeting";
  const end = new Date(at.getTime() + minutes * 60_000);
  const z = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${z(at)}/${z(end)}`, details: meetLink ?? "" })}`;
  return (
    <div className="space-y-3 rounded-control border p-4">
      <div className="flex items-center gap-stack font-medium">
        <CalendarCheck className="text-success size-5" aria-hidden /> You're booked
      </div>
      <dl className="space-y-1.5 text-sm">
        <div>
          <dt className="text-muted-foreground text-xs">When</dt>
          <dd>{fmt(differs ? mine : timezone)}</dd>
          {differs && <dd className="text-muted-foreground text-xs">That's {fmt(timezone)} for us.</dd>}
        </div>
        {host && (
          <div>
            <dt className="text-muted-foreground text-xs">Who you'll meet</dt>
            <dd>{host}</dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground text-xs">Next</dt>
          <dd>A calendar invite is on its way to your email. Join from the Google Meet link at the time above; it takes {minutes} minutes.</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-stack">
        {meetLink && (
          <Button size="sm" asChild>
            <a href={meetLink} target="_blank" rel="noreferrer">
              <Video /> Google Meet link
            </a>
          </Button>
        )}
        <Button variant="outline" size="sm" asChild>
          <a href={google} target="_blank" rel="noreferrer">
            <GoogleCalendarMark /> Add to Google Calendar
          </a>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <a href={icsUrl(startsAt, minutes, title, meetLink)} download="intro-meeting.ics">
            <Download /> Other calendars (.ics)
          </a>
        </Button>
      </div>
    </div>
  );
}
