/** Settings › Email: Google connection, automatic emails, Booking Link availability, recent emails. */
import { NativeSelect } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { tzLabel, tzOptions } from "@/lib/timezones";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, RefreshCw, TriangleAlert, Unplug } from "lucide-react";
import type { EmailSettingsInput, OutboxEmail } from "@scribe-ops/shared";
import { useEmailStatus } from "@/components/email/google-status";
import { SendTestButton } from "@/features/settings/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { API_URL, del, get, post, api } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

const CONNECT_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google connected. Emails now send from your Gmail." },
  denied: { ok: false, text: "Google access wasn't granted." },
  scopes: { ok: false, text: "Gmail permission wasn't granted. Connect again and allow every permission." },
  no_refresh_token: { ok: false, text: "Google didn't grant offline access. Connect again." },
  state: { ok: false, text: "The sign-in expired. Try again." },
  error: { ok: false, text: "Google returned an error. If your company's Google admin hasn't approved the app yet, ask them to." },
};

export function EmailSettingsSection() {
  return (
    <section className="space-y-4">
      <h2 className="text-title-card font-semibold">Email</h2>
      <GoogleConnectionCard />
      <EmailPreferencesCard />
      <OutboxCard />
    </section>
  );
}

function GoogleConnectionCard() {
  const status = useEmailStatus();
  const [params, setParams] = useSearchParams();
  const result = params.get("google");
  const msg = result ? CONNECT_MESSAGES[result] : undefined;
  const confirm = useConfirm();
  const disconnect = useMutation({ mutationFn: () => del("/api/email/google") });
  const google = status.data?.google;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Google account</CardTitle>
        <CardDescription>
          The app sends email from your work Gmail and reads your work calendar for Booking Links. Your company's Google Workspace admin may need to
          approve the app first.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {msg && (
          <Alert variant={msg.ok ? "default" : "warning"}>
            {msg.ok ? <CheckCircle2 /> : <TriangleAlert />}
            <AlertDescription>
              <span>
                {msg.text}{" "}
                <button type="button" className="text-muted-foreground underline" onClick={() => setParams({})}>
                  Dismiss
                </button>
              </span>
            </AlertDescription>
          </Alert>
        )}
        {status.isPending && <Skeleton className="h-6 w-64" />}
        {status.data &&
          (google ? (
            <div className="flex flex-wrap items-center justify-between gap-stack">
              <div className="text-sm">
                <div className="flex items-center gap-stack">
                  <span className="font-medium">{google.email}</span>
                  {google.missingScopes.length ? <Badge variant="warning">Missing permissions</Badge> : <Badge variant="success">Connected</Badge>}
                </div>
                {google.missingScopes.length > 0 && (
                  <div className="text-muted-foreground text-xs">Reconnect and allow: {google.missingScopes.map((s) => s.split("/").pop()).join(", ")}</div>
                )}
              </div>
              <div className="flex gap-stack">
                <Button variant="outline" asChild>
                  <a href={`${API_URL}/api/email/google/connect`}>
                    <RefreshCw /> Reconnect
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  loading={disconnect.isPending}
                  onClick={async () =>
                    (await confirm({
                      title: "Disconnect Google?",
                      description: "Emails will open as Gmail drafts for you to send, and Booking Links stop showing your free times.",
                      confirmLabel: "Disconnect Google",
                      destructive: true,
                    })) && disconnect.mutate()
                  }
                >
                  <Unplug /> Disconnect
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-stack">
              <p className="text-sm">Not connected. Emails open as prefilled Gmail drafts, and automatic emails wait below.</p>
              <Button asChild>
                <a href={`${API_URL}/api/email/google/connect`}>Connect Google</a>
              </Button>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const hourLabel = (h: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(new Date(2027, 0, 1, h));

function EmailPreferencesCard() {
  const status = useEmailStatus();
  const [form, setForm] = useState<EmailSettingsInput | null>(null);
  const saved = status.data?.settings;
  useEffect(() => {
    if (saved) setForm(saved);
  }, [saved]);
  const save = useMutation({ mutationFn: (s: EmailSettingsInput) => api<EmailSettingsInput>("/api/email/settings", { method: "PUT", body: JSON.stringify(s) }) });

  if (!form) return <Skeleton className="h-40" />;
  const set = <K extends keyof EmailSettingsInput>(k: K, v: EmailSettingsInput[K]) => setForm({ ...form, [k]: v });
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const hoursInvalid = form.bookingStartTime >= form.bookingEndTime;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatic emails and Booking Links</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-3">
          <ToggleRow
            label="Provider Notices"
            hint="Email a Provider when the Scribe on their Shift changes, or when a Shift in the next 14 days has no Scribe."
            checked={form.providerNoticesOn}
            onChange={(v) => set("providerNoticesOn", v)}
          />
          <ToggleRow
            label="Shift Reminders"
            hint="Email each Scribe's personal address the day before their Shift."
            checked={form.shiftRemindersOn}
            onChange={(v) => set("shiftRemindersOn", v)}
          />
          <ToggleRow
            label="Pickup emails"
            hint="When a Scribe gets a shift they picked up in the scribe portal, confirm it to them and tell the Scribe who posted it."
            checked={form.pickupEmailsOn}
            onChange={(v) => set("pickupEmailsOn", v)}
          />
          {/* STG9 (W8): see a sample before scribes and providers do. */}
          <div className="flex flex-wrap items-center gap-stack text-sm">
            <span className="text-muted-foreground">See a sample Shift Reminder</span>
            <SendTestButton what="Shift Reminder" title="Your shift tomorrow" body="Tomorrow 8:00 AM to 5:00 PM at North Clinic with Dr. Patel. Reply if you can't make it." />
          </div>
          {form.shiftRemindersOn && (
            <div className="flex flex-wrap items-center gap-stack pl-1 text-sm">
              <Label htmlFor="reminder-hour">Send reminders from</Label>
              <NativeSelect id="reminder-hour" value={form.reminderHour} onChange={(e) => set("reminderHour", Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </NativeSelect>
              <span className="text-muted-foreground">the day before, site time</span>
            </div>
          )}
        </div>

        <div className="space-y-3 border-t pt-4">
          <div className="text-sm font-medium">Booking Link availability</div>
          <ToggleGroup aria-label="Days you take intro meetings" className="w-full sm:w-fit [&>button]:flex-1 sm:[&>button]:w-12">
            {WEEKDAYS.map((d, i) => {
              const on = form.bookingWeekdays.includes(i);
              return (
                <ToggleGroupItem
                  key={d}
                  pressed={on}
                  onClick={() =>
                    set("bookingWeekdays", on ? form.bookingWeekdays.filter((x) => x !== i) : [...form.bookingWeekdays, i].sort())
                  }
                >
                  {d}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
          {form.bookingWeekdays.length === 0 && <p className="text-warning-foreground text-xs">Pick at least one day.</p>}
          {hoursInvalid && <p className="text-warning-foreground text-xs">“Until” has to be later than “From”.</p>}
          <div className="grid gap-stack sm:grid-cols-3">
            <Field label="From" id="bk-start">
              <Input id="bk-start" type="time" value={form.bookingStartTime} onChange={(e) => set("bookingStartTime", e.target.value)} aria-invalid={hoursInvalid} />
            </Field>
            <Field label="Until" id="bk-end">
              <Input id="bk-end" type="time" value={form.bookingEndTime} onChange={(e) => set("bookingEndTime", e.target.value)} aria-invalid={hoursInvalid} />
            </Field>
            <Field label="Time zone" id="bk-tz">
              <NativeSelect id="bk-tz" className="w-full" value={form.bookingTimezone} onChange={(e) => set("bookingTimezone", e.target.value)}>
                {tzOptions(form.bookingTimezone).map((tz) => (
                  <option key={tz} value={tz}>{tzLabel(tz)}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Meeting length (minutes)" id="bk-len">
              <Input id="bk-len" type="number" min={10} max={180} step={5} value={form.meetingMinutes} onChange={(e) => set("meetingMinutes", Number(e.target.value))} />
            </Field>
            <Field label="Days ahead to offer" id="bk-horizon">
              <Input id="bk-horizon" type="number" min={1} max={60} value={form.bookingHorizonDays} onChange={(e) => set("bookingHorizonDays", Number(e.target.value))} />
            </Field>
            <Field label="Minimum notice (hours)" id="bk-notice">
              <Input
                id="bk-notice"
                type="number"
                min={0}
                max={168}
                value={form.bookingMinNoticeHours}
                onChange={(e) => set("bookingMinNoticeHours", Number(e.target.value))}
              />
            </Field>
          </div>
          {hoursInvalid && <p className="text-destructive text-sm">“Until” must be after “From”.</p>}
        </div>

        <div className="flex items-center gap-stack">
          <Button onClick={() => save.mutate(form)} disabled={!dirty || hoursInvalid || form.bookingWeekdays.length === 0} loading={save.isPending}>
            {dirty ? "Save changes" : "Saved"}
          </Button>
          {dirty && (
            <Button variant="ghost" onClick={() => saved && setForm(saved)}>
              Discard changes
            </Button>
          )}
          {save.isError && <span role="alert" className="text-destructive text-sm">Couldn't save. Check the numbers and try again.</span>}
        </div>
      </CardContent>
    </Card>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-group">
      <div>
        <div className="text-sm font-medium" id={`${id}-label`}>{label}</div>
        <div className="text-muted-foreground text-sm" id={`${id}-hint`}>{hint}</div>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} />
    </div>
  );
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

const KIND_LABEL: Record<OutboxEmail["kind"], string> = {
  manual: "Manual",
  provider_notice: "Provider Notice",
  shift_reminder: "Shift Reminder",
  booking_invite: "Booking Link",
  pickup_email: "Pickup email",
  segment_message: "Message to scribes",
  provider_pulse: "Provider pulse",
  scribe_intro: "Scribe intro to a provider",
  provider_preview: "Weekly preview",
  clinic_notice: "Clinic notice",
  notification: "Notification",
  open_shift_digest: "Open shift digest",
  briefing: "Monday briefing",
  leadership_report: "Monthly report",
  weekly_schedule: "Sunday schedule email",
};
const STATUS_BADGE: Record<OutboxEmail["status"], { label: string; variant: "success" | "warning" | "destructive" | "secondary" | "outline" }> = {
  sent: { label: "Sent", variant: "success" },
  needs_manual: { label: "Waiting for you", variant: "warning" },
  opened_manually: { label: "Opened in Gmail", variant: "secondary" },
  failed: { label: "Failed", variant: "destructive" },
  dismissed: { label: "Dismissed", variant: "outline" },
  bounced: { label: "Bounced", variant: "destructive" },
};

function OutboxCard() {
  const outbox = useQuery({ queryKey: liveKey("email", "outbox"), queryFn: () => get<OutboxEmail[]>("/api/email/outbox") });
  const opened = useMutation({ mutationFn: (id: string) => post(`/api/email/outbox/${id}/opened`) });
  const dismiss = useMutation({ mutationFn: (id: string) => post(`/api/email/outbox/${id}/dismiss`) });
  const retry = useMutation({ mutationFn: (id: string) => post(`/api/email/outbox/${id}/retry`) });
  const waiting = outbox.data?.filter((e) => e.status === "needs_manual" || e.status === "failed") ?? [];

  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Recent emails</CardTitle>
        <CardDescription>
          {waiting.length > 0 ? `${waiting.length} waiting for you. Open each in Gmail and press Send, or retry once Google is connected.` : "The last 100 emails the app sent or prepared."}
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y border-t px-0">
        {outbox.isPending && <Skeleton className="m-4 h-6" />}
        {outbox.data?.length === 0 && <p className="px-5 py-4 text-sm">No emails yet. Provider Notices, Shift Reminders and Booking Links show up here once they go out.</p>}
        {outbox.data?.map((e) => {
          const s = STATUS_BADGE[e.status];
          return (
            <div key={e.id} className="flex flex-wrap items-center justify-between gap-stack px-5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-stack text-sm">
                  <span className="truncate font-medium">{e.subject}</span>
                  <Badge variant={s.variant}>{s.label}</Badge>
                </div>
                <div className="text-muted-foreground truncate text-xs">
                  {KIND_LABEL[e.kind]} · to {e.toName ? `${e.toName} <${e.toEmail}>` : e.toEmail} · {new Date(e.sentAt ?? e.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  {e.status === "failed" && e.error ? ` · ${e.error}` : ""}
                </div>
              </div>
              {(e.status === "needs_manual" || e.status === "failed") && (
                <div className="flex gap-inner">
                  <Button size="sm" variant="outline" asChild>
                    <a href={e.composeUrl} target="_blank" rel="noreferrer" onClick={() => opened.mutate(e.id)}>
                      <ExternalLink /> Open in Gmail
                    </a>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => retry.mutate(e.id)} loading={retry.isPending && retry.variables === e.id}>
                    Retry
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => dismiss.mutate(e.id)}>
                    Dismiss
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
