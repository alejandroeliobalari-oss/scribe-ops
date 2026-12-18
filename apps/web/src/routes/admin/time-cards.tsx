/**
 * Time card corrections (docs/adr/0018): what scribes sent from the portal for past shifts.
 * Chief Scribes see the ones for their Divisions' Providers; senior roles see all. Approve or
 * deny each, with an optional note back. Late ones (sent after the pay period's 11:59 pm
 * cutoff) need a historical time card correction in Workday (Ale, 2026-12-17). Round 3 (W5):
 * reminder timing moved to Settings (CVG15), filters show counts, and an empty list says when the
 * pay period closes and how many came in last period (FLO3).
 */
import { useState } from "react";
import { Link } from "react-router";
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
import { addDays } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDay } from "@/features/calendar/lib";
import { get, post } from "@/lib/api";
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
  // The waiting count is shared with Approvals; "all" also feeds the empty state's last-period count.
  const waiting = useQuery({ queryKey: liveKey("time_card", "list", "pending"), queryFn: () => get<TimeCardCorrectionView[]>("/api/time-cards?status=pending") });
  const settings = useQuery({ queryKey: liveKey("time_card", "settings"), queryFn: () => get<TimeCardSettings & { period: PayPeriodCutoff }>("/api/time-cards/settings") });
  const period = settings.data?.period;
  const canSettings = useCan("settings");
  return (
    <div className="space-y-4">
      <PageHeader
        title="Time card corrections"
        description={
          <>
            Approve or deny the clock-in and clock-out fixes scribes send from the portal.
            {period && (
              <>
                {" "}
                This pay period ({day(period.start)} to {day(period.end)}) closes {day(period.end)} at 11:59 PM.
              </>
            )}
          </>
        }
      />
      <ToggleGroup variant="pills" aria-label="Show">
        {(
          [
            ["pending", "Waiting"],
            ["decided", "Decided"],
            ["all", "All"],
          ] as const
        ).map(([v, l]) => (
          <ToggleGroupItem key={v} pressed={filter === v} onClick={() => setFilter(v)}>
            {l}
            {v === "pending" && !!waiting.data?.length && <span className="tabular-nums">{waiting.data.length}</span>}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="max-w-row py-0">
          <QueryError message="Couldn't load time card corrections." onRetry={() => q.refetch()} />
        </Card>
      ) : !q.data.length ? (
        <Card>
          <EmptyState icon={Clock} title={filter === "pending" ? "No corrections waiting" : "No corrections yet"}>
            {filter === "pending" && period ? <LastPeriod period={period} /> : "Scribes are reminded before each pay period closes."}
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-2">
          {q.data.map((c) => (
            <CorrectionRow key={c.id} c={c} />
          ))}
        </div>
      )}
      {canSettings && (
        <p className="text-muted-foreground text-sm">
          When scribes are reminded is set in{" "}
          <Link to="/settings?page=time-off#time-card-reminders" className="text-link underline underline-offset-2">
            Settings, Time card reminders
          </Link>
          .
        </p>
      )}
    </div>
  );
}

/** FLO3: "This pay period closes Dec 20 at 11:59 PM. 4 corrections came in last period." */
function LastPeriod({ period }: { period: PayPeriodCutoff }) {
  const all = useQuery({ queryKey: liveKey("time_card", "list", "all"), queryFn: () => get<TimeCardCorrectionView[]>("/api/time-cards?status=all") });
  const lastEnd = addDays(period.start, -1);
  const last = (all.data ?? []).filter((c) => c.periodEnd === lastEnd).length;
  return (
    <>
      This pay period closes {day(period.end)} at 11:59 PM. Scribes are reminded before then.
      {all.data && ` ${last === 0 ? "No corrections" : last === 1 ? "1 correction" : `${last} corrections`} came in last period.`}
    </>
  );
}

function CorrectionRow({ c }: { c: TimeCardCorrectionView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const decide = useMutation({
    mutationFn: (outcome: "approve" | "deny") => post<TimeCardCorrectionView>(`/api/time-cards/${c.id}/${outcome}`, { note: note.trim() || undefined }),
    onSuccess: (r) => toast(r.status === "approved" ? (r.late ? "Correction approved. Enter it in Workday as a historical correction." : "Correction approved.") : "Correction denied."),
    onError: (e) => toast(patientInfoMessage(e) ?? "Couldn't save. Someone may have decided it already: refresh the list."),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_card"] }),
  });
  const scheduled = c.scheduledStart === c.clockIn && c.scheduledEnd === c.clockOut;
  return (
    <Card className="max-w-row py-0">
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
