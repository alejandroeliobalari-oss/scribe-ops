/**
 * Owned by workstream 4: Open shifts and coverage (docs/adr/0015). Round 3 layout by W5.
 * Coverage is the full board for filling shifts (round 2 FIL1): call-outs and swaps waiting for a
 * manager, every unfilled shift in the chosen range (next two weeks by default, ?days= in the URL)
 * with the most urgent first and the rest by Division, what was done about each and a suggested
 * bonus (SCH7, OPE8, OPE9), the standby list (OPE5), drafting a week in three steps (SCH9, CVG5),
 * provider pairings (PRO1, PRO2, CVG6) and Planning, moved here from the Calendar (CLV2).
 * Tabs live in the address (#gaps, #on-call, #draft, #pairings, #planning). On call: the on-call chief rota and backups on days off (docs/adr/0047).
 */
import { ChangedMark, ChangedProvider, ChangesSince } from "@/features/follow-up/changes";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ArrowLeft, ArrowLeftRight, CheckCircle2, ListChecks, PhoneOff, Sparkles, TriangleAlert, Users } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import {
  addDays,
  COVERAGE_LOG_LABEL,
  COVERAGE_RANGE,
  COVERAGE_RANGE_PRESETS,
  coverageDays,
  coverageRangeWords,
  formatShiftWhen,
  localDate,
  type CoverageGap,
  type DraftRow,
  type PairingRow,
  type PairPref,
} from "@scribe-ops/shared";
import { MoreHoursCard } from "@/features/portal-round3/manager";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
import { OpenReasonsCard, SiteEmergencies, SiteEmergencyButton } from "@/features/open-shifts/shift-tools";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { useToast } from "@/components/toast";
import { timeAgo } from "@/components/assistant/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { JobProgress } from "@/components/ui/job-progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsContent } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { useLookups, todayLocal } from "@/features/calendar/lib";
import { PlanningPanel } from "@/features/calendar/planning";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { useFlag } from "@/lib/flags";
import { UnfilledRiskCard } from "@/features/reports/forecast-card";
import { useUnfilledRisk } from "@/features/reports/api";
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
import { CallListButton } from "@/features/chief-ops/call-list";
import { OnCallTab } from "@/features/chief-ops/on-call-tab";
import { UnconfirmedShifts } from "@/features/chief-ops/unconfirmed-card";
import { AssignedRow, gapSteps, keepRecent, ShiftActions, ShiftTimeline, useRecentAssignments, whyLine } from "@/features/open-shifts/shift-actions";
import { useShiftRequests } from "@/features/open-shifts/api";

const OpenShiftsTab = lazy(() => import("./open-shifts").then((m) => ({ default: m.OpenShiftsTab })));

const TABS = ["gaps", "open-shifts", "on-call", "draft", "pairings", "planning"] as const;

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
  return (
    <ChangedProvider page="coverage">
      <Coverage />
    </ChangedProvider>
  );
}

function Coverage() {
  const [tab, setTab] = usePageTab(TABS, "gaps");
  const [range, setRange] = useCoverageRange();
  const board = useCoverageBoard(range);
  const drafts = useDrafts();
  const callOuts = useManagerCallOuts();
  const swaps = useManagerSwaps();
  const lookups = useLookups();
  const waiting = (callOuts.data ?? []).filter((c) => c.status === "awaiting_chief").length + (swaps.data?.length ?? 0);
  const pickupRequests = useShiftRequests();
  const pendingPickups = (pickupRequests.data ?? []).filter((r) => r.status === "pending").length;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Coverage"
        description="Fill every shift that still needs a scribe, and decide call-outs and swaps."
        actions={<SiteEmergencyButton />}
      />
      <ChangesSince />
      <SiteEmergencies />
      <PageTabs
        label="Coverage sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "gaps", label: "Gaps", count: (board.data?.gaps.filter((g) => !g.past).length ?? 0) + waiting },
          // Issue #60: Open Shifts folded in (scribes' pickup requests, fill mode, WhatsApp announcing).
          { value: "open-shifts", label: "Open shifts", count: pendingPickups || undefined },
          { value: "on-call", label: "On call" },
          { value: "draft", label: "Draft a week", count: drafts.data?.length },
          { value: "pairings", label: "Pairings" },
          { value: "planning", label: "Planning" },
        ]}
      >
        <TabsContent value="gaps" className="space-y-4 pt-3">
          <RiskOnCoverage />
          <CallOutsWaiting />
          <UnconfirmedShifts />
          <SwapsWaiting />
          <MoreHoursCard />
          <Gaps range={range} onRangeChange={setRange} />
          <OpenReasonsCard />
        </TabsContent>
        <TabsContent value="open-shifts" className="pt-3">
          <Suspense fallback={<Skeleton className="h-40" />}>
            <OpenShiftsTab />
          </Suspense>
        </TabsContent>
        <TabsContent value="on-call" className="pt-3">
          <OnCallTab />
        </TabsContent>
        <TabsContent value="draft" className="pt-3">
          <DraftWeek />
        </TabsContent>
        <TabsContent value="pairings" className="pt-3">
          <Pairings />
        </TabsContent>
        <TabsContent value="planning" className="pt-3">
          {lookups.data ? <PlanningPanel lookups={lookups.data} /> : lookups.isError ? <QueryError onRetry={() => lookups.refetch()} /> : <Skeleton className="h-40" />}
        </TabsContent>
      </PageTabs>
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
      <SectionHeader title="Call-outs to approve" description="Approving posts the scribe's shift as urgent and tells the scribes who could cover. If nobody answers in time, the scribe confirms they told you and it posts anyway." />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="max-w-row py-0">
        <CardContent className="divide-y px-0">
          {waiting.map((c) => (
            <div key={c.id} className="border-l-status-callout-foreground flex flex-wrap items-center justify-between gap-stack border-l-4 px-4 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-stack font-medium">
                  <PhoneOff className="text-status-callout-foreground size-4" aria-hidden /> {c.scribeName}
                  <span className="text-muted-foreground text-xs font-normal" title={new Date(c.createdAt).toLocaleString()}>
                    {timeAgo(c.createdAt)}
                  </span>
                </div>
                <div className="text-muted-foreground text-xs">
                  {formatShiftWhen(c)} · {c.providerName} · {c.siteName}
                </div>
                {c.reason && <div className="mt-0.5 text-sm">“{c.reason}”</div>}
              </div>
              <div className="flex flex-wrap gap-stack">
                <CallListButton shiftId={c.shiftId} title={`${formatShiftWhen(c)} · ${c.providerName}`} variant="ghost" />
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
      <Card className="max-w-row py-0">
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
                <Button size="sm" variant="outline" loading={a.denySwap.isPending && a.denySwap.variables === s.id} onClick={() => a.denySwap.mutate(s.id, { onSuccess: () => toast("Swap denied.") })}>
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

/** Urgency by edge color and words (FIL4): red-orange within 24 hours, amber within 3 days. */
const URGENCY = {
  today: { label: "Within 24 hours", variant: "callout", edge: "border-l-status-callout-foreground" },
  soon: { label: "Within 3 days", variant: "open", edge: "border-l-status-open-foreground" },
  later: { label: "Later", variant: "secondary", edge: "border-l-transparent" },
} as const;

type GapFilter = "all" | "today" | "soon" | "past";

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

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Gaps({ range, onRangeChange }: { range: CoverageRangeQuery; onRangeChange: (r: CoverageRangeQuery) => void }) {
  const q = useCoverageBoard(range);
  const a = useCoverageActions();
  const toast = useToast();
  const recent = useRecentAssignments();
  const seen = useRef(new Map<string, CoverageGap>());
  const [filter, setFilter] = useState<GapFilter>("all");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const all = useMemo(() => keepRecent(q.data?.gaps ?? [], seen.current, recent.recent), [q.data, recent.recent]);
  const counts = {
    today: all.filter((g) => !g.past && g.urgency === "today").length,
    soon: all.filter((g) => !g.past && g.urgency === "soon").length,
    past: all.filter((g) => g.past).length,
  };
  const shown = all.filter((g) => (filter === "all" ? true : filter === "past" ? g.past : !g.past && g.urgency === filter));
  // Most urgent first across every Division (FIL4), then the rest by Division.
  const urgent = filter === "all" ? shown.filter((g) => !g.past && g.urgency === "today") : [];
  const groups = useMemo(() => {
    const m = new Map<string, CoverageGap[]>();
    for (const g of shown) {
      if (urgent.includes(g)) continue;
      const k = g.divisionName ?? "No division";
      m.set(k, [...(m.get(k) ?? []), g]);
    }
    return [...m.entries()].sort(([x], [y]) => (x === "No division" ? 1 : y === "No division" ? -1 : x.localeCompare(y)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.map((g) => g.id).join(), urgent.length]);
  // Batch assign (FIL9): only gaps with a best match nobody is holding.
  const batchable = (g: CoverageGap) => !g.past && !!g.best && !g.postedBy && !recent.recent.has(g.id);
  const chosen = all.filter((g) => ticked.has(g.id) && batchable(g));
  const toggle = (id: string) =>
    setTicked((t) => {
      const n = new Set(t);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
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
        <Card className="max-w-row py-0"><QueryError message="Couldn't load coverage." onRetry={() => q.refetch()} /></Card>
      </>
    );
  const open = all.filter((g) => !g.past).length;
  const standbyDays = Object.entries(q.data.standby).sort(([x], [y]) => x.localeCompare(y));
  const words = rangeWords(q.data);
  const custom = q.data.days == null;
  const where = custom ? words : `in ${words}`;
  const row = (g: CoverageGap, showDivision = false) => {
    const r = recent.recent.get(g.id);
    if (r) return <AssignedRow key={g.id} a={r} label={formatShiftWhen(g)} onUndo={() => recent.undo(r)} />;
    return (
      <GapRow
        key={g.id}
        g={g}
        showDivision={showDivision}
        standby={q.data.standby[localDate(g.startsAt, g.siteTimezone)]?.length ?? 0}
        ticked={ticked.has(g.id)}
        onTick={batchable(g) ? () => toggle(g.id) : undefined}
        assigning={recent.assign.isPending && recent.assign.variables?.shiftId === g.id}
        onAssign={(scribeId, name) => void recent.run(g.id, scribeId, name)}
        askingStandby={a.askStandby.isPending && a.askStandby.variables === g.id}
        onAskStandby={() => a.askStandby.mutate(g.id, { onSuccess: (res) => toast(res.asked ? `Asked ${res.asked} on standby.` : "Nobody on standby could be asked.") })}
      />
    );
  };
  return (
    <>
      {picker}
      {/* CVG3: the counts in one sentence; FIL10: the same counts as filters. */}
      <div className={cn("space-y-2 transition-opacity", q.isPlaceholderData && "opacity-60")} aria-live="polite">
        <p className="text-sm">
          {open
            ? `${plural(open, "shift")}${q.data.truncated ? " or more" : ""} ${open === 1 ? "needs" : "need"} a scribe ${where}${counts.today ? `; ${counts.today} ${counts.today === 1 ? "starts" : "start"} within 24 hours` : ""}.`
            : counts.past
              ? `Nothing left to fill ${where}.`
              : null}
          {counts.past > 0 && ` ${plural(counts.past, "shift")} went unfilled.`}
        </p>
        {all.length > 0 && (counts.today > 0 || counts.soon > 0 || counts.past > 0) && (
          <ToggleGroup variant="pills" aria-label="Show">
            <ToggleGroupItem pressed={filter === "all"} onClick={() => setFilter("all")}>
              All <span className="tabular-nums">{all.length}</span>
            </ToggleGroupItem>
            {counts.today > 0 && (
              <ToggleGroupItem pressed={filter === "today"} onClick={() => setFilter("today")}>
                Within 24 hours <span className="tabular-nums">{counts.today}</span>
              </ToggleGroupItem>
            )}
            {counts.soon > 0 && (
              <ToggleGroupItem pressed={filter === "soon"} onClick={() => setFilter("soon")}>
                Within 3 days <span className="tabular-nums">{counts.soon}</span>
              </ToggleGroupItem>
            )}
            {counts.past > 0 && (
              <ToggleGroupItem pressed={filter === "past"} onClick={() => setFilter("past")}>
                Went unfilled <span className="tabular-nums">{counts.past}</span>
              </ToggleGroupItem>
            )}
          </ToggleGroup>
        )}
      </div>
      {q.data.truncated && (
        <Alert>
          <AlertDescription>Showing the soonest {q.data.gaps.length} unfilled shifts in this range. Later ones are left off the list.</AlertDescription>
        </Alert>
      )}
      {all.length === 0 && (
        <Card>
          <EmptyState icon={CheckCircle2} title={custom ? `Every shift ${words} ${q.data.to < todayLocal() ? "had" : "has"} a scribe` : `Every shift in ${words} has a scribe`}>
            Unfilled shifts, and shifts a scribe posted for time off, show up here.
          </EmptyState>
        </Card>
      )}
      {urgent.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title="Within 24 hours" description={`${plural(urgent.length, "shift")} across every division. Fill these first.`} />
          <Card className="max-w-row py-0">
            <CardContent className="divide-y px-0">{urgent.map((g) => row(g, true))}</CardContent>
          </Card>
        </section>
      )}
      {groups.map(([division, list]) => (
        <section key={division} className="space-y-2">
          <SectionHeader title={division} description={sectionCount(list)} />
          <Card className="max-w-row py-0">
            <CardContent className="divide-y px-0">{list.map((g) => row(g))}</CardContent>
          </Card>
        </section>
      ))}
      {standbyDays.length > 0 && (
        <section className="space-y-2">
          <SectionHeader title="On standby" description="Scribes who said they're free to be called on these days." />
          <Card className="max-w-row py-0">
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
      {chosen.length > 0 && (
        <div className="bg-card/95 supports-[backdrop-filter]:bg-card/85 fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-tabbar border-t px-4 py-2.5 backdrop-blur md:sticky md:bottom-4 md:rounded-card md:border md:shadow-raised">
          <div className="mx-auto flex max-w-page flex-wrap items-center justify-between gap-stack">
            <span className="text-sm">{plural(chosen.length, "shift")} ticked</span>
            <div className="flex gap-stack">
              <Button variant="ghost" onClick={() => setTicked(new Set())}>
                Clear
              </Button>
              <Button onClick={() => setReviewing(true)}>
                <ListChecks /> Review {chosen.length} suggested
              </Button>
            </div>
          </div>
        </div>
      )}
      {reviewing && (
        <BatchAssignDialog
          gaps={chosen}
          onClose={() => setReviewing(false)}
          run={async (list) => {
            let ok = 0;
            // One at a time, so the API checks each against the ones before it.
            for (const g of list) if (await recent.run(g.id, g.best!.scribeId, g.best!.name)) ok += 1;
            setTicked(new Set());
            setReviewing(false);
            return ok;
          }}
        />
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

function GapRow({
  g,
  standby,
  showDivision,
  ticked,
  onTick,
  assigning,
  onAssign,
  askingStandby,
  onAskStandby,
}: {
  g: CoverageGap;
  standby: number;
  showDivision?: boolean;
  ticked: boolean;
  onTick?: () => void;
  assigning: boolean;
  onAssign: (scribeId: string, name: string) => void;
  askingStandby: boolean;
  onAskStandby: () => void;
}) {
  const when = formatShiftWhen(g);
  const u = URGENCY[g.urgency];
  const last = g.history[0];
  const steps = gapSteps(g);
  return (
    <div className={cn("flex gap-stack border-l-4 px-4 py-3", g.past ? "border-l-transparent" : u.edge, ticked && "selected")}>
      {onTick ? (
        <Checkbox className="mt-0.5" checked={ticked} onChange={onTick} aria-label={`Tick ${when} to assign ${g.best?.name ?? "the suggested scribe"}`} />
      ) : (
        <span className="w-5 shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-stack font-medium">
            {when}
            {g.past ? <Badge variant="secondary">Went unfilled</Badge> : <Badge variant={u.variant}>{u.label}</Badge>}
            {g.postedBy && <Badge variant="info">Time off for {g.postedBy}</Badge>}
            <ChangedMark id={g.id} />
          </div>
          <div className="text-muted-foreground text-xs">
            {g.providerName} · {g.siteName}
            {showDivision && g.divisionName && ` · ${g.divisionName}`}
            {g.requestCount > 0 && ` · ${plural(g.requestCount, "request")}`}
            {" · "}
            {last
              ? `${COVERAGE_LOG_LABEL[last.kind]} ${timeAgo(last.at)}`
              : g.past
                ? "Never announced."
                : g.openedAt
                  ? `Opened ${timeAgo(g.openedAt)}. Not announced.`
                  : "Not announced."}
          </div>
        </div>
        {!g.past && (
          <ShiftActions
            shift={{ id: g.id, label: `${when} · ${g.providerName}`, siteId: g.siteId, incentiveCents: g.incentiveCents }}
            best={g.postedBy ? null : g.best}
            suggestedBonus={g.suggestion}
            standby={standby}
            onAskStandby={onAskStandby}
            askingStandby={askingStandby}
            announceTo={`/coverage?announce=${g.id}#open-shifts`}
            onAssign={onAssign}
            assigning={assigning}
          />
        )}
        <ShiftTimeline id={g.id} steps={steps} />
      </div>
    </div>
  );
}

/** FIL9: what batch assign will do, before anything is saved. */
function BatchAssignDialog({ gaps, onClose, run }: { gaps: CoverageGap[]; onClose: () => void; run: (list: CoverageGap[]) => Promise<number> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const perScribe = new Map<string, number>();
  for (const g of gaps) perScribe.set(g.best!.scribeId, (perScribe.get(g.best!.scribeId) ?? 0) + 1);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()} className="sm:max-w-lg" dirty={false}>
      <DialogHeader>
        <DialogTitle>Assign {plural(gaps.length, "shift")}?</DialogTitle>
        <DialogDescription>Each shift goes to its best match. Roster checks each one again as it saves, so a shift someone filled meanwhile is skipped.</DialogDescription>
      </DialogHeader>
      <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-control border text-sm">
        {gaps.map((g) => (
          <li key={g.id} className="space-y-0.5 px-3 py-2">
            <div>
              <span className="font-medium">{g.best!.name}</span> → {formatShiftWhen(g)} · {g.providerName}
            </div>
            <div className="text-muted-foreground text-xs">{whyLine(g.best!.name, g.best!.reasons)}</div>
            {(perScribe.get(g.best!.scribeId) ?? 0) > 1 && (
              <div className="text-warning-foreground flex items-center gap-inner text-xs">
                <TriangleAlert className="size-3.5" aria-hidden /> {g.best!.name.split(" ")[0]} is picked for {perScribe.get(g.best!.scribeId)} of these. Check the times don't overlap.
              </div>
            )}
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await run(gaps);
            setBusy(false);
            toast(`Assigned ${plural(ok, "shift")}. Each row has Undo for a few seconds.`);
          }}
        >
          Assign {gaps.length}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ---- Draft a week (SCH9, CVG5) --------------------------------------------

/** The coming Sunday (or today when it is Sunday). */
function nextSunday(today: string) {
  const d = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, d === 0 ? 0 : 7 - d);
}

/** Proposals that need a second look: the same scribe twice on one day, or overtime. */
function clashes(rows: DraftRow[]) {
  const out = new Map<string, string>();
  for (const r of rows) {
    const twice = rows.find((o) => o.id !== r.id && o.scribeId === r.scribeId && o.startsAt < r.endsAt && r.startsAt < o.endsAt);
    if (twice) out.set(r.id, `${r.scribeName.split(" ")[0]} has two proposed shifts at the same time`);
    else if (r.reasons.some((x) => /overtime/i.test(x))) out.set(r.id, "Would go over overtime");
  }
  return out;
}

function Steps({ step }: { step: 1 | 2 | 3 }) {
  const names = ["Choose the week", "Review proposals", "Approve all or some"];
  return (
    <ol className="flex flex-wrap gap-x-group gap-y-inner text-sm" aria-label="Steps">
      {names.map((n, i) => (
        <li key={n} aria-current={step === i + 1 ? "step" : undefined} className={cn("flex items-center gap-inner", step === i + 1 ? "font-medium" : "text-muted-foreground")}>
          <span className={cn("grid size-6 place-items-center rounded-pill border text-xs tabular-nums", step > i + 1 && "bg-success/15 text-success border-transparent", step === i + 1 && "selected")}>
            {step > i + 1 ? <CheckCircle2 className="size-3.5" aria-hidden /> : i + 1}
          </span>
          {n}
        </li>
      ))}
    </ol>
  );
}

function DraftWeek() {
  const q = useDrafts();
  const a = useCoverageActions();
  const toast = useToast();
  const [week, setWeek] = useState(() => nextSunday(todayLocal()));
  const draftJob = useRef<AbortController | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const rows = q.data ?? [];
  const chosen = rows.filter((r) => picked.has(r.id));
  const ids = chosen.length ? chosen.map((r) => r.id) : rows.map((r) => r.id);
  const flagged = useMemo(() => clashes(rows), [rows]);
  const byDay = useMemo(() => {
    const m = new Map<string, DraftRow[]>();
    for (const r of rows) {
      const k = new Date(r.startsAt).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: r.siteTimezone });
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows]);
  const error = coverageError(a.autoDraft.error ?? a.decideDrafts.error);
  const step = rows.length === 0 ? 1 : chosen.length ? 3 : 2;
  return (
    <div className="space-y-4">
      <Steps step={step} />
      {rows.length === 0 && (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-stack py-4">
            <div className="space-y-1">
              <Label htmlFor="draft-week">Week starting</Label>
              <Input id="draft-week" type="date" value={week} onChange={(e) => setWeek(e.target.value)} className="w-44" />
            </div>
            <Button
              loading={a.autoDraft.isPending}
              onClick={() => {
                draftJob.current = new AbortController();
                a.autoDraft.mutate({ weekStart: week, signal: draftJob.current.signal }, {
                  onSuccess: (r) =>
                    toast(r.proposed ? `Drafted ${plural(r.proposed, "assignment")}${r.unmatched ? `. ${r.unmatched} had nobody free.` : ""}.` : r.unmatched ? "Nobody is free for that week's open shifts." : "No open shifts that week."),
                });
              }}
            >
              <Sparkles /> Draft this week
            </Button>
            <p className="text-muted-foreground basis-full text-xs">
              Roster picks the best free scribe for each open shift that week, never double-booking anyone. Nothing changes until you approve.
            </p>
            {a.autoDraft.isPending && (
              <JobProgress
                className="basis-full"
                label="Drafting the week"
                steps={["Find the week's open shifts", "Match a free scribe to each", "Show the proposals"]}
                current={1}
                onCancel={() => {
                  draftJob.current?.abort();
                  a.autoDraft.reset();
                }}
              />
            )}
          </CardContent>
        </Card>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {q.isPending ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <Card className="max-w-row py-0">
          <QueryError message="Couldn't load drafted assignments." onRetry={() => q.refetch()} />
        </Card>
      ) : rows.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-stack">
            <span className="text-sm">
              {chosen.length ? `${chosen.length} of ${rows.length} ticked` : `${plural(rows.length, "proposal")}. Tick some to approve only those.`}
              {flagged.size > 0 && <span className="text-warning-foreground"> {plural(flagged.size, "needs", "need")} a second look.</span>}
            </span>
            <div className="flex gap-stack">
              <Button variant="outline" loading={a.decideDrafts.isPending && a.decideDrafts.variables?.approve === false} onClick={() => a.decideDrafts.mutate({ ids, approve: false }, { onSuccess: () => { setPicked(new Set()); toast("Draft assignments discarded."); } })}>
                Discard {chosen.length ? "ticked" : "all"}
              </Button>
              <Button
                loading={a.decideDrafts.isPending && a.decideDrafts.variables?.approve === true}
                onClick={() =>
                  a.decideDrafts.mutate(
                    { ids, approve: true },
                    { onSuccess: (r) => { setPicked(new Set()); toast(`Assigned ${r.assigned}${r.stale ? `. ${r.stale} were filled meanwhile.` : ""}.`); } },
                  )
                }
              >
                <CheckCircle2 /> Approve {chosen.length ? chosen.length : "all"}
              </Button>
            </div>
          </div>
          {byDay.map(([day, list]) => (
            <section key={day} className="space-y-1.5">
              <h3 className="text-title-card font-semibold">{day}</h3>
              <Card className="max-w-row py-0">
                <CardContent className="divide-y px-0">
                  {list.map((r) => (
                    <label key={r.id} className={cn("flex min-h-11 cursor-pointer items-start gap-stack px-4 py-2.5", picked.has(r.id) && "selected", flagged.has(r.id) && "border-l-status-open-foreground border-l-4")}>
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
                        aria-label={`Tick ${r.scribeName} for ${formatShiftWhen(r)}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm">
                          <span className="font-medium">{r.scribeName}</span> → {formatShiftWhen(r)} · {r.providerName}
                        </span>
                        <span className="text-muted-foreground block text-xs">
                          {r.siteName} · {r.reasons.join(" · ")}
                        </span>
                        {flagged.has(r.id) && (
                          <span className="text-warning-foreground mt-0.5 flex items-center gap-inner text-xs">
                            <TriangleAlert className="size-3.5" aria-hidden /> {flagged.get(r.id)}
                          </span>
                        )}
                      </span>
                    </label>
                  ))}
                </CardContent>
              </Card>
            </section>
          ))}
        </>
      ) : null}
    </div>
  );
}

// ---- Pairings (PRO1, PRO2, CVG6) -------------------------------------------

const PREF_LABEL: Record<PairPref | "", string> = { "": "No preference", preferred: "Preferred", avoid: "Do not pair" };
/** Providers per page of the overview: each one is a small request. */
const OVERVIEW_PAGE = 12;

function Pairings() {
  const lookups = useLookups();
  const [providerId, setProviderId] = useState("");
  const providers = [...(lookups.data?.providers ?? [])].sort((x, y) => x.name.localeCompare(y.name));
  const picked = providers.find((p) => p.id === providerId);
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Who scribes for each provider most, and who they prefer or shouldn't be paired with. Do-not-pair scribes are never suggested and can't pick up that provider's shifts.
      </p>
      {picked ? (
        <PairingDetail providerId={picked.id} providerName={picked.name} onBack={() => setProviderId("")} />
      ) : lookups.isPending ? (
        <Skeleton className="h-40" />
      ) : (
        <PairingOverview providers={providers} onPick={setProviderId} />
      )}
    </div>
  );
}

/** A grid of providers and their usual scribes; tap one to see and set preferences. */
function PairingOverview({ providers, onPick }: { providers: { id: string; name: string }[]; onPick: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(OVERVIEW_PAGE);
  const match = providers.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const page = match.slice(0, limit);
  const results = useQueries({
    queries: page.map((p) => ({ queryKey: liveKey("coverage", "pairings", p.id), queryFn: () => get<PairingRow[]>(`/api/coverage/pairings/${p.id}`) })),
  });
  if (!providers.length)
    return (
      <Card>
        <EmptyState icon={Users} title="No providers yet" action={<SetupLink step="people" />}>
          Add providers to see who usually scribes for them.
        </EmptyState>
      </Card>
    );
  return (
    <div className="space-y-3">
      <div className="max-w-sm space-y-1">
        <Label htmlFor="pair-search">Find a provider</Label>
        <Input id="pair-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ul className="grid gap-stack sm:grid-cols-2 xl:grid-cols-3" aria-label="Providers and their usual scribes">
        {page.map((p, i) => {
          const r = results[i];
          const rows = (r?.data ?? []).filter((x) => x.count > 0 || x.pref).sort((x, y) => (y.pref === "preferred" ? 1 : 0) - (x.pref === "preferred" ? 1 : 0) || y.count - x.count);
          const avoid = rows.filter((x) => x.pref === "avoid").length;
          return (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p.id)} className="bg-card hover:bg-accent/50 h-full w-full space-y-1.5 rounded-card border px-4 py-3 text-left">
                <span className="block font-medium">{p.name}</span>
                {!r?.data ? (
                  <Skeleton className="h-4 w-40" />
                ) : rows.filter((x) => x.pref !== "avoid").length === 0 ? (
                  <span className="text-muted-foreground block text-xs">No usual scribe yet</span>
                ) : (
                  <span className="block text-sm">
                    {rows
                      .filter((x) => x.pref !== "avoid")
                      .slice(0, 3)
                      .map((x) => `${x.name}${x.pref === "preferred" ? " (preferred)" : ` ${x.count}×`}`)
                      .join(", ")}
                  </span>
                )}
                {avoid > 0 && <span className="text-muted-foreground block text-xs">{plural(avoid, "do-not-pair")}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {match.length > limit && (
        <Button variant="outline" onClick={() => setLimit((n) => n + OVERVIEW_PAGE)}>
          Show more ({match.length - limit} left)
        </Button>
      )}
    </div>
  );
}

function PairingDetail({ providerId, providerName, onBack }: { providerId: string; providerName: string; onBack: () => void }) {
  const lookups = useLookups();
  const q = usePairings(providerId);
  const a = useCoverageActions();
  const toast = useToast();
  const [adding, setAdding] = useState("");
  const listed = new Set((q.data ?? []).map((r) => r.scribeId));
  const others = (lookups.data?.scribes ?? []).filter((s) => s.active && !listed.has(s.id));
  const set = (scribeId: string, kind: PairPref | null, name: string) =>
    a.setPairing.mutate({ providerId, scribeId, kind }, { onSuccess: () => toast(kind ? `${name}: ${PREF_LABEL[kind].toLowerCase()}.` : `Cleared ${name}.`) });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-stack">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft /> All providers
        </Button>
        <h3 className="text-title-card font-semibold">{providerName}</h3>
      </div>
      {coverageError(a.setPairing.error) && <p className="text-destructive text-sm">{coverageError(a.setPairing.error)}</p>}
      <Card className="max-w-row py-0">
        <CardContent className="divide-y px-0">
          {q.isPending && <Skeleton className="m-4 h-6" />}
          {q.isError && <QueryError message="Couldn't load pairings." onRetry={() => q.refetch()} />}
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
                  {r.count ? `${plural(r.count, "shift")} together${r.last ? `, last ${new Date(r.last).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}` : "No shifts together yet"}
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
            <div className="flex flex-wrap items-end gap-stack px-4 py-2.5">
              <div className="space-y-1">
                <Label htmlFor="pair-add" className="text-muted-foreground text-xs font-normal">
                  Add a preference for another scribe
                </Label>
                <NativeSelect id="pair-add" value={adding} onChange={(e) => setAdding(e.target.value)} className="max-w-xs">
                  <NativeSelectOption value="">Choose a scribe</NativeSelectOption>
                  {others.map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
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
    </div>
  );
}

/** Workstream 8: open shifts likely to go unfilled (AI6). Shown only when something is at risk (CVG1). */
function RiskOnCoverage() {
  const on = useFlag("coverage_forecast");
  const q = useUnfilledRisk(on);
  const atRisk = (q.data ?? []).some((r) => r.level !== "low");
  return on && atRisk ? <UnfilledRiskCard limit={5} /> : null;
}
