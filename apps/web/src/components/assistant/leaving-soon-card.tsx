/**
 * Owned by workstream: AI assistant. "Leaving soon": Scribes with a Last Day Available in
 * the next 30/60/90 days, their weekly hours and who is affected. Embeddable (Metrics page).
 */
import { QueryError } from "@/components/empty-state";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardAction, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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
          Leaving soon
        </CardTitle>
        <CardAction>
          <ToggleGroup aria-label="Window">
            {WINDOWS.map((w) => (
              <ToggleGroupItem key={w} pressed={win === w} onClick={() => setWin(w)}>
                {w} days
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isPending && <Skeleton className="h-10" />}
        {q.isError && <QueryError className="px-0" message="Couldn't load who's leaving." onRetry={() => q.refetch()} />}
        {q.data && list.length === 0 && <p className="text-sm">Nobody is leaving in the next {win}&nbsp;days.</p>}
        <ul className="divide-y">
          {list.map((s) => (
            <li key={s.scribeId} className="py-row text-sm">
              <div className="flex items-center justify-between gap-stack">
                <span className="font-medium">{s.name}</span>
                <Badge variant={s.daysLeft <= 14 ? "warning" : "secondary"}>
                  {formatDate(s.lastDayAvailable)}, {s.daysLeft}&nbsp;{s.daysLeft === 1 ? "day" : "days"}
                </Badge>
              </div>
              <div className="text-muted-foreground text-xs">
                {s.weeklyHours}&nbsp;hours a week
                {s.providers.length > 0 && `, ${s.providers.map((p) => p.name).join(", ")}`}
                {s.sites.length > 0 && `, ${s.sites.map((x) => x.name).join(", ")}`}
              </div>
              {!s.ldaConfirmedAt && <div className="text-warning-foreground text-xs">Not confirmed</div>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
