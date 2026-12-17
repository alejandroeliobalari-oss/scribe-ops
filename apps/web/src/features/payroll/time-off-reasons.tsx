/**
 * Time off by reason category (OFF5, workstream 4): totals only, for senior managers. A single
 * request's category is never shown to managers or other Scribes.
 */
import { useState } from "react";
import { TIME_OFF_REASON_CATEGORY_LABEL, type TimeOffReasonCategory } from "@scribe-ops/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTimeOffReasons } from "./api";

const label = (c: TimeOffReasonCategory | "none") => (c === "none" ? "Not given" : TIME_OFF_REASON_CATEGORY_LABEL[c]);

export function TimeOffReasonsPanel() {
  const [open, setOpen] = useState(false);
  const year = new Date().getFullYear();
  const q = useTimeOffReasons(`${year}-01-01`, `${year}-12-31`, open);
  const rows = q.data ?? [];
  const totals = new Map<string, { requests: number; days: number }>();
  for (const r of rows) {
    const t = totals.get(r.category) ?? { requests: 0, days: 0 };
    t.requests += r.requests;
    t.days += r.days;
    totals.set(r.category, t);
  }
  const sorted = [...totals.entries()].sort((a, b) => b[1].days - a[1].days);
  const max = Math.max(1, ...sorted.map(([, t]) => t.days));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Time off by kind, {year}</CardTitle>
        <CardDescription>Scribes can pick a kind when they ask. Only these totals are shown, never who picked what.</CardDescription>
      </CardHeader>
      <CardContent>
        {!open ? (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Show totals
          </Button>
        ) : q.isPending ? (
          <Skeleton className="h-24" />
        ) : !sorted.length ? (
          <p className="text-muted-foreground text-sm">No time off this year yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {sorted.map(([c, t]) => (
              <li key={c} className="space-y-1">
                <div className="flex justify-between gap-2">
                  <span>{label(c as TimeOffReasonCategory | "none")}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {t.days} day{t.days === 1 ? "" : "s"} · {t.requests} request{t.requests === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="bg-muted h-1.5 rounded-full" aria-hidden>
                  <div className="bg-primary h-1.5 rounded-full" style={{ width: `${(t.days / max) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
