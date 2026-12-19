/**
 * Owned by workstream: Email automation and intro meetings.
 * Intro Meetings: send a Booking Link to a new Scribe and follow the booking.
 */
import { dateFormat } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, Check, Copy, ExternalLink, Link2, Video, X } from "lucide-react";
import type { CreateBookingLinkResult, EmailRecipient, IntroMeeting } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { GoogleStatusBanner } from "@/components/email/google-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const STATUS: Record<IntroMeeting["status"], { label: string; variant: "secondary" | "success" | "outline" | "warning" }> = {
  link_sent: { label: "Link sent", variant: "warning" },
  booked: { label: "Booked", variant: "success" },
  done: { label: "Done", variant: "secondary" },
  cancelled: { label: "Cancelled", variant: "outline" },
};

const when = (iso: string) =>
  dateFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export function MeetingsPage() {
  const meetings = useQuery({ queryKey: liveKey("intro_meeting"), queryFn: () => get<IntroMeeting[]>("/api/booking") });
  const people = useQuery({ queryKey: liveKey("scribe", "booking-recipients"), queryFn: () => get<EmailRecipient[]>("/api/email/recipients") });
  const scribes = people.data?.filter((p) => p.type === "scribe") ?? [];
  const [scribeId, setScribeId] = useState("");
  const confirm = useConfirm();
  const toast = useToast();
  const create = useMutation({ mutationFn: (id: string) => post<CreateBookingLinkResult>("/api/booking", { scribeId: id }) });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/api/booking/${id}/cancel`), onSuccess: () => toast("Meeting cancelled.") });
  const done = useMutation({ mutationFn: (id: string) => post(`/api/booking/${id}/done`), onSuccess: () => toast("Meeting marked as done.") });

  const upcoming = meetings.data?.filter((m) => m.status === "link_sent" || m.status === "booked") ?? [];
  const past = meetings.data?.filter((m) => m.status === "done" || m.status === "cancelled") ?? [];

  return (
    <div className="space-y-4">
      <PageHeader title="Meetings" description="Send your booking link to new scribes and see the intro meetings they book." />
      <GoogleStatusBanner calendar />

      <Card>
        <CardHeader>
          <CardTitle>Send a booking link</CardTitle>
          <CardDescription>The scribe gets an email at their personal address and picks a time from your free calendar slots.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="flex flex-col gap-stack sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (scribeId) create.mutate(scribeId);
            }}
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="booking-scribe">Scribe</Label>
              <NativeSelect className="w-full" id="booking-scribe" value={scribeId} onChange={(e) => setScribeId(e.target.value)}>
                <option value="">Choose a scribe</option>
                {scribes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.email ? "" : " (no personal email)"}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button type="submit" disabled={!scribeId} loading={create.isPending}>
              <Link2 /> {create.isPending ? "Sending…" : "Send booking link"}
            </Button>
          </form>
          {create.data && <CreatedLink result={create.data} />}
          {create.isError && <p role="alert" className="text-destructive text-sm">Couldn't create the booking link. Try again.</p>}
        </CardContent>
      </Card>

      <section className="space-y-2">
        <h2 className="text-title-card font-semibold">Upcoming</h2>
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {meetings.isPending && <Skeleton className="m-4 h-6" />}
            {meetings.isError && <QueryError message="Couldn't load meetings." onRetry={() => meetings.refetch()} />}
            {meetings.data && upcoming.length === 0 && (
              <EmptyState icon={CalendarClock} title="No meetings coming up">Send a booking link above when a new scribe joins.</EmptyState>
            )}
            {upcoming.map((m) => (
              <MeetingRow
                key={m.id}
                m={m}
                onCancel={async () =>
                  (await confirm({
                    title: `Cancel the intro meeting with ${m.scribeName}?`,
                    description: "Their booking link stops working.",
                    confirmLabel: "Cancel meeting",
                    cancelLabel: "Keep meeting",
                    destructive: true,
                  })) && cancel.mutate(m.id)
                }
                onDone={() => done.mutate(m.id)}
              />
            ))}
          </CardContent>
        </Card>
      </section>

      {past.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-title-card font-semibold">Past</h2>
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {past.map((m) => (
                <MeetingRow key={m.id} m={m} />
              ))}
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}

function MeetingRow({ m, onCancel, onDone }: { m: IntroMeeting; onCancel?: () => void; onDone?: () => void }) {
  const s = STATUS[m.status];
  return (
    <div className="flex flex-wrap items-center justify-between gap-stack px-4 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-stack">
          <span className="font-medium">{m.scribeName}</span>
          <Badge variant={s.variant}>{s.label}</Badge>
        </div>
        <div className="text-muted-foreground text-xs">
          {m.startsAt ? when(m.startsAt) : `Link created ${when(m.createdAt)}`}
          {m.scribeEmail ? ` · ${m.scribeEmail}` : ""}
        </div>
      </div>
      <div className="flex gap-inner">
        {m.meetLink && m.status === "booked" && (
          <Button size="sm" variant="outline" asChild>
            <a href={m.meetLink} target="_blank" rel="noreferrer">
              <Video /> Meet
            </a>
          </Button>
        )}
        {onDone && m.status === "booked" && (
          <Button size="sm" variant="ghost" onClick={onDone}>
            <Check /> Done
          </Button>
        )}
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel} aria-label={`Cancel meeting with ${m.scribeName}`}>
            <X /> Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

function CreatedLink({ result }: { result: CreateBookingLinkResult }) {
  const [copied, setCopied] = useState(false);
  const { email } = result;
  return (
    <div className="space-y-2 rounded-control border p-3">
      <div className="flex gap-stack">
        <Input readOnly value={result.bookingUrl} onFocus={(e) => e.target.select()} aria-label="Booking link" />
        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(result.bookingUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          <Copy /> {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {email.status === "sent" && <p className="text-success text-sm">Emailed to {result.meeting.scribeName}.</p>}
      {email.status === "needs_manual" && email.composeUrl && (
        <Alert variant="warning">
          <AlertDescription>
            <span>
              Google isn't connected, so the email wasn't sent.{" "}
              <a href={email.composeUrl} target="_blank" rel="noreferrer" className="text-link inline-flex items-center gap-inner underline underline-offset-4">
                Open it in Gmail <ExternalLink className="size-3" />
              </a>
            </span>
          </AlertDescription>
        </Alert>
      )}
      {(email.status === "skipped" || email.status === "failed") && email.error && (
        <Alert variant="warning">
          <AlertDescription>{email.error}</AlertDescription>
        </Alert>
      )}
      <p className="text-muted-foreground text-xs">This link is shown once. Creating a new link for the same scribe replaces it.</p>
    </div>
  );
}
