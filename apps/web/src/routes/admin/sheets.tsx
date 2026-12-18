/**
 * Sheets: connected Google spreadsheets feeding Sites, Providers and Scribes. The AI reads each tab
 * when Ale presses Check; every value shown comes from a cell and links to it. Nothing changes
 * until Ale applies. Owned by the Sheet sync thread.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { ExternalLink, FileSpreadsheet, Plus, RefreshCw, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import {
  SHEET_FIELDS,
  SHEET_KINDS,
  SHEET_KIND_LABEL,
  type SheetApplyResult,
  type SheetChange,
  type SheetKind,
  type SheetPreview,
  type SheetSource,
  type TabReading,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { useEmailStatus } from "@/components/email/google-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, del, post } from "@/lib/api";
import { useConfirm } from "@/components/confirm";
import { formatDateTime } from "@/features/directory/shared";
import { CellLink, SHEETS_SCOPE, sheetErrorMessage, useSheetSources } from "@/features/sheets/shared";

export function SheetsPage() {
  const sources = useSheetSources();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Sheets"
        description="Connect Google spreadsheets that list sites, providers or scribes. The AI reads each tab when you press Check; every value comes from a cell you can open. Nothing changes until you apply."
      />
      <GoogleAccess />
      {sources.isPending ? (
        <Skeleton className="h-32" />
      ) : sources.isError ? (
        <p className="text-destructive text-sm">{sheetErrorMessage(sources.error)}</p>
      ) : (
        <>
          <SourcesCard sources={sources.data} />
          {sources.data.length > 0 && <CheckCard />}
        </>
      )}
    </div>
  );
}

/** Warns when Google isn't connected or the connection predates the Sheets permission. */
function GoogleAccess() {
  const status = useEmailStatus();
  if (!status.data) return null;
  const g = status.data.google;
  if (g && g.scopes.includes(SHEETS_SCOPE)) return null;
  return (
    <Alert variant="setup">
      <TriangleAlert />
      <AlertTitle>{g ? "Reconnect Google to allow Sheets" : "Connect your Google account first"}</AlertTitle>
      <AlertDescription>
        <span>
          {g
            ? "Your Google connection was made before the app could read Sheets. Reconnect it and allow “See your Google Sheets spreadsheets”."
            : "The app reads Sheets as your connected Google account."}{" "}
          {/* Underlined: a link inside a sentence must not rely on color alone (axe link-in-text-block). */}
          <Link to="/settings?page=email" className="text-link underline underline-offset-4">
            Open Settings
          </Link>
        </span>
      </AlertDescription>
    </Alert>
  );
}

// ---- connected spreadsheets ---------------------------------------------------------

function SourcesCard({ sources }: { sources: SheetSource[] }) {
  const [link, setLink] = useState("");
  const connect = useMutation({ mutationFn: (l: string) => post<SheetSource>("/api/sheets/sources", { link: l }), onSuccess: () => setLink("") });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connected spreadsheets</CardTitle>
        <CardDescription>Share each spreadsheet with your connected Google account (view access is enough). The app never edits a Sheet.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {sources.map((s) => (
          <SourceBlock key={s.id} source={s} />
        ))}
        <form
          className="flex max-w-form gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (link.trim()) connect.mutate(link.trim());
          }}
        >
          <Input aria-label="Spreadsheet link" placeholder="Paste a Google Sheets link" value={link} onChange={(e) => setLink(e.target.value)} />
          <Button type="submit" variant={sources.length ? "outline" : "default"} disabled={!link.trim() || connect.isPending}>
            <Plus /> {connect.isPending ? "Connecting…" : "Connect"}
          </Button>
        </form>
        {connect.isError && <p className="text-destructive text-sm">{sheetErrorMessage(connect.error)}</p>}
      </CardContent>
    </Card>
  );
}

function SourceBlock({ source }: { source: SheetSource }) {
  const setExcluded = useMutation({
    mutationFn: (ids: number[]) => api<SheetSource>(`/api/sheets/sources/${source.id}`, { method: "PATCH", body: JSON.stringify({ excludedSheetIds: ids }) }),
  });
  const remove = useMutation({ mutationFn: () => del(`/api/sheets/sources/${source.id}`) });
  const confirm = useConfirm();
  const toggle = (sheetId: number, on: boolean) =>
    setExcluded.mutate(on ? source.excludedSheetIds.filter((x) => x !== sheetId) : [...source.excludedSheetIds, sheetId]);

  return (
    <div className="rounded-control border">
      <div className="flex flex-wrap items-center justify-between gap-stack border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-stack">
          <FileSpreadsheet className="text-success size-4 shrink-0" />
          <span className="truncate font-medium">{source.title}</span>
          <span className="text-muted-foreground text-xs">
            {source.lastCheckedAt ? `checked ${formatDateTime(source.lastCheckedAt)}` : "not checked yet"}
          </span>
        </div>
        <div className="flex gap-inner">
          <Button variant="ghost" size="sm" asChild>
            <a href={source.url} target="_blank" rel="noreferrer">
              <ExternalLink /> Open
            </a>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={remove.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: `Disconnect “${source.title}”?`,
                description: "Records already applied stay in the app.",
                confirmLabel: "Disconnect",
                destructive: true,
              });
              if (ok) remove.mutate();
            }}
          >
            <Trash2 /> Disconnect
          </Button>
        </div>
      </div>
      {source.tabs.length === 0 ? (
        <p className="px-3 py-2 text-sm">Tabs are read when you press Check.</p>
      ) : (
        <ul className="divide-y">
          {source.tabs.map((t) => (
            <TabRow key={t.sheetId} tab={t} onToggle={(on) => toggle(t.sheetId, on)} busy={setExcluded.isPending} />
          ))}
        </ul>
      )}
    </div>
  );
}

function TabRow({ tab, onToggle, busy }: { tab: TabReading; onToggle: (on: boolean) => void; busy: boolean }) {
  const used = tab.kind !== "other" && !tab.excluded;
  const defs = tab.kind === "other" ? [] : SHEET_FIELDS[tab.kind];
  return (
    <li className="grid gap-inner px-3 py-row sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-stack">
      <Switch checked={!tab.excluded} onCheckedChange={onToggle} disabled={busy} aria-label={`Read tab ${tab.title}`} className="mt-0.5" />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-stack text-sm">
          <span className={tab.excluded ? "text-muted-foreground line-through" : "font-medium"}>{tab.title}</span>
          {tab.excluded ? (
            <Badge variant="outline">Switched off</Badge>
          ) : tab.kind === "other" ? (
            <Badge variant="outline">Not used</Badge>
          ) : (
            <Badge variant="secondary">{SHEET_KIND_LABEL[tab.kind]}</Badge>
          )}
          {!tab.excluded && (
            <span className="text-muted-foreground inline-flex items-center gap-inner text-xs" title={tab.by === "ai" ? "Read by the AI" : "The AI wasn't available; read by header names"}>
              {tab.by === "ai" ? <Sparkles className="size-3" /> : null}
              {tab.by === "ai" ? "AI" : "Header names"}
              {tab.note && ` · ${tab.note}`}
            </span>
          )}
        </div>
        {used && (
          <div className="text-muted-foreground flex flex-wrap gap-x-stack gap-y-0.5 text-xs">
            <span>Headers in row {tab.headerRow}</span>
            {tab.columns.map((c) => (
              <span key={c.field}>
                {defs.find((d) => d.key === c.field)?.label ?? c.field} ← {c.column} “{c.header}”
              </span>
            ))}
          </div>
        )}
        {!tab.excluded && tab.warnings.length > 0 && (
          <ul className="text-warning-foreground space-y-0.5 text-xs">
            {tab.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

// ---- check, preview, apply --------------------------------------------------------------

function CheckCard() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<SheetApplyResult | null>(null);
  const check = useMutation({
    mutationFn: () => post<SheetPreview>("/api/sheets/check"),
    onSuccess: (p) => {
      setResult(null);
      setSelected(new Set(p.changes.filter((c) => c.problems.length === 0).map((c) => c.key)));
    },
  });
  const apply = useMutation({
    mutationFn: () => post<SheetApplyResult>("/api/sheets/apply", { keys: [...selected] }),
    onSuccess: (r) => {
      setResult(r);
      check.reset();
    },
  });

  const p = check.data;
  const applicable = useMemo(() => p?.changes.filter((c) => c.problems.length === 0) ?? [], [p]);
  const blocked = p ? p.changes.length - applicable.length : 0;
  const toggle = (keys: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const k of keys) {
        if (on) n.add(k);
        else n.delete(k);
      }
      return n;
    });
  const newSitesOff = p?.changes.some((c) => c.target === "sites" && c.kind === "create" && !selected.has(c.key)) ?? false;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-stack">
        <div className="space-y-1">
          <CardTitle>Check for changes</CardTitle>
          <CardDescription>Reads every switched-on tab now and lists what's new or different.</CardDescription>
        </div>
        <Button onClick={() => check.mutate()} disabled={check.isPending || apply.isPending}>
          <RefreshCw className={check.isPending ? "animate-spin" : undefined} /> {check.isPending ? "Reading Sheets…" : "Check Sheets"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        {check.isError && <p className="text-destructive text-sm">{sheetErrorMessage(check.error)}</p>}
        {apply.isError && <p className="text-destructive text-sm">{sheetErrorMessage(apply.error)}</p>}
        {result && (
          <Alert>
            <AlertTitle>Applied</AlertTitle>
            <AlertDescription>
              {[
                `${result.created} added`,
                `${result.updated} updated`,
                result.notInSheet ? `${result.notInSheet} flagged Not in Sheet` : null,
                result.skipped ? `${result.skipped} skipped because the Sheets changed since the check; check again to see them` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </AlertDescription>
          </Alert>
        )}

        {p && (
          <>
            <p className="text-sm">
              Read {SHEET_KINDS.map((k) => `${p.recordsRead[k]} ${SHEET_KIND_LABEL[k].toLowerCase()}`).join(", ")} ·{" "}
              {SHEET_KINDS.reduce((n, k) => n + p.unchanged[k], 0)} already up to date · {applicable.length} to apply
              {blocked > 0 && ` · ${blocked} need fixing in the Sheet`}
            </p>
            {p.warnings.map((w) => (
              <Alert key={w} variant="warning">
                <TriangleAlert />
                <AlertDescription>{w}</AlertDescription>
              </Alert>
            ))}
            {SHEET_KINDS.map((k) => (
              <ChangeTable key={k} kind={k} changes={p.changes.filter((c) => c.target === k)} selected={selected} onToggle={toggle} />
            ))}
            {newSitesOff && (
              <p className="text-muted-foreground text-xs">New sites you leave unticked are also left off the providers and scribes that list them.</p>
            )}
            {p.notInSheet.length > 0 && (
              <div className="space-y-1">
                <h3 className="text-title-card font-semibold">No longer in the Sheets ({p.notInSheet.length})</h3>
                <p className="text-muted-foreground text-xs">They stay in the app. Applying flags them “Not in Sheet” on their page so you can decide what to do.</p>
                <p className="text-sm">{p.notInSheet.map((m) => `${m.name} (${SHEET_KIND_LABEL[m.target].toLowerCase().replace(/s$/, "")})`).join(", ")}</p>
              </div>
            )}
            {p.changes.length === 0 && p.notInSheet.length === 0 && <p className="text-sm">Everything matches the Sheets.</p>}
          </>
        )}
      </CardContent>
      {p && (p.changes.length > 0 || p.notInSheet.length > 0) && (
        <CardFooter className="gap-stack">
          <Button disabled={apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending ? "Applying…" : selected.size > 0 ? `Apply ${selected.size} ${selected.size === 1 ? "change" : "changes"}` : "Mark as checked"}
          </Button>
          {selected.size === 0 && <span className="text-muted-foreground text-xs">Links records to the Sheets and updates Not in Sheet flags, without changing anyone.</span>}
        </CardFooter>
      )}
    </Card>
  );
}

function ChangeTable({
  kind,
  changes,
  selected,
  onToggle,
}: {
  kind: SheetKind;
  changes: SheetChange[];
  selected: Set<string>;
  onToggle: (keys: string[], on: boolean) => void;
}) {
  if (changes.length === 0) return null;
  const applicable = changes.filter((c) => c.problems.length === 0);
  const allOn = applicable.length > 0 && applicable.every((c) => selected.has(c.key));
  return (
    <section className="space-y-2">
      <h3 className="text-title-card font-semibold">
        {SHEET_KIND_LABEL[kind]} <span className="text-muted-foreground font-normal">({changes.length})</span>
      </h3>
      <div className="rounded-control border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <Checkbox
                  aria-label={`Select all ${SHEET_KIND_LABEL[kind].toLowerCase()}`}
                  checked={allOn}
                  disabled={applicable.length === 0}
                  onChange={(e) => onToggle(applicable.map((c) => c.key), e.target.checked)}
                />
              </TableHead>
              <TableHead className="w-56">Name</TableHead>
              <TableHead>Change and source cell</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {changes.map((c) => (
              <TableRow key={c.key} className="align-top">
                <TableCell>
                  <Checkbox
                    aria-label={`Apply ${c.name}`}
                    checked={selected.has(c.key)}
                    disabled={c.problems.length > 0}
                    onChange={(e) => onToggle([c.key], e.target.checked)}
                  />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <div className="flex flex-wrap items-center gap-stack font-medium">
                    {c.name}
                    {c.kind === "create" ? <Badge variant="success">New</Badge> : <Badge variant="secondary">Update</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-inner">
                    {c.sources.map((s) => (
                      <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-link text-xs underline underline-offset-2">
                        {s.spreadsheetTitle} › {s.sheetTitle} row {s.cell.replace(/^[A-Z]+/, "")}
                      </a>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {c.problems.length > 0 && (
                    <ul className="text-destructive mb-1 space-y-0.5 text-xs">
                      {c.problems.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  )}
                  <ul className="space-y-1 text-xs">
                    {c.changes.map((f) => (
                      <li key={f.field} className="flex flex-wrap items-center gap-x-inner gap-y-0.5">
                        <span className="text-muted-foreground">{f.label}:</span>
                        {c.kind === "update" && (
                          <>
                            <span className="line-through decoration-1 opacity-60">{f.from ?? "empty"}</span>→
                          </>
                        )}
                        <span>{f.to}</span>
                        <CellLink source={f.source} showSpreadsheet={false} />
                      </li>
                    ))}
                  </ul>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
