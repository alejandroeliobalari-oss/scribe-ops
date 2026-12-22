/** Weekly Patterns list. Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw, Repeat, Trash2 } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { GENERATION_WEEKS, PATTERN_EXPIRY_NOTICE_DAYS, addDays, describeRepeat, type CalendarLookups, type GenerateResult, type WeeklyPatternView, dateFormat } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { formatDay, todayLocal } from "./lib";
import { PatternDialog, type PatternDialogState } from "./pattern-dialog";

const time12 = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return dateFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2000, 0, 1, h, m));
};

function describeResult(r: GenerateResult): string {
  const parts = [
    r.created && `${r.created} created`,
    r.updated && `${r.updated} updated`,
    r.removed && `${r.removed} removed`,
  ].filter(Boolean);
  return parts.length ? `Shifts ${parts.join(", ")}.` : "Shifts were already up to date.";
}

export function PatternsPanel({ lookups }: { lookups: CalendarLookups }) {
  const patterns = useQuery({ queryKey: liveKey("weekly_pattern"), queryFn: () => get<WeeklyPatternView[]>("/api/patterns") });
  const [dialog, setDialog] = useState<PatternDialogState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const generate = useMutation({
    mutationFn: () => post<GenerateResult>("/api/patterns/generate"),
    onSuccess: (r) => setNotice(describeResult(r)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/api/patterns/${id}`),
    onSuccess: () => setNotice("Schedule deleted. Its future shifts you hadn't edited were removed."),
  });

  const runs = (p: WeeklyPatternView) => (
    <>
      {formatDay(p.validFrom, { month: "short", day: "numeric", year: "numeric" })}
      {p.validUntil ? ` – ${formatDay(p.validUntil, { month: "short", day: "numeric", year: "numeric" })}` : " onward"}
      {p.validUntil && p.validUntil >= todayLocal() && p.validUntil <= addDays(todayLocal(), PATTERN_EXPIRY_NOTICE_DAYS) && (
        <Badge variant="warning" className="ml-2" title="No shifts are made after this date. Edit the schedule to extend it.">Ends soon</Badge>
      )}
      {p.validUntil && p.validUntil < todayLocal() && <Badge variant="secondary" className="ml-2">Ended</Badge>}
    </>
  );
  const actions = (p: WeeklyPatternView) => (
    <>
      <Button variant="ghost" size="icon" aria-label={`Edit regular schedule for ${p.providerName}`} onClick={() => setDialog({ mode: "edit", pattern: p })}>
        <Pencil />
      </Button>
      {confirmId === p.id ? (
        <Button variant="destructive" size="sm" loading={remove.isPending} onClick={() => remove.mutate(p.id)} onBlur={() => setConfirmId(null)} autoFocus>
          Delete schedule
        </Button>
      ) : (
        <Button variant="ghost" size="icon" aria-label={`Delete regular schedule for ${p.providerName}`} onClick={() => setConfirmId(p.id)}>
          <Trash2 />
        </Button>
      )}
    </>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        <p className="max-w-reading text-sm">
          Each regular schedule repeats weekly, every few weeks, or on set weeks of the month (like the 2nd Tuesday), and creates shifts {GENERATION_WEEKS} weeks ahead. Edit single shifts on the calendar.
        </p>
        <div className="flex gap-stack">
          <Button variant="outline" onClick={() => generate.mutate()} loading={generate.isPending} title="Create any missing shifts from every regular schedule">
            <RefreshCw /> Generate shifts now
          </Button>
          <Button onClick={() => setDialog({ mode: "create" })} disabled={!lookups.sites.length} title={lookups.sites.length ? undefined : "Add a site first"}>
            <Plus /> New schedule
          </Button>
        </div>
      </div>
      {notice && (
        <p className="bg-success/10 text-success rounded-control px-3 py-2 text-sm" role="status">{notice}</p>
      )}

      <Card className="py-0">
        <CardContent className="px-0">
          {patterns.isPending && <Skeleton className="m-4 h-6" />}
          {patterns.isError && <QueryError message="Couldn't load regular schedules." onRetry={() => patterns.refetch()} />}
          {patterns.data?.length === 0 && (
            <EmptyState icon={Repeat} title="No regular schedules yet" action={<SetupLink step="people" />}>
              Add one for each provider's regular clinic day and location, and Roster creates their shifts ahead of time.
            </EmptyState>
          )}
          {/* F4: on phones each schedule is a card (provider, then days and time, then site and scribe), not a squeezed table. */}
          {!!patterns.data?.length && (
            <ul aria-label="Regular schedules" className="divide-y md:hidden">
              {patterns.data.map((p) => (
                <li key={p.id} className="flex items-start gap-stack px-4 py-3">
                  <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
                    <span className="font-medium">{p.providerName}</span>
                    <span>
                      {describeRepeat(p)} · <span className="whitespace-nowrap">{time12(p.startTime)} – {time12(p.endTime)}</span>
                    </span>
                    <span className="text-muted-foreground">
                      {p.siteName} · {p.scribeName ?? <Badge variant="open">Open</Badge>}
                    </span>
                    <span className="text-muted-foreground text-xs">{runs(p)}</span>
                  </div>
                  <div className="flex shrink-0 items-center">{actions(p)}</div>
                </li>
              ))}
            </ul>
          )}
          {!!patterns.data?.length && (
            <div className="overflow-x-auto max-md:hidden">
              <table className="w-full text-sm">
                <thead className="text-muted-foreground border-b text-left text-xs">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">Provider</th>
                    <th scope="col" className="px-4 py-2 font-medium">Site</th>
                    <th scope="col" className="px-4 py-2 font-medium">Repeats</th>
                    <th scope="col" className="px-4 py-2 font-medium">Time</th>
                    <th scope="col" className="px-4 py-2 font-medium">Regular scribe</th>
                    <th scope="col" className="px-4 py-2 font-medium">Runs</th>
                    <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {patterns.data.map((p) => (
                    <tr key={p.id} className="hover:bg-muted/50">
                      <td className="px-4 py-2 font-medium">{p.providerName}</td>
                      <td className="px-4 py-2">{p.siteName}</td>
                      <td className="px-4 py-2">{describeRepeat(p)}</td>
                      <td className="px-4 py-2 whitespace-nowrap">{time12(p.startTime)} – {time12(p.endTime)}</td>
                      <td className="px-4 py-2">{p.scribeName ?? <Badge variant="open">Open</Badge>}</td>
                      <td className="text-muted-foreground px-4 py-2 whitespace-nowrap">{runs(p)}</td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">{actions(p)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <PatternDialog state={dialog} lookups={lookups} onClose={() => setDialog(null)} onSaved={(r) => setNotice(describeResult(r))} />
    </div>
  );
}
