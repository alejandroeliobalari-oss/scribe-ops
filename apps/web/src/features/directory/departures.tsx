/**
 * "Leaving soon" card: scribes with a Last Day Available in the next 30/60/90 days.
 * Data comes from the assistant workstream (GET /api/assistant/departures); hidden until that endpoint exists.
 */
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Departures } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { formatDate } from "./shared";

const WINDOWS = [30, 60, 90] as const;

export function LeavingSoonCard() {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const q = useQuery({
    queryKey: liveKey("scribe", "departures"),
    queryFn: async () => {
      try {
        return Departures.parse(await get<unknown>("/api/assistant/departures?days=90"));
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
  });
  if (q.data === null) return null;

  const totals = q.data?.within[`d${days}`];
  const scribes = q.data?.scribes.filter((s) => s.daysLeft <= days) ?? [];

  return (
    <Card>
      <CardHeader className="gap-3 sm:grid-cols-[1fr_auto]">
        <div className="grid gap-1">
          <CardTitle>Leaving soon</CardTitle>
          <CardDescription>
            {totals && totals.scribes > 0
              ? `${totals.scribes} scribe${totals.scribes === 1 ? "" : "s"} leaving in the next ${days} days, about ${Math.round(totals.weeklyHours)} hours a week to cover.`
              : "Scribes with a Last Day Available coming up."}
          </CardDescription>
        </div>
        <ToggleGroup aria-label="Look ahead">
          {WINDOWS.map((w) => (
            <ToggleGroupItem key={w} pressed={w === days} onClick={() => setDays(w)}>
              {w} days
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </CardHeader>
      <CardContent className="px-0">
        {q.isPending ? (
          <Skeleton className="mx-5 h-6" />
        ) : q.isError ? (
          <p className="text-muted-foreground px-5 text-sm">Couldn't load departures.</p>
        ) : scribes.length === 0 ? (
          <p className="text-muted-foreground px-5 text-sm">Nobody is leaving in the next {days} days.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Scribe</TableHead>
                <TableHead>Last Day Available</TableHead>
                <TableHead className="text-right">Hours / week</TableHead>
                <TableHead>Providers affected</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {scribes.map((s) => (
                <TableRow key={s.scribeId}>
                  <TableCell className="pl-5 font-medium">{s.name}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {formatDate(s.lastDayAvailable)}
                      <Badge variant={s.daysLeft <= 14 ? "warning" : "outline"}>{s.daysLeft} days</Badge>
                      {!s.ldaConfirmedAt && <span className="text-muted-foreground text-xs">unconfirmed</span>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{s.weeklyHours.toFixed(1)}</TableCell>
                  <TableCell className="max-w-64 truncate">{s.providers.map((p) => p.name).join(", ") || "None"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
