/** Settings > Schedule: overtime limits behind Shift Warnings (Ale chose a setting, 2026-12-17). */
import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, NumberField } from "@/components/ui/field";
import { DEFAULT_SCHEDULE_SETTINGS } from "@scribe-ops/shared";
import { DefaultNote } from "@/features/settings/kit";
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
              { onSuccess: () => toast("Overtime limits saved.") },
            );
          }}
        >
          {/* STG2: boxes sized to a two-digit number; SET7: the default and a Reset. */}
          <Field id="ot-week" label="Hours per week" hint={<>Sunday to Saturday. <DefaultNote value={weekly} def={String(DEFAULT_SCHEDULE_SETTINGS.weeklyHoursLimit)} onReset={() => setWeekly(String(DEFAULT_SCHEDULE_SETTINGS.weeklyHoursLimit))} /></>}>
            <NumberField className="w-32" unit="h" min={1} max={168} required value={weekly === "" ? "" : Number(weekly)} onValueChange={(v) => setWeekly(String(v))} />
          </Field>
          <Field id="ot-day" label="Hours per day" optional hint="Empty means no daily limit.">
            <NumberField className="w-32" unit="h" min={1} max={24} value={daily === "" ? "" : Number(daily)} onValueChange={(v) => setDaily(String(v))} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={save.isPending}>Save</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
