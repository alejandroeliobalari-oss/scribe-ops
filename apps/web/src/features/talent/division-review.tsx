/**
 * Division review (Ale, 2026-12-17): the numbers each Division reviews every week (staffing, open
 * Shifts, trained and in-training Scribes, need to hire) and every month (shifts, coverage, staff,
 * leavers, QAA Evals). Chief Scribes see their own Divisions. Download as CSV or a Google Sheet.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  MONTHLY_METRICS,
  QAA_CATEGORIES,
  QAA_CATEGORY_LABELS,
  WEEKLY_METRICS,
  addDaysIso,
  mondayOfIso,
  monthlyReviewTable,
  weeklyReviewTable,
  type MonthlyReview,
  type OpenProviderLine,
  type WeeklyReview,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButton } from "@/features/export/export-button";
import { formatDay, todayLocal } from "@/features/calendar/lib";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

const fmt = (key: string, v: number | null) => (v === null ? "–" : key.endsWith("Pct") ? `${v}%` : String(v));
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

function GroupRow({ label, span }: { label: string; span: number }) {
  return (
    <TableRow className="bg-muted/60 hover:bg-muted/60">
      <TableCell colSpan={span} className="pl-5 text-xs font-semibold">
        {label}
      </TableCell>
    </TableRow>
  );
}

const firstCol = "bg-card sticky left-0 z-sticky min-w-48 max-w-72 pl-5 whitespace-normal";

function Lines({ lines }: { lines: OpenProviderLine[] }) {
  if (!lines.length) return <span className="text-muted-foreground">None</span>;
  return (
    <ul className="space-y-0.5 text-left">
      {lines.map((l) => (
        <li key={l.providerId}>
          <span className="font-medium">{l.name}</span>{" "}
          <span className="text-muted-foreground">
            {l.dates.length} · {l.dates.map((d) => formatDay(d)).join(", ")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function WeeklyTable({ r }: { r: WeeklyReview }) {
  const span = r.columns.length + 1;
  return (
    <Table scrollLabel="Weekly division review">
      <TableHeader>
        <TableRow>
          <TableHead className={firstCol}>Staffing</TableHead>
          {r.columns.map((c) => (
            <TableHead key={c.id} className={cn("min-w-28 text-right last:pr-5", c.id === "total" && "font-semibold")}>
              {c.name}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {WEEKLY_METRICS.slice(0, 4).map((m) => (
          <TableRow key={m.key}>
            <TableCell className={firstCol}>{m.label}</TableCell>
            {r.columns.map((c) => (
              <TableCell key={c.id} className={cn("text-right last:pr-5", c.id === "total" && "font-semibold")}>
                {fmt(m.key, c.values[m.key])}
              </TableCell>
            ))}
          </TableRow>
        ))}
        <TableRow>
          <TableCell className={firstCol}>Details of providers with open shifts this week</TableCell>
          {r.columns.map((c) => (
            <TableCell key={c.id} className="min-w-56 align-top whitespace-normal last:pr-5">
              {c.id === "total" ? <span className="text-muted-foreground">{c.openProviders.reduce((n, l) => n + l.dates.length, 0)} open</span> : <Lines lines={c.openProviders} />}
            </TableCell>
          ))}
        </TableRow>
        <TableRow>
          <TableCell className={firstCol}>Open shifts next week</TableCell>
          {r.columns.map((c) => (
            <TableCell key={c.id} className="min-w-56 align-top whitespace-normal last:pr-5">
              <div className={cn("text-right", c.id === "total" && "font-semibold")}>{c.values.openNextWeek}</div>
              {c.id !== "total" && c.openNext.length > 0 && <Lines lines={c.openNext} />}
            </TableCell>
          ))}
        </TableRow>
        <GroupRow label="Scribes" span={span} />
        {WEEKLY_METRICS.slice(5).map((m) => (
          <TableRow key={m.key}>
            <TableCell className={firstCol}>{m.label}</TableCell>
            {r.columns.map((c) => (
              <TableCell key={c.id} className={cn("text-right last:pr-5", c.id === "total" && "font-semibold")}>
                {fmt(m.key, c.values[m.key])}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function MonthlyTable({ r }: { r: MonthlyReview }) {
  const span = r.columns.length + 1;
  const groups = [...new Set(MONTHLY_METRICS.map((m) => m.group))];
  return (
    <Table scrollLabel="Monthly division review">
      <TableHeader>
        <TableRow>
          <TableHead className={firstCol}>Metric</TableHead>
          {r.columns.map((c) => (
            <TableHead key={c.id} className={cn("min-w-28 text-right last:pr-5", c.id === "total" && "font-semibold")}>
              {c.name}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map((g) => [
          <GroupRow key={g} label={g} span={span} />,
          ...MONTHLY_METRICS.filter((m) => m.group === g).map((m) => (
            <TableRow key={m.key}>
              <TableCell className={firstCol}>{m.label}</TableCell>
              {r.columns.map((c) => (
                <TableCell key={c.id} className={cn("text-right last:pr-5", c.id === "total" && "font-semibold")}>
                  {fmt(m.key, c.values[m.key])}
                </TableCell>
              ))}
            </TableRow>
          )),
        ])}
        {QAA_CATEGORIES.map((k) => (
          <TableRow key={k}>
            <TableCell className={cn(firstCol, "text-muted-foreground")}>{QAA_CATEGORY_LABELS[k]} infractions</TableCell>
            {r.columns.map((c) => (
              <TableCell key={c.id} className={cn("text-muted-foreground text-right last:pr-5", c.id === "total" && "font-semibold")}>
                {c.infractions[k]}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function DivisionReview() {
  const [period, setPeriod] = useState<"weekly" | "monthly">("weekly");
  const [week, setWeek] = useState(() => mondayOfIso(todayLocal()));
  const [month, setMonth] = useState(() => todayLocal().slice(0, 7));
  const weekly = useQuery({
    queryKey: liveKey("shift", "division-review", "weekly", week),
    queryFn: () => get<WeeklyReview>(`/api/talent/review/weekly?week=${week}`),
    enabled: period === "weekly",
  });
  const monthly = useQuery({
    queryKey: liveKey("shift", "division-review", "monthly", month),
    queryFn: () => get<MonthlyReview>(`/api/talent/review/monthly?month=${month}`),
    enabled: period === "monthly",
  });
  const q = period === "weekly" ? weekly : monthly;
  const title = period === "weekly" ? `Weekly division review, week of ${formatDay(week)}` : `Monthly division review, ${monthLabel(month)}`;

  return (
    <Card className="py-0">
      <CardHeader className="gap-stack border-b px-5 pt-5 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-stack">
          <div className="space-y-1">
            <CardTitle>Division review</CardTitle>
            <CardDescription>
              {period === "weekly"
                ? "Staffing for the week: expected, worked and open shifts, trained scribes and hires needed."
                : "The monthly numbers: shifts, coverage, staff, leavers and quality assurance audit (QAA) evals."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-stack">
            <div role="group" aria-label="Period" className="bg-muted inline-flex rounded-control p-0.5">
              {(["weekly", "monthly"] as const).map((p) => (
                <Button key={p} size="sm" variant={period === p ? "secondary" : "ghost"} aria-pressed={period === p} className={cn(period === p && "bg-background ")} onClick={() => setPeriod(p)}>
                  {p === "weekly" ? "Weekly" : "Monthly"}
                </Button>
              ))}
            </div>
            {q.data && (
              <ExportButton
                size="sm"
                table={() => ({ title, ...(period === "weekly" ? weeklyReviewTable(q.data as WeeklyReview) : monthlyReviewTable(q.data as MonthlyReview)) })}
              />
            )}
          </div>
        </div>
        {period === "weekly" ? (
          <div className="flex items-center gap-inner">
            <Button size="icon-sm" variant="outline" aria-label="Previous week" onClick={() => setWeek(addDaysIso(week, -7))}>
              <ChevronLeft />
            </Button>
            <span className="min-w-44 text-center text-sm font-medium" aria-live="polite">
              {formatDay(week)} – {formatDay(addDaysIso(week, 6))}
            </span>
            <Button size="icon-sm" variant="outline" aria-label="Next week" onClick={() => setWeek(addDaysIso(week, 7))}>
              <ChevronRight />
            </Button>
            {week !== mondayOfIso(todayLocal()) && (
              <Button size="sm" variant="ghost" onClick={() => setWeek(mondayOfIso(todayLocal()))}>
                This week
              </Button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-stack">
            <Label htmlFor="review-month">Month</Label>
            <Input id="review-month" type="month" className="w-44" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </div>
        )}
      </CardHeader>
      <CardContent className="px-0 pb-2">
        {q.isPending && <Skeleton className="m-5 h-40" />}
        {q.isError && <QueryError message="Couldn't load the division review." onRetry={() => q.refetch()} />}
        {q.data && q.data.columns.length === 0 && <EmptyState title="No divisions yet">Add divisions in Settings, under Team, to see their numbers here.</EmptyState>}
        {period === "weekly" && weekly.data && weekly.data.columns.length > 0 && <WeeklyTable r={weekly.data} />}
        {period === "monthly" && monthly.data && monthly.data.columns.length > 0 && <MonthlyTable r={monthly.data} />}
        {q.data && (
          <p className="text-muted-foreground px-5 pt-3 pb-3 text-xs">
            {period === "weekly"
              ? "Expected shifts count every published shift; with current scribe assignments counts providers who have a regular scribe. Worked = assigned shifts, less no-shows (call-outs reopen the shift). Staffing % = worked ÷ expected. Need to hire comes from People > Hiring."
              : `Staff and the next 30 days are counted from ${formatDay((q.data as MonthlyReview).asOf)}. Coverage = filled shifts ÷ all shifts. QAA numbers come from the QAA evals logged on scribe profiles that month.`}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
