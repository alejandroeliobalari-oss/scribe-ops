/**
 * The managers' side of the scribe portal, ideas round three (workstream 8, docs/adr/0049):
 * - MoreHoursCard (SCR2): on Coverage > Gaps, Scribes who asked for more hours, fewest hours first.
 * - CheckOutIssues (SCR3): Reports > Check-out issues, what Scribes flagged after their shifts.
 * - ShoutOutsSection (SCR5): thank-yous on a Scribe's profile, with Hide for managers.
 * Chief Scribes see only their Divisions' Scribes and Shifts (the API scopes every list).
 */
import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, Eye, EyeOff, Heart } from "lucide-react";
import {
  CHECK_OUT_ISSUES,
  CHECK_OUT_ISSUE_LABEL,
  localDate,
  moreHoursLabel,
  type CheckOutReport,
  type ExportTable,
  type MoreHoursScribe,
  type ShoutOutView,
} from "@scribe-ops/shared";
import { SectionHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { todayLocal, formatDate } from "@/features/directory/shared";
import { formatDay, formatTime } from "@/features/calendar/lib";
import { ChartCard } from "@/features/reports/chart-kit";
import { shiftDays } from "@/features/reports/range-bar";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const base = "/api/scribe-insights";

// ---------------------------------------------------------------------------
// SCR2 Scribes who want more hours

export const useMoreHoursScribes = () => useQuery({ queryKey: liveKey("scribe", "more-hours"), queryFn: () => get<MoreHoursScribe[]>(`${base}/more-hours`) });

export function MoreHoursCard() {
  const q = useMoreHoursScribes();
  if (!q.data?.length) return null;
  return (
    <section className="space-y-2" aria-labelledby="more-hours-title">
      <SectionHeader
        id="more-hours-title"
        title="Scribes who want more hours"
        description="They asked in the portal. Smart assign lists them first, with a Wants more hours badge."
      />
      <Card className="max-w-row py-0">
        <CardContent className="divide-y px-0">
          {q.data.map((s) => (
            <div key={s.scribeId} className="flex flex-wrap items-center justify-between gap-stack px-4 py-2.5">
              <div className="min-w-0">
                <Link to={`/scribes/${s.scribeId}`} className="text-link font-medium hover:underline">
                  {s.name}
                </Link>
                <div className="text-muted-foreground text-xs">{moreHoursLabel(s.moreHours)}</div>
              </div>
              <Badge variant="outline" className="tabular-nums">
                {s.weekHours} h this week
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}

// ---------------------------------------------------------------------------
// SCR3 Check-out issues report

export function CheckOutIssues() {
  const [range, setRange] = useState({ from: shiftDays(todayLocal(), -29), to: todayLocal() });
  const q = useQuery({
    queryKey: liveKey("shift", "check-out-issues", range.from, range.to),
    enabled: !!range.from && !!range.to && range.from <= range.to,
    queryFn: () => get<CheckOutReport>(`${base}/check-outs?${new URLSearchParams(range)}`),
  });
  const r = q.data;
  const listTable = (): ExportTable => ({
    title: `Check-out issues, ${range.from} to ${range.to}`,
    columns: ["Date", "Time", "Scribe", "Provider", "Site", "Issues", "Note"],
    rows: (r?.rows ?? []).map((x) => [
      localDate(x.startsAt, x.siteTimezone),
      formatTime(x.startsAt, x.siteTimezone),
      x.scribeName,
      x.providerName,
      x.siteName,
      x.issues.map((i) => CHECK_OUT_ISSUE_LABEL[i]).join(", "),
      x.note,
    ]),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-stack">
        <Field label="From">
          <DateField value={range.from} max={range.to} onValueChange={(from: string) => setRange((x) => ({ ...x, from }))} />
        </Field>
        <Field label="To">
          <DateField value={range.to} min={range.from} onValueChange={(to: string) => setRange((x) => ({ ...x, to }))} />
        </Field>
        <p className="text-muted-foreground max-w-prose text-sm">After each shift the portal asks scribes how it went. Problems they flag go to the shift's chief and show here.</p>
      </div>
      {q.isError ? (
        <QueryError onRetry={() => void q.refetch()} />
      ) : !r ? (
        <Skeleton className="h-40 w-full" />
      ) : r.total === 0 ? (
        <EmptyState icon={ClipboardCheck} title="No check-outs in this range">
          When scribes answer "How did your shift go?" in the portal, the answers are counted here.
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-stack sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Check-outs" value={r.total} />
            <Stat label="With a problem" value={r.withIssues} />
            {CHECK_OUT_ISSUES.map((k) => (
              <Stat key={k} label={CHECK_OUT_ISSUE_LABEL[k]} value={r.counts[k] ?? 0} />
            ))}
          </div>
          {r.rows.length > 0 && (
            <ChartCard title="Every problem flagged" description="Newest shift first." table={listTable} flush>
              <Table scrollLabel="Check-out problems">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Shift</TableHead>
                    <TableHead>Scribe</TableHead>
                    <TableHead>Provider</TableHead>
                    <TableHead className="pr-5">What happened</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.rows.map((x) => (
                    <TableRow key={x.id}>
                      <TableCell className="pl-5 whitespace-nowrap tabular-nums">{formatDay(localDate(x.startsAt, x.siteTimezone))}</TableCell>
                      <TableCell>{x.scribeName}</TableCell>
                      <TableCell>
                        {x.providerName}
                        <div className="text-muted-foreground text-xs">{x.siteName}</div>
                      </TableCell>
                      <TableCell className="pr-5">
                        <div className="flex flex-wrap gap-inner">
                          {x.issues.map((i) => (
                            <Badge key={i} variant={i === "ehr_down" || i === "provider_late" ? "attention" : "secondary"}>
                              {CHECK_OUT_ISSUE_LABEL[i]}
                            </Badge>
                          ))}
                        </div>
                        {x.note && <p className="mt-1 text-sm">“{x.note}”</p>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ChartCard>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SCR5 Shout-outs on the Scribe profile

export function ShoutOutsSection({ scribeId }: { scribeId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const key = liveKey("scribe", "shout-outs", scribeId);
  const q = useQuery({ queryKey: key, queryFn: () => get<ShoutOutView[]>(`${base}/shout-outs?scribeId=${encodeURIComponent(scribeId)}`) });
  const act = useMutation({
    mutationFn: ({ id, hide }: { id: string; hide: boolean }) => post(`${base}/shout-outs/${id}/${hide ? "hide" : "show"}`),
    onSuccess: (_r, v) => {
      toast(v.hide ? "Hidden. The scribe no longer sees it." : "Shown again.");
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const list = q.data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-inner">
          <Heart className="size-4" aria-hidden /> Thank-yous
        </CardTitle>
        <CardDescription>From managers and colleagues. Hide one that shouldn't be there; the scribe stops seeing it.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <Skeleton className="h-12" />
        ) : q.isError ? (
          <QueryError onRetry={() => void q.refetch()} />
        ) : !list.length ? (
          <p className="text-muted-foreground text-sm">None yet.</p>
        ) : (
          <ul className="divide-y">
            {list.map((k) => (
              <li key={k.id} className="flex items-start justify-between gap-stack py-2">
                <div className={k.hidden ? "text-muted-foreground min-w-0 text-sm line-through" : "min-w-0 text-sm"}>
                  <p className="[overflow-wrap:anywhere]">“{k.message}”</p>
                  <p className="text-muted-foreground text-xs">
                    {k.fromName}
                    {k.peer ? " (colleague)" : ""} · {formatDate(k.createdAt.slice(0, 10))}
                    {k.shiftLabel && ` · ${k.shiftLabel}`}
                    {k.hidden && " · Hidden"}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={k.hidden ? `Show the thank-you from ${k.fromName}` : `Hide the thank-you from ${k.fromName}`}
                  loading={act.isPending && act.variables?.id === k.id}
                  onClick={() => act.mutate({ id: k.id, hide: !k.hidden })}
                >
                  {k.hidden ? <Eye /> : <EyeOff />} {k.hidden ? "Show" : "Hide"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
