/**
 * Parallel-Run Check (ADM2): upload this week's Humanity Shifts export and see every
 * difference from Roster. Read-only; run it weekly until Humanity is dropped.
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { MISMATCH_LABELS, addDays, startOfWeek, type MismatchKind, type ParallelReport, type ParallelSide } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportButton } from "@/features/export/export-button";
import { post } from "@/lib/api";
import { errorMessage, todayLocal } from "@/features/directory/shared";
import { CsvPicker, MappingEditor, useCsvMapping } from "./csv-mapping";

const side = (s?: ParallelSide) => (s ? `${s.start}-${s.end} · ${s.scribe ?? "Open"}` : "—");
const VARIANT: Record<MismatchKind, "warning" | "info" | "destructive" | "secondary"> = {
  missing_in_roster: "warning",
  missing_in_humanity: "warning",
  different_scribe: "destructive",
  different_time: "info",
  unknown_provider: "secondary",
};

export function ParallelCheck() {
  const csv = useCsvMapping("shifts");
  const monday = startOfWeek(todayLocal());
  const [from, setFrom] = useState(monday);
  const [to, setTo] = useState(addDays(monday, 13));
  const [report, setReport] = useState<ParallelReport | null>(null);
  const [filter, setFilter] = useState<MismatchKind | "all">("all");
  const run = useMutation({
    mutationFn: () => post<ParallelReport>("/api/import/parallel-check", { csv: csv.file!.text, mapping: csv.mapping, from, to }),
    onSuccess: setReport,
  });
  const rows = report ? (filter === "all" ? report.mismatches : report.mismatches.filter((m) => m.kind === filter)) : [];
  const kinds = report ? [...new Set(report.mismatches.map((m) => m.kind))] : [];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Compare with Humanity</CardTitle>
          <CardDescription>
            While both systems run, check each week that they agree. Export the same weeks from Humanity's Shifts report and Roster lists every shift that is missing, has a
            different scribe or a different time. Nothing is changed or saved.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!csv.file ? (
            <CsvPicker label="Choose the Humanity Shifts export (CSV)" help="Cover the same dates you pick below." onFile={(f) => (setReport(null), csv.load(f))} error={csv.error} />
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                {csv.file.name} · {csv.file.rowCount} rows.{" "}
                <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => (csv.reset(), setReport(null))}>
                  Choose another file
                </button>
              </p>
              <MappingEditor kind="shifts" file={csv.file} mapping={csv.mapping} onChange={(k, c) => (csv.set(k, c), setReport(null))} />
            </>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="pc-from">From</Label>
              <Input id="pc-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pc-to">To</Label>
              <Input id="pc-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
            </div>
            <Button onClick={() => run.mutate()} disabled={!csv.file || csv.problems.length > 0 || from > to || run.isPending} aria-busy={run.isPending}>
              {run.isPending ? "Comparing…" : "Compare"}
            </Button>
          </div>
          {csv.problems.length > 0 && <ul className="text-warning-foreground list-disc pl-5 text-sm">{csv.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {run.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(run.error)}</p>}
        </CardContent>
      </Card>

      {report && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <CardTitle className="text-base">
                {report.mismatches.length === 0 ? "Roster and Humanity agree" : `${report.mismatches.length} ${report.mismatches.length === 1 ? "difference" : "differences"}`}
              </CardTitle>
              <CardDescription>
                {report.from} to {report.to}: {report.humanityShifts} shifts in Humanity, {report.rosterShifts} in Roster, {report.matched} identical.
              </CardDescription>
            </div>
            {report.mismatches.length > 0 && (
              <ExportButton
                size="sm"
                table={() => ({
                  title: `Humanity differences ${report.from} to ${report.to}`,
                  columns: ["Difference", "Date", "Provider", "Humanity", "Roster"],
                  rows: report.mismatches.map((m) => [MISMATCH_LABELS[m.kind], m.date, m.provider, side(m.humanity), side(m.roster)]),
                })}
              />
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {report.mismatches.length === 0 ? (
              <p className="flex items-center gap-2 text-sm"><CheckCircle2 className="text-success size-4" aria-hidden /> Every shift matches.</p>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <Label htmlFor="pc-filter" className="font-normal">Show</Label>
                  <NativeSelect id="pc-filter" value={filter} onChange={(e) => setFilter(e.target.value as MismatchKind | "all")}>
                    <option value="all">All differences</option>
                    {kinds.map((k) => <option key={k} value={k}>{MISMATCH_LABELS[k]}</option>)}
                  </NativeSelect>
                </div>
                <div className="max-h-[32rem] overflow-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Provider</TableHead>
                        <TableHead>Humanity</TableHead>
                        <TableHead>Roster</TableHead>
                        <TableHead>Difference</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((m, i) => (
                        <TableRow key={i}>
                          <TableCell className="tabular-nums">{m.date}</TableCell>
                          <TableCell>{m.provider}</TableCell>
                          <TableCell>{side(m.humanity)}</TableCell>
                          <TableCell>{side(m.roster)}</TableCell>
                          <TableCell><Badge variant={VARIANT[m.kind]}>{MISMATCH_LABELS[m.kind]}</Badge></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
            {report.unreadable.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer">{report.unreadable.length} rows couldn't be read</summary>
                <ul className="text-muted-foreground mt-2 list-disc pl-5">{report.unreadable.slice(0, 50).map((u) => <li key={u.row}>Row {u.row}: {u.detail}</li>)}</ul>
              </details>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
