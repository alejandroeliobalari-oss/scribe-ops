/**
 * All-clients overview (SAM2) with each client's health (SAM1), docs/adr/0045. Sorted by who
 * needs attention: the lowest health score first. Tapping a client opens its page.
 */
import { AlertOctagon, AlertTriangle, Building2, CheckCircle2, type LucideIcon } from "lucide-react";
import { Link, useNavigate } from "react-router";
import {
  HEALTH_FACTOR_LABELS,
  HEALTH_LABELS,
  healthConfig,
  type ClientHealth,
  type ClientMonth,
  type ClientOverviewRow,
  type HealthFactor,
  type HealthStatus,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { useTunables } from "@/features/tunables/api";
import { useCan } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/features/reports/chart-kit";
import { pct } from "@/features/client-reports/api";
import { useClientsHealth } from "./api";

const BADGE: Record<HealthStatus, { variant: "success" | "warning" | "callout"; icon: LucideIcon }> = {
  green: { variant: "success", icon: CheckCircle2 },
  amber: { variant: "warning", icon: AlertTriangle },
  red: { variant: "callout", icon: AlertOctagon },
};

/** Green, amber or red with an icon and words, so it reads without color too. */
export function HealthBadge({ health, className }: { health: ClientHealth; className?: string }) {
  const b = BADGE[health.status];
  const Icon = b.icon;
  return (
    <Badge variant={b.variant} className={cn("gap-1 tabular-nums", className)}>
      <Icon className="size-3.5" aria-hidden />
      {HEALTH_LABELS[health.status]} · {health.score}
    </Badge>
  );
}

const monthShort = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

/** Six months of coverage as a small line, with the target dashed. */
export function CoverageTrend({ months, target, className }: { months: ClientMonth[]; target: number; className?: string }) {
  const pts = months.map((m, i) => ({ i, v: m.coverage === null ? null : m.coverage * 100 }));
  const known = pts.filter((p) => p.v !== null) as { i: number; v: number }[];
  const label = `Coverage by month: ${months.map((m) => `${monthShort(m.month)} ${m.coverage === null ? "no shifts" : `${Math.round(m.coverage * 100)}%`}`).join(", ")}. Target ${target}%.`;
  const w = 120;
  const h = 32;
  const lo = Math.min(target, ...known.map((p) => p.v)) - 5;
  const y = (v: number) => h - ((v - lo) / Math.max(1, 100 - lo)) * h;
  const x = (i: number) => (i / (months.length - 1)) * w;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className={cn("overflow-visible", className)}>
      <line x1={0} x2={w} y1={y(target)} y2={y(target)} className="stroke-muted-foreground" strokeDasharray="3 3" strokeWidth={1} />
      {known.length > 1 && <polyline points={known.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")} fill="none" className="stroke-primary" strokeWidth={1.75} />}
      {known.map((p) => (
        <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={p.i === months.length - 1 ? 2.5 : 1.5} className="fill-primary" />
      ))}
    </svg>
  );
}

/** How the score is worked out: the weights straight from the shared file. */
/** How the score is worked out, from Settings > Clients (docs/adr/0052). `weights` is kept for older callers; the saved settings win. */
export function HealthWeights(_props: { weights?: Record<string, number> }) {
  const { weights, limits: L, bands, defaultTarget } = healthConfig(useTunables());
  const canEdit = useCan("settings");
  return (
    <div className="space-y-2 text-sm">
      <p>
        Every client starts at 100. Each part below can take off up to its points. {bands.green} and up is healthy, {bands.amber} to {bands.green - 1} needs a look, under {bands.amber} is at risk.
      </p>
      <ul className="space-y-0.5">
        {(Object.entries(weights) as [HealthFactor, number][]).map(([k, w]) => (
          <li key={k} className="flex justify-between gap-group">
            <span>{HEALTH_FACTOR_LABELS[k] ?? k}</span>
            <span className="tabular-nums">{w === 0 ? "not counted" : `up to ${w}`}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        Coverage uses the client's coverage commitment, or {defaultTarget}% without one, and costs its full points {L.coverageGapPoints} points under target. Call-outs count from {L.callOutRate.ok} per 100 shifts, open shifts from{" "}
        {L.timeToFillHours.ok} hours to fill, each open concern {L.concernPoints.open} points and each overdue one {L.concernPoints.overdue} more, each staffing risk {L.staffingPoints}. Client satisfaction counts once clients answer the
        quarterly check.
      </p>
      {canEdit && (
        <p className="text-xs">
          <Link className="text-link underline-offset-4 hover:underline" to="/settings?page=clients">
            Change these in Settings
          </Link>
        </p>
      )}
    </div>
  );
}

const nextDate = (r: ClientOverviewRow) => [r.renewalOn, r.nextReviewOn].filter(Boolean).sort()[0] ?? null;

export function ClientsOverview() {
  const q = useClientsHealth();
  const navigate = useNavigate();
  const columns: DataColumn<ClientOverviewRow>[] = [
    {
      id: "name",
      header: "Client",
      cell: (r) => <span className="font-medium">{r.name}</span>,
      sortValue: (r) => r.name,
    },
    { id: "health", header: "Health", cell: (r) => <HealthBadge health={r.health} />, sortValue: (r) => r.health.score },
    {
      id: "why",
      header: "Why",
      cell: (r) => <span className="text-muted-foreground text-sm">{r.health.reasons[0]?.text ?? "Nothing to worry about."}</span>,
      priority: 3,
    },
    { id: "hours", header: "Hours this month", cell: (r) => <span className="tabular-nums">{r.hoursThisMonth.toLocaleString()}</span>, sortValue: (r) => r.hoursThisMonth, align: "end", priority: 2 },
    {
      id: "coverage",
      header: "Coverage",
      cell: (r) => (
        <span className="tabular-nums">
          {pct(r.coverageThisMonth)} <span className="text-muted-foreground text-xs">of {r.targetPct}%</span>
        </span>
      ),
      sortValue: (r) => r.coverageThisMonth ?? -1,
      align: "end",
    },
    { id: "trend", header: "Last 6 months", cell: (r) => <CoverageTrend months={r.months} target={r.targetPct} />, priority: 2, cardLabel: false },
    {
      id: "concerns",
      header: "Open concerns",
      cell: (r) =>
        r.openConcerns ? (
          <Badge variant="attention" className="tabular-nums">
            {r.openConcerns}
            {r.overdueConcerns ? `, ${r.overdueConcerns} overdue` : ""}
          </Badge>
        ) : (
          <span className="text-muted-foreground">None</span>
        ),
      sortValue: (r) => r.openConcerns * 10 + r.overdueConcerns,
      priority: 2,
    },
    {
      id: "next",
      header: "Next date",
      cell: (r) => {
        const d = nextDate(r);
        return d ? `${d === r.renewalOn ? "Renewal" : "Review"} ${formatDate(d)}` : <span className="text-muted-foreground">Not set</span>;
      },
      sortValue: (r) => nextDate(r) ?? "9999",
      priority: 4,
    },
  ];
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-stack space-y-0">
        <div>
          <CardTitle className="text-base">
            <h2>All clients</h2>
          </CardTitle>
          <CardDescription>This month so far, the ones that need you first.</CardDescription>
        </div>
        {q.data && (
          <InfoTip label="How health is worked out">
            <HealthWeights weights={q.data.weights} />
          </InfoTip>
        )}
      </CardHeader>
      <CardContent className="px-0 pb-0">
        {q.isPending && <Skeleton className="mx-6 mb-6 h-32" />}
        {q.isError && <QueryError className="mx-6 mb-6" message="Couldn't load the clients." onRetry={() => q.refetch()} />}
        {q.data && q.data.clients.length === 0 && (
          <EmptyState icon={Building2} title="No clients yet" className="mb-6" action={<SetupLink step="structure" />}>
            Add a client under Setup to see its health here.
          </EmptyState>
        )}
        {q.data && q.data.clients.length > 0 && (
          <DataTable
            label="All clients"
            rows={q.data.clients}
            columns={columns}
            getRowId={(r) => r.id}
            rowHref={(r) => `/clients/${r.id}`}
            onRowClick={(r) => navigate(`/clients/${r.id}`)}
            rowLabel={(r) => `Open ${r.name}`}
          />
        )}
      </CardContent>
    </Card>
  );
}
