/** Settings > Scribe portal (docs/adr/0027): Sunday email (POR2), pulse (POR7), exit survey (POR8), pay day (POR12). */
import { useEffect, useState } from "react";
import { DEFAULT_PORTAL_SETTINGS, type PortalSettings } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { SendTestButton } from "@/features/settings/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { adminError, usePortalAdminActions, usePortalSettings } from "./api";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "am" : "pm"}`;

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-stack">
      <Label htmlFor={id} className="block font-normal">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground block text-xs">{hint}</span>
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export function PortalSettingsCard() {
  const toast = useToast();
  const q = usePortalSettings();
  const { saveSettings } = usePortalAdminActions();
  const [s, setS] = useState<PortalSettings>(DEFAULT_PORTAL_SETTINGS);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  const set = <K extends keyof PortalSettings>(k: K, v: PortalSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  if (q.isPending) return <Skeleton className="h-60" />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Scribe portal</CardTitle>
        <CardDescription>The Sunday schedule email, the monthly pulse question, the exit survey, and when payday falls.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            saveSettings.mutate(s, { onSuccess: () => toast("Scribe portal settings saved."), onError: (err) => toast(adminError(err)) });
          }}
        >
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-semibold">Sunday schedule email</legend>
            <Toggle
              id="ps-weekly"
              label="Email each scribe their week"
              hint="Sent Sunday to their personal email, Monday to Sunday ahead. Each scribe can turn it off under Me."
              checked={s.weeklyEmailOn}
              onChange={(v) => set("weeklyEmailOn", v)}
            />
            <SendTestButton what="Sunday email" title="Your week, Monday to Sunday" body="Mon 8:00 AM to 5:00 PM, North Clinic, Dr. Patel. Wed 7:00 AM to 3:00 PM, Central Hospital ED, Dr. Kim." />
            <div className="space-y-1">
              <Label htmlFor="ps-weekly-hour">Send from</Label>
              <NativeSelect id="ps-weekly-hour" value={s.weeklyEmailHour} disabled={!s.weeklyEmailOn} onChange={(e) => set("weeklyEmailHour", Number(e.target.value))}>
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)} Sunday
                  </option>
                ))}
              </NativeSelect>
            </div>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-semibold">Monthly pulse</legend>
            <Toggle
              id="ps-pulse"
              label="Ask scribes one anonymous question a month"
              hint="A 1 to 5 answer on their schedule page. Results show by division only."
              checked={s.pulseOn}
              onChange={(v) => set("pulseOn", v)}
            />
            <div className="space-y-1">
              <Label htmlFor="ps-question">Question</Label>
              <Input id="ps-question" maxLength={200} value={s.pulseQuestion} disabled={!s.pulseOn} onChange={(e) => set("pulseQuestion", e.target.value)} />
              <p className="text-muted-foreground text-xs">Once this month's question has gone out, a change applies from next month.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ps-min">Show a division's results from</Label>
              <div className="flex items-center gap-stack">
                <Input
                  id="ps-min"
                  type="number"
                  inputMode="numeric"
                  min={3}
                  max={50}
                  className="w-24"
                  value={s.pulseMinGroup}
                  disabled={!s.pulseOn}
                  onChange={(e) => set("pulseMinGroup", Math.min(50, Math.max(3, Math.round(Number(e.target.value) || 3))))}
                />
                <span className="text-sm">answers</span>
              </div>
              <p className="text-muted-foreground text-xs">Fewer answers stay hidden so nobody can be singled out.</p>
            </div>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-semibold">Exit survey</legend>
            <Toggle
              id="ps-exit"
              label="Ask leaving scribes three questions"
              hint="Shown once their last day is confirmed, until two weeks after it. Senior roles see the answers."
              checked={s.exitSurveyOn}
              onChange={(v) => set("exitSurveyOn", v)}
            />
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-semibold">Payday</legend>
            <Label htmlFor="ps-payday">Days after a pay period ends</Label>
            <Input
              id="ps-payday"
              type="number"
              inputMode="numeric"
              min={0}
              max={21}
              className="w-24"
              value={s.payDayOffset}
              onChange={(e) => set("payDayOffset", Math.min(21, Math.max(0, Math.round(Number(e.target.value) || 0))))}
            />
            <p className="text-muted-foreground text-xs">For the scribes' pay calendar. 6 means the Friday after a period that ends on Saturday. Pay periods are set under Time off rules.</p>
          </fieldset>
          <Button type="submit" loading={saveSettings.isPending}>
            Save
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
