/**
 * Provider cancellations (Reports tab): clinics Providers cancelled in a date range, with how
 * much notice they gave (Same day, Prior day, Advance). Recorded from the shift's Cancel shift
 * step or a Provider out of office marked "The provider cancelled their clinic".
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarX2 } from "lucide-react";
import { NOTICE_LABELS, describeNotice, localDate, type ExportTable, type ProviderCancellationsReport } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { todayLocal } from "@/features/directory/shared";
import { formatRange, formatDay } from "@/features/calendar/lib";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { ChartCard } from "./chart-kit";
import { shiftDays } from "./range-bar";

const noticeBadge = (kind: "same_day" | "prior_day" | "advance") => (kind === "same_day" ? "late" : kind === "prior_day" ? "attention" : "secondary");

export function ProviderCancellations() {
  const [range, setRange] = useState({ from: shiftDays(todayLocal(), -29), to: todayLocal() });
  const q = useQuery({
    queryKey: liveKey("shift", "provider-cancellations", range.from, range.to),
    enabled: !!range.from && !!range.to && range.from <= range.to,
    queryFn: () => get<ProviderCancellationsReport>(`/api/metrics/provider-cancellations?${new URLSearchParams(range)}`),
  });
  const r = q.data;

  const byProviderTable = (): ExportTable => ({
    title: `Provider cancellations by provider, ${range.from} to ${range.to}`,
    columns: ["Provider", "Cancellations", "Same day", "Prior day", "Advance", "Notice not recorded", "Scribe hours"],
    rows: (r?.byProvider ?? []).map((p) => [p.providerName, p.total, p.sameDay, p.priorDay, p.advance, p.unknown, p.hours]),
  });
  const listTable = (): ExportTable => ({
    title: `Provider cancellations, ${range.from} to ${range.to}`,
    columns: ["Date", "Time", "Provider", "Site", "Scribe", "Told us at", "Notice", "Hours of notice"],
    rows: (r?.rows ?? []).map((x) => [
      localDate(x.startsAt, x.siteTimezone),
      formatRange(x),
      x.providerName,
      x.siteName,
      x.scribeName,
      x.noticeAt,
      x.notice ? NOTICE_LABELS[x.notice.kind] : null,
      x.notice ? x.notice.hours : null,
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
        <p className="text-muted-foreground max-w-prose text-sm">
          Record one from a shift: Cancel shift, then Provider cancelled clinic. For several days, use Provider out of office and tick "The provider cancelled their clinic".
        </p>
      </div>

      {q.isError ? (
        <QueryError onRetry={() => void q.refetch()} />
      ) : !r ? (
        <Skeleton className="h-40 w-full" />
      ) : r.totals.total === 0 ? (
        <EmptyState icon={CalendarX2} title="No provider cancellations in this range">
          When a provider cancels their clinic, cancel the shift with the reason Provider cancelled clinic and it shows here.
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-stack sm:grid-cols-5">
            <Stat label="Cancellations" value={r.totals.total} />
            <Stat label="Same day" value={r.totals.sameDay} />
            <Stat label="Prior day" value={r.totals.priorDay} />
            <Stat label="Advance notice" value={r.totals.advance} />
            <Stat label="Scribe hours lost" value={r.totals.hours} unit="h" />
          </div>

          <ChartCard title="By provider" description="Most cancellations first." table={byProviderTable} flush>
            <Table scrollLabel="Provider cancellations by provider">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Provider</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Same day</TableHead>
                  <TableHead className="text-right">Prior day</TableHead>
                  <TableHead className="text-right">Advance</TableHead>
                  <TableHead className="pr-5 text-right">Scribe hours</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.byProvider.map((p) => (
                  <TableRow key={p.providerId}>
                    <TableCell className="pl-5">{p.providerName}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.total}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.sameDay}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.priorDay}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.advance}</TableCell>
                    <TableCell className="pr-5 text-right tabular-nums">{p.hours}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ChartCard>

          <ChartCard title="Every cancellation" table={listTable} flush>
            <Table scrollLabel="Every provider cancellation">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Shift</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Site</TableHead>
                  <TableHead>Scribe</TableHead>
                  <TableHead className="pr-5">Notice</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.rows.map((x) => (
                  <TableRow key={x.shiftId}>
                    <TableCell className="pl-5 whitespace-nowrap tabular-nums">
                      {formatDay(localDate(x.startsAt, x.siteTimezone))} · {formatRange(x)}
                    </TableCell>
                    <TableCell>{x.providerName}</TableCell>
                    <TableCell>{x.siteName}</TableCell>
                    <TableCell>{x.scribeName ?? <span className="text-muted-foreground">Open</span>}</TableCell>
                    <TableCell className="pr-5">
                      {x.notice ? <Badge variant={noticeBadge(x.notice.kind)}>{describeNotice(x.notice)}</Badge> : <span className="text-muted-foreground">Not recorded</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ChartCard>
        </>
      )}
    </div>
  );
}
