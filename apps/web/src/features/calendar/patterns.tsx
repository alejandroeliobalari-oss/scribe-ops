/** Weekly Patterns list. Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw, Repeat, Trash2 } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { GENERATION_WEEKS, PATTERN_EXPIRY_NOTICE_DAYS, addDays, describeRepeat, type CalendarLookups, type GenerateResult, type WeeklyPatternView } from "@scribe-ops/shared";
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
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2000, 0, 1, h, m));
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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground max-w-prose text-sm">
          Each regular schedule repeats weekly, every few weeks, or on set weeks of the month (like the 2nd Tuesday), and creates shifts {GENERATION_WEEKS} weeks ahead. Edit single shifts on the calendar.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => generate.mutate()} loading={generate.isPending} title="Create any missing shifts from every regular schedule">
            <RefreshCw /> Generate shifts now
          </Button>
          <Button onClick={() => setDialog({ mode: "create" })} disabled={!lookups.sites.length} title={lookups.sites.length ? undefined : "Add a site first"}>
            <Plus /> New schedule
          </Button>
        </div>
      </div>
      {notice && (
        <p className="bg-success/10 text-success rounded-md px-3 py-2 text-sm" role="status">{notice}</p>
      )}

      <Card className="py-0">
        <CardContent className="px-0">
          {patterns.isPending && <Skeleton className="m-4 h-6" />}
          {patterns.isError && <QueryError message="Couldn't load regular schedules." onRetry={() => patterns.refetch()} />}
          {patterns.data?.length === 0 && (
            <EmptyState icon={Repeat} title="No regular schedules yet">
              Add one for each provider's regular clinic day and location, and Roster creates their shifts ahead of time.
            </EmptyState>
          )}
          {!!patterns.data?.length && (
            <div className="overflow-x-auto">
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
                      <td className="px-4 py-2">{p.scribeName ?? <Badge variant="warning">Open</Badge>}</td>
                      <td className="text-muted-foreground px-4 py-2 whitespace-nowrap">
                        {formatDay(p.validFrom, { month: "short", day: "numeric", year: "numeric" })}
                        {p.validUntil ? ` – ${formatDay(p.validUntil, { month: "short", day: "numeric", year: "numeric" })}` : " onward"}
                        {p.validUntil && p.validUntil >= todayLocal() && p.validUntil <= addDays(todayLocal(), PATTERN_EXPIRY_NOTICE_DAYS) && (
                          <Badge variant="warning" className="ml-2" title="No shifts are made after this date. Edit the schedule to extend it.">Ends soon</Badge>
                        )}
                        {p.validUntil && p.validUntil < todayLocal() && <Badge variant="secondary" className="ml-2">Ended</Badge>}
                      </td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">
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
                      </td>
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
