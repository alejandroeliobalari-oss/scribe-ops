/**
 * Training page cards for round two (workstream 5, docs/adr/0029): trainer sign-offs and Solo
 * From suggestions (PEO5), trainer capacity (PEO6) and the skills matrix (PEO7).
 */
import { useMemo, useState } from "react";
import { useIsPhone } from "@/features/directory/people-ui";
import { useQuery } from "@tanstack/react-query";
import type { DirectoryProvider, Site } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { Link } from "react-router";
import { ClipboardCheck, Grid3x3, Plus, UserCog } from "lucide-react";
import { MATRIX_STATE_LABELS, WEEKDAY_SHORT, matrixState, signoffComplete, type MatrixCellFacts, type MatrixState, type SignoffView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDay, formatTime, useLookups } from "@/features/calendar/lib";
import { cn } from "@/lib/utils";
import { useAct } from "@/features/attendance/api";
import { errText } from "@/features/people/scribe-panel";
import { useDivisions } from "@/features/team/team-settings";
import { put, useMatrix, useSignoffs, useTraineeSignoffs, useTrainers } from "./api";

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const shiftDay = (s: Pick<SignoffView, "startsAt" | "timezone">) => new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone });

/** The checklist, used by managers here and by trainers in the portal (same labels). */
export function SignoffForm({ s, onDone, path }: { s: SignoffView; onDone?: () => void; path: string }) {
  const toast = useToast();
  const [checked, setChecked] = useState<number[]>(() => s.items.flatMap((i, n) => (i.checked ? [n] : [])));
  const [note, setNote] = useState(s.note ?? "");
  const save = useAct(() => put(path, { checked, note: note.trim() || undefined }), ["shift", "scribe"]);
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: () => (toast("Signed off."), onDone?.()), onError: (err) => toast(errText(err)) });
      }}
    >
      <fieldset className="space-y-1.5">
        <legend className="sr-only">What {s.traineeName} did on their own</legend>
        {s.items.map((item, i) => (
          <label key={item.label} className="flex items-start gap-stack text-sm">
            <input
              type="checkbox"
              className="accent-primary mt-0.5 size-4 shrink-0"
              checked={checked.includes(i)}
              onChange={(e) => setChecked(e.target.checked ? [...checked, i] : checked.filter((x) => x !== i))}
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      <div className="space-y-1">
        <Label htmlFor={`so-note-${s.shiftId}`}>Note (optional)</Label>
        <NoPatientInfo value={note} />
        <Textarea id={`so-note-${s.shiftId}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <Button type="submit" size="sm" disabled={save.isPending}>
        Sign off
      </Button>
    </form>
  );
}

export function SignoffsCard() {
  const trainees = useTraineeSignoffs();
  const waiting = useSignoffs();
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const setSolo = useAct(({ id, soloFrom }: { id: string; soloFrom: string }) => put(`/api/talent/trainees/${id}/solo-from`, { soloFrom }), ["scribe", "shift"]);
  const toSign = (waiting.data ?? []).filter((s) => !s.signedAt);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <ClipboardCheck className="size-4" aria-hidden /> Sign-offs and solo dates
        </CardTitle>
        <CardDescription>Trainers tick a short checklist after each training shift in their portal. Once enough are fully ticked, a Solo From date is suggested here.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {trainees.isPending ? (
          <Skeleton className="h-16" />
        ) : trainees.isError ? (
          <QueryError message="Couldn't load sign-offs." onRetry={() => trainees.refetch()} />
        ) : !trainees.data.length ? (
          <p className="text-sm">No trainees with training shifts right now.</p>
        ) : (
          <ul className="divide-y">
            {trainees.data.map((t) => (
              <li key={t.scribeId} className="flex flex-wrap items-center justify-between gap-stack py-row">
                <div>
                  <Link to={`/scribes/${t.scribeId}`} className="text-sm font-medium hover:underline">
                    {t.name}
                  </Link>
                  <div className="text-muted-foreground text-xs">
                    {t.complete} of {t.needed} fully signed off
                    {t.waiting ? ` · ${t.waiting} waiting for the trainer` : ""}
                    {t.soloFrom ? ` · Solo ${formatDay(t.soloFrom)}` : ""}
                  </div>
                </div>
                {t.suggestedSoloFrom ? (
                  <Button
                    size="sm"
                    disabled={setSolo.isPending}
                    onClick={() =>
                      setSolo.mutate({ id: t.scribeId, soloFrom: t.suggestedSoloFrom! }, { onSuccess: () => toast(`${t.name} goes solo ${formatDay(t.suggestedSoloFrom!)}.`), onError: (e) => toast(errText(e)) })
                    }
                  >
                    Set solo {formatDay(t.suggestedSoloFrom)}
                  </Button>
                ) : (
                  <Badge variant="secondary">In progress</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
        {toSign.length > 0 && (
          <div className="space-y-1">
            <h3 className="text-title-card font-semibold">Waiting for sign-off ({toSign.length})</h3>
            <ul className="divide-y rounded-control border">
              {toSign.slice(0, 12).map((s) => (
                <li key={s.shiftId} className="space-y-2 px-3 py-row">
                  <div className="flex flex-wrap items-center justify-between gap-stack text-sm">
                    <span>
                      <span className="font-medium">{s.traineeName}</span> with {s.trainerName}
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatDay(shiftDay(s))} {formatTime(s.startsAt, s.timezone)} · {s.providerName}
                      </span>
                    </span>
                    <Button size="sm" variant="outline" aria-expanded={open === s.shiftId} onClick={() => setOpen(open === s.shiftId ? null : s.shiftId)}>
                      {open === s.shiftId ? "Close" : "Sign off for the trainer"}
                    </Button>
                  </div>
                  {open === s.shiftId && <SignoffForm s={s} path={`/api/talent/signoffs/${s.shiftId}`} onDone={() => setOpen(null)} />}
                </li>
              ))}
            </ul>
          </div>
        )}
        {(waiting.data ?? []).some((s) => s.signedAt) && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Recent sign-offs</summary>
            <ul className="divide-y pt-1">
              {(waiting.data ?? [])
                .filter((s) => s.signedAt)
                .slice(0, 10)
                .map((s) => (
                  <li key={s.shiftId} className="py-1.5">
                    {s.traineeName} · {formatDay(shiftDay(s))} · {s.providerName}{" "}
                    <Badge variant={signoffComplete(s.items) ? "success" : "warning"}>
                      {s.items.filter((i) => i.checked).length} of {s.items.length}
                    </Badge>
                    <span className="text-muted-foreground text-xs"> by {s.signedByName}</span>
                    {s.note && <div className="text-muted-foreground text-xs">{s.note}</div>}
                  </li>
                ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

export function TrainersCard() {
  const trainers = useTrainers();
  const lookups = useLookups();
  const toast = useToast();
  const [scribeId, setScribeId] = useState("");
  const [max, setMax] = useState(1);
  const [days, setDays] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  const add = useAct(() => put("/api/talent/trainers", { scribeId, maxTrainees: max, days }), ["scribe"]);
  const ids = new Set((trainers.data ?? []).map((t) => t.scribeId));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <UserCog className="size-4" aria-hidden /> Trainers
        </CardTitle>
        <CardAction>
          {/* PPL12: the form waits behind a button so the page leads with trainees. */}
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus /> Add a trainer
          </Button>
        </CardAction>
        <CardDescription>Who can train, how many trainees at once, and on which days. Plan training warns when a trainer is full or off that day.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {trainers.isPending ? (
          <Skeleton className="h-16" />
        ) : !trainers.data?.length ? (
          <p className="text-sm">No trainers set yet.</p>
        ) : (
          <ul className="divide-y">
            {trainers.data.map((t) => (
              <li key={t.scribeId} className="flex flex-wrap items-center justify-between gap-stack py-row text-sm">
                <div>
                  <Link to={`/scribes/${t.scribeId}`} className="font-medium hover:underline">
                    {t.name}
                  </Link>
                  <div className="text-muted-foreground text-xs">
                    {t.days.length ? WEEK_ORDER.filter((d) => t.days.includes(d)).map((d) => WEEKDAY_SHORT[d]).join(", ") : "Any day"} · {t.upcomingShifts} training shift{t.upcomingShifts === 1 ? "" : "s"} in 2 weeks
                  </div>
                </div>
                <Badge variant={t.full ? "attention" : "secondary"}>
                  {t.currentTrainees} of {t.maxTrainees} trainees
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <Dialog open={adding} onOpenChange={setAdding} aria-labelledby="add-trainer-title">
        <form
          className="grid gap-group"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined, { onSuccess: () => (setScribeId(""), setDays([]), setMax(1), setAdding(false), toast("Trainer saved.")), onError: (err) => toast(errText(err)) });
          }}
        >
          <DialogHeader>
            <DialogTitle id="add-trainer-title">Add a trainer</DialogTitle>
          </DialogHeader>
          <DialogBody>
          <div className="flex flex-wrap items-end gap-stack">
            <div className="min-w-48 flex-1 space-y-1">
              <Label htmlFor="new-trainer">Scribe</Label>
              <NativeSelect id="new-trainer" value={scribeId} onChange={(e) => setScribeId(e.target.value)}>
                <option value="">Choose a scribe</option>
                {(lookups.data?.scribes ?? [])
                  .filter((s) => s.active && !ids.has(s.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="new-trainer-max">At once</Label>
              <Input id="new-trainer-max" type="number" min={1} max={10} className="w-20" value={max} onChange={(e) => setMax(Number(e.target.value) || 1)} />
            </div>
          </div>
          <div role="group" aria-label="Days they can train" className="flex flex-wrap gap-inner">
            {WEEK_ORDER.map((d) => (
              <Button key={d} type="button" size="sm" variant={days.includes(d) ? "default" : "outline"} aria-pressed={days.includes(d)} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>
                {WEEKDAY_SHORT[d]}
              </Button>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">No days picked means any day.</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!scribeId} loading={add.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </Card>
  );
}

/**
 * PPL11: one mark per cell, read at a glance: filled = worked there, half = trained, ring =
 * would like to, cross = provider asked to avoid, nothing = never. The legend sits above.
 */
const MARK_CLASS: Record<MatrixState, string> = {
  worked: "text-success",
  trained: "text-brand",
  preferred: "text-info-foreground",
  avoid: "text-destructive",
  never: "text-muted-foreground/50",
};
function Mark({ state }: { state: MatrixState }) {
  const cls = cn("size-4 shrink-0", MARK_CLASS[state]);
  if (state === "never") return <span className={cn("inline-block w-4 text-center", MARK_CLASS[state])} aria-hidden>–</span>;
  if (state === "avoid")
    return (
      <svg viewBox="0 0 16 16" className={cls} aria-hidden>
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  return (
    <svg viewBox="0 0 16 16" className={cls} aria-hidden>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.75" />
      {state === "worked" && <circle cx="8" cy="8" r="6" fill="currentColor" />}
      {state === "trained" && <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" />}
    </svg>
  );
}

function cellTitle(name: string, col: string, f: MatrixCellFacts | undefined) {
  const facts = f ?? { recent: 0, upcoming: 0 };
  const parts = [
    facts.trained ? "trained" : null,
    facts.preferred ? "preferred" : null,
    facts.avoid ? "provider asked to avoid" : null,
    facts.recent ? `${facts.recent} shift${facts.recent === 1 ? "" : "s"} in 90 days` : null,
    facts.upcoming ? `${facts.upcoming} coming up` : null,
  ].filter(Boolean);
  return `${name} at ${col}: ${parts.length ? parts.join(", ") : "never worked"}`;
}

/** Scribes the matrix table draws at a time. */
const MATRIX_ROWS = 60;

export function SkillsMatrixCard() {
  const [kind, setKind] = useState<"sites" | "providers">("sites");
  const [divisionId, setDivisionId] = useState("");
  const [col, setCol] = useState("");
  const divisions = useDivisions();
  const [siteId, setSiteId] = useState("");
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers"), enabled: kind === "providers" });
  const q = useMatrix(kind, divisionId);
  const providerSites = new Map((providers.data ?? []).map((p) => [p.id, p.siteIds]));
  // Filter by Site: one site's column, or the providers who work there.
  const columns = (q.data?.columns ?? []).filter((c) => !siteId || (kind === "sites" ? c.id === siteId : (providerSites.get(c.id) ?? []).includes(siteId)));
  const picked = columns.find((c) => c.id === col) ?? columns[0];
  // Phone list or computer table, never both: drawing the hidden one doubled the page (docs/performance.md).
  const phone = useIsPhone();
  // How many Scribes have recently worked each column: "Only" marks the single one.
  const workedBy = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of q.data?.rows ?? []) for (const [id, cell] of Object.entries(r.cells)) if ((cell?.recent ?? 0) > 0) n.set(id, (n.get(id) ?? 0) + 1);
    return n;
  }, [q.data]);
  // The table draws rows as the box scrolls, a screenful at a time, instead of every Scribe at once.
  const [shownRows, setShownRows] = useState(MATRIX_ROWS);
  const rows = q.data?.rows ?? [];
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <Grid3x3 className="size-4" aria-hidden /> Skills matrix
        </CardTitle>
        <CardDescription>Who has worked, trained or would like to work where. Find a second scribe before the only one calls out or leaves.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-stack">
          <div className="space-y-1">
            <Label htmlFor="mx-kind">Against</Label>
            <NativeSelect id="mx-kind" value={kind} onChange={(e) => (setKind(e.target.value as typeof kind), setCol(""))} className="w-36">
              <option value="sites">Sites</option>
              <option value="providers">Providers</option>
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mx-div">Division</Label>
            <NativeSelect id="mx-div" value={divisionId} onChange={(e) => (setDivisionId(e.target.value), setCol(""))} className="w-40">
              <option value="">All</option>
              {divisions.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mx-site">Site</Label>
            <NativeSelect id="mx-site" value={siteId} onChange={(e) => (setSiteId(e.target.value), setCol(""))} className="w-44">
              <option value="">All sites</option>
              {sites.data?.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <ul className="flex flex-wrap gap-x-group gap-y-inner text-xs" aria-label="Key">
          {(["worked", "trained", "preferred", "avoid", "never"] as MatrixState[]).map((s) => (
            <li key={s} className="flex items-center gap-inner">
              <Mark state={s} />
              {MATRIX_STATE_LABELS[s]}
            </li>
          ))}
        </ul>
        {q.isPending ? (
          <Skeleton className="h-32" />
        ) : q.isError ? (
          <QueryError message="Couldn't load the matrix." onRetry={() => q.refetch()} />
        ) : !q.data.rows.length || !columns.length ? (
          <EmptyState icon={Grid3x3} title="No trainees or sites to show">Trainees and the sites they train at show up here.</EmptyState>
        ) : (
          <>
            {/* Phones: one site or provider at a time, as a list (UI audit round 2: no sideways tables). */}
            {phone ? (
            <div className="space-y-2">
              <div className="space-y-1">
                <Label htmlFor="mx-col">{kind === "sites" ? "Site" : "Provider"}</Label>
                <NativeSelect id="mx-col" value={picked?.id ?? ""} onChange={(e) => setCol(e.target.value)}>
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <ul className="divide-y rounded-control border">
                {q.data.rows
                  .map((r) => ({ r, st: matrixState(r.cells[picked!.id] ?? { recent: 0, upcoming: 0 }) }))
                  .sort((a, b) => ["worked", "trained", "preferred", "never", "avoid"].indexOf(a.st) - ["worked", "trained", "preferred", "never", "avoid"].indexOf(b.st))
                  .map(({ r, st }) => (
                    <li key={r.scribeId} className="flex items-center justify-between gap-stack px-3 py-1.5 text-sm">
                      <span>{r.name}</span>
                      <span className="flex items-center gap-inner text-xs">
                        <Mark state={st} />
                        {MATRIX_STATE_LABELS[st]}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
            ) : (
            /* Focusable so keyboard users can scroll it when the matrix outgrows the box (axe scrollable-region-focusable). */
            <div
              tabIndex={0}
              role="region"
              aria-label={`Scribes against ${kind}`}
              className="max-h-[28rem] overflow-auto rounded-control border"
              onScroll={(e) => {
                const el = e.currentTarget;
                if (shownRows < rows.length && el.scrollTop + el.clientHeight > el.scrollHeight - 400) setShownRows((n) => n + MATRIX_ROWS);
              }}
            >
              <table className="w-full border-collapse text-xs">
                <caption className="sr-only">Scribes against {kind}</caption>
                <thead className="bg-card sticky top-0 z-sticky">
                  <tr>
                    <th scope="col" className="bg-card sticky left-0 z-tabbar px-2 py-1.5 text-left font-medium">
                      Scribe
                    </th>
                    {columns.map((c) => (
                      <th key={c.id} scope="col" className="px-2 py-1.5 text-left font-medium whitespace-nowrap">
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, shownRows).map((r) => {
                    const only = (id: string) => workedBy.get(id) === 1;
                    return (
                      <tr key={r.scribeId} className="border-t">
                        <th scope="row" className="bg-card sticky left-0 px-2 py-1 text-left font-medium whitespace-nowrap">
                          {r.name}
                        </th>
                        {columns.map((c) => {
                          const st = matrixState(r.cells[c.id] ?? { recent: 0, upcoming: 0 });
                          return (
                            <td key={c.id} className="px-2 py-1.5 text-center" title={cellTitle(r.name, c.name, r.cells[c.id])}>
                              <span className="inline-flex items-center gap-1">
                                <Mark state={st} />
                                <span className="sr-only">{MATRIX_STATE_LABELS[st]}</span>
                                {st === "worked" && only(c.id) && <span className="text-warning-foreground text-xs font-medium">Only</span>}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {shownRows < rows.length && (
                <p className="text-muted-foreground px-2 py-2 text-xs">
                  Showing {shownRows} of {rows.length} scribes.{" "}
                  <button type="button" className="text-link font-medium" onClick={() => setShownRows(rows.length)}>
                    Show all
                  </button>
                </p>
              )}
            </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
