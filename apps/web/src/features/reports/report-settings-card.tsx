/**
 * Settings > Report emails (workstream 8): Monday briefing and monthly leadership report, with previews.
 * These save as you change them. UI round 3: the time and recipients show only once their email is on (STG4), the hour reads 7:00 AM (SET5).
 */
import { useEffect, useState } from "react";
import { REPORT_RECIPIENTS, REPORT_RECIPIENT_LABELS, type BriefingPreview, type ReportRecipients, type ReportSettings } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/features/directory/shared";
import { DependsOn, HourSelect } from "@/features/settings/kit";
import { fetchBriefingPreview, fetchMonthlyPreview, useReportSettings, useSaveReportSettings } from "./api";
import { orgZoneShort } from "@/lib/org-zone";


export function ReportSettingsCard() {
  const q = useReportSettings();
  const save = useSaveReportSettings();
  const toast = useToast();
  const [v, setV] = useState<ReportSettings | null>(null);
  const [preview, setPreview] = useState<{ title: string; data?: BriefingPreview; error?: string } | null>(null);
  useEffect(() => {
    if (q.data) setV(q.data);
  }, [q.data]);
  if (!v) return null;
  const set = (patch: Partial<ReportSettings>) => {
    const next = { ...v, ...patch };
    setV(next);
    save.mutate(next, { onSuccess: () => toast("Report settings saved.") });
  };
  const open = (title: string, load: () => Promise<BriefingPreview>) => {
    setPreview({ title });
    load().then(
      (data) => setPreview({ title, data }),
      (e: unknown) => setPreview({ title, error: errorMessage(e) }),
    );
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Report emails</CardTitle>
        <CardDescription>
          Sent from your connected Google account. Each stays off until you turn it on here.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-stack">
          <div className="flex items-center justify-between gap-stack">
            <Label htmlFor="rep-brief">Monday briefing to every manager</Label>
            <Switch id="rep-brief" checked={v.briefingOn} onCheckedChange={(briefingOn) => set({ briefingOn })} />
          </div>
          <p className="text-muted-foreground text-xs">Gaps this week, expected gaps for 4 weeks, departures, overtime risk and what's waiting. Chief Scribes get only their own divisions.</p>
          <DependsOn on={v.briefingOn}>
            <div className="flex flex-wrap items-center gap-stack">
              <Label htmlFor="rep-hour" className="font-normal">Sends Mondays at ({orgZoneShort()})</Label>
              <HourSelect id="rep-hour" value={v.briefingHour} onValueChange={(briefingHour) => set({ briefingHour })} />
            </div>
          </DependsOn>
          <div>
            <Button variant="outline" size="sm" onClick={() => open("Your Monday briefing", fetchBriefingPreview)}>
              Preview mine
            </Button>
          </div>
        </div>
        <div className="grid gap-stack">
          <div className="flex items-center justify-between gap-stack">
            <Label htmlFor="rep-month">Monthly leadership report on the 1st</Label>
            <Switch id="rep-month" checked={v.monthlyReportOn} onCheckedChange={(monthlyReportOn) => set({ monthlyReportOn })} />
          </div>
          <p className="text-muted-foreground text-xs">Last month's coverage, call-outs, overtime and incentives, headcount and hours saved, by division. Goes out an hour after the briefing time.</p>
          <DependsOn on={v.monthlyReportOn}>
            <div className="flex flex-wrap items-center gap-stack">
              <Label htmlFor="rep-to" className="font-normal">Goes to</Label>
              <NativeSelect id="rep-to" value={v.monthlyRecipients} onChange={(e) => set({ monthlyRecipients: e.target.value as ReportRecipients })}>
                {REPORT_RECIPIENTS.map((r) => (
                  <NativeSelectOption key={r} value={r}>
                    {REPORT_RECIPIENT_LABELS[r]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </DependsOn>
          <div>
            <Button variant="outline" size="sm" onClick={() => open("Last month's report", fetchMonthlyPreview)}>
              Preview
            </Button>
          </div>
        </div>
        <div className="grid gap-stack">
          <div className="flex items-center justify-between gap-stack">
            <Label htmlFor="rep-pulse">Monthly provider pulse on the 1st</Label>
            <Switch id="rep-pulse" checked={v.providerPulseOn} onCheckedChange={(providerPulseOn) => set({ providerPulseOn })} />
          </div>
          <p className="text-muted-foreground text-xs">Emails every provider with an email address a one-question rating link. You can still send one provider a pulse by hand from their page.</p>
        </div>
        <div className="grid gap-stack">
          <div className="flex items-center justify-between gap-stack">
            <Label htmlFor="rep-intros">Scribe intros to providers</Label>
            <Switch id="rep-intros" checked={v.scribeIntrosOn} onCheckedChange={(scribeIntrosOn) => set({ scribeIntrosOn })} />
          </div>
          <p className="text-muted-foreground text-xs">A week before a new regular scribe starts with a provider, email the provider a short intro. You can still send one by hand from the provider's page.</p>
        </div>
      </CardContent>
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{preview?.title}</DialogTitle>
          <DialogDescription>{preview?.data?.subject ?? (preview?.error ? "Couldn't build the preview." : "Building…")}</DialogDescription>
        </DialogHeader>
        {preview?.error && <p className="text-destructive text-sm">{preview.error}</p>}
        {preview?.data && <pre tabIndex={0} aria-label="Email preview" className="bg-muted max-h-[60svh] overflow-auto rounded-control p-3 font-sans text-sm whitespace-pre-wrap">{preview.data.body}</pre>}
      </Dialog>
    </Card>
  );
}
