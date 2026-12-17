/** Per-division settings (ADM7, workstream 8, flag "division_settings"): overtime limits and WhatsApp group by Division. */
import { useEffect, useState } from "react";
import type { DivisionSettingsView } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFlag } from "@/lib/flags";
import { useScheduleSettings } from "@/features/availability/api";
import { errorMessage } from "@/features/directory/shared";
import { useDivisionSettings, useSaveDivisionSettings } from "./api";

function Row({ d, orgWeekly, orgDaily }: { d: DivisionSettingsView; orgWeekly: number; orgDaily: number | null }) {
  const save = useSaveDivisionSettings();
  const toast = useToast();
  const [weekly, setWeekly] = useState("");
  const [daily, setDaily] = useState("");
  const [group, setGroup] = useState("");
  useEffect(() => {
    setWeekly(d.weeklyHoursLimit?.toString() ?? "");
    setDaily(d.dailyHoursLimit?.toString() ?? "");
    setGroup(d.announcementGroup ?? "");
  }, [d]);
  const id = d.divisionId;
  return (
    <form
      className="grid items-end gap-3 border-t pt-4 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,8rem)_1fr_1fr_1.5fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { divisionId: id, weeklyHoursLimit: weekly ? Number(weekly) : null, dailyHoursLimit: daily ? Number(daily) : null, announcementGroup: group.trim() || null },
          { onSuccess: () => toast(`${d.name} saved`) },
        );
      }}
    >
      <div className="text-sm font-medium sm:pb-2">{d.name}</div>
      <div className="grid gap-1">
        <Label htmlFor={`dw-${id}`}>Hours per week</Label>
        <Input id={`dw-${id}`} type="number" min={1} max={168} placeholder={`${orgWeekly} (org)`} value={weekly} onChange={(e) => setWeekly(e.target.value)} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`dd-${id}`}>Hours per day</Label>
        <Input id={`dd-${id}`} type="number" min={1} max={24} placeholder={orgDaily ? `${orgDaily} (org)` : "No limit"} value={daily} onChange={(e) => setDaily(e.target.value)} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`dg-${id}`}>WhatsApp group</Label>
        <Input id={`dg-${id}`} maxLength={80} placeholder="e.g. Scribes North" value={group} onChange={(e) => setGroup(e.target.value)} />
      </div>
      <Button type="submit" variant="outline" disabled={save.isPending}>
        Save
      </Button>
      {save.isError && <p className="text-destructive text-sm sm:col-span-5">{errorMessage(save.error)}</p>}
    </form>
  );
}

export function DivisionSettingsCard() {
  const on = useFlag("division_settings");
  if (!on) return null;
  return <DivisionSettingsInner />;
}

function DivisionSettingsInner() {
  const q = useDivisionSettings();
  const org = useScheduleSettings();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings by Division</CardTitle>
        <CardDescription>
          Leave a box empty to use the org setting. Overtime warnings use the limits of the shift's provider's Division; the WhatsApp group is shown when you announce that Division's open shifts.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {!q.data || !org.data ? null : q.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">No Divisions yet.</p>
        ) : (
          q.data.map((d) => <Row key={d.divisionId} d={d} orgWeekly={org.data.weeklyHoursLimit} orgDaily={org.data.dailyHoursLimit} />)
        )}
      </CardContent>
    </Card>
  );
}
