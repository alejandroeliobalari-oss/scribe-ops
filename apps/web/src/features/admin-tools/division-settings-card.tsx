/**
 * Per-division settings (ADM7, workstream 8): overtime limits and WhatsApp group by Division.
 * UI round 3 STG3: one table, labels once in the header, one Save for every row that changed.
 */
import { useEffect, useState } from "react";
import type { DivisionSettingsView } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFlag } from "@/lib/flags";
import { useScheduleSettings } from "@/features/availability/api";
import { errorMessage } from "@/features/directory/shared";
import { useDivisionSettings, useSaveDivisionSettings } from "./api";

type Draft = { weekly: string; daily: string; group: string };
const draftOf = (d: DivisionSettingsView): Draft => ({ weekly: d.weeklyHoursLimit?.toString() ?? "", daily: d.dailyHoursLimit?.toString() ?? "", group: d.announcementGroup ?? "" });
const same = (a: Draft, b: Draft) => a.weekly === b.weekly && a.daily === b.daily && a.group.trim() === b.group.trim();

export function DivisionSettingsCard() {
  const on = useFlag("division_settings");
  if (!on) return null;
  return <DivisionSettingsInner />;
}

function DivisionSettingsInner() {
  const q = useDivisionSettings();
  const org = useScheduleSettings();
  const save = useSaveDivisionSettings();
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) setDrafts(Object.fromEntries(q.data.map((d) => [d.divisionId, draftOf(d)])));
  }, [q.data]);
  const rows = q.data ?? [];
  const changed = rows.filter((d) => drafts[d.divisionId] && !same(drafts[d.divisionId]!, draftOf(d)));
  const set = (id: string, patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [id]: { ...all[id]!, ...patch } }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings by division</CardTitle>
        <CardDescription>
          Leave a box empty to use the org setting. Overtime warnings use the limits of the shift's provider's division; the WhatsApp group is shown when you announce that division's open shifts.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {!q.data || !org.data ? null : rows.length === 0 ? (
          <p className="px-5 text-sm">No divisions yet.</p>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                for (const d of changed) {
                  const v = drafts[d.divisionId]!;
                  await save.mutateAsync({ divisionId: d.divisionId, weeklyHoursLimit: v.weekly ? Number(v.weekly) : null, dailyHoursLimit: v.daily ? Number(v.daily) : null, announcementGroup: v.group.trim() || null });
                }
                toast(changed.length === 1 ? `${changed[0]!.name} saved.` : `${changed.length} divisions saved.`);
              } catch (err) {
                setError(errorMessage(err));
              }
            }}
          >
            <Table scrollLabel="Settings by Division table">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Division</TableHead>
                  <TableHead>Hours per week</TableHead>
                  <TableHead>Hours per day</TableHead>
                  <TableHead className="pr-5">WhatsApp group</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => {
                  const v = drafts[d.divisionId] ?? draftOf(d);
                  const id = d.divisionId;
                  return (
                    <TableRow key={id}>
                      <TableCell className="pl-5 font-medium">{d.name}</TableCell>
                      <TableCell>
                        <Input aria-label={`Hours per week, ${d.name}`} type="number" inputMode="numeric" min={1} max={168} className="w-24" placeholder={`${org.data.weeklyHoursLimit}`} value={v.weekly} onChange={(e) => set(id, { weekly: e.target.value })} />
                      </TableCell>
                      <TableCell>
                        <Input aria-label={`Hours per day, ${d.name}`} type="number" inputMode="numeric" min={1} max={24} className="w-24" placeholder={org.data.dailyHoursLimit ? `${org.data.dailyHoursLimit}` : "None"} value={v.daily} onChange={(e) => set(id, { daily: e.target.value })} />
                      </TableCell>
                      <TableCell className="pr-5">
                        <Input aria-label={`WhatsApp group, ${d.name}`} maxLength={80} className="min-w-44" placeholder="e.g. Scribes North" value={v.group} onChange={(e) => set(id, { group: e.target.value })} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center gap-stack px-5 pt-4">
              <Button type="submit" disabled={!changed.length} loading={save.isPending}>
                Save
              </Button>
              <span className="text-muted-foreground text-xs">
                Organization setting: {org.data.weeklyHoursLimit}&nbsp;hours a week{org.data.dailyHoursLimit ? `, ${org.data.dailyHoursLimit}\u00a0hours a day` : ", no daily limit"}.
              </span>
              {error && (
                <p role="alert" className="text-destructive w-full text-sm">
                  {error}
                </p>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
