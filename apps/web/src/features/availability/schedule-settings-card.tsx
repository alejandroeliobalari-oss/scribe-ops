/** Settings > Schedule: overtime limits behind Shift Warnings (Ale chose a setting, 2026-12-17). */
import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaveScheduleSettings, useScheduleSettings } from "./api";

export function ScheduleSettingsCard() {
  const q = useScheduleSettings();
  const save = useSaveScheduleSettings();
  const toast = useToast();
  const [weekly, setWeekly] = useState("");
  const [daily, setDaily] = useState("");
  useEffect(() => {
    if (q.data) {
      setWeekly(String(q.data.weeklyHoursLimit));
      setDaily(q.data.dailyHoursLimit == null ? "" : String(q.data.dailyHoursLimit));
    }
  }, [q.data]);
  if (!q.data) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Overtime warnings</CardTitle>
        <CardDescription>
          Roster warns you when a shift would put a scribe over these limits, and refuses pickups that overlap a scribe's other shifts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-stack sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { weeklyHoursLimit: Number(weekly) || 40, dailyHoursLimit: daily ? Number(daily) : null },
              { onSuccess: () => toast("Overtime limits saved") },
            );
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="ot-week">Hours per week (Sunday to Saturday)</Label>
            <Input id="ot-week" type="number" min={1} max={168} required value={weekly} onChange={(e) => setWeekly(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ot-day">Hours per day <span className="text-muted-foreground font-normal">(blank = no limit)</span></Label>
            <Input id="ot-day" type="number" min={1} max={24} value={daily} onChange={(e) => setDaily(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={save.isPending}>Save</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
