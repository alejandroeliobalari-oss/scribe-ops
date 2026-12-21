/**
 * Reports page (round two, workstream 6, docs/adr/0030):
 * - Report builder (MET3): dataset, grouping, filters and numbers; save for everyone; compare
 *   with last year (MET7); keep a saved report in a Google Sheet refreshed nightly (MET2).
 * - Division review: weekly and monthly numbers per Division (features/talent/division-review.tsx).
 * - Business review (PRO3): pick a Client and a quarter, open the printable pack.
 * - Clients (PRO3): a name and its Sites. Senior roles set them up.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileSpreadsheet, Plus, Printer, RefreshCw, Save, Trash2 } from "lucide-react";
import {
  DATASET_OPTIONS,
  DEFAULT_REPORT_SPEC,
  RANGE_PRESETS,
  RANGE_PRESET_LABELS,
  REPORT_DATASETS,
  REPORT_DATASET_LABELS,
  REPORT_GROUP_LABELS,
  REPORT_MEASURE_LABELS,
  previousQuarter,
  quarterLabel,
  quarterOf,
  type ClientView,
  type DirectoryProvider,
  type DivisionView,
  type ReportSpec,
  type SavedReportView,
  type Site,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { formatDateRange } from "@/lib/format";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ExportButton } from "@/features/export/export-button";
import { Num } from "@/features/reports/chart-kit";
import { DivisionReview } from "@/features/talent/division-review";
import { ProviderCancellations } from "@/features/reports/provider-cancellations";
import { CheckOutIssues } from "@/features/portal-round3/manager";
import { del, get, patch, post } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { todayLocal } from "@/features/directory/shared";
import { BASE, errText, put, useAct, useClients, useRunReport, useSavedReports } from "@/features/client-reports/api";

const TABS = ["builder", "division", "cancellations", "check-outs", "review", "clients"] as const;
type Tab = (typeof TABS)[number];

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  // A company with no clients (docs/adr/0070) has no business review or Clients tab.
  const noClients = !!useMe().noClients;
  const asked = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? (params.get("tab") as Tab) : "builder";
  const tab = noClients && (asked === "review" || asked === "clients") ? "builder" : asked;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        description={`Build and save your own reports, review each division weekly and monthly, see which providers cancel clinics and what scribes flag at check-out${noClients ? "." : ", and print a quarterly business review for each client."}`}
      />
      <Tabs value={tab} onValueChange={(v) => setParams(v === "builder" ? {} : { tab: v }, { replace: true })}>
        <TabsList aria-label="Reports">
          <TabsTrigger value="builder">Report builder</TabsTrigger>
          <TabsTrigger value="division">Division review</TabsTrigger>
          <TabsTrigger value="cancellations">Provider cancellations</TabsTrigger>
          <TabsTrigger value="check-outs">Check-out issues</TabsTrigger>
          {!noClients && <TabsTrigger value="review">Business review</TabsTrigger>}
          {!noClients && <TabsTrigger value="clients">Clients</TabsTrigger>}
        </TabsList>
        <TabsContent value="builder" className="pt-4">
          <ReportBuilder />
        </TabsContent>
        <TabsContent value="division" className="pt-4">
          <DivisionReview />
        </TabsContent>
        <TabsContent value="cancellations" className="pt-4">
          <ProviderCancellations />
        </TabsContent>
        <TabsContent value="check-outs" className="pt-4">
          <CheckOutIssues />
        </TabsContent>
        <TabsContent value="review" className="pt-4">
          <ReviewPicker />
        </TabsContent>
        <TabsContent value="clients" className="pt-4">
          <p className="text-sm">
            Clients, with their sites, divisions and scribes, now have their own page.{" "}
            <Link to="/clients" className="text-link underline-offset-2 hover:underline">
              Go to Clients
            </Link>
          </p>
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Report builder (MET3, MET2, MET7)

function useLookups() {
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const divisions = useQuery({ queryKey: liveKey("division"), queryFn: () => get<DivisionView[]>("/api/team/divisions"), retry: false });
  const clients = useClients();
  return { sites: sites.data ?? [], providers: providers.data ?? [], divisions: divisions.data ?? [], clients: clients.data ?? [] };
}

/** DAT10: ready-made reports to start from. */
const STARTERS: { name: string; spec: ReportSpec }[] = [
  { name: "Coverage by client, last month", spec: { ...DEFAULT_REPORT_SPEC, groupBy: "client", measures: ["shifts", "covered", "coverage"], range: { preset: "last_month", from: null, to: null } } },
  { name: "Open shifts by site, next 14 days", spec: { ...DEFAULT_REPORT_SPEC, groupBy: "site", measures: ["shifts", "open", "coverage"], range: { preset: "next_14", from: null, to: null } } },
  { name: "Scribe hours by division, this month", spec: { ...DEFAULT_REPORT_SPEC, groupBy: "division", measures: ["hours", "scribes"], range: { preset: "this_month", from: null, to: null } } },
  { name: "Call-outs by weekday, last 90 days", spec: { ...DEFAULT_REPORT_SPEC, dataset: "call_outs", groupBy: "weekday", measures: ["call_outs"], range: { preset: "last_90", from: null, to: null } } },
  { name: "Coverage by week, this quarter vs last year", spec: { ...DEFAULT_REPORT_SPEC, groupBy: "week", measures: ["shifts", "coverage"], range: { preset: "this_quarter", from: null, to: null }, compareYearAgo: true } },
];

function ReportBuilder() {
  const saved = useSavedReports();
  const [spec, setSpec] = useState<ReportSpec>(DEFAULT_REPORT_SPEC);
  const [current, setCurrent] = useState<SavedReportView | null>(null);
  const [name, setName] = useState("");
  const run = useRunReport(spec);
  const me = useMe();
  const canSheets = useCan("settings");
  const toast = useToast();
  const confirm = useConfirm();
  const L = useLookups();
  const keys = [["saved-reports"]];
  const create = useAct(() => post<SavedReportView>(`${BASE}/reports/saved`, { name: name.trim(), spec }), keys);
  const update = useAct(() => put<SavedReportView>(`${BASE}/reports/saved/${current!.id}`, { name: name.trim(), spec }), keys);
  const remove = useAct(() => del(`${BASE}/reports/saved/${current!.id}`), keys);
  const startSheet = useAct(() => post<{ url: string }>(`${BASE}/reports/saved/${current!.id}/live-sheet`), keys);
  const refreshSheet = useAct(() => post(`${BASE}/reports/saved/${current!.id}/live-sheet/refresh`), keys);
  const stopSheet = useAct(() => del(`${BASE}/reports/saved/${current!.id}/live-sheet`), keys);

  // Keep the open report in step with the list (live sheet state, renames).
  const fresh = current ? (saved.data?.find((r) => r.id === current.id) ?? current) : null;
  const mine = !!fresh && (fresh.createdById === me.userId || me.role === "account_manager" || me.role === "senior_chief");
  const opts = DATASET_OPTIONS[spec.dataset];
  const set = (p: Partial<ReportSpec>) => setSpec((s) => ({ ...s, ...p }));
  const setFilter = (p: Partial<ReportSpec["filters"]>) => setSpec((s) => ({ ...s, filters: { ...s.filters, ...p } }));
  const open = (r: SavedReportView | null) => {
    setCurrent(r);
    setSpec(r?.spec ?? DEFAULT_REPORT_SPEC);
    setName(r?.name ?? "");
  };
  const r = run.data;

  return (
    <div className="grid items-start gap-group lg:grid-cols-[16rem_1fr] print:block">
      <Card className="py-0" data-print="hide">
        <CardContent className="px-0">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <h2 className="text-title-card font-semibold">Saved reports</h2>
            <Button size="sm" variant="ghost" onClick={() => open(null)}>
              <Plus /> New report
            </Button>
          </div>
          {saved.isPending && <Skeleton className="m-4 h-6" />}
          {saved.isError && <QueryError message="Couldn't load saved reports." onRetry={() => saved.refetch()} />}
          {saved.data?.length === 0 && <p className="px-4 py-3 text-sm">No saved reports. Build one and press Save.</p>}
          <ul className="divide-y">
            {saved.data?.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => open(s)}
                  aria-current={fresh?.id === s.id ? "true" : undefined}
                  className={cn("hover:bg-muted/60 w-full px-4 py-2 text-left text-sm", fresh?.id === s.id && "bg-muted")}
                >
                  <div className="flex items-center gap-inner font-medium">
                    {s.name}
                    {s.liveSheet && <FileSpreadsheet className="text-success size-3.5" aria-label="Kept in a Google Sheet" />}
                  </div>
                  <div className="text-muted-foreground text-xs">{s.createdBy ? `By ${s.createdBy}` : ""}</div>
                </button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="grid min-w-0 items-start gap-group xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] print:block">
        {/* TAB7: a printed report is its results; the builder and the sheet link stay on screen. */}
        <div className="min-w-0 space-y-4" data-print="hide">
        <Card>
          <CardHeader>
            <CardTitle>{fresh ? fresh.name : "New report"}</CardTitle>
            <CardDescription>Choose what to count, how to group it and which dates. The result updates as you choose. You see shifts in the divisions you look after.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!fresh && (
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold">Start from a ready-made report</h3>
                <div className="flex flex-wrap gap-inner" role="group" aria-label="Ready-made reports">
                  {STARTERS.filter((st) => !(me.noClients && st.spec.groupBy === "client")).map((st) => (
                    <button
                      key={st.name}
                      type="button"
                      onClick={() => (setSpec(st.spec), setName(st.name))}
                      aria-pressed={name === st.name}
                      className="text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:selected rounded-pill min-h-8 border px-3 text-xs font-medium aria-pressed:border-transparent pointer-coarse:min-h-touch"
                    >
                      {st.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-stack sm:grid-cols-3 xl:grid-cols-1">
              <Field label="Data" id="rb-dataset">
                <NativeSelect
                  id="rb-dataset"
                  className="w-full"
                  value={spec.dataset}
                  onChange={(e) => {
                    const ds = e.target.value as ReportSpec["dataset"];
                    const o = DATASET_OPTIONS[ds];
                    setSpec((s) => ({
                      ...s,
                      dataset: ds,
                      groupBy: o.groups.includes(s.groupBy) ? s.groupBy : "site",
                      measures: s.measures.filter((m) => o.measures.includes(m)).length ? s.measures.filter((m) => o.measures.includes(m)) : [o.measures[0]!],
                      filters: { ...s.filters, status: ds === "shifts" ? s.filters.status : null },
                    }));
                  }}
                >
                  {REPORT_DATASETS.map((d) => (
                    <option key={d} value={d}>
                      {REPORT_DATASET_LABELS[d]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Group by" id="rb-group">
                <NativeSelect id="rb-group" className="w-full" value={spec.groupBy} onChange={(e) => set({ groupBy: e.target.value as ReportSpec["groupBy"] })}>
                  {opts.groups.filter((g) => !(me.noClients && g === "client")).map((g) => (
                    <option key={g} value={g}>
                      {REPORT_GROUP_LABELS[g]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Dates" id="rb-range">
                <NativeSelect id="rb-range" className="w-full" value={spec.range.preset} onChange={(e) => set({ range: { ...spec.range, preset: e.target.value as ReportSpec["range"]["preset"] } })}>
                  {RANGE_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {RANGE_PRESET_LABELS[p]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            {spec.range.preset === "custom" && (
              <div className="flex flex-wrap items-center gap-inner">
                <Input type="date" aria-label="From" className="w-38" value={spec.range.from ?? ""} onChange={(e) => set({ range: { ...spec.range, from: e.target.value || null } })} />
                <span className="text-muted-foreground text-sm">to</span>
                <Input type="date" aria-label="To" className="w-38" value={spec.range.to ?? ""} onChange={(e) => set({ range: { ...spec.range, to: e.target.value || null } })} />
              </div>
            )}

            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Numbers to show</legend>
              <div className="flex flex-wrap gap-x-group gap-y-stack">
                {opts.measures.map((m) => (
                  <label key={m} className="flex items-center gap-stack text-sm">
                    <Checkbox
                      checked={spec.measures.includes(m)}
                      onChange={(e) => set({ measures: e.target.checked ? opts.measures.filter((x) => x === m || spec.measures.includes(x)) : spec.measures.filter((x) => x !== m) })}
                    />
                    {REPORT_MEASURE_LABELS[m]}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="grid gap-stack sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-2">
              <legend className="mb-1.5 text-sm font-medium">Only include</legend>
              <OneOf label="Division" value={spec.filters.divisionIds[0]} items={L.divisions} onChange={(v) => setFilter({ divisionIds: v ? [v] : [] })} />
              {!me.noClients && <OneOf label="Client" value={spec.filters.clientIds[0]} items={L.clients} onChange={(v) => setFilter({ clientIds: v ? [v] : [] })} />}
              <OneOf label="Site" value={spec.filters.siteIds[0]} items={L.sites} onChange={(v) => setFilter({ siteIds: v ? [v] : [] })} />
              <OneOf label="Provider" value={spec.filters.providerIds[0]} items={L.providers} onChange={(v) => setFilter({ providerIds: v ? [v] : [] })} />
              {spec.dataset === "shifts" && (
                <Field label="Shifts" id="rb-status">
                  <NativeSelect id="rb-status" className="w-full" value={spec.filters.status ?? ""} onChange={(e) => setFilter({ status: (e.target.value || null) as ReportSpec["filters"]["status"] })}>
                    <option value="">All shifts</option>
                    <option value="covered">Covered only</option>
                    <option value="open">Open only</option>
                  </NativeSelect>
                </Field>
              )}
            </fieldset>

            <label className="flex items-center gap-stack text-sm">
              <Switch checked={spec.compareYearAgo} onCheckedChange={(v) => set({ compareYearAgo: v })} aria-label="Compare with the same dates last year" />
              Compare with the same dates last year
            </label>

            <div className="flex flex-wrap items-end gap-stack border-t pt-4">
              <Field label="Report name" id="rb-name" className="min-w-0 flex-1 basis-56">
                <Input id="rb-name" placeholder="e.g. Coverage by client, last month" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              {fresh && mine ? (
                <>
                  <Button disabled={!name.trim()} loading={update.isPending} onClick={() => update.mutate(undefined, { onSuccess: () => toast("Report saved."), onError: (e) => toast(errText(e)) })}>
                    <Save /> Save
                  </Button>
                  <Button variant="outline" disabled={!name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (s) => (open(s), toast("Saved as a new report.")), onError: (e) => toast(errText(e)) })}>
                    Save as new
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete this report"
                    onClick={async () =>
                      (await confirm({ title: `Delete ${fresh.name}?`, description: fresh.liveSheet ? "Its Google Sheet stays in Drive but stops updating." : "Everyone loses this saved report.", confirmLabel: "Delete", destructive: true })) &&
                      remove.mutate(undefined, { onSuccess: () => (open(null), toast("Report deleted.")), onError: (e) => toast(errText(e)) })
                    }
                  >
                    <Trash2 />
                  </Button>
                </>
              ) : (
                <Button disabled={!name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (s) => (open(s), toast("Report saved for every manager.")), onError: (e) => toast(errText(e)) })}>
                  <Save /> Save
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {fresh && canSheets && (
          <Card>
            <CardHeader>
              <CardTitle>Live Google Sheet</CardTitle>
              <CardDescription>Roster rewrites the sheet every night with the latest numbers for this report's dates, so leadership can keep it open in Sheets.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-stack">
              {fresh.liveSheet ? (
                <>
                  <Button asChild variant="outline">
                    <a href={fresh.liveSheet.url} target="_blank" rel="noreferrer">
                      <ExternalLink /> Open the sheet
                    </a>
                  </Button>
                  <Button variant="ghost" loading={refreshSheet.isPending} onClick={() => refreshSheet.mutate(undefined, { onSuccess: () => toast("Sheet refreshed."), onError: (e) => toast(errText(e)) })}>
                    <RefreshCw /> Refresh now
                  </Button>
                  <Button variant="ghost" onClick={() => stopSheet.mutate(undefined, { onSuccess: () => toast("The sheet stays in Drive but won't update."), onError: (e) => toast(errText(e)) })}>
                    Stop updating
                  </Button>
                  <p className={cn("w-full text-xs", fresh.liveSheet.lastError ? "text-destructive" : "text-muted-foreground")} role={fresh.liveSheet.lastError ? "alert" : undefined}>
                    {fresh.liveSheet.lastError ?? (fresh.liveSheet.lastRefreshedAt ? `Last refreshed ${new Date(fresh.liveSheet.lastRefreshedAt).toLocaleString()}` : "Not refreshed yet")}
                  </p>
                </>
              ) : (
                <Button
                  variant="outline"
                  loading={startSheet.isPending}
                  onClick={() =>
                    startSheet.mutate(undefined, {
                      onSuccess: (res) => (window.open(res.url, "_blank"), toast("Google Sheet made. It refreshes every night.")),
                      onError: (e) => toast(errText(e) === "That didn't work. Check your connection and try again." ? "Couldn't make the sheet. Check Google is connected in Settings > Email." : errText(e)),
                    })
                  }
                >
                  <FileSpreadsheet /> Keep in a Google Sheet
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        </div>
        <div className="min-w-0 xl:sticky xl:top-4">
        <Card className="pb-0" aria-live="polite">
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-stack">
            <div className="space-y-1">
              <CardTitle>{name.trim() || "Results"}</CardTitle>
              <CardDescription>
                {r ? `${formatDateRange(r.range.from, r.range.to)}${r.yearAgo ? `, compared with ${formatDateRange(r.yearAgo.from, r.yearAgo.to)}` : ""}` : "…"}
                {run.isFetching && r && <span role="status"> · Updating…</span>}
              </CardDescription>
            </div>
            {r && <ExportButton size="sm" table={() => ({ title: name.trim() || `Report ${r.range.from} to ${r.range.to}`, columns: r.columns.map((c) => c || "Group"), rows: r.rows })} />}
          </CardHeader>
          <CardContent className="px-0">
            {run.isError && <QueryError message={errText(run.error)} onRetry={() => run.refetch()} />}
            {!r && run.isPending && <Skeleton className="mx-5 mb-5 h-24" />}
            {r && r.rows.length === 0 && <p className="px-5 pb-5 text-sm">Nothing matches these dates and filters.</p>}
            {r && r.rows.length > 0 && (
              <div>
                <Table scrollLabel="Report results">
                  <TableHeader>
                    <TableRow>
                      {r.columns.map((c, i) => (
                        <TableHead key={i} className={cn(i === 0 ? "pl-5" : "text-right", i === r.columns.length - 1 && "pr-5")}>
                          {c || <span className="sr-only">Group</span>}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.rows.map((row, i) => (
                      <TableRow key={i} className={cn(row[0] === "Total" && i === r.rows.length - 1 && "font-medium")}>
                        {row.map((v, j) => (
                          <TableCell key={j} className={cn(j === 0 ? "pl-5" : "text-right tabular-nums", j === row.length - 1 && "pr-5")}>
                            {j === 0 ? (v === null ? "–" : String(v)) : <Num value={v as number | string | null} />}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
        </div>
      </div>
    </div>
  );
}

function Field({ label, id, className, children }: { label: string; id: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("grid gap-inner", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function OneOf({ label, value, items, onChange }: { label: string; value: string | undefined; items: { id: string; name: string }[]; onChange: (v: string | null) => void }) {
  const id = `rb-f-${label.toLowerCase()}`;
  return (
    <Field label={label} id={id}>
      <NativeSelect id={id} className="w-full" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Any {label.toLowerCase()}</option>
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );
}

// ---------------------------------------------------------------------------
// Business review (PRO3)

function ReviewPicker() {
  const clients = useClients();
  const thisQ = quarterOf(todayLocal());
  const quarters = useMemo(() => {
    const out = [thisQ];
    for (let i = 0; i < 7; i++) out.push(previousQuarter(out[out.length - 1]!));
    return out;
  }, [thisQ]);
  const [clientId, setClientId] = useState("");
  const [quarter, setQuarter] = useState(previousQuarter(thisQ));
  // "Our own" locations get no business review (docs/adr/0070).
  const real = useMemo(() => (clients.data ?? []).filter((c) => !c.internal), [clients.data]);
  useEffect(() => {
    if (!clientId && real[0]) setClientId(real[0].id);
  }, [real, clientId]);

  if (clients.isPending) return <Skeleton className="h-24" />;
  if (clients.isError) return <QueryError message="Couldn't load clients." onRetry={() => clients.refetch()} />;
  if (!real.length)
    return (
      <Card>
        <EmptyState icon={Printer} title="No clients yet">
          A business review covers one client: a health system or group and its sites. Add one on the <Link to="/reports?tab=clients" className="underline underline-offset-4">Clients</Link> tab.
        </EmptyState>
      </Card>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Quarterly business review</CardTitle>
        <CardDescription>A printable page for a client: coverage, fill rate, time to fill, provider pulse and new scribes for the quarter. Print it or save it as a PDF.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-stack">
        <Field label="Client" id="qbr-client" className="min-w-0 flex-1 basis-56">
          <NativeSelect id="qbr-client" className="w-full" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            {real.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Quarter" id="qbr-quarter">
          <NativeSelect id="qbr-quarter" value={quarter} onChange={(e) => setQuarter(e.target.value)}>
            {quarters.map((q) => (
              <option key={q} value={q}>
                {quarterLabel(q)}
                {q === thisQ ? " (so far)" : ""}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Button asChild disabled={!clientId}>
          <Link to={`/business-review/${clientId}?quarter=${quarter}`}>
            <Printer /> Open the pack
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Clients (PRO3)

