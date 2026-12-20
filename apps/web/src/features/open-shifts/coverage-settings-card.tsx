/**
 * Owned by workstream 4. Settings > Filling shifts: escalation timings, call-out wait, Fair First Claim, the morning digest and on/off switches.
 * UI round 3 (W8, Settings items): fields under a switch show only when it's on (STG4), sub-headings (STG5), an example line per
 * number (SET4), an hour picker (SET5), why the email needs Google (SET6), and the default with Reset (SET7).
 */
import { useEffect, useState } from "react";
import { DEFAULT_COVERAGE_SETTINGS, type CoverageSettings } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, NumberField } from "@/components/ui/field";
import { useEmailStatus } from "@/components/email/google-status";
import { DefaultNote, DependsOn, Effect, HourSelect, Needs, SettingSwitch, SubHeading, hourLabel } from "@/features/settings/kit";
import { coverageError, useCoverageActions, useCoverageSettings } from "./coverage-api";
import { orgZoneShort } from "@/lib/org-zone";

/** "Tuesday at 9:00 AM" style: when a Monday 9:00 AM opening plus `h` hours lands. */
function afterHours(h: number) {
  const t = new Date(2026, 0, 5, 9 + h);
  return `${t.toLocaleDateString("en-US", { weekday: "long" })} at ${t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}${h >= 168 ? " a week or more later" : ""}`;
}

export function CoverageSettingsCard() {
  const q = useCoverageSettings();
  const { saveSettings } = useCoverageActions();
  const toast = useToast();
  const google = useEmailStatus();
  const [s, setS] = useState<CoverageSettings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (!s) return null;
  const num = (k: keyof CoverageSettings) => (v: number | "") => setS({ ...s, [k]: v === "" ? 0 : v });
  const flag = (k: keyof CoverageSettings, label: string, hint?: React.ReactNode) => (
    <SettingSwitch label={label} hint={hint} checked={s[k] as boolean} onCheckedChange={(v) => setS({ ...s, [k]: v })} />
  );
  // SET7: the default for each number, with a Reset.
  const def = (k: keyof CoverageSettings, unit: string) => (
    <DefaultNote value={s[k]} def={DEFAULT_COVERAGE_SETTINGS[k]} format={(v) => `${v} ${unit}`} onReset={() => setS({ ...s, [k]: DEFAULT_COVERAGE_SETTINGS[k] })} />
  );
  const hours = (id: string, k: keyof CoverageSettings, label: string, unit = "h", min = 1, max = 336) => (
    <Field id={id} label={label} hint={def(k, unit === "h" ? "hours" : "minutes")}>
      <NumberField className="w-32" unit={unit} min={min} max={max} value={s[k] as number} onValueChange={num(k)} />
    </Field>
  );
  const googleOff = google.data && !google.data.google;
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
            saveSettings.mutate(s, { onSuccess: () => toast("Coverage settings saved.") });
          }}
        >
          <fieldset className="space-y-3">
            <SubHeading as="legend">Escalation</SubHeading>
            {flag("escalationOn", "Chase open shifts automatically", "Re-announce to scribes, then alert the Chief Scribe with a suggested bonus and ask standby scribes.")}
            <DependsOn on={s.escalationOn}>
              <div className="flex flex-wrap gap-x-group gap-y-stack">
                {hours("cv-re", "reannounceAfterHours", "Re-announce after")}
                {hours("cv-chief", "alertChiefAfterHours", "Alert the chief after")}
                {hours("cv-urgent", "urgentWithinHours", "Skip the wait when it starts within")}
              </div>
              {/* SET4: what these numbers mean in practice. */}
              <Effect>
                For example, a shift opened Monday at 9:00 AM is re-announced {afterHours(s.reannounceAfterHours)} and the chief is alerted {afterHours(s.alertChiefAfterHours)}. A shift starting within {s.urgentWithinHours} hours does both at once.
              </Effect>
            </DependsOn>
          </fieldset>

          <fieldset className="space-y-3">
            <SubHeading as="legend">Call-outs</SubHeading>
            {flag("callOutsOn", "Scribes can call out in the portal", "For shifts today or tomorrow. Their Chief Scribe is told at once and approves.")}
            <DependsOn on={s.callOutsOn}>
              {hours("cv-wait", "callOutPromptMinutes", "Time the chief has to answer", "min", 5, 720)}
              <Effect>After {s.callOutPromptMinutes} minutes without an answer, the scribe confirms they told the chief and the provider, and the shift is posted as urgent.</Effect>
            </DependsOn>
          </fieldset>

          <fieldset className="space-y-3">
            <SubHeading as="legend">Pickup waitlist</SubHeading>
            {hours("cv-waitlist", "waitlistHoldMinutes", "Time waitlisted scribes get first", "min", 5, 720)}
            <Effect>Scribes whose request lost are waitlisted. If the shift opens again, only they can take it for {s.waitlistHoldMinutes} minutes; then everyone hears about it.</Effect>
          </fieldset>

          <fieldset className="space-y-3">
            <SubHeading as="legend">Fair share of first to claim</SubHeading>
            <Field id="cv-cap" label="Most first-to-claim pickups per scribe a week" optional hint={s.fairClaimLimit === null ? "Empty means no limit." : def("fairClaimLimit", "a week")}>
              <NumberField className="w-32" min={1} max={50} placeholder="No limit" value={s.fairClaimLimit ?? ""} onValueChange={(v) => setS({ ...s, fairClaimLimit: v === "" ? null : v })} />
            </Field>
            {flag("fairClaimBonusOnly", "Only count shifts with a bonus", "Scribes can still claim plain shifts past the limit, and can always ask for a shift.")}
          </fieldset>

          <fieldset className="space-y-3">
            <SubHeading as="legend">Scribe tools and emails</SubHeading>
            {flag("standbyOn", "Standby list", "Scribes mark days they're free to be called.")}
            {flag("swapsOn", "Shift swaps", "Two scribes trade shifts; a manager approves.")}
            {flag(
              "digestOn",
              "Morning open-shift email",
              googleOff ? (
                <Needs to="/settings?page=email" action="Connect Google">
                  Needs Google connected, because it sends from your Gmail.
                </Needs>
              ) : (
                "Each scribe gets the open shifts that fit their schedule."
              ),
            )}
            <DependsOn on={s.digestOn}>
              <div className="flex flex-wrap gap-x-group gap-y-stack">
                <Field id="cv-dh" label={`Send at (${orgZoneShort()})`} hint={def("digestHour", "o'clock")}>
                  <HourSelect value={s.digestHour} onValueChange={(h) => setS({ ...s, digestHour: h })} />
                </Field>
                {hours("cv-dd", "digestDays", "Days ahead to list", "days", 1, 14)}
              </div>
              <Effect>
                Every morning at {hourLabel(s.digestHour)}, each scribe gets the open shifts in the next {s.digestDays} days that fit their schedule.
              </Effect>
            </DependsOn>
          </fieldset>

          {saveSettings.error && <p className="text-destructive text-sm">{coverageError(saveSettings.error)}</p>}
          <Button type="submit" loading={saveSettings.isPending}>Save</Button>
        </form>
      </CardContent>
    </Card>
  );
}
