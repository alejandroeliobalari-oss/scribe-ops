/**
 * Owned by workstream: AI assistant. "Leaving soon": Scribes with a Last Day Available in
 * the next 30/60/90 days, their weekly hours and who is affected. Embeddable (Metrics page).
 */
import { QueryError } from "@/components/empty-state";
import { useState } from "react";
import { UserMinus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDate, useDepartures } from "./api";

const WINDOWS = [30, 60, 90] as const;

export function LeavingSoonCard({ className }: { className?: string }) {
  const q = useDepartures(90);
  const [win, setWin] = useState<(typeof WINDOWS)[number]>(90);
  const list = q.data?.scribes.filter((s) => s.daysLeft <= win) ?? [];

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <UserMinus className="size-4" aria-hidden /> Leaving soon
        </CardTitle>
        <CardDescription>Scribes with a last day available coming up.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-stack">
          {WINDOWS.map((w) => {
            const b = q.data?.within[`d${w}`];
            return (
              <button
                key={w}
                type="button"
                onClick={() => setWin(w)}
                aria-pressed={win === w}
                className={cn(
                  "rounded-control border px-2 py-1.5 text-left transition-colors",
                  win === w ? "selected border-brand/40" : "hover:bg-accent",
                )}
              >
                <div className="text-muted-foreground text-xs whitespace-nowrap">{w}&nbsp;days</div>
                <div className="text-base font-semibold tabular-nums">{b ? b.scribes : "–"}</div>
                <div className="text-muted-foreground text-xs tabular-nums">{b ? `${b.weeklyHours} h/week` : ""}</div>
              </button>
            );
          })}
        </div>
        {q.isPending && <Skeleton className="h-10" />}
        {q.isError && <QueryError className="px-0" message="Couldn't load who's leaving." onRetry={() => q.refetch()} />}
        {q.data && list.length === 0 && <p className="text-sm">Nobody is leaving in the next {win}&nbsp;days.</p>}
        <ul className="divide-y">
          {list.map((s) => (
            <li key={s.scribeId} className="py-row text-sm">
              <div className="flex items-center justify-between gap-stack">
                <span className="font-medium">{s.name}</span>
                <Badge variant={s.daysLeft <= 14 ? "warning" : "secondary"}>
                  {formatDate(s.lastDayAvailable)} · {s.daysLeft}&nbsp;{s.daysLeft === 1 ? "day" : "days"}
                </Badge>
              </div>
              <div className="text-muted-foreground text-xs">
                {s.weeklyHours}&nbsp;hours a week
                {s.providers.length > 0 && ` · ${s.providers.map((p) => p.name).join(", ")}`}
                {s.sites.length > 0 && ` · ${s.sites.map((x) => x.name).join(", ")}`}
              </div>
              {!s.ldaConfirmedAt && <div className="text-warning-foreground text-xs">Not confirmed by the scribe yet</div>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
