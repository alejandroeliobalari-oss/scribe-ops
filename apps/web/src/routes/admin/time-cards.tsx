/**
 * Time card corrections (docs/adr/0018): what scribes sent from the portal for past shifts.
 * Chief Scribes see the ones for their Divisions' Providers; senior roles see all. Approve or
 * deny each, with an optional note back. Late ones (sent after the pay period's 11:59 pm
 * cutoff) need a historical time card correction in Workday (Ale, 2026-12-17). Reminder
 * timing is at the end, for managers with the settings permission.
 */
import { useEffect, useState } from "react";
import { AlarmClock, Check, Clock, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LATE_CORRECTION_MESSAGE,
  TIME_CARD_REASON_LABEL,
  TIME_CARD_STATUS_LABEL,
  type PayPeriodCutoff,
  type TimeCardCorrectionView,
  type TimeCardSettings,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDay } from "@/features/calendar/lib";
import { api, get, post } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { patientInfoMessage } from "@/lib/patient-info";

type Filter = "pending" | "decided" | "all";
const day = (d: string) => formatDay(d, { weekday: "short", month: "short", day: "numeric" });
const hm = (t: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`2000-01-01T${t}:00Z`));
const fmtH = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

export function TimeCardsPage() {
  const [filter, setFilter] = useState<Filter>("pending");
  const q = useQuery({ queryKey: liveKey("time_card", "list", filter), queryFn: () => get<TimeCardCorrectionView[]>(`/api/time-cards?status=${filter}`) });
  const settings = useQuery({ queryKey: liveKey("time_card", "settings"), queryFn: () => get<TimeCardSettings & { period: PayPeriodCutoff }>("/api/time-cards/settings") });
  const period = settings.data?.period;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Time card corrections"
        description={
          <>
            Scribes send these from the portal when a clock-in or clock-out was missed or wrong. Each goes to the chief scribe of the provider's division.
            {period && (
              <>
                {" "}
                This pay period ({day(period.start)} to {day(period.end)}) closes {day(period.end)} at 11:59 pm.
              </>
            )}
          </>
        }
      />
      <ToggleGroup aria-label="Show">
        {(
          [
            ["pending", "Waiting"],
            ["decided", "Decided"],
            ["all", "All"],
          ] as const
        ).map(([v, l]) => (
          <ToggleGroupItem key={v} pressed={filter === v} onClick={() => setFilter(v)}>
            {l}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't load time card corrections." onRetry={() => q.refetch()} />
        </Card>
      ) : !q.data.length ? (
        <Card>
          <EmptyState icon={Clock} title={filter === "pending" ? "Nothing waiting" : "No corrections yet"}>
            Scribes are reminded 2 days before each pay period closes and on the morning it closes.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-2">
          {q.data.map((c) => (
            <CorrectionRow key={c.id} c={c} />
          ))}
        </div>
      )}
      <ReminderSettingsCard />
    </div>
  );
}

function CorrectionRow({ c }: { c: TimeCardCorrectionView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const decide = useMutation({
    mutationFn: (outcome: "approve" | "deny") => post<TimeCardCorrectionView>(`/api/time-cards/${c.id}/${outcome}`, { note: note.trim() || undefined }),
    onSuccess: (r) => toast(r.status === "approved" ? (r.late ? "Approved. Enter it as a historical correction in Workday." : "Approved") : "Denied"),
    onError: (e) => toast(patientInfoMessage(e) ?? "Couldn't save. It may have been decided already."),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_card"] }),
  });
  const scheduled = c.scheduledStart === c.clockIn && c.scheduledEnd === c.clockOut;
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-stack">
          <div className="min-w-0">
            <span className="font-medium">{c.scribeName}</span>
            <span className="text-muted-foreground"> · {day(c.workDate)} · {c.providerName ?? "Provider"}{c.siteName ? `, ${c.siteName}` : ""}</span>
          </div>
          <div className="flex gap-inner">
            {c.late && (
              <Badge variant="warning" title={LATE_CORRECTION_MESSAGE}>
                <AlarmClock /> Late
              </Badge>
            )}
            <Badge variant={c.status === "approved" ? "success" : c.status === "pending" ? "requested" : c.status === "denied" ? "cancelled" : "outline"}>
              {TIME_CARD_STATUS_LABEL[c.status]}
            </Badge>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-group gap-y-inner text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground text-xs">Scheduled</dt>
            <dd className="tabular-nums">
              {hm(c.scheduledStart)} – {hm(c.scheduledEnd)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Corrected</dt>
            <dd className="font-medium tabular-nums">
              {hm(c.clockIn)} – {hm(c.clockOut)}
              {scheduled && <span className="text-muted-foreground font-normal"> (as scheduled)</span>}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Paid hours</dt>
            <dd className="tabular-nums">
              {fmtH(c.hours)} h{c.breakMinutes > 0 ? ` (${c.breakMinutes}\u00a0min break)` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Reason</dt>
            <dd>{TIME_CARD_REASON_LABEL[c.reason]}</dd>
          </div>
        </dl>
        {c.note && <p className="bg-muted/50 rounded-control px-2.5 py-1.5 text-sm">{c.note}</p>}
        {c.late && <p className="text-muted-foreground text-xs">{LATE_CORRECTION_MESSAGE}</p>}
        {c.status !== "pending" && c.decidedByName && (
          <p className="text-muted-foreground text-xs">
            {c.status === "approved" ? "Approved" : c.status === "denied" ? "Denied" : "Withdrawn"} by {c.decidedByName}
            {c.decisionNote ? `: ${c.decisionNote}` : ""}
          </p>
        )}
        {c.status === "pending" && (
          <div className="space-y-2">
            {open && (
              <div className="space-y-1">
                <Label htmlFor={`tc-note-${c.id}`}>Note to {c.scribeName} (optional)</Label>
                <NoPatientInfo value={note} />
                <Textarea id={`tc-note-${c.id}`} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            )}
            <div className="flex flex-wrap gap-stack">
              <Button size="sm" loading={decide.isPending && decide.variables === "approve"} onClick={() => decide.mutate("approve")}>
                <Check /> Approve
              </Button>
              <Button size="sm" variant="outline" loading={decide.isPending && decide.variables === "deny"} onClick={() => decide.mutate("deny")}>
                <X /> Deny
              </Button>
              {!open && (
                <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
                  Add a note
                </Button>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const DAY_CHOICES = [
  [3, "3 days before"],
  [2, "2 days before"],
  [1, "The day before"],
  [0, "The day it closes"],
] as const;

function ReminderSettingsCard() {
  const canEdit = useCan("settings");
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: liveKey("time_card", "settings"), queryFn: () => get<TimeCardSettings & { period: PayPeriodCutoff }>("/api/time-cards/settings") });
  const [f, setF] = useState<TimeCardSettings | null>(null);
  useEffect(() => {
    if (q.data) setF({ reminderDaysBefore: q.data.reminderDaysBefore, reminderHour: q.data.reminderHour });
  }, [q.data]);
  const save = useMutation({
    mutationFn: (v: TimeCardSettings) => api<TimeCardSettings>("/api/time-cards/settings", { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: () => toast("Reminders saved"),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_card"] }),
  });
  if (!f) return null;
  const toggle = (d: number, on: boolean) => setF({ ...f, reminderDaysBefore: on ? [...f.reminderDaysBefore, d] : f.reminderDaysBefore.filter((x) => x !== d) });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Deadline reminders</CardTitle>
        <CardDescription>
          Scribes who worked this pay period get a notification to send any corrections before 11:59 pm on its last day. The pay period itself is set in
          Settings, under Time off rules.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(f);
          }}
        >
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium">Remind scribes</legend>
            {DAY_CHOICES.map(([d, l]) => (
              <Label key={d} className="flex items-center gap-stack font-normal">
                <Checkbox disabled={!canEdit} checked={f.reminderDaysBefore.includes(d)} onChange={(e) => toggle(d, e.target.checked)} />
                {l}
              </Label>
            ))}
          </fieldset>
          <div className="max-w-56 space-y-1">
            <Label htmlFor="tc-hour">At</Label>
            <NativeSelect id="tc-hour" className="w-full" disabled={!canEdit} value={f.reminderHour} onChange={(e) => setF({ ...f, reminderHour: Number(e.target.value) })}>
              {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                <option key={h} value={h}>
                  {hm(`${String(h).padStart(2, "0")}:00`)} (Eastern)
                </option>
              ))}
            </NativeSelect>
          </div>
          {canEdit && (
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
