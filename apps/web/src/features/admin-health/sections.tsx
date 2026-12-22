/**
 * System health page sections (round two workstream 8, docs/adr/0032): data health (LIV2), jobs
 * (OPS1), free-plan limits (OPS2), settings history (ADM4), access review (ADM2) and manager
 * handover (ADM1). Phone first: every list is a stack of rows, no tables that scroll sideways.
 */
import { useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Clock, RotateCcw, ShieldCheck, UserMinus, UserCheck } from "lucide-react";
import {
  HANDOVER_PARTS,
  HANDOVER_PART_LABELS,
  ROLE_LABELS,
  USAGE_WARN_AT,
  type HandoverInput,
  type HandoverPart,
  type HandoverPreview,
  type DataHealthCheck,
  type JobRunView,
  type SettingsChangeView,
  type UsageView,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SectionHeader } from "@/components/placeholder-page";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { errorMessage, formatDateTime } from "@/features/directory/shared";
import { previewHandover, useAccessReview, useDataHealth, useDecideAccess, useHandovers, useJobs, useManagers, useRevert, useRunHandover, useSettingsHistory, useUsage } from "./api";

const n = (v: number) => v.toLocaleString();
const fieldLabel = (f: string) => f.replace(/Id$/, "").replace(/([A-Z])/g, " $1").toLowerCase().trim();
function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "none";
  if (typeof v === "boolean") return v ? "on" : "off";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "none";
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${fieldLabel(k)}: ${show(x)}`).join("; ") || "none";
  return String(v);
}
function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}\u00a0min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}\u00a0h ago`;
  return formatDateTime(iso);
}
const every = (m: number) => (m >= 1440 ? "daily" : m >= 60 ? "hourly" : `every ${m}\u00a0min`);

function Loading() {
  return (
    <div className="space-y-2" aria-busy="true">
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}

// ---- Data health (LIV2) ------------------------------------------------------------

/**
 * DAT11: the most serious problems first. Missing Divisions and regular scribes change who sees
 * or covers shifts; missing contact details and map pins only make work slower.
 */
const SERIOUSNESS: Record<DataHealthCheck, number> = {
  provider_no_division: 0,
  pattern_no_scribe: 1,
  provider_no_email: 2,
  scribe_no_phone: 3,
  scribe_no_personal_email: 4,
  site_no_map_pin: 5,
  site_no_address: 6,
};
const SERIOUS = new Set<DataHealthCheck>(["provider_no_division", "pattern_no_scribe"]);

/** "3 of 7 fixed": counts against the most problems seen in the last 14 days on this device. */
function useFixedProgress(total: number | undefined) {
  const KEY = "roster.dataHealth.baseline";
  if (total === undefined) return null;
  let base = { total, at: Date.now() };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { total: number; at: number } | null;
    if (saved && saved.total >= total && Date.now() - saved.at < 14 * 86_400_000 && total > 0) base = saved;
    if (!saved || saved.total !== base.total || saved.at !== base.at) localStorage.setItem(KEY, JSON.stringify(base));
  } catch {
    /* private mode */
  }
  return { fixed: base.total - total, of: base.total };
}

export function DataHealthSection() {
  const q = useDataHealth();
  const progress = useFixedProgress(q.data?.total);
  return (
    <section className="space-y-3" aria-labelledby="data-health-h">
      <SectionHeader
        id="data-health-h"
        title="Data health"
        description="Records missing something Roster needs. Open one to fix it; the list updates as you go."
        actions={q.data && <span className="text-muted-foreground text-xs">Checked {ago(q.data.checkedAt)}</span>}
      />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : q.data!.total === 0 ? (
        <Card className="border-success/40 bg-success/5 [&_[data-slot=empty-state]_svg]:text-success">
          <EmptyState icon={CheckCircle2} title="All clear">Every provider has a division, every regular schedule has a scribe, and contact details and site addresses are filled in.</EmptyState>
        </Card>
      ) : (
        <div className="space-y-3">
          {progress && progress.of > 0 && (
            <Progress
              label={progress.fixed ? `${n(progress.fixed)} of ${n(progress.of)} fixed` : `${n(q.data!.total)} to fix`}
              value={progress.fixed}
              max={progress.of}
              tone="success"
              className="max-w-form"
            />
          )}
          {q.data!.groups
            .filter((g) => g.count > 0)
            .sort((a, b) => SERIOUSNESS[a.check] - SERIOUSNESS[b.check])
            .map((g) => (
              <Card key={g.check} className="gap-0 py-0">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-start gap-stack px-4 py-3">
                    <AlertTriangle className="text-warning-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">
                        {g.title}
                        {SERIOUS.has(g.check) && <span className="text-status-open-foreground ml-2 text-xs font-semibold">Fix first</span>}
                      </span>
                      <span className="text-muted-foreground block text-xs">{g.why}</span>
                    </span>
                    <Badge variant="warning">{n(g.count)}</Badge>
                    <ChevronRight className="text-muted-foreground mt-0.5 size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
                  </summary>
                  <ul className="divide-y border-t">
                    {g.items.map((i) => (
                      <li key={i.id}>
                        <Link to={i.href} className="hover:bg-muted/60 flex min-h-11 items-center gap-stack px-4 py-2 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{i.name}</span>
                            {i.detail && <span className="text-muted-foreground block truncate text-xs">{i.detail}</span>}
                          </span>
                          <span className="text-link shrink-0 text-xs font-medium">Fix</span>
                        </Link>
                      </li>
                    ))}
                    {g.count > g.items.length && <li className="text-muted-foreground px-4 py-row text-xs">And {n(g.count - g.items.length)} more. Fix these first.</li>}
                  </ul>
                </details>
              </Card>
            ))}
        </div>
      )}
    </section>
  );
}

// ---- Jobs (OPS1) and limits (OPS2) -----------------------------------------------------

export function JobsSection() {
  const q = useJobs();
  return (
    <section className="space-y-3" aria-labelledby="jobs-h">
      <SectionHeader id="jobs-h" title="Background jobs" description="When each scheduled job last ran. If one misses its run, senior managers get a notification." />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data!.length ? (
        <Card>
          <EmptyState icon={Clock} title="No runs recorded yet">Jobs record a run each time they finish. The first ones show up within 5 minutes of a deploy.</EmptyState>
        </Card>
      ) : (
        <JobsList jobs={q.data!} />
      )}
    </section>
  );
}

export function LimitsSection() {
  const q = useUsage();
  return (
    <section className="space-y-3" aria-labelledby="limits-h">
      <SectionHeader
        id="limits-h"
        title="Free-plan limits today"
        description="Usage against the daily free caps, which reset at midnight UTC. Senior managers get a warning at 80%."
      />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : (
        <LimitsList usage={q.data!} />
      )}
    </section>
  );
}

/** The jobs as rows. Also the owner console's Health page (docs/adr/0071). */
export function JobsList({ jobs }: { jobs: JobRunView[] }) {
  return (
    <Card className="gap-0 py-0">
      <ul className="divide-y">
        {jobs.map((j) => (
          <li key={j.job} className="flex items-start gap-stack px-4 py-row">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{j.label}</span>
              <span className="text-muted-foreground block text-xs">
                {every(j.everyMinutes)} · last ran {ago(j.lastFinishedAt)}
                {j.lastDurationMs != null && ` · took ${j.lastDurationMs < 1000 ? `${j.lastDurationMs} ms` : `${(j.lastDurationMs / 1000).toFixed(1)} s`}`}
                {j.orgsTotal != null && j.orgsTotal > 1 && ` · ${j.lastOrgCount === j.orgsTotal ? `all ${j.orgsTotal} companies` : `${j.lastOrgCount} of ${j.orgsTotal} companies, the rest take turns`}`}
              </span>
              {!j.lastOk && j.lastError && <span className="text-destructive block text-xs break-words">{j.lastError}</span>}
            </span>
            {j.overdue ? <Badge variant="destructive">Missed</Badge> : !j.lastOk ? <Badge variant="warning">Failed</Badge> : <Badge variant="success">OK</Badge>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Daily limits as meters. Also the owner console's Health page. */
export function LimitsList({ usage }: { usage: UsageView }) {
  return (
    <>
      <Card className="gap-0 py-0">
        <ul className="divide-y">
          {usage.metrics.map((m) => {
            const pct = m.share === null ? null : Math.min(100, Math.round(m.share * 100));
            return (
              <li key={m.metric} className="space-y-1.5 px-4 py-row">
                <div className="flex items-baseline justify-between gap-stack text-sm">
                  <span className="font-medium">{m.label}</span>
                  <span className={m.warn ? "text-destructive font-medium tabular-nums" : "text-muted-foreground tabular-nums"}>
                    {m.value === null ? "Not connected" : `${n(m.value)} of ${n(m.limit)}`}
                  </span>
                </div>
                {pct !== null && (
                  <div
                    role="meter"
                    aria-label={`${m.label}: ${pct}% of today's limit`}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="bg-muted h-1.5 overflow-hidden rounded-pill"
                  >
                    <div className={m.warn ? "bg-destructive h-full" : pct >= USAGE_WARN_AT * 100 * 0.75 ? "bg-warning h-full" : "bg-primary h-full"} style={{ width: `${pct}%` }} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
      {!usage.cloudflareConnected && (
        <p className="text-sm">
          Database and Worker numbers come from Cloudflare. To turn them on, create a Cloudflare API token with <strong>Account Analytics: Read</strong> and set it as
          the secret <code>CLOUDFLARE_API_TOKEN</code>, with your account id as <code>CLOUDFLARE_ACCOUNT_ID</code>. Gmail sends are counted by Roster already.
        </p>
      )}
      {usage.lastCloudflareError && <p className="text-destructive text-sm">{usage.lastCloudflareError}</p>}
    </>
  );
}

// ---- Settings history (ADM4) ----------------------------------------------------------------

function ChangeRow({ c }: { c: SettingsChangeView }) {
  const revert = useRevert();
  const confirm = useConfirm();
  const toast = useToast();
  return (
    <li className="space-y-1.5 px-4 py-row">
      <div className="flex flex-wrap items-start justify-between gap-x-stack gap-y-inner">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{c.revertOf ? `${c.areaLabel} put back` : c.areaLabel}</span>
          <span className="text-muted-foreground block text-xs">
            {c.changedBy ?? "Someone"} · {formatDateTime(c.changedAt)}
          </span>
        </span>
        {c.revertedAt ? (
          <Badge variant="outline">Put back by {c.revertedBy ?? "someone"}</Badge>
        ) : c.canRevert ? (
          <Button
            size="sm"
            variant="outline"
            disabled={revert.isPending}
            onClick={async () => {
              const ok = await confirm({ title: "Put this change back?", description: `${c.areaLabel} goes back to how it was before ${c.changedBy ?? "this change"}.`, confirmLabel: "Put back" });
              if (ok) revert.mutate(c.id, { onSuccess: () => toast("Change put back."), onError: (e) => toast(errorMessage(e), "error") });
            }}
          >
            <RotateCcw /> Put back
          </Button>
        ) : null}
      </div>
      <ul className="space-y-0.5 text-xs">
        {c.fields.map((f) => (
          <li key={f.field} className="break-words">
            <span className="text-muted-foreground">{fieldLabel(f.field)}:</span> <span className="line-through decoration-1 opacity-70">{show(f.before)}</span>{" "}
            <ArrowRight className="inline size-3" aria-label="changed to" /> <span className="font-medium">{show(f.after)}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function SettingsHistorySection() {
  const q = useSettingsHistory();
  return (
    <section className="space-y-3" aria-labelledby="history-h">
      <SectionHeader id="history-h" title="Settings history" description="Who changed which setting, and what it was before. Put back undoes the latest change to a setting." />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : !q.data!.length ? (
        <Card>
          <EmptyState icon={Clock} title="No settings changes yet">Changes made in Settings from now on show here.</EmptyState>
        </Card>
      ) : (
        <Card className="gap-0 py-0">
          <ul className="divide-y">
            {q.data!.map((c) => (
              <ChangeRow key={c.id} c={c} />
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

// ---- Access review (ADM2) -------------------------------------------------------------------

export function AccessReviewSection() {
  const q = useAccessReview();
  const decide = useDecideAccess();
  const confirm = useConfirm();
  const toast = useToast();
  const me = useMe();
  const v = q.data;
  const left = v ? v.people.filter((p) => !p.decision).length : 0;
  return (
    <section className="space-y-3" aria-labelledby="access-h">
      <SectionHeader
        id="access-h"
        title={v ? `Access review ${v.quarter.replace("-", " ")}` : "Access review"}
        description="Once a quarter, check that every manager still needs their role and divisions. Keep or remove each one."
        actions={v && (v.completedAt ? <Badge variant="success">Done {formatDateTime(v.completedAt)}</Badge> : <Badge variant="warning">{left} to review</Badge>)}
      />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <QueryError onRetry={() => q.refetch()} />
      ) : (
        <>
          <Card className="gap-0 py-0">
            <ul className="divide-y">
              {v!.people.map((p) => (
                <li key={p.userId} className="flex flex-col gap-stack px-4 py-row sm:flex-row sm:items-center">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{p.name}</span>
                    <span className="text-muted-foreground block text-xs break-words">
                      {p.roleLabel}
                      {p.divisions.length ? ` · ${p.divisions.join(", ")}` : ""} · last signed in {p.lastSeenAt ? ago(p.lastSeenAt) : "never"}
                    </span>
                    {p.decision && (
                      <span className="text-muted-foreground block text-xs">
                        {p.decision === "keep" ? "Kept" : "Removed"} by {p.decidedBy ?? "someone"}
                      </span>
                    )}
                  </span>
                  {p.decision === "remove" ? (
                    <Badge variant="outline">Removed</Badge>
                  ) : (
                    <span className="flex gap-stack">
                      <Button
                        size="sm"
                        variant={p.decision === "keep" ? "secondary" : "outline"}
                        disabled={decide.isPending}
                        aria-pressed={p.decision === "keep"}
                        onClick={() => decide.mutate({ userId: p.userId, decision: "keep" }, { onError: (e) => toast(errorMessage(e), "error") })}
                      >
                        <UserCheck /> Keep
                      </Button>
                      {p.userId !== me.userId && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={decide.isPending}
                          onClick={async () => {
                            const ok = await confirm({
                              title: `Remove ${p.name}?`,
                              description: "They're signed out everywhere and can't sign in again. Their history stays. Move their work first with Handover if needed.",
                              confirmLabel: "Remove access",
                              destructive: true,
                            });
                            if (ok) decide.mutate({ userId: p.userId, decision: "remove" }, { onSuccess: () => toast(`${p.name} removed.`), onError: (e) => toast(errorMessage(e), "error") });
                          }}
                        >
                          <UserMinus /> Remove
                        </Button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
          {v!.history.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-title-card font-semibold">Earlier reviews</h3>
              <ul className="text-muted-foreground space-y-0.5 text-sm">
                {v!.history.map((h) => (
                  <li key={h.quarter}>
                    {h.quarter.replace("-", " ")}: {h.completedAt ? `done by ${h.completedBy ?? "someone"}` : "not finished"}, {h.kept} kept, {h.removed} removed
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---- Manager handover (ADM1) -----------------------------------------------------------------

export function HandoverSection() {
  const managers = useManagers();
  const history = useHandovers();
  const run = useRunHandover();
  const confirm = useConfirm();
  const toast = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [parts, setParts] = useState<HandoverPart[]>([...HANDOVER_PARTS]);
  const [preview, setPreview] = useState<HandoverPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const list = managers.data ?? [];
  const input: HandoverInput = { fromUserId: from, toUserId: to, parts };
  const reset = () => {
    setPreview(null);
    setError(null);
  };
  const ready = from && to && from !== to && parts.length > 0;

  return (
    <section className="space-y-3" aria-labelledby="handover-h">
      <SectionHeader id="handover-h" title="Manager handover" description="When a manager leaves or changes job, move their work to another manager in one step. You see what moves before anything changes." />
      <Card className="gap-group px-4 py-4">
        <div className="grid gap-stack sm:grid-cols-2">
          <div className="grid gap-inner">
            <Label htmlFor="handover-from">From</Label>
            <NativeSelect id="handover-from" className="w-full" value={from} onChange={(e) => (setFrom(e.target.value), reset())}>
              <NativeSelectOption value="">Choose a manager</NativeSelectOption>
              {list.map((m) => (
                <NativeSelectOption key={m.userId} value={m.userId}>
                  {m.name} · {ROLE_LABELS[m.role]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-inner">
            <Label htmlFor="handover-to">To</Label>
            <NativeSelect id="handover-to" className="w-full" value={to} onChange={(e) => (setTo(e.target.value), reset())}>
              <NativeSelectOption value="">Choose a manager</NativeSelectOption>
              {list
                .filter((m) => m.userId !== from)
                .map((m) => (
                  <NativeSelectOption key={m.userId} value={m.userId}>
                    {m.name} · {ROLE_LABELS[m.role]}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          </div>
        </div>
        <fieldset className="grid gap-stack">
          <legend className="mb-1 text-sm font-medium">What to move</legend>
          {HANDOVER_PARTS.map((p) => (
            <label key={p} className="flex min-h-8 items-center gap-stack text-sm">
              <Checkbox
                checked={parts.includes(p)}
                onChange={(e) => {
                  const on = e.target.checked;
                  setParts((cur) => (on ? [...cur, p] : cur.filter((x) => x !== p)));
                  reset();
                }}
              />
              {HANDOVER_PART_LABELS[p]}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-stack">
          <Button
            variant="outline"
            disabled={!ready || checking}
            onClick={async () => {
              setChecking(true);
              setError(null);
              try {
                setPreview(await previewHandover(input));
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setChecking(false);
              }
            }}
          >
            Check what moves
          </Button>
          {preview && (
            <Button
              disabled={run.isPending}
              onClick={async () => {
                const ok = await confirm({ title: `Hand ${preview.from.name}'s work to ${preview.to.name}?`, description: "This moves everything listed. It isn't undone automatically.", confirmLabel: "Hand over" });
                if (!ok) return;
                run.mutate(input, {
                  onSuccess: () => {
                    toast(`Handed over to ${preview.to.name}.`);
                    setPreview(null);
                  },
                  onError: (e) => setError(errorMessage(e)),
                });
              }}
            >
              <ShieldCheck /> Hand over
            </Button>
          )}
        </div>
        {error && <p className="text-destructive text-sm">{error}</p>}
        {preview && (
          <div className="bg-muted/50 space-y-1 rounded-control p-3 text-sm" aria-live="polite">
            <p className="font-medium">
              From {preview.from.name} to {preview.to.name}:
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              {parts.includes("divisions") && (
                <li>
                  {preview.divisions.length ? `Divisions: ${preview.divisions.map((d) => d.name).join(", ")}` : "No divisions to move"}
                  {preview.divisions.length > 0 &&
                    `, with ${preview.pending.pickups} pickup requests, ${preview.pending.timeOff} time-off requests and ${preview.pending.corrections} time card corrections waiting`}
                  {preview.toSeesAll && preview.divisions.length > 0 && ` (${preview.to.name} already sees every division)`}
                </li>
              )}
              {parts.includes("tasks") && <li>{preview.tasks} open tasks</li>}
              {parts.includes("rules") && <li>{preview.rules} automation rules</li>}
              {parts.includes("delegations") && <li>{preview.delegations} cover-when-away dates</li>}
            </ul>
          </div>
        )}
      </Card>
      {!!history.data?.length && (
        <div className="space-y-1">
          <h3 className="text-title-card font-semibold">Recent handovers</h3>
          <ul className="text-muted-foreground space-y-0.5 text-sm">
            {history.data.map((h) => (
              <li key={h.id}>
                {formatDateTime(h.at)}: {h.fromName} to {h.toName} by {h.byName ?? "someone"} ({h.moved.divisions} Divisions, {h.moved.tasks} Tasks, {h.moved.rules} rules,{" "}
                {h.moved.delegations} cover dates)
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
