/**
 * Calendar > Planning (round two, workstream 1, docs/adr/0025): what needs attention in the
 * regular schedules before it turns into gaps.
 * - Regular schedule health (SCH4) and Provider start and end dates (PRO5)
 * - Departure planner (SCH5): a replacement per regular schedule of a scribe who is leaving
 * - Suggested regular schedules (SCH8): one-off shifts that repeat every week
 * Every change is proposed here and applied only when a manager taps it.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarCheck2, CalendarRange, HeartPulse, Repeat, UserMinus, X } from "lucide-react";
import {
  shortDay,
  type CalendarLookups,
  type DeparturePlan,
  type DirectoryProvider,
  type HealthIssue,
  type HealthKind,
  type PatternSuggestion,
} from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { useCan } from "@/lib/auth";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage } from "./lib";

export function PlanningPanel({ lookups }: { lookups: CalendarLookups }) {
  return (
    <div className="grid gap-group lg:grid-cols-2">
      <HealthCard />
      <DeparturesCard lookups={lookups} />
      <SuggestionsCard lookups={lookups} />
      <ProviderDatesCard lookups={lookups} />
    </div>
  );
}

const HEALTH_LABEL: Record<HealthKind, { label: string; variant: "warning" | "destructive" | "info" }> = {
  leaving: { label: "Scribe leaving", variant: "destructive" },
  untrained: { label: "Not trained", variant: "warning" },
  time_off: { label: "Off next month", variant: "warning" },
  past_provider_end: { label: "Past provider's end", variant: "warning" },
  provider_starting: { label: "Provider starting", variant: "info" },
  provider_ending: { label: "Provider ending", variant: "info" },
};

function HealthCard() {
  const q = useQuery({ queryKey: liveKey("weekly_pattern", "health"), queryFn: () => get<HealthIssue[]>("/api/planning/health") });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack"><HeartPulse className="size-4" aria-hidden /> Regular schedule health</CardTitle>
        <CardDescription>Regular schedules whose scribe is leaving, isn't trained at the site, or is off most of next month, and providers starting or ending soon.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <QueryError message="Couldn't check regular schedules." onRetry={() => q.refetch()} />
        ) : !q.data.length ? (
          <EmptyState icon={CalendarCheck2} title="All regular schedules look healthy" className="py-4" />
        ) : (
          <ul className="divide-y">
            {q.data.map((i, n) => (
              <li key={`${i.kind}:${i.patternId ?? i.providerId}:${n}`} className="grid gap-0.5 py-2 text-sm">
                <span className="flex flex-wrap items-center gap-inner">
                  <Badge variant={HEALTH_LABEL[i.kind].variant}>{HEALTH_LABEL[i.kind].label}</Badge>
                  <span className="min-w-0 font-medium">{i.subject}</span>
                </span>
                <span className="text-muted-foreground">{i.message}</span>
                {i.kind === "leaving" && <a href="#departures" className="text-primary text-xs font-medium hover:underline">Plan a replacement</a>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function DeparturesCard({ lookups }: { lookups: CalendarLookups }) {
  const q = useQuery({ queryKey: liveKey("weekly_pattern", "departures"), queryFn: () => get<DeparturePlan[]>("/api/planning/departures") });
  return (
    <Card id="departures">
      <CardHeader>
        <CardTitle className="flex items-center gap-stack"><UserMinus className="size-4" aria-hidden /> Departure planner</CardTitle>
        <CardDescription>For each scribe with a last day set, their regular schedules after it and a suggested replacement. Nothing changes until you approve.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <QueryError message="Couldn't load departures." onRetry={() => q.refetch()} />
        ) : !q.data.length ? (
          <EmptyState icon={CalendarCheck2} title="No regular schedules affected by a departure" className="py-4" />
        ) : (
          <div className="grid gap-group">
            {q.data.map((d) => (
              <section key={d.scribeId} aria-labelledby={`dep-${d.scribeId}`} className="grid gap-stack">
                <h3 id={`dep-${d.scribeId}`} className="flex flex-wrap items-center gap-stack text-title-card font-semibold">
                  {d.name}
                  <span className="text-muted-foreground font-normal">last day {shortDay(d.lastDayAvailable)}</span>
                  {!d.confirmed && <Badge variant="warning">Not confirmed</Badge>}
                </h3>
                <ul className="grid gap-stack">
                  {d.patterns.map((p) => <ReplacementRow key={p.patternId} plan={d} pattern={p} lookups={lookups} />)}
                </ul>
              </section>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ReplacementRow({ plan, pattern, lookups }: { plan: DeparturePlan; pattern: DeparturePlan["patterns"][number]; lookups: CalendarLookups }) {
  const toast = useToast();
  const [pick, setPick] = useState(pattern.proposal?.scribeId ?? "");
  const apply = useMutation({
    mutationFn: () => post<{ created: number }>("/api/planning/departures/apply", { patternId: pattern.patternId, scribeId: pick || null }),
    onSuccess: () => toast(pick ? `From ${shortDay(pattern.from)} this schedule goes to ${lookups.scribes.find((s) => s.id === pick)?.name ?? "the new scribe"}.` : `From ${shortDay(pattern.from)} this schedule's shifts are open.`),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const options = [
    ...(pattern.proposal ? [{ scribeId: pattern.proposal.scribeId, name: `${pattern.proposal.name} (suggested)` }] : []),
    ...pattern.alternatives,
  ];
  const others = lookups.scribes.filter((s) => s.active && s.id !== plan.scribeId && !options.some((o) => o.scribeId === s.id));
  return (
    <li className="bg-muted/30 grid gap-stack rounded-card border p-3 text-sm">
      <span className="font-medium">{pattern.subject}</span>
      <span className="text-muted-foreground text-xs">
        {pattern.nextDate ? `First shift without ${plan.name}: ${shortDay(pattern.nextDate)}.` : "No shifts come up after the last day."}
        {pattern.proposal?.reasons.length ? ` Suggested because: ${pattern.proposal.reasons.join(", ")}.` : ""}
      </span>
      <div className="flex flex-wrap items-end gap-stack">
        <div className="grid min-w-48 flex-1 gap-inner">
          <Label htmlFor={`rep-${pattern.patternId}`} className="text-xs">New regular scribe from {shortDay(pattern.from)}</Label>
          <NativeSelect id={`rep-${pattern.patternId}`} className="w-full" value={pick} onChange={(e) => setPick(e.target.value)}>
            <NativeSelectOption value="">Nobody yet: leave the shifts open</NativeSelectOption>
            {options.map((o) => <NativeSelectOption key={o.scribeId} value={o.scribeId}>{o.name}</NativeSelectOption>)}
            {others.length > 0 && <option disabled>──────────</option>}
            {others.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
          </NativeSelect>
        </div>
        <Button size="sm" onClick={() => apply.mutate()} loading={apply.isPending}>Approve</Button>
      </div>
    </li>
  );
}

function SuggestionsCard({ lookups }: { lookups: CalendarLookups }) {
  const q = useQuery({ queryKey: liveKey("weekly_pattern", "suggestions"), queryFn: () => get<PatternSuggestion[]>("/api/planning/suggestions") });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack"><Repeat className="size-4" aria-hidden /> Suggested regular schedules</CardTitle>
        <CardDescription>One-off shifts with the same provider, site, day and times 3 or more weeks in a row. Make them a regular schedule so they keep coming.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <QueryError message="Couldn't look for repeating shifts." onRetry={() => q.refetch()} />
        ) : !q.data.length ? (
          <EmptyState icon={Repeat} title="No repeating one-off shifts found" className="py-4" />
        ) : (
          <ul className="grid gap-stack">
            {q.data.map((s) => <SuggestionRow key={s.key} s={s} lookups={lookups} />)}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function SuggestionRow({ s, lookups }: { s: PatternSuggestion; lookups: CalendarLookups }) {
  const toast = useToast();
  const [scribe, setScribe] = useState(s.scribeId ?? "");
  const accept = useMutation({
    mutationFn: () => post<{ created: number; joined: number }>("/api/planning/suggestions/accept", { key: s.key, scribeId: scribe || null }),
    onSuccess: (r) => toast(`Regular schedule made from ${shortDay(s.validFrom)}. ${r.joined} existing shifts joined it, ${r.created} new ones added.`),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const dismiss = useMutation({ mutationFn: () => post("/api/planning/suggestions/dismiss", { key: s.key }), onError: (e) => toast(errorMessage(e), "error") });
  return (
    <li className="bg-muted/30 grid gap-stack rounded-card border p-3 text-sm">
      <div className="flex items-start justify-between gap-stack">
        <span className="font-medium">{s.subject}{s.remote ? " (remote)" : ""}</span>
        <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Dismiss suggestion: ${s.subject}`} onClick={() => dismiss.mutate()}>
          <X />
        </Button>
      </div>
      <span className="text-muted-foreground text-xs">Seen {s.dates.length} weeks in a row: {s.dates.map((d) => shortDay(d).replace(/^\w+ /, "")).join(", ")}.</span>
      <div className="flex flex-wrap items-end gap-stack">
        <div className="grid min-w-48 flex-1 gap-inner">
          <Label htmlFor={`sug-${s.key}`} className="text-xs">Regular scribe</Label>
          <NativeSelect id={`sug-${s.key}`} className="w-full" value={scribe} onChange={(e) => setScribe(e.target.value)}>
            <NativeSelectOption value="">None: shifts start open</NativeSelectOption>
            {lookups.scribes.filter((x) => x.active).map((x) => <NativeSelectOption key={x.id} value={x.id}>{x.name}{x.id === s.scribeId ? " (usual)" : ""}</NativeSelectOption>)}
          </NativeSelect>
        </div>
        <Button size="sm" onClick={() => accept.mutate()} loading={accept.isPending}>Make it regular</Button>
      </div>
    </li>
  );
}

function ProviderDatesCard({ lookups }: { lookups: CalendarLookups }) {
  const canEdit = useCan("schedule");
  const q = useQuery({ queryKey: liveKey("provider", "dates"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const toast = useToast();
  const [providerId, setProviderId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const pickProvider = (id: string) => {
    setProviderId(id);
    const p = q.data?.find((x) => x.id === id);
    setStart(p?.startDate ?? "");
    setEnd(p?.endDate ?? "");
  };
  const save = useMutation({
    mutationFn: () => api<{ created: number; removed: number }>(`/api/planning/providers/${providerId}/dates`, { method: "PUT", body: JSON.stringify({ startDate: start || null, endDate: end || null }) }),
    onSuccess: (r) => toast(`Dates saved. Shifts ${r.created} added, ${r.removed} removed to match.`),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const dated = (q.data ?? []).filter((p) => p.startDate || p.endDate);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack"><CalendarRange className="size-4" aria-hidden /> Provider start and end dates</CardTitle>
        <CardDescription>No shifts are made for a provider before their first day or after their last. Their regular scribes hear 14 days before the last day.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-group">
        {dated.length > 0 && (
          <ul className="divide-y text-sm">
            {dated.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-stack py-1.5">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {p.startDate ? `from ${shortDay(p.startDate)}` : ""}
                  {p.startDate && p.endDate ? " " : ""}
                  {p.endDate ? `until ${shortDay(p.endDate)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form
            className="grid gap-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (providerId) save.mutate();
            }}
          >
            <div className="grid gap-inner">
              <Label htmlFor="pd-provider">Provider</Label>
              <NativeSelect id="pd-provider" className="w-full" value={providerId} onChange={(e) => pickProvider(e.target.value)}>
                <NativeSelectOption value="">Pick a provider</NativeSelectOption>
                {lookups.providers.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
              </NativeSelect>
            </div>
            <div className="grid grid-cols-2 gap-stack">
              <div className="grid gap-inner">
                <Label htmlFor="pd-start">First day</Label>
                <Input id="pd-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} disabled={!providerId} />
              </div>
              <div className="grid gap-inner">
                <Label htmlFor="pd-end">Last day</Label>
                <Input id="pd-end" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} disabled={!providerId} />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" variant="outline" size="sm" disabled={!providerId} loading={save.isPending}>Save dates</Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
