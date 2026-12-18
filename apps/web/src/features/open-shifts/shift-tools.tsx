/**
 * Managers' side of the open shift and coverage tools, round two (docs/adr/0026):
 * why a Shift is open (OPE7), Pickup Waitlist sizes (OPE6), Partial Pickup requests (OPE11),
 * Float Scribes and home ZIP codes (OPE8, PRO7), Site Emergencies (COM1) and Running Late
 * notices (OPE3).
 */
import { useState } from "react";
import { AlertTriangle, Bell, Map, MapPin, Scissors, Timer } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDays,
  OPEN_REASON_LABEL,
  OPEN_REASONS,
  readCount,
  type LateNoticeView,
  type OpenReason,
  type OpenReasonCounts,
  type OpenShiftView,
  type ShiftRequestView,
  type SiteEmergencyView,
} from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { SectionHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage, formatRange, formatTime } from "@/features/calendar/lib";
import { todayLocal } from "@/features/calendar/lib";

const base = "/api/shift-tools";

function useRefetch(...keys: string[]) {
  const qc = useQueryClient();
  return () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

// ---- Why it's open (OPE7) ---------------------------------------------------------------
/** A small select on an Open Shift: why it's open. Worked out automatically; a manager can correct it. */
export function OpenReasonSelect({ shift: s }: { shift: OpenShiftView }) {
  const done = useRefetch("shift");
  const toast = useToast();
  const set = useMutation({
    mutationFn: (reason: OpenReason) => patch(`${base}/shifts/${s.id}/open-reason`, { reason }),
    onSuccess: () => toast("Reason saved"),
    onSettled: done,
  });
  if (!s.openReason) return null;
  return (
    <NativeSelect
      aria-label={`Why ${s.providerName}'s shift is open`}
      title="Why it's open"
      className="h-8 w-auto text-xs"
      value={s.openReason}
      disabled={set.isPending}
      onChange={(e) => set.mutate(e.target.value as OpenReason)}
    >
      {OPEN_REASONS.map((r) => (
        <option key={r} value={r}>
          Why: {OPEN_REASON_LABEL[r]}
        </option>
      ))}
    </NativeSelect>
  );
}

export function WaitlistBadge({ shift: s }: { shift: OpenShiftView }) {
  if (!s.waitlist) return null;
  return (
    <Badge variant="outline" title="Scribes who asked before and lost. If it opens again, they get the first chance.">
      <Bell /> {s.waitlist} waitlisted
    </Badge>
  );
}

/** "Part: 1:00 PM – 5:00 PM" on a Partial Pickup request. */
export function PartBadge({ request: r, timezone }: { request: ShiftRequestView; timezone: string }) {
  if (!r.part) return null;
  return (
    <Badge variant="info" title="Approving splits the shift: this part goes to the scribe and the rest stays open.">
      <Scissors /> Part: {formatTime(r.part.startsAt, timezone)} – {formatTime(r.part.endsAt, timezone)}
    </Badge>
  );
}

/** Coverage: shifts that opened in the last 90 days, by reason. */
export function OpenReasonsCard() {
  const today = todayLocal();
  const q = useQuery({
    queryKey: liveKey("shift", "open-reasons", today),
    queryFn: () => get<OpenReasonCounts>(`${base}/open-reasons?from=${addDays(today, -90)}&to=${today}`),
  });
  if (!q.data || !q.data.total) return null;
  const max = Math.max(...q.data.counts.map((c) => c.n), 1);
  return (
    <section className="space-y-2">
      <SectionHeader title="Why shifts opened" description={`Last 90 days: ${q.data.total} shifts opened.`} />
      <Card className="py-0">
        <CardContent className="space-y-2 px-4 py-3">
          {q.data.counts.map((c) => (
            <div key={c.reason} className="grid grid-cols-[7rem_1fr_auto] items-center gap-stack text-sm">
              <span>{c.label}</span>
              <span className="bg-muted h-2 overflow-hidden rounded-pill" aria-hidden>
                <span className="bg-primary block h-full rounded-pill" style={{ width: `${(c.n / max) * 100}%` }} />
              </span>
              <span className="text-muted-foreground tabular-nums">
                {c.n} · {c.n ? Math.round((c.filled / c.n) * 100) : 0}% filled
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}

// ---- Site Emergency (COM1) ---------------------------------------------------------------
const useEmergencies = () => useQuery({ queryKey: liveKey("coverage", "emergencies"), queryFn: () => get<SiteEmergencyView[]>(`${base}/emergencies`) });
const useSites = () => useQuery({ queryKey: liveKey("site", "list"), queryFn: () => get<{ id: string; name: string }[]>("/api/sites") });

export function SiteEmergencyButton() {
  const [open, setOpen] = useState(false);
  const sites = useSites();
  const toast = useToast();
  const [siteId, setSiteId] = useState("");
  const [message, setMessage] = useState("");
  const [sure, setSure] = useState(false);
  const done = useRefetch("coverage", "shift", "closure");
  const send = useMutation({
    mutationFn: () => post<{ cancelled: number; scribes: number; providers: number }>(`${base}/emergencies`, { siteId, message }),
    onSuccess: (r) => {
      setOpen(false);
      setMessage("");
      setSure(false);
      toast(`Closed for today. ${r.cancelled} shifts cancelled; ${r.scribes} scribes and ${r.providers} providers told.`);
    },
    onSettled: done,
  });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <AlertTriangle /> Site emergency
      </Button>
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby="emergency-title">
        <DialogHeader>
          <DialogTitle id="emergency-title">Close a site for today</DialogTitle>
          <DialogDescription>
            Today's shifts there that haven't started are cancelled. Every scribe and provider with a shift there today is told at once, and you'll see who has read it. Delete the
            closure on the Calendar to bring the shifts back.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="emergency-site">Site</Label>
          <NativeSelect id="emergency-site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Pick a site…</option>
            {(sites.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="emergency-message">Message</Label>
          <NoPatientInfo value={message} />
          <Textarea
            id="emergency-message"
            rows={3}
            maxLength={500}
            placeholder="e.g. Power outage, the clinic is closed. Please don't come in."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </div>
        <label className="flex items-start gap-stack text-sm">
          <Checkbox className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          <span>Cancel today's shifts at this site and send the message now</span>
        </label>
        {send.error && (
          <Alert variant="destructive">
            <AlertDescription>{(send.error as { body?: { error?: string } }).body?.error === "nobody_in_scope" ? "None of your providers have shifts there today." : errorMessage(send.error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!siteId || message.trim().length < 3 || !sure} loading={send.isPending} onClick={() => send.mutate()}>
            Close site today
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** Coverage: this week's Site Emergencies and who has read them. */
export function SiteEmergencies() {
  const q = useEmergencies();
  const toast = useToast();
  const confirm = useConfirm();
  const remind = useMutation({ mutationFn: (id: string) => post<{ scribes: number; providers: number }>(`${base}/emergencies/${id}/remind`) });
  if (!q.data?.length) return null;
  return (
    <section className="space-y-2" aria-label="Site emergencies">
      <SectionHeader title="Site emergencies" description="Sites closed at short notice this week, and who has read the message." />
      {q.data.map((e) => {
        const sc = readCount(e.recipients, "scribe");
        const pr = readCount(e.recipients, "provider");
        const unread = e.recipients.filter((r) => !r.readAt && !r.unreachable).length;
        return (
          <Card key={e.id} className="py-0">
            <CardContent className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-stack">
                <div className="min-w-0">
                  <div className="font-medium">
                    {e.siteName} closed {new Date(`${e.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}
                  </div>
                  <p className="text-muted-foreground text-xs">
                    By {e.createdByName} · {e.cancelled} shifts cancelled
                  </p>
                  <p className="mt-1 text-sm whitespace-pre-line">{e.message}</p>
                </div>
                <div className="flex flex-wrap items-center gap-inner">
                  <Badge variant={sc.read === sc.total ? "success" : "warning"}>
                    Scribes {sc.read}/{sc.total} read
                  </Badge>
                  <Badge variant={pr.read === pr.total ? "success" : "warning"}>
                    Providers {pr.read}/{pr.total} read
                  </Badge>
                  {unread > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={remind.isPending && remind.variables === e.id}
                      onClick={async () => {
                        if (await confirm({ title: `Remind ${unread} who haven't read it?`, confirmLabel: "Send reminder" }))
                          remind.mutate(e.id, { onSuccess: (r) => toast(`Reminded ${r.scribes} scribes and ${r.providers} providers`) });
                      }}
                    >
                      Remind unread
                    </Button>
                  )}
                </div>
              </div>
              <ul className="grid gap-inner text-sm sm:grid-cols-2" aria-label={`Who was told about ${e.siteName}`}>
                {e.recipients.map((r) => (
                  <li key={`${r.kind}:${r.personId}`} className="flex items-center justify-between gap-stack">
                    <span className="truncate">
                      {r.name} <span className="text-muted-foreground text-xs">({r.kind})</span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {r.readAt ? `Read ${new Date(r.readAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : r.unreachable ? "No way to reach" : "Not read yet"}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}

// ---- Float Scribes and home ZIP (OPE8, PRO7) ------------------------------------------------
export const useScribeCoverage = () =>
  useQuery({ queryKey: liveKey("scribe", "coverage-fields"), queryFn: () => get<{ id: string; isFloat: boolean; homeZip: string | null }[]>(`${base}/scribes`) });

/** In the scribe editor: Float Scribe and home ZIP, saved as soon as they change. */
export function ScribeCoverageFields({ scribeId }: { scribeId: string }) {
  const q = useScribeCoverage();
  const toast = useToast();
  const done = useRefetch("scribe");
  const row = q.data?.find((x) => x.id === scribeId);
  const [zip, setZip] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (v: { isFloat?: boolean; homeZip?: string | null }) => patch(`${base}/scribes/${scribeId}`, v),
    onSuccess: () => toast("Saved"),
    onSettled: done,
  });
  if (!row) return null;
  const value = zip ?? row.homeZip ?? "";
  const valid = value === "" || /^\d{5}$/.test(value);
  return (
    <fieldset className="space-y-3 rounded-control border px-3 py-2">
      <legend className="px-1 text-sm font-medium">Coverage</legend>
      <label className="flex items-start gap-stack text-sm">
        <Checkbox className="mt-0.5" checked={row.isFloat} onChange={(e) => save.mutate({ isFloat: e.target.checked })} />
        <span>
          Float scribe
          <span className="text-muted-foreground block text-xs">Works across Divisions. Smart Assign puts them first when a Division's own scribes can't take a shift.</span>
        </span>
      </label>
      <div className="space-y-1">
        <Label htmlFor={`zip-${scribeId}`}>Home ZIP code</Label>
        <div className="flex gap-stack">
          <Input id={`zip-${scribeId}`} inputMode="numeric" maxLength={5} className="w-28" value={value} aria-invalid={!valid} onChange={(e) => setZip(e.target.value.replace(/\D/g, ""))} />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!valid || zip === null}
            loading={save.isPending}
            onClick={() => save.mutate({ homeZip: value || null }, { onSuccess: () => setZip(null) })}
          >
            Save ZIP
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          <MapPin className="inline size-3" aria-hidden /> Only the ZIP. For same-day gaps, Smart Assign favours scribes who live near the site (sites need a map pin).
        </p>
      </div>
    </fieldset>
  );
}

export function FloatBadge({ isFloat }: { isFloat?: boolean }) {
  if (!isFloat) return null;
  return (
    <Badge variant="outline" title="Float scribe: works across Divisions">
      <Map /> Float
    </Badge>
  );
}

// ---- Running late (OPE3) ------------------------------------------------------------------
/** Attendance > Today: scribes who said they're running late. */
export function RunningLateList() {
  const q = useQuery({ queryKey: liveKey("coverage", "late"), queryFn: () => get<LateNoticeView[]>(`${base}/late`) });
  const list = (q.data ?? []).filter((l) => Date.parse(l.startsAt) > Date.now() - 12 * 3_600_000);
  if (!list.length) return null;
  return (
    <Card className="border-warning/50 py-0">
      <CardContent className="space-y-1.5 px-4 py-3">
        <div className="flex items-center gap-stack text-sm font-semibold">
          <Timer className="size-4" aria-hidden /> Running late
        </div>
        <ul className="space-y-1 text-sm">
          {list.map((l) => (
            <li key={l.id} className="flex flex-wrap justify-between gap-stack">
              <span>
                <span className="font-medium">{l.scribeName}</span> · {l.providerName}, {l.siteName} ({formatRange({ startsAt: l.startsAt, endsAt: l.startsAt, siteTimezone: l.siteTimezone }).split(" – ")[0]})
              </span>
              <span className="text-muted-foreground text-xs">
                {l.minutes >= 30 ? "30+ min" : `~${l.minutes}\u00a0min`} late{l.clinicTold ? " · clinic told" : ""} · said at {formatTime(l.createdAt, l.siteTimezone)}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
