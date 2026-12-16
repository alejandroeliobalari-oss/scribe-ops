/**
 * Google Sheet source for the Provider directory or the Scribe roster: connect a tab, map its
 * columns, then preview and apply changes. Owned by the Sheet sync thread.
 */
import { useConfirm } from "@/components/confirm";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ExternalLink, FileSpreadsheet, RefreshCw, TriangleAlert } from "lucide-react";
import {
  SHEET_FIELDS,
  SHEET_TARGET_LABEL,
  guessMapping,
  mappingProblems,
  type SheetApplyResult,
  type SheetHeadersResult,
  type SheetInspectResult,
  type SheetMapping,
  type SheetPreview,
  type SheetSource,
  type SheetTarget,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { useEmailStatus } from "@/components/email/google-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, del, post } from "@/lib/api";
import { Field, formatDateTime } from "@/features/directory/shared";
import { SHEETS_SCOPE, sheetErrorMessage, useSheetSources } from "@/features/sheets/shared";

const WHO: Record<SheetTarget, string> = { providers: "providers", scribes: "scribes" };

export function SheetSyncPage({ target }: { target: SheetTarget }) {
  const sources = useSheetSources();
  const source = sources.data?.find((s) => s.target === target);
  const [editing, setEditing] = useState(false);

  return (
    <div className="space-y-4">
      <div>
        <Link to={`/${target}`} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
          <ArrowLeft className="size-4" /> {target === "providers" ? "Providers" : "Scribes"}
        </Link>
      </div>
      <PageHeader
        title={`${SHEET_TARGET_LABEL[target]} from Google Sheets`}
        description={`Read ${WHO[target]} from one tab of a spreadsheet. You see every change before it's applied; the Sheet is never edited.`}
      />
      <GoogleAccess />
      {sources.isPending ? (
        <Skeleton className="h-32" />
      ) : sources.isError ? (
        <p className="text-destructive text-sm">{sheetErrorMessage(sources.error)}</p>
      ) : !source || editing ? (
        <SheetSetup key={source?.id ?? "new"} target={target} source={source} onDone={() => setEditing(false)} />
      ) : (
        <>
          <SourceSummary source={source} onEdit={() => setEditing(true)} />
          <PreviewPanel key={source.id + source.sheetId + JSON.stringify(source.mapping)} source={source} />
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
    <Alert variant="warning">
      <TriangleAlert />
      <AlertTitle>{g ? "Reconnect Google to allow Sheets" : "Connect your Google account first"}</AlertTitle>
      <AlertDescription>
        <span>
          {g
            ? "Your Google connection was made before the app could read Sheets. Reconnect it and allow “See your Google Sheets spreadsheets”."
            : "The app reads Sheets as your work Google account."}{" "}
          <Link to="/settings" className="text-primary underline-offset-4 hover:underline">
            Open Settings
          </Link>
        </span>
      </AlertDescription>
    </Alert>
  );
}

// ---- setup: link -> tab -> header row -> mapping ---------------------------

function SheetSetup({ target, source, onDone }: { target: SheetTarget; source?: SheetSource; onDone: () => void }) {
  const confirm = useConfirm();
  const [link, setLink] = useState(source?.url ?? "");
  const [sheet, setSheet] = useState<SheetInspectResult | null>(null);
  const [sheetId, setSheetId] = useState<number | null>(source?.sheetId ?? null);
  const [headerRow, setHeaderRow] = useState(source?.headerRow ?? 1);
  const [mapping, setMapping] = useState<SheetMapping | null>(null);

  const inspect = useMutation({
    mutationFn: (l: string) => post<SheetInspectResult>("/api/sheets/inspect", { link: l }),
    onSuccess: (res) => {
      setSheet(res);
      setMapping(null);
      const keep = res.spreadsheetId === source?.spreadsheetId && res.tabs.some((t) => t.sheetId === source.sheetId);
      setSheetId(res.linkedSheetId ?? (keep ? source!.sheetId : (res.tabs[0]?.sheetId ?? null)));
    },
  });
  // Editing an existing source: load its tabs straight away.
  useEffect(() => {
    if (source) inspect.mutate(source.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const headers = useQuery({
    queryKey: ["sheet-headers", sheet?.spreadsheetId, sheetId, headerRow],
    enabled: !!sheet && sheetId != null && headerRow >= 1,
    queryFn: () => post<SheetHeadersResult>("/api/sheets/headers", { spreadsheetId: sheet!.spreadsheetId, sheetId, headerRow }),
    retry: false,
  });

  // Start from the saved mapping when it still fits the tab, otherwise guess from the headers.
  useEffect(() => {
    if (!headers.data || mapping) return;
    const sameTab = source && sheet?.spreadsheetId === source.spreadsheetId && sheetId === source.sheetId;
    const saved = sameTab && Object.values(source.mapping).every((h) => headers.data.headers.includes(h!));
    setMapping(saved ? source.mapping : guessMapping(target, headers.data.headers));
  }, [headers.data, mapping, source, sheet, sheetId, target]);

  const save = useMutation({
    mutationFn: () => api<SheetSource>(`/api/sheets/sources/${target}`, { method: "PUT", body: JSON.stringify({ spreadsheetId: sheet!.spreadsheetId, sheetId, headerRow, mapping }) }),
    onSuccess: onDone,
  });
  const disconnect = useMutation({ mutationFn: () => del(`/api/sheets/sources/${target}`), onSuccess: onDone });

  const problems = mapping ? mappingProblems(target, mapping) : [];
  const tab = sheet?.tabs.find((t) => t.sheetId === sheetId);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{source ? "Edit the connected Sheet" : "Connect a Sheet"}</CardTitle>
        <CardDescription>
          The spreadsheet must be visible to your connected Google account. Only the columns you map are read; nothing else in the Sheet
          reaches the app.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-2">
          <StepTitle n={1} title="Spreadsheet link" />
          <form
            className="flex max-w-2xl gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (link.trim()) inspect.mutate(link.trim());
            }}
          >
            <Input
              aria-label="Spreadsheet link"
              placeholder="https://docs.google.com/spreadsheets/d/…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!link.trim() || inspect.isPending}>
              {inspect.isPending ? "Opening…" : "Open"}
            </Button>
          </form>
          {inspect.isError && <p className="text-destructive text-sm">{sheetErrorMessage(inspect.error)}</p>}
          {sheet && (
            <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
              <FileSpreadsheet className="text-success size-4" /> {sheet.title} · {sheet.tabs.length} {sheet.tabs.length === 1 ? "tab" : "tabs"}
            </p>
          )}
        </section>

        {sheet && (
          <section className="space-y-2">
            <StepTitle n={2} title="Tab and header row" />
            <div className="flex flex-wrap items-end gap-4">
              <Field label="Tab" htmlFor="sheet-tab">
                <NativeSelect
                  id="sheet-tab"
                  className="min-w-56"
                  value={sheetId ?? ""}
                  onChange={(e) => {
                    setSheetId(Number(e.target.value));
                    setMapping(null);
                  }}
                >
                  {sheet.tabs.map((t) => (
                    <NativeSelectOption key={t.sheetId} value={t.sheetId}>
                      {t.title}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Headers are in row" htmlFor="sheet-header-row">
                <Input
                  id="sheet-header-row"
                  type="number"
                  min={1}
                  max={50}
                  className="w-24"
                  value={headerRow}
                  onChange={(e) => {
                    setHeaderRow(Math.max(1, Math.min(50, Number(e.target.value) || 1)));
                    setMapping(null);
                  }}
                />
              </Field>
              {headers.data && (
                <p className="text-muted-foreground pb-2 text-sm">
                  {headers.data.headers.length} columns · {headers.data.dataRows} rows below the headers
                </p>
              )}
            </div>
            {headers.isError && <p className="text-destructive text-sm">{sheetErrorMessage(headers.error)}</p>}
            {headers.data && headers.data.headers.length === 0 && (
              <p className="text-destructive text-sm">Row {headerRow} of “{tab?.title}” is empty. Pick the row that holds the column names.</p>
            )}
          </section>
        )}

        {sheet && headers.isFetching && !headers.data && <Skeleton className="h-24" />}

        {headers.data && headers.data.headers.length > 0 && mapping && (
          <section className="space-y-3">
            <StepTitle n={3} title="Match columns to fields" />
            <Alert variant="warning">
              <TriangleAlert />
              <AlertDescription>Don't map any column that holds patient information. This app must never hold patient data.</AlertDescription>
            </Alert>
            <MappingEditor target={target} headers={headers.data} mapping={mapping} onChange={setMapping} />
            {problems.length > 0 && (
              <ul className="text-destructive list-inside list-disc text-sm">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </section>
        )}
        {save.isError && <p className="text-destructive text-sm">{sheetErrorMessage(save.error)}</p>}
      </CardContent>
      <CardFooter className="flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          <Button disabled={!mapping || problems.length > 0 || save.isPending || sheetId == null} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : source ? "Save" : "Connect Sheet"}
          </Button>
          {source && (
            <Button variant="ghost" onClick={onDone}>
              Cancel
            </Button>
          )}
        </div>
        {source && (
          <Button
            variant="ghost"
            className="text-destructive"
            loading={disconnect.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: "Disconnect this Sheet?",
                description: "People already imported stay in the app. New rows in the Sheet won't come in anymore.",
                confirmLabel: "Disconnect Sheet",
                destructive: true,
              });
              if (ok) disconnect.mutate();
            }}
          >
            Disconnect
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-medium">
      <span className="bg-muted text-muted-foreground inline-flex size-5 items-center justify-center rounded-full text-xs">{n}</span>
      {title}
    </h3>
  );
}

function MappingEditor({
  target,
  headers,
  mapping,
  onChange,
}: {
  target: SheetTarget;
  headers: SheetHeadersResult;
  mapping: SheetMapping;
  onChange: (m: SheetMapping) => void;
}) {
  return (
    <div className="divide-y rounded-md border">
      {SHEET_FIELDS[target].map((f) => {
        const col = mapping[f.key];
        const required = f.key === "workEmail" || (f.key === "name" && !mapping.firstName && !mapping.lastName);
        return (
          <div key={f.key} className="grid items-center gap-2 px-3 py-2 sm:grid-cols-[180px_220px_minmax(0,1fr)]">
            <div>
              <div className="text-sm font-medium">
                {f.label}
                {required && <span className="text-destructive"> *</span>}
              </div>
              {f.hint && <div className="text-muted-foreground text-xs">{f.hint}</div>}
            </div>
            <NativeSelect
              aria-label={`Column for ${f.label}`}
              className="w-full"
              value={col ?? ""}
              onChange={(e) => {
                const next = { ...mapping };
                if (e.target.value) next[f.key] = e.target.value;
                else delete next[f.key];
                onChange(next);
              }}
            >
              <NativeSelectOption value="">Don't import</NativeSelectOption>
              {headers.headers.map((h) => (
                <NativeSelectOption key={h} value={h}>
                  {h}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <div className="text-muted-foreground truncate text-xs">{col && headers.examples[col] ? <>e.g. {headers.examples[col]}</> : null}</div>
          </div>
        );
      })}
    </div>
  );
}

// ---- connected: summary, preview, apply -------------------------------------

function SourceSummary({ source, onEdit }: { source: SheetSource; onEdit: () => void }) {
  const mapped = SHEET_FIELDS[source.target].filter((f) => source.mapping[f.key]);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <FileSpreadsheet className="text-success size-4" />
            {source.spreadsheetTitle} <span className="text-muted-foreground font-normal">› {source.sheetTitle}</span>
          </CardTitle>
          <CardDescription>
            {source.lastAppliedAt ? `Last applied ${formatDateTime(source.lastAppliedAt)}` : "Not applied yet"}
            {source.notInSheetCount > 0 && ` · ${source.notInSheetCount} flagged Not in Sheet`}
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={source.url} target="_blank" rel="noreferrer">
              <ExternalLink /> Open Sheet
            </a>
          </Button>
          <Button variant="outline" size="sm" onClick={onEdit}>
            Edit mapping
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {mapped.map((f) => (
            <Badge key={f.key} variant="outline" className="font-normal">
              {source.mapping[f.key]} <ArrowRight className="text-muted-foreground" /> {f.label}
            </Badge>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function PreviewPanel({ source }: { source: SheetSource }) {
  const target = source.target;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<SheetApplyResult | null>(null);

  const preview = useMutation({
    mutationFn: () => post<SheetPreview>(`/api/sheets/sources/${target}/preview`),
    onSuccess: (p) => {
      setResult(null);
      setSelected(new Set(p.changes.filter((c) => c.problems.length === 0).map((c) => c.key)));
    },
  });
  const apply = useMutation({
    mutationFn: () => post<SheetApplyResult>(`/api/sheets/sources/${target}/apply`, { keys: [...selected] }),
    onSuccess: (r) => {
      setResult(r);
      preview.reset();
    },
  });

  const p = preview.data;
  const applicable = useMemo(() => p?.changes.filter((c) => c.problems.length === 0) ?? [], [p]);
  const blocked = p?.changes.filter((c) => c.problems.length > 0) ?? [];
  const allOn = applicable.length > 0 && applicable.every((c) => selected.has(c.key));
  const toggle = (key: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Check the Sheet for changes</CardTitle>
          <CardDescription>Reads the tab now and lists what's new or different. Nothing changes until you apply.</CardDescription>
        </div>
        <Button onClick={() => preview.mutate()} disabled={preview.isPending || apply.isPending}>
          <RefreshCw className={preview.isPending ? "animate-spin" : undefined} /> {preview.isPending ? "Reading Sheet…" : "Check for changes"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {preview.isError && <p className="text-destructive text-sm">{sheetErrorMessage(preview.error)}</p>}
        {apply.isError && <p className="text-destructive text-sm">{sheetErrorMessage(apply.error)}</p>}
        {result && (
          <Alert>
            <AlertTitle>Applied</AlertTitle>
            <AlertDescription>
              {[
                `${result.created} added`,
                `${result.updated} updated`,
                result.notInSheet ? `${result.notInSheet} flagged Not in Sheet` : null,
                result.skipped ? `${result.skipped} skipped because the Sheet changed since the check; check again to see them` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </AlertDescription>
          </Alert>
        )}

        {p && (
          <>
            <p className="text-muted-foreground text-sm">
              {p.rowsRead} rows read from “{p.sheetTitle}” · {p.unchanged} already up to date · {applicable.length} to apply
              {blocked.length > 0 && ` · ${blocked.length} need fixing in the Sheet`}
            </p>
            {p.warnings.map((w) => (
              <Alert key={w} variant="warning">
                <TriangleAlert />
                <AlertDescription>{w}</AlertDescription>
              </Alert>
            ))}

            {p.changes.length > 0 && (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-8">
                        <Checkbox
                          aria-label="Select all"
                          checked={allOn}
                          disabled={applicable.length === 0}
                          onChange={(e) => setSelected(new Set(e.target.checked ? applicable.map((c) => c.key) : []))}
                        />
                      </TableHead>
                      <TableHead className="w-14">Row</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Change</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {p.changes.map((c) => (
                      <TableRow key={c.key} className="align-top">
                        <TableCell>
                          <Checkbox
                            aria-label={`Apply row ${c.row}`}
                            checked={selected.has(c.key)}
                            disabled={c.problems.length > 0}
                            onChange={(e) => toggle(c.key, e.target.checked)}
                          />
                        </TableCell>
                        <TableCell className="text-muted-foreground tabular-nums">{c.row}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 font-medium">
                            {c.name}
                            {c.kind === "create" ? <Badge variant="success">New</Badge> : <Badge variant="secondary">Update</Badge>}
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
                          <ul className="space-y-0.5 text-xs">
                            {c.changes.map((f) => (
                              <li key={f.field}>
                                <span className="text-muted-foreground">{f.label}:</span>{" "}
                                {c.kind === "update" && (
                                  <>
                                    <span className="line-through decoration-1 opacity-60">{f.from ?? "empty"}</span> →{" "}
                                  </>
                                )}
                                <span>{f.to}</span>
                              </li>
                            ))}
                          </ul>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {p.notInSheet.length > 0 && (
              <div className="space-y-1">
                <h3 className="text-sm font-medium">No longer in the Sheet ({p.notInSheet.length})</h3>
                <p className="text-muted-foreground text-xs">
                  They stay in the app. Applying flags them “Not in Sheet” on the {target === "providers" ? "Providers" : "Scribes"} page so you can
                  decide what to do.
                </p>
                <p className="text-sm">{p.notInSheet.map((m) => m.name).join(", ")}</p>
              </div>
            )}

            {p.changes.length === 0 && p.notInSheet.length === 0 && <p className="text-sm">Everything matches the Sheet.</p>}
          </>
        )}
      </CardContent>
      {p && (p.changes.length > 0 || p.notInSheet.length > 0 || !source.lastAppliedAt) && (
        <CardFooter className="gap-3">
          <Button disabled={apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending ? "Applying…" : selected.size > 0 ? `Apply ${selected.size} ${selected.size === 1 ? "change" : "changes"}` : "Mark as checked"}
          </Button>
          <span className="text-muted-foreground text-xs">
            {selected.size === 0 && "Links matching people to the Sheet and updates Not in Sheet flags, without changing anyone."}
          </span>
        </CardFooter>
      )}
    </Card>
  );
}
