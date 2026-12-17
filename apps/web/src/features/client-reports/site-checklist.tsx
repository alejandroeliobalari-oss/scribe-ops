/**
 * New site checklist (PRO6, docs/adr/0030) on the Sites page: badges, parking, EHR access and
 * a Clinic Contact before the first shift. Parking and Clinic Contact tick themselves when the
 * site's own info has them. Shows new sites (no shift worked yet); "Show all sites" lists every one.
 */
import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { useSearchParams } from "react-router";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useCan } from "@/lib/auth";
import { BASE, errText, put, useAct, useSiteChecklists } from "./api";

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export function SiteChecklistCard() {
  const q = useSiteChecklists();
  const [params] = useSearchParams();
  const [all, setAll] = useState(false);
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const tick = useAct(({ siteId, key, done }: { siteId: string; key: string; done: boolean }) => put(`${BASE}/site-checklists/${siteId}`, { key, done }), [["site", "checklists"]]);
  const rows = q.data ?? [];
  const fresh = rows.filter((s) => s.isNew);
  const shown = all ? rows : fresh;
  if (!q.data || (!fresh.length && !params.get("checklist") && !all)) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ClipboardCheck className="size-4" aria-hidden /> New site checklist
        </CardTitle>
        <CardDescription>Get these ready before the first shift at a new site. Senior roles get a reminder two weeks before if anything is missing.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {shown.length === 0 && <p className="text-muted-foreground text-sm">No new sites. Every site has had its first shift.</p>}
        {shown.map((s) => (
          <section key={s.siteId} aria-label={s.name} className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{s.name}</span>
              <Badge variant={s.done === s.total ? "success" : "warning"}>
                {s.done} of {s.total} done
              </Badge>
              <span className="text-muted-foreground text-xs">{s.firstShift ? `First shift ${day(s.firstShift)}` : "No shifts booked yet"}</span>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {s.items.map((i) => (
                <label key={i.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={i.done}
                    disabled={!canEdit || i.auto}
                    onChange={(e) => tick.mutate({ siteId: s.siteId, key: i.key, done: e.target.checked }, { onError: (err) => toast(errText(err)) })}
                  />
                  {i.label}
                  {i.auto && <span className="text-muted-foreground text-xs">(from site info)</span>}
                  {!i.auto && i.doneOn && <span className="text-muted-foreground text-xs">{day(i.doneOn)}</span>}
                </label>
              ))}
            </div>
          </section>
        ))}
        {rows.length > fresh.length && (
          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setAll(!all)}>
            {all ? "Show new sites only" : "Show all sites"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
