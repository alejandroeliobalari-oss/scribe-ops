/**
 * Workstream 7 (docs/adr/0019): pages a Provider opens from a link, no sign-in.
 * /p/:token is their read-only upcoming schedule (PRO5); /pulse/:token is the monthly
 * one-question check-in about their scribe (PRO4). The token in the URL is the secret.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarDays, Star } from "lucide-react";
import type { PublicProviderSchedule, PublicPulse } from "@scribe-ops/shared";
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
        <BrandMark className="text-[1.75rem]" />
      </header>
      <main className="mx-auto w-full max-w-xl p-4 md:p-8">{children}</main>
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
              <h1>{q.data.providerName}: your scribes for the next two weeks</h1>
            </CardTitle>
            <CardDescription>From {q.data.orgName}. This page updates when the schedule changes.</CardDescription>
          </CardHeader>
          <CardContent>
            {q.data.shifts.length === 0 ? (
              <p className="text-muted-foreground text-sm">Nothing scheduled in the next two weeks.</p>
            ) : (
              <ul className="divide-y">
                {q.data.shifts.map((s) => {
                  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: s.timezone }).format(new Date(s.startsAt));
                  const tf = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: s.timezone });
                  return (
                    <li key={s.startsAt + s.siteName} className="flex items-start gap-3 py-2.5 text-sm">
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
    </Frame>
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
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-label={`${n} of 5`}
                      aria-pressed={rating === n}
                      onClick={() => setRating(n)}
                      className="focus-visible:ring-ring rounded-md p-1.5 focus-visible:ring-2 focus-visible:outline-none"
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
