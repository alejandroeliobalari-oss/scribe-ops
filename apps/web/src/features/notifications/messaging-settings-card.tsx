/**
 * Settings > Notifications and messaging (workstream 6, docs/adr/0013): the Provider Weekly
 * Preview, Clinic Notices, and the switches for texts and the WhatsApp Business number, which
 * Ale chose to have built but off (2026-12-17). A switch only turns on once its secrets are set.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WEEKDAY_SHORT, type MessagingSettings, type MessagingSettingsView } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { api, get } from "@/lib/api";
import { SendTestButton } from "@/features/settings/kit";
import { liveKey } from "@/lib/live";
import { orgZoneShort } from "@/lib/org-zone";

const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" });

function Row({ id, title, children, control }: { id: string; title: string; children: React.ReactNode; control: React.ReactNode }) {
  return (
    <div className="flex items-start gap-group">
      <div className="min-w-0 flex-1">
        <h3 id={id} className="text-title-card font-semibold">{title}</h3>
        <div className="text-muted-foreground text-sm">{children}</div>
      </div>
      {control}
    </div>
  );
}

export function MessagingSettingsCard() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: liveKey("messaging", "settings"), queryFn: () => get<MessagingSettingsView>("/api/messages/settings") });
  const [v, setV] = useState<MessagingSettings | null>(null);
  useEffect(() => {
    if (q.data) {
      const { pushConfigured: _p, smsConfigured: _s, whatsappConfigured: _w, whatsappWebhookUrl: _u, ...rest } = q.data;
      setV(rest);
    }
  }, [q.data]);
  const save = useMutation({
    mutationFn: (s: MessagingSettings) => api("/api/messages/settings", { method: "PUT", body: JSON.stringify(s) }),
    onSuccess: () => {
      toast("Messaging settings saved.");
      qc.invalidateQueries({ queryKey: ["messaging"] });
    },
    onError: () => toast("Couldn't save. Try again.", "error"),
  });
  if (!q.data || !v) return null;
  const info = q.data;
  const set = (p: Partial<MessagingSettings>) => setV({ ...v, ...p });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Notifications and messaging</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <Row id="ms-push" title="Phone notifications" control={<Badge variant={info.pushConfigured ? "success" : "secondary"}>{info.pushConfigured ? "Ready" : "Not set up"}</Badge>}>
          {info.pushConfigured
            ? null
            : "Nobody can turn them on until the server is set up for them."}
          {/* STG9: see what a notification looks like where you get yours. */}
          <div className="mt-2">
            <SendTestButton what="notification" title="An open shift needs a scribe" body="Tomorrow 8:00 AM to 5:00 PM at North Clinic with Dr. Patel. Tap to see it." />
          </div>
        </Row>

        <Row id="ms-preview" title="Provider weekly preview" control={<Switch checked={v.providerPreviewOn} onCheckedChange={(x) => set({ providerPreviewOn: x })} aria-labelledby="ms-preview" />}>
          Each provider gets one email with next week's shifts and scribes.
          {v.providerPreviewOn && (
            <div className="mt-2 flex flex-wrap items-center gap-stack">
              <Label htmlFor="ms-day" className="sr-only">Day</Label>
              <NativeSelect id="ms-day" value={String(v.providerPreviewWeekday)} onChange={(e) => set({ providerPreviewWeekday: Number(e.target.value) })} className="w-28">
                {WEEKDAY_SHORT.map((d, i) => (
                  <NativeSelectOption key={d} value={String(i)}>{d}</NativeSelectOption>
                ))}
              </NativeSelect>
              <span>at</span>
              <Label htmlFor="ms-hour" className="sr-only">Hour</Label>
              <NativeSelect id="ms-hour" value={String(v.providerPreviewHour)} onChange={(e) => set({ providerPreviewHour: Number(e.target.value) })} className="w-28">
                {Array.from({ length: 24 }, (_, h) => (
                  <NativeSelectOption key={h} value={String(h)}>{hourLabel(h)}</NativeSelectOption>
                ))}
              </NativeSelect>
              <span>{orgZoneShort()}</span>
            </div>
          )}
        </Row>

        <Row id="ms-clinic" title="Clinic coverage emails" control={<Switch checked={v.clinicNoticesOn} onCheckedChange={(x) => set({ clinicNoticesOn: x })} aria-labelledby="ms-clinic" />}>
          Clinic contacts hear when a shift in the next 7 days changes scribe or has none.
          <div className="mt-2">
            <SendTestButton what="clinic notice" title="Coverage change at North Clinic" body="Tuesday 8:00 AM to 5:00 PM: Sam Rivera now scribes for Dr. Patel instead of Alex Kim." />
          </div>
        </Row>

        <Row
          id="ms-sms"
          title="Text messages"
          control={<Switch checked={v.smsOn} onCheckedChange={(x) => set({ smsOn: x })} disabled={!info.smsConfigured && !v.smsOn} aria-labelledby="ms-sms" />}
        >
          Call-outs and same-day open shifts, to people who turn texts on. About a cent per text.
          <div className="mt-2 flex flex-wrap items-center gap-stack">
            <Label htmlFor="ms-sms-provider">Provider</Label>
            <NativeSelect
              id="ms-sms-provider"
              value={v.smsProvider ?? ""}
              onChange={(e) => set({ smsProvider: (e.target.value || null) as MessagingSettings["smsProvider"] })}
              className="w-36"
            >
              <NativeSelectOption value="">None</NativeSelectOption>
              <NativeSelectOption value="telnyx">Telnyx</NativeSelectOption>
              <NativeSelectOption value="twilio">Twilio</NativeSelectOption>
            </NativeSelect>
            {!info.smsConfigured && <span className="text-xs">Needs a Telnyx or Twilio account and a registered US number.</span>}
          </div>
        </Row>

        <Row
          id="ms-wa"
          title="WhatsApp Business number"
          control={<Switch checked={v.whatsappNumberOn} onCheckedChange={(x) => set({ whatsappNumberOn: x })} disabled={!info.whatsappConfigured && !v.whatsappNumberOn} aria-labelledby="ms-wa" />}
        >
          Shift requests scribes send to this number become tasks.
          {info.whatsappConfigured ? (
            <p className="mt-1 text-xs">
              Webhook URL for the Meta app: <code className="font-mono">{info.whatsappWebhookUrl}</code>
            </p>
          ) : (
            <p className="mt-1 text-xs">Needs a Meta Business account and a dedicated number.</p>
          )}
        </Row>

        <Button onClick={() => save.mutate(v)} disabled={save.isPending}>Save</Button>
      </CardContent>
    </Card>
  );
}
