/**
 * Import (ADM1): pick Scribes or Shifts, choose a CSV, Excel file or Google Sheet, map columns,
 * preview, then import. Nothing changes until the Import button; existing details are never overwritten.
 */
import { useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import type { ImportAction, ImportKind, ImportPlan } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { JobProgress } from "@/components/ui/job-progress";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { tzLabel, tzOptions } from "@/lib/timezones";
import { errorMessage, todayLocal } from "@/features/directory/shared";
import { MappingEditor, SourcePicker, TabPicker, useTableMapping } from "./file-mapping";
import { orgZone } from "@/lib/org-zone";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const ACTION_LABELS: Record<ImportAction, string> = {
  create: "New",
  update: "Adds details",
  same: "Already in Roster",
  skip: "Skipped",
  problem: "Needs attention",
};
const ACTION_VARIANT: Record<ImportAction, "success" | "info" | "secondary" | "warning" | "destructive"> = {
  create: "success",
  update: "info",
  same: "secondary",
  skip: "secondary",
  problem: "warning",
};

export function TableImport() {
  const [kind, setKind] = useState<ImportKind>("employees");
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Import scribes and shifts</CardTitle>
          <CardDescription>
            From a CSV file, an Excel workbook or a Google Sheet. Import scribes first, then shifts. A scribe list can bring credential dates too (badges,
            trainings, screenings). You see everything that would change before anything does, and details already in Roster are never overwritten.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ToggleGroup aria-label="What to import">
            <ToggleGroupItem pressed={kind === "employees"} onClick={() => setKind("employees")}>1. Scribes</ToggleGroupItem>
            <ToggleGroupItem pressed={kind === "shifts"} onClick={() => setKind("shifts")}>2. Shifts</ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
      {/* key: switching kind starts over with a fresh file and mapping. */}
      <ImportFlow key={kind} kind={kind} />
    </div>
  );
}

function ImportFlow({ kind }: { kind: ImportKind }) {
  const csv = useTableMapping(kind);
  const toast = useToast();
  const confirm = useConfirm();
  const [createMissing, setCreateMissing] = useState(true);
  const [timezone, setTimezone] = useState(orgZone);
  const [from, setFrom] = useState(todayLocal());
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [done, setDone] = useState<ImportPlan | null>(null);
  const body = () => ({ kind, source: csv.table!.source, rows: csv.table!.rows, mapping: csv.mapping, createMissing, timezone, from: kind === "shifts" ? from : undefined });

  // MOT9: checking a big file can take a while; Cancel stops it (nothing changes while checking).
  const previewJob = useRef<AbortController | null>(null);
  const preview = useMutation({
    mutationFn: () => {
      previewJob.current = new AbortController();
      return post<ImportPlan>("/api/import/preview", body(), { signal: previewJob.current.signal });
    },
    onSuccess: (p) => (setPlan(p), setDone(null)),
  });
  const rowCount = csv.table ? plural(csv.table.rows.length, "row") : "";
  const apply = useMutation({
    mutationFn: () => post<ImportPlan>("/api/import", body()),
    onSuccess: (p) => {
      setDone(p);
      setPlan(null);
      toast(kind === "employees" ? `Imported ${plural(p.counts.create, "new scribe")} and updated ${p.counts.update}.` : `Imported ${plural(p.counts.create, "shift")}.`);
    },
  });
  const changes = plan ? plan.counts.create + plan.counts.update : 0;

  const runImport = async () => {
    if (!plan) return;
    const extra = [plan.newSites.length ? plural(plan.newSites.length, "new site") : "", plan.newProviders.length ? plural(plan.newProviders.length, "new provider") : ""].filter(Boolean).join(" and ");
    const ok = await confirm({
      title: kind === "employees" ? `Import ${plural(plan.counts.create, "scribe")} and update ${plan.counts.update}?` : `Import ${plural(plan.counts.create, "shift")}?`,
      description: `${extra ? `This also adds ${extra}. ` : ""}Rows marked Skipped or Needs attention are left out. Shifts added here can be edited or deleted on the calendar like any other.`,
      confirmLabel: "Import",
    });
    if (ok) apply.mutate();
  };

  if (done) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-stack pt-6">
          <p className="flex items-center gap-stack text-sm font-medium">
            <CheckCircle2 className="text-success size-4" aria-hidden />
            {kind === "employees" ? `Added ${plural(done.counts.create, "scribe")} and updated ${done.counts.update}.` : `Added ${plural(done.counts.create, "shift")}.`}
            {done.counts.newSites ? ` ${plural(done.counts.newSites, "new site")}.` : ""}
            {done.counts.newProviders ? ` ${plural(done.counts.newProviders, "new provider")}.` : ""}
          </p>
          <Button variant="outline" onClick={() => (setDone(null), csv.reset())}>Import another file</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {!csv.table ? (
        <SourcePicker
          label={kind === "employees" ? "Choose a scribe list (CSV or Excel)" : "Choose a shift list (CSV or Excel)"}
          help={
            kind === "employees"
              ? "One row per scribe: name, work email, and optionally phone, sites and start date."
              : "One row per shift: date, start, end, provider, site and scribe (empty for open shifts)."
          }
          t={csv}
          onChange={() => setPlan(null)}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Match the columns</CardTitle>
            <CardDescription>
              {csv.table.name}
              {csv.table.tab && csv.table.tabs.length > 1 ? ` · ${csv.table.tab}` : ""} · {Math.max(0, csv.table.rows.length - 1)} rows.{" "}
              <button type="button" className="text-link underline-offset-4 hover:underline" onClick={() => (csv.reset(), setPlan(null))}>
                Choose another file
              </button>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <TabPicker t={csv} onChange={() => setPlan(null)} />
            {csv.error && <p role="alert" className="text-destructive text-sm">{csv.error}</p>}
            {csv.ready && <MappingEditor kind={kind} table={csv.table} mapping={csv.mapping} credentialTypes={csv.credentialTypes} onChange={(k, c) => (csv.set(k, c), setPlan(null))} />}
            <div className="flex flex-wrap items-end gap-group border-t pt-4">
              {kind === "shifts" && (
                <div className="grid gap-inner">
                  <Label htmlFor="import-from">Import shifts from</Label>
                  <Input id="import-from" type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPlan(null))} className="w-44" />
                </div>
              )}
              <div className="grid gap-inner">
                <Label htmlFor="import-tz">Time zone for new sites</Label>
                <NativeSelect id="import-tz" value={timezone} onChange={(e) => (setTimezone(e.target.value), setPlan(null))}>
                  {tzOptions(timezone).map((tz) => <option key={tz} value={tz}>{tzLabel(tz)}</option>)}
                </NativeSelect>
              </div>
              <Label className="h-9 font-normal">
                <Checkbox checked={createMissing} onChange={(e) => (setCreateMissing(e.target.checked), setPlan(null))} />
                {kind === "employees" ? "Add sites Roster doesn't have yet" : "Add providers and sites Roster doesn't have yet"}
              </Label>
            </div>
            {csv.problems.length > 0 && (
              <ul className="text-warning-foreground list-disc pl-5 text-sm">
                {csv.problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
            {preview.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(preview.error)}</p>}
            <Button onClick={() => preview.mutate()} disabled={!csv.ready || csv.problems.length > 0 || preview.isPending} aria-busy={preview.isPending}>
              {preview.isPending ? "Checking…" : "Preview import"}
            </Button>
            {preview.isPending && (
              <JobProgress
                label="Checking the file"
                steps={["Read the file", "Match rows to Roster", "Show the preview"]}
                current={1}
                count={rowCount}
                onCancel={() => {
                  previewJob.current?.abort();
                  preview.reset();
                }}
              />
            )}
          </CardContent>
        </Card>
      )}
      {plan && (
        <PlanView plan={plan}>
          {apply.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(apply.error)}</p>}
          <Button onClick={runImport} disabled={changes === 0 || apply.isPending} aria-busy={apply.isPending}>
            {apply.isPending ? "Importing…" : changes === 0 ? "Nothing to import" : `Import ${plural(changes, kind === "employees" ? "scribe" : "shift")}`}
          </Button>
          {/* No Cancel once importing: the server finishes the import even if the page stops waiting. */}
          {apply.isPending && (
            <JobProgress
              label="Importing"
              steps={["Check the file", `Save ${plural(changes, kind === "employees" ? "scribe" : "shift")}`, "Show what changed"]}
              current={1}
              count={rowCount}
            />
          )}
        </PlanView>
      )}
    </div>
  );
}

function PlanView({ plan, children }: { plan: ImportPlan; children: React.ReactNode }) {
  const [filter, setFilter] = useState<ImportAction | "all">("all");
  const rows = useMemo(() => (filter === "all" ? plan.rows : plan.rows.filter((r) => r.action === filter)), [plan, filter]);
  const shown = rows.slice(0, 500);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Preview</CardTitle>
        <CardDescription>Nothing has changed yet.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-stack" aria-label="Summary">
          {(Object.keys(ACTION_LABELS) as ImportAction[]).filter((a) => plan.counts[a]).map((a) => (
            <Badge key={a} variant={ACTION_VARIANT[a]}>{ACTION_LABELS[a]}: {plan.counts[a]}</Badge>
          ))}
        </div>
        {(plan.newSites.length > 0 || plan.newProviders.length > 0) && (
          <div className="text-sm">
            {plan.newSites.length > 0 && <p><span className="font-medium">New sites:</span> {plan.newSites.join(", ")}</p>}
            {plan.newProviders.length > 0 && <p><span className="font-medium">New providers:</span> {plan.newProviders.join(", ")}</p>}
            <p className="text-muted-foreground mt-1">If a name here is really someone Roster already has, rename them in Roster to match, then preview again.</p>
          </div>
        )}
        <div className="flex items-center gap-stack">
          <Label htmlFor="plan-filter" className="font-normal">Show</Label>
          <NativeSelect id="plan-filter" value={filter} onChange={(e) => setFilter(e.target.value as ImportAction | "all")}>
            <option value="all">All rows ({plan.rows.length})</option>
            {(Object.keys(ACTION_LABELS) as ImportAction[]).filter((a) => plan.counts[a]).map((a) => (
              <option key={a} value={a}>{ACTION_LABELS[a]} ({plan.counts[a]})</option>
            ))}
          </NativeSelect>
        </div>
        <div className="max-h-[28rem] overflow-auto rounded-control border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Row</TableHead>
                <TableHead>What</TableHead>
                <TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={`${r.row}-${r.label}`}>
                  <TableCell className="text-muted-foreground tabular-nums">{r.row}</TableCell>
                  <TableCell>
                    <div className="font-medium">{r.label}</div>
                    {r.detail && <div className="text-muted-foreground text-xs">{r.detail}</div>}
                  </TableCell>
                  <TableCell><Badge variant={ACTION_VARIANT[r.action]}>{ACTION_LABELS[r.action]}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {rows.length > shown.length && <p className="text-muted-foreground text-xs">Showing the first {shown.length} of {rows.length} rows.</p>}
        {children}
      </CardContent>
    </Card>
  );
}
