/**
 * Owned by workstream 4: Open shifts and coverage (docs/adr/0015).
 * Coverage page: call-outs and swaps waiting for a manager, every unfilled shift in the chosen range
 * (next two weeks by default, ?days= in the URL) by Division with what was done about it and a suggested bonus (SCH7, OPE8, OPE9), the
 * standby list (OPE5), auto-drafting a week (SCH9), and provider pairings (PRO1, PRO2).
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowLeftRight, BadgeDollarSign, CheckCircle2, Hand, Megaphone, PhoneOff, Sparkles, Users } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  addDays,
  COVERAGE_LOG_LABEL,
  COVERAGE_RANGE,
  COVERAGE_RANGE_PRESETS,
  coverageDays,
  coverageRangeWords,
  formatIncentive,
  formatShiftWhen,
  localDate,
  type CoverageGap,
  type DraftRow,
  type PairPref,
} from "@scribe-ops/shared";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
import { OpenReasonsCard, SiteEmergencies, SiteEmergencyButton } from "@/features/open-shifts/shift-tools";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { timeAgo } from "@/components/assistant/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { useLookups, todayLocal } from "@/features/calendar/lib";
import { patch } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useFlag } from "@/lib/flags";
import { UnfilledRiskCard } from "@/features/reports/forecast-card";
import {
  coverageError,
  useCoverageActions,
  useCoverageBoard,
  useDrafts,
  useManagerCallOuts,
  useManagerSwaps,
  usePairings,
  type CoverageRangeQuery,
} from "@/features/open-shifts/coverage-api";
import { SmartAssignButton, useAssign } from "@/features/open-shifts/smart-assign";

type Tab = "gaps" | "draft" | "pairings";

/**
 * The range the Gaps view covers, kept in the URL so a link opens the same view: ?days= ahead of
 * today (two weeks by default, which leaves the URL clean), or ?from=&to= for a custom range that
 * can reach into the past.
 */
function useCoverageRange() {
  const [params, setParams] = useSearchParams();
  const from = params.get("from");
  const to = params.get("to");
  const range: CoverageRangeQuery = from && to ? { from, to } : { days: coverageDays(params.get("days")) };
  const setRange = (r: CoverageRangeQuery) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const k of ["days", "from", "to"]) next.delete(k);
        if ("from" in r) (next.set("from", r.from), next.set("to", r.to));
        else if (r.days !== COVERAGE_RANGE.defaultDays) next.set("days", String(r.days));
        return next;
      },
      { replace: true },
    );
  return [range, setRange] as const;
}

export function CoveragePage() {
  const [tab, setTab] = useState<Tab>("gaps");
  const [range, setRange] = useCoverageRange();
  const board = useCoverageBoard(range);
  const drafts = useDrafts();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Coverage"
        description="Every shift that still needs a scribe, call-outs and swaps to decide, and who should work with whom."
        actions={<SiteEmergencyButton />}
      />
      <SiteEmergencies />
      <RiskOnCoverage />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList aria-label="Coverage views">
          <TabsTrigger value="gaps">
            Gaps {board.data && <TabsCount>{board.data.gaps.length}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="draft">
            Draft a week {!!drafts.data?.length && <TabsCount>{drafts.data.length}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="pairings">Pairings</TabsTrigger>
        </TabsList>
        <TabsContent value="gaps" className="space-y-4 pt-3">
          <CallOutsWaiting />
          <SwapsWaiting />
          <Gaps range={range} onRangeChange={setRange} />
          <OpenReasonsCard />
        </TabsContent>
        <TabsContent value="draft" className="pt-3">
          <DraftWeek />
        </TabsContent>
        <TabsContent value="pairings" className="pt-3">
          <Pairings />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ---- Call-outs ------------------------------------------------------------

function CallOutsWaiting() {
  const q = useManagerCallOuts();
  const a = useCoverageActions();
  const toast = useToast();
  const waiting = (q.data ?? []).filter((c) => c.status === "awaiting_chief");
  if (!waiting.length) return null;
  const error = coverageError(a.approveCallOut.error ?? a.denyCallOut.error);
  return (
    <section className="space-y-2">
      <SectionHeader title="Call-outs to approve" description="Approving posts the scribe's shifts that day as urgent. If nobody answers in time, the scribe confirms they told you and it posts anyway." />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="border-warning/50 py-0">
        <CardContent className="divide-y px-0">
          {waiting.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-stack px-4 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-stack font-medium">
                  <PhoneOff className="text-warning-foreground size-4" aria-hidden /> {c.scribeName}
                  <span className="text-muted-foreground text-xs font-normal" title={new Date(c.createdAt).toLocaleString()}>
                    {timeAgo(c.createdAt)}
                  </span>
                </div>
                <div className="text-muted-foreground text-xs">
                  {formatShiftWhen(c)} · {c.providerName} · {c.siteName}
                </div>
                {c.reason && <div className="mt-0.5 text-sm">“{c.reason}”</div>}
              </div>
              <div className="flex gap-stack">
                <Button size="sm" variant="outline" loading={a.denyCallOut.isPending && a.denyCallOut.variables === c.id} onClick={() => a.denyCallOut.mutate(c.id, { onSuccess: () => toast(`Denied. ${c.scribeName} keeps the shift.`) })}>
                  Deny
                </Button>
                <Button size="sm" loading={a.approveCallOut.isPending && a.approveCallOut.variables === c.id} onClick={() => a.approveCallOut.mutate(c.id, { onSuccess: () => toast("Approved. The shift is posted for coverage.") })}>
                  Approve and post
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}

// ---- Swaps ----------------------------------------------------------------

function SwapsWaiting() {
  const q = useManagerSwaps();
  const a = useCoverageActions();
  const toast = useToast();
  if (!q.data?.length) return null;
  const error = coverageError(a.approveSwap.error ?? a.denySwap.error);
  return (
    <section className="space-y-2">
      <SectionHeader title="Shift swaps to approve" description="Both scribes agreed. Approving trades their shifts." />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {q.data.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-stack px-4 py-2.5">
              <div className="grid min-w-0 gap-inner text-sm sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-stack">
                <div>
                  <div className="font-medium">{s.from.name}</div>
                  <div className="text-muted-foreground text-xs">
                    gives {formatShiftWhen(s.from.shift)} · {s.from.shift.providerName}
                  </div>
                  <ShiftWarnings warnings={s.warnings?.from} className="mt-1" />
                </div>
                <ArrowLeftRight className="text-muted-foreground hidden size-4 sm:block" aria-hidden />
                <div>
                  <div className="font-medium">{s.to.name}</div>
                  <div className="text-muted-foreground text-xs">
                    gives {formatShiftWhen(s.to.shift)} · {s.to.shift.providerName}
                  </div>
                  <ShiftWarnings warnings={s.warnings?.to} className="mt-1" />
                </div>
                {s.note && <div className="text-muted-foreground text-xs sm:col-span-3">“{s.note}”</div>}
              </div>
              <div className="flex gap-stack">
                <Button size="sm" variant="outline" loading={a.denySwap.isPending && a.denySwap.variables === s.id} onClick={() => a.denySwap.mutate(s.id, { onSuccess: () => toast("Swap denied") })}>
                  Deny
                </Button>
                <Button size="sm" loading={a.approveSwap.isPending && a.approveSwap.variables === s.id} onClick={() => a.approveSwap.mutate(s.id, { onSuccess: () => toast("Swap approved. Both schedules are updated.") })}>
                  Approve swap
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}

// ---- Gaps -----------------------------------------------------------------

const URGENCY = {
  today: { label: "Within 24 h", variant: "destructive" },
  soon: { label: "Within 3 days", variant: "warning" },
  later: { label: "Later", variant: "secondary" },
} as const;

// ---- Range picker ----------------------------------------------------------

const CUSTOM = "custom";

const shortDate = (d: string, year = false) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

/** "the next 2 weeks", or "Dec 1 – Dec 14, 2026" for a custom range. */
function rangeWords(board: { from: string; to: string; days?: number | null }) {
  if (board.days != null) return coverageRangeWords(board.days);
  const sameYear = board.from.slice(0, 4) === board.to.slice(0, 4);
  return `${shortDate(board.from, !sameYear)} – ${shortDate(board.to, true)}`;
}

/**
 * Which dates to show: a preset looking ahead from today, or "Custom range…" with From and To dates,
 * past or future, at most COVERAGE_RANGE.maxDays apart.
 */
function RangePicker({ range, onChange }: { range: CoverageRangeQuery; onChange: (r: CoverageRangeQuery) => void }) {
  const today = todayLocal();
  const isCustom = "from" in range;
  const [urlFrom, urlTo] = isCustom ? [range.from, range.to] : [today, addDays(today, range.days)];
  // Local copy: the URL updates in a transition, so a quick second edit must not read stale dates.
  const [{ from, to }, setDates] = useState({ from: urlFrom, to: urlTo });
  useEffect(() => setDates({ from: urlFrom, to: urlTo }), [urlFrom, urlTo]);
  const set = (f: string, t: string) => {
    if (!f || !t) return;
    // Keep the range valid while typing: To never before From, and at most maxDays apart.
    if (t < f) t = f;
    if (addDays(f, COVERAGE_RANGE.maxDays) < t) t = addDays(f, COVERAGE_RANGE.maxDays);
    setDates({ from: f, to: t });
    onChange({ from: f, to: t });
  };
  return (
    <div className="flex flex-wrap items-end gap-stack">
      <div className="space-y-1">
        <Label htmlFor="coverage-range">Show coverage for</Label>
        <NativeSelect
          id="coverage-range"
          value={isCustom ? CUSTOM : String(range.days)}
          onChange={(e) => (e.target.value === CUSTOM ? onChange({ from, to }) : onChange({ days: Number(e.target.value) }))}
          className="w-44"
        >
          {COVERAGE_RANGE_PRESETS.map((p) => (
            <NativeSelectOption key={p.days} value={String(p.days)}>
              {p.label}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value={CUSTOM}>Custom range…</NativeSelectOption>
        </NativeSelect>
      </div>
      {isCustom && (
        <>
          <div className="space-y-1">
            <Label htmlFor="coverage-from">From</Label>
            <Input id="coverage-from" type="date" value={from} onChange={(e) => set(e.target.value, to)} className="w-40" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="coverage-to">To</Label>
            <Input id="coverage-to" type="date" value={to} min={from} max={addDays(from, COVERAGE_RANGE.maxDays)} onChange={(e) => set(from, e.target.value)} className="w-40" />
          </div>
        </>
      )}
    </div>
  );
}

function Gaps({ range, onRangeChange }: { range: CoverageRangeQuery; onRangeChange: (r: CoverageRangeQuery) => void }) {
  const q = useCoverageBoard(range);
  const groups = useMemo(() => {
    const m = new Map<string, CoverageGap[]>();
    for (const g of q.data?.gaps ?? []) {
      const k = g.divisionName ?? "No division";
      m.set(k, [...(m.get(k) ?? []), g]);
    }
    return [...m.entries()].sort(([a], [b]) => (a === "No division" ? 1 : b === "No division" ? -1 : a.localeCompare(b)));
  }, [q.data]);
  const picker = <RangePicker range={range} onChange={onRangeChange} />;
  if (q.isPending)
    return (
      <>
        {picker}
        <Skeleton className="h-40" />
      </>
    );
  if (q.isError)
    return (
      <>
        {picker}
        <Card className="py-0"><QueryError message="Couldn't load coverage." onRetry={() => q.refetch()} /></Card>
      </>
    );
  const gaps = q.data.gaps;
  const today = gaps.filter((g) => !g.past && g.urgency === "today").length;
  const missed = gaps.filter((g) => g.past).length;
  const standbyDays = Object.entries(q.data.standby).sort(([a], [b]) => a.localeCompare(b));
  const words = rangeWords(q.data);
  const custom = q.data.days == null;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-stack">
        {picker}
        <div className={cn("flex flex-wrap gap-stack text-sm transition-opacity", q.isPlaceholderData && "opacity-60")} aria-live="polite">
          <Badge variant={gaps.length ? "warning" : "success"}>
            {gaps.length}
            {q.data.truncated ? "+" : ""} unfilled {custom ? words : `in ${words}`}
          </Badge>
          {missed > 0 && <Badge variant="secondary">{missed} went unfilled</Badge>}
          {today > 0 && <Badge variant="attention">{today} within 24 h</Badge>}
        </div>
      </div>
      {q.data.truncated && (
        <Alert>
          <AlertDescription>Showing the soonest {gaps.length} unfilled shifts in this range. Later ones are left off the list.</AlertDescription>
        </Alert>
      )}
      {gaps.length === 0 && (
        <Card>
          <EmptyState icon={CheckCircle2} title={custom ? `Every shift ${words} ${q.data.to < todayLocal() ? "had" : "has"} a scribe` : `Every shift in ${words} has a scribe`}>
            Unfilled shifts, and shifts a scribe posted for time off, show up here.
          </EmptyState>
        </Card>
      )}
      {groups.map(([division, list]) => (
        <section key={division} className="space-y-2">
          <SectionHeader title={division} description={sectionCount(list)} />
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {list.map((g) => (
                <GapRow key={g.id} g={g} standby={q.data.standby[localDate(g.startsAt, g.siteTimezone)]?.length ?? 0} />
              ))}
            </CardContent>
          </Card>
        </section>
      ))}
      {standbyDays.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title="On standby" description="Scribes who said they're free to be called on these days." />
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {standbyDays.map(([date, people]) => (
                <div key={date} className="flex flex-wrap items-center gap-stack px-4 py-2 text-sm">
                  <span className="w-28 font-medium tabular-nums">{new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}</span>
                  {people.map((p) => (
                    <Badge key={p.scribeId} variant="outline">
                      {p.name}
                    </Badge>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>
        </section>
      )}
    </>
  );
}

/** "3 to fill", "2 went unfilled", or both. */
function sectionCount(list: CoverageGap[]) {
  const missed = list.filter((g) => g.past).length;
  const open = list.length - missed;
  return [open && `${open} to fill`, missed && `${missed} went unfilled`].filter(Boolean).join(" · ");
}

function useSetBonus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { shiftId: string; cents: number }) => patch(`/api/shifts/${v.shiftId}`, { incentiveCents: v.cents }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["shift"] }),
  });
}

function GapRow({ g, standby }: { g: CoverageGap; standby: number }) {
  const a = useCoverageActions();
  const assign = useAssign();
  const bonus = useSetBonus();
  const toast = useToast();
  const when = formatShiftWhen(g);
  const u = URGENCY[g.urgency];
  const last = g.history[0];
  const error = coverageError(assign.error ?? bonus.error ?? a.askStandby.error);
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-stack">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-stack font-medium">
            {when}
            {g.past ? <Badge variant="secondary">Went unfilled</Badge> : <Badge variant={u.variant}>{u.label}</Badge>}
            {g.postedBy && <Badge variant="info">Time off for {g.postedBy}</Badge>}
            {g.incentiveCents ? <Badge variant="success">{formatIncentive(g.incentiveCents)} bonus</Badge> : null}
          </div>
          <div className="text-muted-foreground text-xs">
            {g.providerName} · {g.siteName}
            {g.requestCount > 0 && ` · ${g.requestCount} ${g.requestCount === 1 ? "request" : "requests"}`}
          </div>
          <div className="text-muted-foreground mt-0.5 text-xs">
            {last
              ? `${COVERAGE_LOG_LABEL[last.kind]} ${timeAgo(last.at)}${last.by ? ` by ${last.by}` : ""}${g.history.length > 1 ? ` · ${g.history.length} steps so far` : ""}`
              : g.past
                ? "Never announced"
                : g.openedAt
                  ? `Open since ${timeAgo(g.openedAt)}, not announced yet`
                  : "Not announced yet"}
          </div>
        </div>
        {!g.past && (
          <div className="flex flex-wrap gap-inner">
            {g.best && !g.postedBy && (
              <Button
                size="sm"
                loading={assign.isPending}
                title={g.best.reasons.join(" · ")}
                onClick={() => assign.mutate({ shiftId: g.id, scribeId: g.best!.scribeId }, { onSuccess: () => toast(`Assigned to ${g.best!.name}`) })}
              >
                Assign {g.best.name.split(" ")[0]}
              </Button>
            )}
            <SmartAssignButton shiftId={g.id} title={`${when} · ${g.providerName}`} />
            {standby > 0 && (
              <Button size="sm" variant="outline" loading={a.askStandby.isPending} onClick={() => a.askStandby.mutate(g.id, { onSuccess: (r) => toast(r.asked ? `Asked ${r.asked} on standby` : "Nobody on standby could be asked") })}>
                <Hand /> Ask standby ({standby})
              </Button>
            )}
            <Button size="sm" variant="ghost" asChild>
              <Link to={`/open-shifts?announce=${g.id}`}>
                <Megaphone /> Announce
              </Link>
            </Button>
          </div>
        )}
      </div>
      {g.suggestion && (
        <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-stack rounded-control px-3 py-1.5 text-xs">
          <span>
            <BadgeDollarSign className="mr-1 inline size-3.5" aria-hidden />
            {g.suggestion.cents ? `Suggested bonus ${formatIncentive(g.suggestion.cents)}: ` : "No bonus needed: "}
            <span className="text-muted-foreground">{g.suggestion.reason}</span>
          </span>
          {g.suggestion.cents && (
            <Button size="sm" variant="outline" className="h-7" loading={bonus.isPending} onClick={() => bonus.mutate({ shiftId: g.id, cents: g.suggestion!.cents! }, { onSuccess: () => toast("Bonus added") })}>
              Add {formatIncentive(g.suggestion.cents)}
            </Button>
          )}
        </div>
      )}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}

// ---- Draft a week (SCH9) --------------------------------------------------

/** The coming Sunday (or today when it is Sunday). */
function nextSunday(today: string) {
  const d = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, d === 0 ? 0 : 7 - d);
}

function DraftWeek() {
  const q = useDrafts();
  const a = useCoverageActions();
  const toast = useToast();
  const [week, setWeek] = useState(() => nextSunday(todayLocal()));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const rows = q.data ?? [];
  const chosen = rows.filter((r) => picked.has(r.id));
  const ids = chosen.length ? chosen.map((r) => r.id) : rows.map((r) => r.id);
  const byDay = useMemo(() => {
    const m = new Map<string, DraftRow[]>();
    for (const r of rows) {
      const k = new Date(r.startsAt).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: r.siteTimezone });
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows]);
  const error = coverageError(a.autoDraft.error ?? a.decideDrafts.error);
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-stack py-4">
          <div className="space-y-1">
            <Label htmlFor="draft-week">Week starting</Label>
            <Input id="draft-week" type="date" value={week} onChange={(e) => setWeek(e.target.value)} className="w-44" />
          </div>
          <Button
            loading={a.autoDraft.isPending}
            onClick={() =>
              a.autoDraft.mutate(week, {
                onSuccess: (r) =>
                  toast(r.proposed ? `Drafted ${r.proposed} assignment${r.proposed === 1 ? "" : "s"}${r.unmatched ? `. ${r.unmatched} had nobody free.` : ""}` : r.unmatched ? "Nobody is free for that week's open shifts." : "No open shifts that week."),
              })
            }
          >
            <Sparkles /> Draft this week
          </Button>
          <p className="text-muted-foreground basis-full text-xs">
            Roster picks the best free scribe for each open shift that week, never double-booking anyone. Nothing changes until you approve.
          </p>
        </CardContent>
      </Card>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {q.isPending ? (
        <Skeleton className="h-24" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={Sparkles} title="No drafted assignments">
            Pick a week and draft it to see proposals here.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-stack">
            <span className="text-muted-foreground text-sm">{chosen.length ? `${chosen.length} selected` : `${rows.length} proposed`}</span>
            <div className="flex gap-stack">
              <Button variant="outline" loading={a.decideDrafts.isPending && a.decideDrafts.variables?.approve === false} onClick={() => a.decideDrafts.mutate({ ids, approve: false }, { onSuccess: () => { setPicked(new Set()); toast("Discarded"); } })}>
                Discard {chosen.length ? "selected" : "all"}
              </Button>
              <Button
                loading={a.decideDrafts.isPending && a.decideDrafts.variables?.approve === true}
                onClick={() =>
                  a.decideDrafts.mutate(
                    { ids, approve: true },
                    { onSuccess: (r) => { setPicked(new Set()); toast(`Assigned ${r.assigned}${r.stale ? `. ${r.stale} were filled meanwhile.` : ""}`); } },
                  )
                }
              >
                <CheckCircle2 /> Approve {chosen.length ? "selected" : "all"}
              </Button>
            </div>
          </div>
          {byDay.map(([day, list]) => (
            <section key={day} className="space-y-1.5">
              <h3 className="text-title-card font-semibold">{day}</h3>
              <Card className="py-0">
                <CardContent className="divide-y px-0">
                  {list.map((r) => (
                    <label key={r.id} className={cn("flex cursor-pointer items-start gap-stack px-4 py-2.5", picked.has(r.id) && "selected")}>
                      <Checkbox
                        checked={picked.has(r.id)}
                        onChange={() =>
                          setPicked((p) => {
                            const n = new Set(p);
                            if (n.has(r.id)) n.delete(r.id);
                            else n.add(r.id);
                            return n;
                          })
                        }
                        aria-label={`Select ${r.scribeName} for ${formatShiftWhen(r)}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm">
                          <span className="font-medium">{r.scribeName}</span> → {formatShiftWhen(r)} · {r.providerName}
                        </span>
                        <span className="text-muted-foreground block text-xs">
                          {r.siteName} · {r.reasons.join(" · ")}
                        </span>
                      </span>
                    </label>
                  ))}
                </CardContent>
              </Card>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

// ---- Pairings (PRO1, PRO2) -------------------------------------------------

const PREF_LABEL: Record<PairPref | "", string> = { "": "No preference", preferred: "Preferred", avoid: "Do not pair" };

function Pairings() {
  const lookups = useLookups();
  const [providerId, setProviderId] = useState("");
  const q = usePairings(providerId || null);
  const a = useCoverageActions();
  const toast = useToast();
  const [adding, setAdding] = useState("");
  const providers = [...(lookups.data?.providers ?? [])].sort((x, y) => x.name.localeCompare(y.name));
  const listed = new Set((q.data ?? []).map((r) => r.scribeId));
  const others = (lookups.data?.scribes ?? []).filter((s) => s.active && !listed.has(s.id));
  const set = (scribeId: string, kind: PairPref | null, name: string) =>
    a.setPairing.mutate({ providerId, scribeId, kind }, { onSuccess: () => toast(kind ? `${name}: ${PREF_LABEL[kind].toLowerCase()}` : `Cleared ${name}`) });
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="pair-provider">Provider</Label>
        <NativeSelect id="pair-provider" value={providerId} onChange={(e) => setProviderId(e.target.value)} className="max-w-sm">
          <NativeSelectOption value="">Choose a provider…</NativeSelectOption>
          {providers.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-muted-foreground text-xs">Who scribed for them in the last six months, and who they prefer or shouldn't be paired with. Do-not-pair scribes are never suggested and can't pick up this provider's shifts.</p>
      </div>
      {coverageError(a.setPairing.error) && <p className="text-destructive text-sm">{coverageError(a.setPairing.error)}</p>}
      {providerId && (
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {q.isPending && <Skeleton className="m-4 h-6" />}
            {q.data?.length === 0 && (
              <EmptyState icon={Users} title="No history yet">
                Nobody has worked a shift with this provider in the last six months.
              </EmptyState>
            )}
            {q.data?.map((r) => (
              <div key={r.scribeId} className="flex flex-wrap items-center justify-between gap-stack px-4 py-2">
                <div className="min-w-0">
                  <div className="font-medium">{r.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {r.count ? `${r.count} shift${r.count === 1 ? "" : "s"} together${r.last ? `, last ${new Date(r.last).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}` : "No shifts together yet"}
                  </div>
                </div>
                <NativeSelect
                  aria-label={`Preference for ${r.name}`}
                  value={r.pref ?? ""}
                  disabled={a.setPairing.isPending}
                  onChange={(e) => set(r.scribeId, (e.target.value || null) as PairPref | null, r.name)}
                  className={cn(r.pref === "avoid" && "text-destructive", r.pref === "preferred" && "text-success")}
                >
                  {(["", "preferred", "avoid"] as const).map((k) => (
                    <NativeSelectOption key={k} value={k}>
                      {PREF_LABEL[k]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            ))}
            {q.data && (
              <div className="flex flex-wrap items-center gap-stack px-4 py-2.5">
                <NativeSelect aria-label="Add a scribe" value={adding} onChange={(e) => setAdding(e.target.value)} className="max-w-xs">
                  <NativeSelectOption value="">Add a preference for another scribe…</NativeSelectOption>
                  {others.map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button size="sm" variant="outline" disabled={!adding} onClick={() => { set(adding, "preferred", others.find((s) => s.id === adding)?.name ?? "Scribe"); setAdding(""); }}>
                  Preferred
                </Button>
                <Button size="sm" variant="outline" disabled={!adding} onClick={() => { set(adding, "avoid", others.find((s) => s.id === adding)?.name ?? "Scribe"); setAdding(""); }}>
                  Do not pair
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Workstream 8: open shifts likely to go unfilled (AI6), when the Coverage forecast feature is on. */
function RiskOnCoverage() {
  return useFlag("coverage_forecast") ? <UnfilledRiskCard limit={5} /> : null;
}
