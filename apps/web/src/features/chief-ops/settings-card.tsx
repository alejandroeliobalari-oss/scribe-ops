/**
 * Settings > Filling shifts, "Chief daily operations" (docs/adr/0047): office hours for the on-call
 * chief (CHF1), the 3 pm tomorrow risk check (CHF2) and shift confirmations (SEC3).
 */
import { useEffect, useState } from "react";
import { DEFAULT_CHIEF_OPS_SETTINGS, type ChiefOpsSettings } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, NumberField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { WeekdayPicker } from "@/components/ui/weekday-picker";
import { DefaultNote, DependsOn, Effect, HourSelect, SettingSwitch, SubHeading, hourLabel } from "@/features/settings/kit";
import { useCan } from "@/lib/auth";
import { chiefOpsError, useChiefOpsActions, useChiefOpsSettings } from "./api";
import { officeHoursText } from "./on-call-tab";
import { orgZoneShort } from "@/lib/org-zone";

export function ChiefOpsSettingsCard() {
  const q = useChiefOpsSettings();
  const { saveSettings } = useChiefOpsActions();
  const toast = useToast();
  const canEdit = useCan("settings");
  const [s, setS] = useState<ChiefOpsSettings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (!s) return null;
  const num = (k: keyof ChiefOpsSettings) => (v: number | "") => setS({ ...s, [k]: v === "" ? 0 : v });
  const def = (k: keyof ChiefOpsSettings, unit: string) => (
    <DefaultNote value={s[k]} def={DEFAULT_CHIEF_OPS_SETTINGS[k]} format={(v) => `${v} ${unit}`} onReset={() => setS({ ...s, [k]: DEFAULT_CHIEF_OPS_SETTINGS[k] })} />
  );
  const badHours = s.officeStart >= s.officeEnd;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Chief daily operations</CardTitle>
        <CardDescription>Office hours for the on-call chief, the afternoon check of tomorrow, and asking scribes to confirm their shifts.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!badHours) saveSettings.mutate(s, { onSuccess: () => toast("Chief daily operations saved.") });
          }}
        >
          <fieldset className="space-y-3" disabled={!canEdit}>
            <SubHeading as="legend">Office hours and on call</SubHeading>
            <WeekdayPicker label="Office days" value={s.officeDays} onValueChange={(v: number[]) => setS({ ...s, officeDays: v })} />
            <div className="flex flex-wrap gap-x-group gap-y-stack">
              <Field id="co-start" label={`Office opens (${orgZoneShort()})`} error={badHours ? "Opens before it closes." : undefined}>
                <Input type="time" className="w-36" value={s.officeStart} onChange={(e) => setS({ ...s, officeStart: e.target.value })} />
              </Field>
              <Field id="co-end" label={`Office closes (${orgZoneShort()})`}>
                <Input type="time" className="w-36" value={s.officeEnd} onChange={(e) => setS({ ...s, officeEnd: e.target.value })} />
              </Field>
              <Field id="co-first" label="On-call chief has first" hint={def("onCallFirstMinutes", "minutes")}>
                <NumberField className="w-32" unit="min" min={5} max={240} value={s.onCallFirstMinutes} onValueChange={num("onCallFirstMinutes")} />
              </Field>
            </div>
            <Effect>
              Outside {officeHoursText(s)}, call-outs and urgent notices go to the division's on-call chief first (Coverage, On call). If a call-out is still waiting after {s.onCallFirstMinutes} minutes, the division's other chiefs get it
              too.
            </Effect>
          </fieldset>

          <fieldset className="space-y-3" disabled={!canEdit}>
            <SubHeading as="legend">Tomorrow's risk check</SubHeading>
            <SettingSwitch label="Send each chief tomorrow's risks" hint="Open shifts, unconfirmed shifts, new scribes, a provider's first day, training shifts and overtime." checked={s.riskCheckOn} onCheckedChange={(v) => setS({ ...s, riskCheckOn: v })} />
            <DependsOn on={s.riskCheckOn}>
              <div className="flex flex-wrap gap-x-group gap-y-stack">
                <Field id="co-hour" label={`Send at (${orgZoneShort()})`} hint={def("riskCheckHour", "o'clock")}>
                  <HourSelect value={s.riskCheckHour} onValueChange={(h) => setS({ ...s, riskCheckHour: h })} />
                </Field>
                <Field id="co-new" label="A scribe is new until they've worked" hint={def("newScribeShifts", "shifts")}>
                  <NumberField className="w-32" unit="shifts" min={1} max={50} value={s.newScribeShifts} onValueChange={num("newScribeShifts")} />
                </Field>
              </div>
              <Effect>Every day at {hourLabel(s.riskCheckHour)}, each Chief Scribe gets tomorrow's risky shifts in their divisions. Nothing is sent when tomorrow looks fine. Today shows the same list all day.</Effect>
            </DependsOn>
          </fieldset>

          <fieldset className="space-y-3" disabled={!canEdit}>
            <SubHeading as="legend">Shift confirmations</SubHeading>
            <SettingSwitch label="Ask scribes to confirm their shifts" hint="In the portal, and with a Confirm all button on a 10 AM reminder." checked={s.confirmationsOn} onCheckedChange={(v) => setS({ ...s, confirmationsOn: v })} />
            <DependsOn on={s.confirmationsOn}>
              <div className="flex flex-wrap gap-x-group gap-y-stack">
                <Field id="co-ahead" label="Confirm shifts up to" hint={def("confirmDaysAhead", "days ahead")}>
                  <NumberField className="w-32" unit="days" min={1} max={21} value={s.confirmDaysAhead} onValueChange={num("confirmDaysAhead")} />
                </Field>
                <Field id="co-warn" label="Show unconfirmed shifts on Coverage within" hint={def("unconfirmedWarnDays", "days")}>
                  <NumberField className="w-32" unit="days" min={1} max={14} value={s.unconfirmedWarnDays} onValueChange={num("unconfirmedWarnDays")} />
                </Field>
              </div>
              <Effect>
                Scribes confirm the next {s.confirmDaysAhead} days of shifts. One still unconfirmed {s.unconfirmedWarnDays} day{s.unconfirmedWarnDays === 1 ? "" : "s"} out shows on Coverage and in the risk check, and the scribe gets one more
                reminder.
              </Effect>
            </DependsOn>
          </fieldset>

          {saveSettings.error && <p className="text-destructive text-sm">{chiefOpsError(saveSettings.error)}</p>}
          {canEdit && (
            <Button type="submit" loading={saveSettings.isPending} disabled={badHours}>
              Save
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
