/**
 * Workstream 7 (docs/adr/0019): pages a Provider opens from a link, no sign-in.
 * /p/:token is their read-only upcoming schedule (PRO5), leading with today's scribe (PUB9); /pulse/:token is the monthly
 * one-question check-in about their scribe (PRO4). The token in the URL is the secret.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays, Star, UserRound } from "lucide-react";
import type { PublicProviderSchedule, PublicPulse, PublicRateable } from "@scribe-ops/shared";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, get, post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useDocumentTitle } from "@/lib/use-document-title";

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background min-h-svh">
      <header className="bg-card flex h-16 items-center justify-center border-b px-4">
        <BrandMark className="text-3xl" />
      </header>
      <main className="mx-auto w-full max-w-form p-4 md:p-8">{children}</main>
    </div>
  );
}

function DeadLink() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1>This link doesn't work anymore</h1>
        </CardTitle>
        <CardDescription>A newer link may have replaced it. Ask your scribe team for a new one.</CardDescription>
      </CardHeader>
    </Card>
  );
}

export function ProviderSchedulePage({ token }: { token: string }) {
  useDocumentTitle("Your scribe schedule");
  const q = useQuery({
    queryKey: ["public-provider", token],
    queryFn: () => get<PublicProviderSchedule>(`/api/public/provider/${encodeURIComponent(token)}`),
    retry: false,
  });
  return (
    <Frame>
      {q.isPending && <Skeleton className="h-40" />}
      {q.isError && <DeadLink />}
      {q.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">
              <h1>{q.data.providerName}: your scribes</h1>
            </CardTitle>
            <CardDescription>Today and the next two weeks, from {q.data.orgName}. This page updates when the schedule changes.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Today shifts={q.data.shifts} />
            {q.data.shifts.length === 0 ? (
              <p className="text-sm">Nothing scheduled in the next two weeks.</p>
            ) : (
              <ul className="divide-y">
                {q.data.shifts.map((s) => {
                  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: s.timezone }).format(new Date(s.startsAt));
                  const tf = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: s.timezone });
                  return (
                    <li key={s.startsAt + s.siteName} className="flex items-start gap-stack py-row text-sm">
                      <CalendarDays className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">
                          {day}, {tf.format(new Date(s.startsAt))} – {tf.format(new Date(s.endsAt))}
                        </div>
                        <div className="text-muted-foreground text-xs">{s.siteName}</div>
                      </div>
                      <div className={cn("text-right text-sm", !s.scribeName && "text-muted-foreground")}>{s.scribeName ?? "Being arranged"}</div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
      {q.data && <RateScribes token={token} />}
    </Frame>
  );
}

/** PUB9: "Your scribe today: Sam Rivera, 8:00 AM", before the week. */
function Today({ shifts }: { shifts: PublicProviderSchedule["shifts"] }) {
  const dayOf = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  const today = shifts.filter((s) => dayOf(s.startsAt, s.timezone) === dayOf(new Date().toISOString(), s.timezone) && Date.parse(s.endsAt) > Date.now());
  return (
    <section aria-labelledby="today-title" className="selected rounded-card border border-brand/40 p-4">
      <h2 id="today-title" className="text-brand text-xs font-semibold">
        Today
      </h2>
      {today.length === 0 ? (
        <p className="mt-1 text-sm">No scribe scheduled with you for the rest of today.</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {today.map((s) => {
            const tf = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: s.timezone });
            return (
              <li key={s.startsAt + s.siteName} className="flex items-start gap-stack">
                <UserRound className="text-muted-foreground mt-1 size-4 shrink-0" aria-hidden />
                <div>
                  <p className="text-base font-semibold">
                    {s.scribeName ? `Your scribe today: ${s.scribeName}, ${tf.format(new Date(s.startsAt))}` : `Being arranged for ${tf.format(new Date(s.startsAt))}`}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {tf.format(new Date(s.startsAt))} – {tf.format(new Date(s.endsAt))} · {s.siteName}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * PEO4 (workstream 5, docs/adr/0029): one tap to rate each scribe who worked with this provider
 * in the last 7 days. First names only; the page never carries Roster ids. They can change a
 * rating during the week.
 */
function RateScribes({ token }: { token: string }) {
  const q = useQuery({
    queryKey: ["public-ratings", token],
    queryFn: () => get<PublicRateable[]>(`/api/public/ratings/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [given, setGiven] = useState<Record<string, number>>({});
  const [comment, setComment] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: (b: { ref: string; rating: number; comment?: string }) => post(`/api/public/ratings/${encodeURIComponent(token)}`, b),
  });
  if (!q.data?.length) return null;
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-lg">
          <h2>How did your scribes do this week?</h2>
        </CardTitle>
        <CardDescription>One tap each. Only the scribe team sees it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {q.data.map((s) => {
          const rating = given[s.ref] ?? s.rating ?? 0;
          const saved = s.ref in given ? send.isSuccess || send.isPending : s.rating != null;
          return (
            <fieldset key={s.ref} className="space-y-2">
              <legend className="text-sm font-medium">
                {s.firstName} <span className="text-muted-foreground font-normal">· {s.shifts} shift{s.shifts === 1 ? "" : "s"}</span>
              </legend>
              <div className="flex items-center gap-inner">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`Rate ${s.firstName} ${n} of 5`}
                    aria-pressed={rating === n}
                    onClick={() => {
                      setGiven((g) => ({ ...g, [s.ref]: n }));
                      send.mutate({ ref: s.ref, rating: n, comment: comment[s.ref]?.trim() || undefined });
                    }}
                    className="rounded-control p-1.5"
                  >
                    <Star className={cn("size-7", n <= rating ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden />
                  </button>
                ))}
                {saved && rating > 0 && <span className="text-muted-foreground ml-2 text-xs">Saved</span>}
              </div>
              {rating > 0 && rating <= 3 && (
                <div className="space-y-1">
                  <Label htmlFor={`rc-${s.ref}`}>What could be better? (optional)</Label>
                  <Textarea
                    id={`rc-${s.ref}`}
                    rows={2}
                    maxLength={300}
                    value={comment[s.ref] ?? ""}
                    onChange={(e) => setComment((c) => ({ ...c, [s.ref]: e.target.value }))}
                    onBlur={() => comment[s.ref]?.trim() && send.mutate({ ref: s.ref, rating, comment: comment[s.ref]!.trim() })}
                  />
                  <p className="text-muted-foreground text-xs">Please don't include patient names or details.</p>
                </div>
              )}
            </fieldset>
          );
        })}
        {send.isError && (
          <p className="text-destructive text-sm" role="alert">
            {send.error instanceof ApiError && send.error.status === 422 ? "That looks like patient information. Please remove it and try again." : "Couldn't save. Please try again."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function PulsePage({ token }: { token: string }) {
  useDocumentTitle("How is your scribe doing?");
  const q = useQuery({
    queryKey: ["public-pulse", token],
    queryFn: () => get<PublicPulse>(`/api/public/pulse/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const send = useMutation({ mutationFn: () => post(`/api/public/pulse/${encodeURIComponent(token)}`, { rating, comment: comment.trim() || undefined }) });
  const patientInfo = send.error instanceof ApiError && send.error.status === 422;
  const done = send.isSuccess || q.data?.answered || (send.error instanceof ApiError && send.error.status === 409);
  return (
    <Frame>
      {q.isPending && <Skeleton className="h-40" />}
      {q.isError && <DeadLink />}
      {q.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg leading-snug">
              <h1>{done ? "Thank you" : `${q.data.providerName}, how has scribe support been this month?`}</h1>
            </CardTitle>
            <CardDescription>{done ? `Your answer went to the ${q.data.orgName} team.` : `One question from ${q.data.orgName}. It takes ten seconds.`}</CardDescription>
          </CardHeader>
          {!done && (
            <CardContent className="space-y-4">
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Rate it from 1 (poor) to 5 (excellent)</legend>
                <div className="flex gap-inner">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-label={`${n} of 5`}
                      aria-pressed={rating === n}
                      onClick={() => setRating(n)}
                      className="rounded-control p-1.5"
                    >
                      <Star className={cn("size-8", n <= rating ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden />
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <Label htmlFor="pulse-comment">Anything we should know? (optional)</Label>
                <Textarea id="pulse-comment" value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} rows={3} />
                <p className="text-muted-foreground text-xs">Please don't include patient names or details.</p>
              </div>
              {send.isError && (
                <p className="text-destructive text-sm" role="alert">
                  {patientInfo ? "That looks like patient information. Please remove it and try again." : "Something went wrong. Please try again."}
                </p>
              )}
              <Button disabled={!rating || send.isPending} onClick={() => send.mutate()}>
                Send
              </Button>
            </CardContent>
          )}
        </Card>
      )}
    </Frame>
  );
}

/** Site Emergency (COM1, docs/adr/0026): a Provider confirms they got the "site closed today" notice. */
export function EmergencyPage({ token }: { token: string }) {
  useDocumentTitle("Site closed today");
  const path = `/api/public/emergency/${encodeURIComponent(token)}`;
  const q = useQuery({
    queryKey: ["public-emergency", token],
    queryFn: () => get<{ siteName: string; date: string; message: string; providerName: string; readAt: string | null }>(path),
    retry: false,
  });
  // A POST, not the page load: email scanners open links, and that mustn't count as read.
  const ack = useMutation({ mutationFn: () => post(path, {}) });
  const done = ack.isSuccess || !!q.data?.readAt;
  const day = q.data
    ? new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${q.data.date}T12:00:00Z`))
    : "";
  return (
    <Frame>
      {q.isPending && <Skeleton className="h-40" />}
      {q.isError && <DeadLink />}
      {q.data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg leading-snug">
              <h1>
                {q.data.siteName} is closed {day}
              </h1>
            </CardTitle>
            <CardDescription>For {q.data.providerName}. Your scribe shifts there are cancelled for the day.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm whitespace-pre-wrap">{q.data.message}</p>
            {done ? (
              <p className="text-success text-sm font-medium" role="status">
                Thanks. The scribe team can see you got this.
              </p>
            ) : (
              <Button className="w-full sm:w-auto" loading={ack.isPending} onClick={() => ack.mutate()}>
                I got this
              </Button>
            )}
            {ack.isError && <p className="text-destructive text-sm">Couldn't send. Try again.</p>}
          </CardContent>
        </Card>
      )}
    </Frame>
  );
}
