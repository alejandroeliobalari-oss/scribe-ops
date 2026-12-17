/**
 * Humanity import (ADM1): pick Employees or Shifts, map columns, preview, then import.
 * Nothing changes until the Import button; existing details are never overwritten.
 */
import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import type { HumanityKind, ImportAction, ImportPlan } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { tzLabel, tzOptions } from "@/lib/timezones";
import { errorMessage, todayLocal } from "@/features/directory/shared";
import { CsvPicker, MappingEditor, useCsvMapping } from "./csv-mapping";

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

export function HumanityImport() {
  const [kind, setKind] = useState<HumanityKind>("employees");
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Import from Humanity</CardTitle>
          <CardDescription>
            Bring your scribes and future shifts across in one go. Import Employees first, then Shifts. You see everything that would change before anything does, and
            details already in Roster are never overwritten.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ToggleGroup aria-label="What to import">
            <ToggleGroupItem pressed={kind === "employees"} onClick={() => setKind("employees")}>1. Employees</ToggleGroupItem>
            <ToggleGroupItem pressed={kind === "shifts"} onClick={() => setKind("shifts")}>2. Shifts</ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
      {/* key: switching kind starts over with a fresh file and mapping. */}
      <ImportFlow key={kind} kind={kind} />
    </div>
  );
}

function ImportFlow({ kind }: { kind: HumanityKind }) {
  const csv = useCsvMapping(kind);
  const toast = useToast();
  const confirm = useConfirm();
  const [createMissing, setCreateMissing] = useState(true);
  const [timezone, setTimezone] = useState("America/New_York");
  const [from, setFrom] = useState(todayLocal());
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [done, setDone] = useState<ImportPlan | null>(null);
  const body = () => ({ kind, csv: csv.file!.text, mapping: csv.mapping, createMissing, timezone, from: kind === "shifts" ? from : undefined });

  const preview = useMutation({ mutationFn: () => post<ImportPlan>("/api/import/humanity/preview", body()), onSuccess: (p) => (setPlan(p), setDone(null)) });
  const apply = useMutation({
    mutationFn: () => post<ImportPlan>("/api/import/humanity", body()),
    onSuccess: (p) => {
      setDone(p);
      setPlan(null);
      toast(kind === "employees" ? `Imported ${plural(p.counts.create, "new scribe")} and updated ${p.counts.update}` : `Imported ${plural(p.counts.create, "shift")}`);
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
        <CardContent className="flex flex-col items-start gap-3 pt-6">
          <p className="flex items-center gap-2 text-sm font-medium">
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
      {!csv.file ? (
        <CsvPicker
          label={kind === "employees" ? "Choose the Humanity Staff export (CSV)" : "Choose the Humanity Shifts export (CSV)"}
          help={kind === "employees" ? "In Humanity: Staff, then Export. Names, emails, phones and locations." : "In Humanity: Reports, then Shifts Scheduled, export as CSV from today onward."}
          onFile={(f) => (setPlan(null), csv.load(f))}
          error={csv.error}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Match the columns</CardTitle>
            <CardDescription>
              {csv.file.name} · {csv.file.rowCount} rows.{" "}
              <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => (csv.reset(), setPlan(null))}>
                Choose another file
              </button>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <MappingEditor kind={kind} file={csv.file} mapping={csv.mapping} onChange={(k, c) => (csv.set(k, c), setPlan(null))} />
            <div className="flex flex-wrap items-end gap-4 border-t pt-4">
              {kind === "shifts" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="import-from">Import shifts from</Label>
                  <Input id="import-from" type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPlan(null))} className="w-44" />
                </div>
              )}
              <div className="grid gap-1.5">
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
            <Button onClick={() => preview.mutate()} disabled={csv.problems.length > 0 || preview.isPending} aria-busy={preview.isPending}>
              {preview.isPending ? "Checking…" : "Preview import"}
            </Button>
          </CardContent>
        </Card>
      )}
      {plan && (
        <PlanView plan={plan}>
          {apply.isError && <p role="alert" className="text-destructive text-sm">{errorMessage(apply.error)}</p>}
          <Button onClick={runImport} disabled={changes === 0 || apply.isPending} aria-busy={apply.isPending}>
            {apply.isPending ? "Importing…" : changes === 0 ? "Nothing to import" : `Import ${plural(changes, kind === "employees" ? "scribe" : "shift")}`}
          </Button>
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
        <div className="flex flex-wrap gap-2" aria-label="Summary">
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
        <div className="flex items-center gap-2">
          <Label htmlFor="plan-filter" className="font-normal">Show</Label>
          <NativeSelect id="plan-filter" value={filter} onChange={(e) => setFilter(e.target.value as ImportAction | "all")}>
            <option value="all">All rows ({plan.rows.length})</option>
            {(Object.keys(ACTION_LABELS) as ImportAction[]).filter((a) => plan.counts[a]).map((a) => (
              <option key={a} value={a}>{ACTION_LABELS[a]} ({plan.counts[a]})</option>
            ))}
          </NativeSelect>
        </div>
        <div className="max-h-[28rem] overflow-auto rounded-md border">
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
