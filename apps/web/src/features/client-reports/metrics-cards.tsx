/**
 * Metrics page cards for round-two workstream 6 (docs/adr/0030): coverage commitments (PRO4),
 * utilisation (MET4), chief workload (MET5) and publish lead time (MET6). Same visual language
 * as the dashboard: one hue, numbers in text, real tables for screen readers.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import {
  COMMITMENT_KINDS,
  COMMITMENT_KIND_LABELS,
  ROLE_LABELS,
  SHORT_NOTICE_DAYS,
  UTILISATION_BAND_LABELS,
  type CommitmentKind,
  type DirectoryProvider,
  type Role,
  type Site,
  type UtilisationBand,
} from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { QueryError } from "@/components/empty-state";
import { del, get } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { ChartCard, Num } from "@/features/reports/chart-kit";
import { BASE, errText, pct, put, useAct, useClients, useCommitments, useLeadTime, useUtilisation, useWorkload } from "./api";

type Range = { from: string; to: string };

const STATE_BADGE = {
  at_risk: { label: "At risk", variant: "warning" },
  on_track: { label: "On track", variant: "success" },
  too_few: { label: "Too few shifts to tell", variant: "secondary" },
  no_shifts: { label: "No shifts yet", variant: "secondary" },
} as const;

export function CommitmentsCard() {
  const q = useCommitments();
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const remove = useAct((id: string) => del(`${BASE}/commitments/${id}`), [["shift", "commitments"]]);
  const month = q.data?.[0]?.month;
  return (
    <ChartCard
      id="commitments"
      flush
      title="Coverage commitments"
      description={<>Target coverage for a provider, site or client{month ? ` in ${new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })}` : " this month"}.</>}
      info="So far counts shifts up to today; Whole month counts the month as it's scheduled now. Managers get an alert when the whole month is below target."
      table={q.data && (() => ({ title: "Coverage commitments", columns: ["For", "Kind", "Target", "So far", "Whole month", "Status"], rows: q.data.map((c) => [c.name, COMMITMENT_KIND_LABELS[c.kind], `${c.targetPct}%`, pct(c.soFar), pct(c.projected), STATE_BADGE[c.state].label]) }))}
    >
      <div className="space-y-3">
        {q.isError && <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />}
        {q.isPending && <Skeleton className="mx-5 mb-5 h-16" />}
        {q.data?.length === 0 && <p className="px-5 text-sm">No targets yet.{canEdit ? " Add one below." : ""}</p>}
        {!!q.data?.length && (
          <div>
            <Table scrollLabel="Coverage commitments table">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">For</TableHead>
                  <TableHead className="text-right">Target</TableHead>
                  <TableHead className="text-right">So far</TableHead>
                  <TableHead className="text-right">Whole month</TableHead>
                  <TableHead className={cn(!canEdit && "pr-5")}>Status</TableHead>
                  {canEdit && <TableHead className="pr-5"><span className="sr-only">Remove</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="pl-5">
                      <div className="font-medium">{c.name}</div>
                      <div className="text-muted-foreground text-xs">{COMMITMENT_KIND_LABELS[c.kind]} · {c.covered} of {c.shifts} shifts covered</div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.targetPct}%</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(c.soFar)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(c.projected)}</TableCell>
                    <TableCell className={cn(!canEdit && "pr-5")}>
                      <Badge variant={STATE_BADGE[c.state].variant}>{STATE_BADGE[c.state].label}</Badge>
                      {c.state === "at_risk" && <div className="text-muted-foreground mt-0.5 text-xs">{c.shortBy} more to cover</div>}
                    </TableCell>
                    {canEdit && (
                      <TableCell className="pr-5 text-right">
                        <Button variant="ghost" size="icon" aria-label={`Remove the target for ${c.name}`} onClick={() => remove.mutate(c.id, { onError: (e) => toast(errText(e)) })}>
                          <Trash2 />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {canEdit && <div data-print="hide"><AddCommitment /></div>}
      </div>
    </ChartCard>
  );
}

function AddCommitment() {
  const [kind, setKind] = useState<CommitmentKind>("provider");
  const [targetId, setTargetId] = useState("");
  const [targetPct, setTargetPct] = useState("95");
  const toast = useToast();
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const sites = useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
  const clients = useClients();
  const options = (kind === "provider" ? providers.data : kind === "site" ? sites.data : clients.data) ?? [];
  const save = useAct(() => put(`${BASE}/commitments`, { kind, targetId, targetPct: Number(targetPct) }), [["shift", "commitments"]]);
  const n = Number(targetPct);
  return (
    <form
      className="flex flex-wrap items-center gap-stack border-t px-5 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: () => (setTargetId(""), toast("Target saved.")), onError: (err) => toast(errText(err)) });
      }}
    >
      <NativeSelect aria-label="Target for" value={kind} onChange={(e) => (setKind(e.target.value as CommitmentKind), setTargetId(""))}>
        {COMMITMENT_KINDS.map((k) => (
          <option key={k} value={k}>
            {COMMITMENT_KIND_LABELS[k]}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect aria-label={COMMITMENT_KIND_LABELS[kind]} className="min-w-0 flex-1 basis-40" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
        <option value="">Choose a {COMMITMENT_KIND_LABELS[kind].toLowerCase()}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </NativeSelect>
      <div className="flex items-center gap-inner">
        <Input aria-label="Target coverage percent" type="number" inputMode="numeric" min={1} max={100} className="w-20" value={targetPct} onChange={(e) => setTargetPct(e.target.value)} />
        <span className="text-muted-foreground text-sm">%</span>
      </div>
      <Button type="submit" variant="outline" disabled={!targetId || !(n >= 1 && n <= 100)} loading={save.isPending}>
        Set target
      </Button>
    </form>
  );
}

const BAND_VARIANT: Record<UtilisationBand, "info" | "success" | "warning" | "secondary"> = { room: "info", ok: "success", over: "warning", unknown: "secondary" };

export function UtilisationCard({ range }: { range: Range }) {
  const q = useUtilisation(range);
  const [all, setAll] = useState(false);
  const rows = q.data ?? [];
  const stated = rows.filter((r) => r.band !== "unknown");
  const shown = all ? rows : stated.slice(0, 15);
  const counts = { room: rows.filter((r) => r.band === "room").length, unknown: rows.length - stated.length };
  return (
    <ChartCard
      flush
      title="Utilisation"
      description={<>Scheduled hours a week against the hours each scribe asked for. {q.data && `${counts.room} want more work; ${counts.unknown} haven't said.`}</>}
      info="Scheduled a week is assigned hours in the range divided by its weeks. Would like is what the scribe set under My preferences in the portal."
      table={q.data && (() => ({ title: "Utilisation", columns: ["Scribe", "Scheduled a week (h)", "Would like (h)", "Fit"], rows: rows.map((r) => [r.scribe.name, r.scheduledHoursPerWeek, r.preferredHours, UTILISATION_BAND_LABELS[r.band]]) }))}
    >
        {q.isError && <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />}
        {q.isPending && <Skeleton className="mx-5 mb-5 h-24" />}
        {q.data && shown.length === 0 && <p className="px-5 pb-5 text-sm">No scribe has said how many hours they'd like yet. They set it under My preferences in the portal.</p>}
        {shown.length > 0 && (
          <Table scrollLabel="Utilisation table">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Scribe</TableHead>
                <TableHead className="text-right">Scheduled a week</TableHead>
                <TableHead className="text-right">Would like</TableHead>
                <TableHead className="pr-5">Fit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.scribe.id}>
                  <TableCell className="pl-5">{r.scribe.name}</TableCell>
                  <TableCell className="text-right">
                    <Num value={r.scheduledHoursPerWeek} unit={r.scheduledHoursPerWeek ? "h" : undefined} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Num value={r.preferredHours || null} unit="h" />
                  </TableCell>
                  <TableCell className="pr-5">
                    <Badge variant={BAND_VARIANT[r.band]}>{UTILISATION_BAND_LABELS[r.band]}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {q.data && rows.length > shown.length && (
          <div className="border-t px-5 py-2">
            <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setAll(true)}>
              Show all {rows.length} scribes
            </Button>
          </div>
        )}
    </ChartCard>
  );
}

export function WorkloadCard({ range }: { range: Range }) {
  const me = useMe();
  const senior = me.role === "account_manager" || me.role === "senior_chief";
  const q = useWorkload(range, senior);
  if (!senior) return null;
  return (
    <ChartCard
      flush
      title="Chief workload"
      description="What each manager did in this range, and open shifts in their divisions over the next 14 days."
      info="Counted from the activity log: approvals, tasks closed and scheduling changes each manager made."
      table={q.data && (() => ({ title: "Chief workload", columns: ["Manager", "Role", "Approvals", "Tasks", "Scheduling", "Total", "Open shifts ahead"], rows: q.data.map((r) => [r.user.name, ROLE_LABELS[r.role as Role] ?? r.role, r.approvals, r.tasks, r.scheduling, r.total, r.openGaps]) }))}
    >
        {q.isError && <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />}
        {q.isPending && <Skeleton className="mx-5 mb-5 h-24" />}
        {q.data && (
          <div>
            <Table scrollLabel="Chief workload table">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Manager</TableHead>
                  <TableHead className="text-right">Approvals</TableHead>
                  <TableHead className="text-right">Tasks</TableHead>
                  <TableHead className="text-right">Scheduling</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="pr-5 text-right">Open shifts ahead</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.map((r) => (
                  <TableRow key={r.user.id}>
                    <TableCell className="pl-5">
                      <div className="font-medium">{r.user.name}</div>
                      <div className="text-muted-foreground text-xs">
                        {ROLE_LABELS[r.role as Role] ?? r.role} · {r.divisions.join(", ") || "No divisions"}
                      </div>
                    </TableCell>
                    <TableCell className="text-right"><Num value={r.approvals} /></TableCell>
                    <TableCell className="text-right"><Num value={r.tasks} /></TableCell>
                    <TableCell className="text-right"><Num value={r.scheduling} /></TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{r.total}</TableCell>
                    <TableCell className="pr-5 text-right"><Num value={r.openGaps} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
    </ChartCard>
  );
}

export function LeadTimeCard({ range }: { range: Range }) {
  const q = useLeadTime(range);
  return (
    <ChartCard
      flush
      title="Publish lead time"
      description={<>How far ahead each division's shifts were visible to scribes, and its call-out rate.</>}
      info={`Days between a shift being published and its start, middle value per division. Short notice is under ${SHORT_NOTICE_DAYS} days. Call-outs per 100 covered shifts.`}
      table={q.data && (() => ({ title: "Publish lead time", columns: ["Division", "Shifts", "Median days ahead", "Short notice", "Call-outs per 100"], rows: q.data.map((r) => [r.division.name, r.shifts, r.medianDays, pct(r.shortShare), r.callOutRate]) }))}
    >
        {q.isError && <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />}
        {q.isPending && <Skeleton className="mx-5 mb-5 h-24" />}
        {q.data?.length === 0 && <p className="px-5 pb-5 text-sm">No shifts in this range.</p>}
        {!!q.data?.length && (
          <div>
            <Table scrollLabel="Publish lead time table">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Division</TableHead>
                  <TableHead className="text-right">Median days ahead</TableHead>
                  <TableHead className="text-right">Short notice</TableHead>
                  <TableHead className="pr-5 text-right">Call-outs per 100</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.map((r) => (
                  <TableRow key={r.division.id || "none"}>
                    <TableCell className="pl-5">
                      {r.division.name}
                      <div className="text-muted-foreground text-xs">{r.shifts} shifts</div>
                    </TableCell>
                    <TableCell className="text-right"><Num value={r.medianDays} /></TableCell>
                    <TableCell className="text-right"><Num value={pct(r.shortShare)} /></TableCell>
                    <TableCell className="pr-5 text-right"><Num value={r.callOutRate} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
    </ChartCard>
  );
}
