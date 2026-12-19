/**
 * Next two weeks (CLI1, docs/adr/0046): for each of the client's providers and each day, whether
 * the clinic is covered, being filled or closed. Never a scribe's name. A grid on wide screens; a
 * day-by-day list on phones. Managers preview the same view from the client's dashboard.
 */
import { CalendarDays } from "lucide-react";
import { UPCOMING_LABELS, type ClientUpcoming, type UpcomingStatus } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateRange } from "@/lib/format";
import { useUpcoming } from "@/features/client-tools/api";

const BADGE: Record<UpcomingStatus, Status> = { covered: "assigned", filling: "open", closed: "cancelled" };
const SHORT: Record<UpcomingStatus, string> = { covered: "Covered", filling: "Filling", closed: "Closed" };

const dayHead = (d: string) => {
  const dt = new Date(`${d}T00:00:00Z`);
  return {
    weekday: dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
    day: dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
  };
};

export function UpcomingView({ clientId }: { clientId?: string }) {
  const q = useUpcoming(clientId);
  if (q.isPending) return <Skeleton className="h-72" />;
  if (q.isError) return <QueryError className="rounded-card border" message="Couldn't load the next two weeks." onRetry={() => q.refetch()} />;
  const u = q.data;
  return (
    <div className="space-y-4" data-testid="client-upcoming">
      <div>
        <h2 className="text-lg font-semibold">Next two weeks</h2>
        <p className="text-muted-foreground text-sm">
          {formatDateRange(u.from, u.to)}. Each clinic day for your providers: covered, being filled (we're finding a scribe), or clinic closed.
        </p>
      </div>
      <div className="grid grid-cols-3 gap-stack">
        <Stat label="Covered" value={u.totals.covered} hint="clinic days" />
        <Stat label="Being filled" value={u.totals.filling} hint="clinic days" />
        <Stat label="Clinic closed" value={u.totals.closed} hint="clinic days" />
      </div>
      {u.providers.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No clinics in the next two weeks">
          When your providers have scribe shifts coming up, they show here.
        </EmptyState>
      ) : (
        <>
          <Grid u={u} />
          <DayList u={u} />
        </>
      )}
    </div>
  );
}

function Grid({ u }: { u: ClientUpcoming }) {
  return (
    <Card className="hidden overflow-hidden p-0 md:block">
      <Table scrollLabel="Next two weeks by provider" pinFirstColumn>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Provider</TableHead>
            {u.days.map((d) => {
              const h = dayHead(d);
              return (
                <TableHead key={d} className="px-1 text-center text-xs leading-tight">
                  <span className="block">{h.weekday}</span>
                  <span className="text-muted-foreground block font-normal whitespace-nowrap">{h.day}</span>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {u.providers.map((p) => (
            <TableRow key={p.id}>
              <TableCell className="pl-4">
                <span className="font-medium">{p.name}</span>
                {p.department && <span className="text-muted-foreground block text-xs">{p.department}</span>}
              </TableCell>
              {u.days.map((d) => {
                const c = p.cells[d];
                return (
                  <TableCell key={d} className="px-1 text-center">
                    {c ? (
                      <StatusBadge status={BADGE[c.status]} className="px-1">
                        <span className="sr-only">
                          {formatDate(d)}: {UPCOMING_LABELS[c.status]}
                        </span>
                        <span aria-hidden>{SHORT[c.status]}</span>
                      </StatusBadge>
                    ) : (
                      <span className="text-muted-foreground" aria-label={`${formatDate(d)}: no clinic`}>
                        ·
                      </span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

function DayList({ u }: { u: ClientUpcoming }) {
  const days = u.days
    .map((d) => ({ d, rows: u.providers.filter((p) => p.cells[d]).map((p) => ({ p, c: p.cells[d]! })) }))
    .filter((x) => x.rows.length);
  return (
    <div className="space-y-3 md:hidden">
      {days.map(({ d, rows }) => (
        <Card key={d}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">
              <h3>{formatDate(d)}</h3>
            </CardTitle>
            <CardDescription>
              {rows.filter((r) => r.c.status === "filling").length ? `${rows.filter((r) => r.c.status === "filling").length} being filled` : "Nothing being filled"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {rows.map(({ p, c }) => (
                <li key={p.id} className="flex items-center justify-between gap-stack py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    {p.department && <span className="text-muted-foreground block text-xs">{p.department}</span>}
                  </span>
                  <StatusBadge status={BADGE[c.status]}>{UPCOMING_LABELS[c.status]}</StatusBadge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
