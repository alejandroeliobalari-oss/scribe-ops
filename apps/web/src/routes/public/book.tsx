/**
 * Owned by workstream: Email automation and intro meetings.
 * Public Booking Link page (/book/:token). No sign-in: new Scribes may not have
 * their work Google account yet. Shows the Admin's free slots and books one.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarCheck, Video } from "lucide-react";
import type { PublicBooking } from "@scribe-ops/shared";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, post } from "@/lib/api";
import { cn } from "@/lib/utils";

export function BookingPage({ token }: { token: string }) {
  const booking = useQuery({
    queryKey: ["public-booking", token],
    queryFn: () => get<PublicBooking>(`/api/booking/public/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [picked, setPicked] = useState<string | null>(null);
  const book = useMutation({
    mutationFn: (startsAt: string) => post<{ ok: true; startsAt: string; meetLink: string | null }>(`/api/booking/public/${encodeURIComponent(token)}`, { startsAt }),
    onSettled: () => booking.refetch(),
  });

  const tz = booking.data?.timezone;
  const days = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!booking.data || !tz) return out;
    const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: tz });
    for (const s of booking.data.slots) {
      const k = dayFmt.format(new Date(s));
      out.set(k, [...(out.get(k) ?? []), s]);
    }
    return out;
  }, [booking.data, tz]);
  const timeFmt = tz ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }) : null;
  const fullFmt = tz ? new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" }) : null;

  const bookError =
    book.error instanceof ApiError
      ? (book.error.body as { error?: string } | null)?.error === "slot_taken"
        ? "That time was just taken. Please pick another."
        : "Something went wrong booking that time. Please try again."
      : book.error
        ? "Something went wrong. Please try again."
        : null;

  return (
    <div className="bg-background min-h-svh">
      <header className="bg-card flex h-16 items-center justify-center border-b px-4">
        <BrandMark />
      </header>
      <main className="mx-auto w-full max-w-xl p-4 md:p-8">
        {booking.isPending && <Skeleton className="h-40" />}
        {booking.isError && (
          <Card>
            <CardHeader>
              <CardTitle>This link isn't valid</CardTitle>
              <CardDescription>It may have been replaced by a newer link. Ask your manager to send you a new one.</CardDescription>
            </CardHeader>
          </Card>
        )}
        {booking.data && fullFmt && timeFmt && (
          <Card>
            <CardHeader>
              <CardTitle>Hi {booking.data.firstName}, pick a time for your intro meeting</CardTitle>
              <CardDescription>
                {booking.data.meetingMinutes} minutes on Google Meet. Times are shown in {booking.data.timezone.replace(/_/g, " ")}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {booking.data.status === "booked" && booking.data.startsAt && (
                <div className="space-y-2 rounded-md border p-4">
                  <div className="flex items-center gap-2 font-medium">
                    <CalendarCheck className="text-success size-5" /> You're booked
                  </div>
                  <div className="text-sm">{fullFmt.format(new Date(booking.data.startsAt))}</div>
                  <div className="text-muted-foreground text-sm">A calendar invite is on its way to your email.</div>
                  {booking.data.meetLink && (
                    <Button variant="outline" size="sm" asChild>
                      <a href={booking.data.meetLink} target="_blank" rel="noreferrer">
                        <Video /> Google Meet link
                      </a>
                    </Button>
                  )}
                </div>
              )}
              {(booking.data.status === "done" || booking.data.status === "cancelled") && (
                <p className="text-muted-foreground text-sm">This meeting is no longer open for booking. Ask your manager for a new link if you need one.</p>
              )}
              {booking.data.status === "link_sent" && !booking.data.calendarConnected && (
                <p className="text-muted-foreground text-sm">Booking isn't available just yet. Please check back later or reply to the email you received.</p>
              )}
              {booking.data.status === "link_sent" && booking.data.calendarConnected && (
                <>
                  {days.size === 0 && <p className="text-muted-foreground text-sm">No free times right now. Please check back tomorrow.</p>}
                  {[...days.entries()].map(([day, slots]) => (
                    <div key={day} className="space-y-1.5">
                      <div className="text-sm font-medium">{day}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {slots.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setPicked(s)}
                            aria-pressed={picked === s}
                            className={cn(
                              "h-8 rounded-md border px-3 text-sm",
                              picked === s ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent",
                            )}
                          >
                            {timeFmt.format(new Date(s))}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {bookError && <p className="text-destructive text-sm">{bookError}</p>}
                  <div className="bg-card sticky bottom-0 flex items-center justify-between gap-3 border-t pt-3">
                    <span className="text-sm">{picked ? fullFmt.format(new Date(picked)) : "Pick a time above"}</span>
                    <Button disabled={!picked || book.isPending} onClick={() => picked && book.mutate(picked)}>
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
