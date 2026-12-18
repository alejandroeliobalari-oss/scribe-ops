/** Owned by workstream 4. Settings > Coverage: escalation timings, call-out wait, Fair First Claim, the morning digest and on/off switches. */
import { useEffect, useState } from "react";
import type { CoverageSettings } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { coverageError, useCoverageActions, useCoverageSettings } from "./coverage-api";

export function CoverageSettingsCard() {
  const q = useCoverageSettings();
  const { saveSettings } = useCoverageActions();
  const toast = useToast();
  const [s, setS] = useState<CoverageSettings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (!s) return null;
  const num = (k: keyof CoverageSettings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) });
  const toggle = (k: keyof CoverageSettings, label: string, hint?: string) => (
    <label className="flex items-start justify-between gap-stack text-sm">
      <span>
        {label}
        {hint && <span className="text-muted-foreground block text-xs">{hint}</span>}
      </span>
      <Switch checked={s[k] as boolean} onCheckedChange={(v: boolean) => setS({ ...s, [k]: v })} aria-label={label} />
    </label>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Filling open shifts</CardTitle>
        <CardDescription>How Roster chases unfilled shifts, handles call-outs, and keeps bonus shifts fair.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            saveSettings.mutate(s, { onSuccess: () => toast("Coverage settings saved") });
          }}
        >
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Escalation</legend>
            {toggle("escalationOn", "Chase open shifts automatically", "Re-announce to scribes, then alert the chief scribe with a suggested bonus and ask standby scribes.")}
            <div className="grid gap-stack sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="cv-re">Re-announce after (hours open)</Label>
                <Input id="cv-re" type="number" min={1} max={336} value={s.reannounceAfterHours} onChange={num("reannounceAfterHours")} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cv-chief">Alert the chief after (hours open)</Label>
                <Input id="cv-chief" type="number" min={1} max={336} value={s.alertChiefAfterHours} onChange={num("alertChiefAfterHours")} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cv-urgent">Skip the wait when it starts within (hours)</Label>
                <Input id="cv-urgent" type="number" min={1} max={336} value={s.urgentWithinHours} onChange={num("urgentWithinHours")} />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Call-outs</legend>
            {toggle("callOutsOn", "Scribes can call out in the portal", "For shifts today or tomorrow. Their chief scribe is told at once and approves.")}
            <div className="space-y-1 sm:max-w-xs">
              <Label htmlFor="cv-wait">Minutes the chief has to answer</Label>
              <Input id="cv-wait" type="number" min={5} max={720} value={s.callOutPromptMinutes} onChange={num("callOutPromptMinutes")} />
              <p className="text-muted-foreground text-xs">After this, the scribe confirms they told the chief and the provider, and the shift is posted as urgent.</p>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Pickup waitlist</legend>
            <div className="space-y-1 sm:max-w-xs">
              <Label htmlFor="cv-waitlist">Minutes waitlisted scribes get first</Label>
              <Input id="cv-waitlist" type="number" min={5} max={720} value={s.waitlistHoldMinutes} onChange={num("waitlistHoldMinutes")} />
              <p className="text-muted-foreground text-xs">
                Scribes whose request lost are waitlisted. If the shift opens again, only they can take it for this long; then everyone hears about it.
              </p>
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Fair First Claim</legend>
            <div className="grid gap-stack sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="cv-cap">Most First Claim pickups per scribe per week</Label>
                <Input
                  id="cv-cap"
                  type="number"
                  min={1}
                  max={50}
                  placeholder="No limit"
                  value={s.fairClaimLimit ?? ""}
                  onChange={(e) => setS({ ...s, fairClaimLimit: e.target.value ? Number(e.target.value) : null })}
                />
              </div>
            </div>
            {toggle("fairClaimBonusOnly", "Only count shifts with a bonus", "Scribes can still claim plain shifts past the limit, and can always ask for a shift.")}
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Scribe tools and emails</legend>
            {toggle("standbyOn", "Standby list", "Scribes mark days they're free to be called.")}
            {toggle("swapsOn", "Shift swaps", "Two scribes trade shifts; a manager approves.")}
            {toggle("digestOn", "Morning open-shift email", "Each scribe gets the open shifts that fit their schedule. Needs Google connected.")}
            <div className="grid gap-stack sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="cv-dh">Send at (hour, Eastern)</Label>
                <Input id="cv-dh" type="number" min={0} max={23} disabled={!s.digestOn} value={s.digestHour} onChange={num("digestHour")} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cv-dd">Days ahead to list</Label>
                <Input id="cv-dd" type="number" min={1} max={14} disabled={!s.digestOn} value={s.digestDays} onChange={num("digestDays")} />
              </div>
            </div>
          </fieldset>

          {saveSettings.error && <p className="text-destructive text-sm">{coverageError(saveSettings.error)}</p>}
          <Button type="submit" loading={saveSettings.isPending}>Save</Button>
        </form>
      </CardContent>
    </Card>
  );
}
