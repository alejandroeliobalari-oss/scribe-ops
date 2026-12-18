/**
 * "Notification settings", for every user (managers and Scribes), opened from the bell.
 * Phone notifications for this device, email, opt-in texts (Ale, 2026-12-17: urgent shifts can
 * come at any hour, so texts are off until each person turns them on), and kinds to keep in the bell only.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Mail, MessageSquareText, Smartphone } from "lucide-react";
import {
  MANAGER_KINDS,
  NOTIFICATION_KIND_LABELS,
  SCRIBE_KINDS,
  type NotificationKind,
  type NotificationPrefs,
  type NotificationPrefsView,
} from "@scribe-ops/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/toast";
import { ApiError, get, post, api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { disablePush, enablePush, pushState, type PushState } from "./push";

const PUSH_HELP: Record<PushState, string> = {
  unsupported: "This browser can't show notifications. Try Chrome, Edge, Firefox or Safari.",
  needs_install: "On iPhone and iPad, add Roster to your home screen first (Share, then Add to home screen), then open it from there.",
  not_configured: "Phone notifications aren't set up for Roster yet. Your manager can turn them on.",
  denied: "Notifications are blocked for Roster in this browser's settings. Allow them there, then come back.",
  off: "Get a notification on this device even when Roster is closed.",
  on: "This device gets notifications even when Roster is closed.",
};

export function NotificationPrefsPanel() {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ["notification", "prefs"], queryFn: () => get<NotificationPrefsView>("/api/notifications/prefs") });
  const device = useQuery({ queryKey: ["notification", "push-state"], queryFn: pushState });
  const [draft, setDraft] = useState<NotificationPrefs | null>(null);
  useEffect(() => {
    if (prefs.data && !draft) {
      const { push, email, sms, muted, smsPhone, sharePhone } = prefs.data;
      setDraft({ push, email, sms, muted, smsPhone: smsPhone ?? "", sharePhone: sharePhone ?? false });
    }
  }, [prefs.data, draft]);

  const save = useMutation({
    mutationFn: (p: NotificationPrefs) => api("/api/notifications/prefs", { method: "PUT", body: JSON.stringify(p) }),
    onSuccess: () => {
      toast("Notification settings saved.");
      qc.invalidateQueries({ queryKey: ["notification", "prefs"] });
    },
    onError: () => toast("Couldn't save. Try again.", "error"),
  });
  const toggleDevice = useMutation({
    mutationFn: (on: boolean) => (on ? enablePush() : disablePush()),
    onSuccess: (state) => {
      qc.setQueryData(["notification", "push-state"], state);
      qc.invalidateQueries({ queryKey: ["notification", "prefs"] });
      if (state === "on") toast("Notifications are on for this device.");
    },
    onError: () => toast("Couldn't change notifications on this device.", "error"),
  });
  const test = useMutation({
    mutationFn: () => post("/api/notifications/push/test"),
    onSuccess: () => toast("Test sent. It should arrive in a few seconds."),
    onError: (e) => toast(e instanceof ApiError && e.status === 409 ? "Phone notifications aren't set up yet." : "Couldn't send a test.", "error"),
  });

  if (!draft || !prefs.data) return <p className="text-sm">Loading…</p>;
  const view = prefs.data;
  const kinds = me.role === "scribe" ? SCRIBE_KINDS : MANAGER_KINDS;
  const set = (p: Partial<NotificationPrefs>) => setDraft({ ...draft, ...p });
  const muted = new Set(draft.muted);
  const toggleKind = (k: NotificationKind) => set({ muted: muted.has(k) ? draft.muted.filter((x) => x !== k) : [...draft.muted, k] });
  const state = device.data ?? "off";

  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle>Notification settings</DialogTitle>
        <DialogDescription>Everything always shows under the bell. Choose where else you hear about it.</DialogDescription>
      </DialogHeader>

      <section className="space-y-2" aria-labelledby="np-device">
        <div className="flex items-start gap-stack">
          <Smartphone className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 id="np-device" className="text-title-card font-semibold">Notifications on this device</h3>
            <p className="text-sm">{PUSH_HELP[state]}</p>
          </div>
          {(state === "on" || state === "off") && (
            <Switch checked={state === "on"} onCheckedChange={(v) => toggleDevice.mutate(v)} disabled={toggleDevice.isPending} aria-labelledby="np-device" />
          )}
        </div>
        {state === "on" && (
          <div className="flex flex-wrap items-center gap-stack pl-7">
            <Button variant="outline" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
              <BellRing /> Send a test
            </Button>
            <span className="text-muted-foreground text-xs">
              {view.pushDevices} device{view.pushDevices === 1 ? "" : "s"} on
            </span>
          </div>
        )}
        {view.pushDevices > 0 && (
          <label className="flex items-center gap-stack pl-7 text-sm">
            <Checkbox checked={draft.push} onChange={(e) => set({ push: e.target.checked })} />
            Send to my devices (turn off to pause notifications everywhere)
          </label>
        )}
      </section>

      <section className="flex items-start gap-stack" aria-labelledby="np-email">
        <Mail className="text-muted-foreground mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 id="np-email" className="text-title-card font-semibold">Email me too</h3>
          <p className="text-sm">{view.emailTo ? `To ${view.emailTo}.` : "No email on file."}</p>
        </div>
        <Switch checked={draft.email} onCheckedChange={(v) => set({ email: v })} disabled={!view.emailTo} aria-labelledby="np-email" />
      </section>

      <section className="space-y-2" aria-labelledby="np-sms">
        <div className="flex items-start gap-stack">
          <MessageSquareText className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 id="np-sms" className="text-title-card font-semibold">Text me urgent ones</h3>
            <p className="text-sm">
              {me.role === "scribe"
                ? "Call-outs and same-day open shifts, which can come early in the morning or at any time. Off unless you turn it on."
                : "Call-outs that need your approval, and other urgent alerts. Off unless you turn it on."}
            </p>
          </div>
          <Switch checked={draft.sms} onCheckedChange={(v) => set({ sms: v })} disabled={!view.smsAvailable} aria-labelledby="np-sms" />
        </div>
        {!view.smsAvailable && (
          <p className="text-muted-foreground pl-7 text-xs">Texts aren't turned on for your team yet.</p>
        )}
        {view.smsAvailable && (
          <div className="space-y-1 pl-7">
            <label htmlFor="np-phone" className="text-sm">
              Mobile number
            </label>
            <Input
              id="np-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={view.smsTo ?? "(555) 123-4567"}
              value={draft.smsPhone ?? ""}
              onChange={(e) => set({ smsPhone: e.target.value })}
              className="max-w-56"
            />
            <p className="text-muted-foreground text-xs">Standard message rates may apply. Reply STOP to any text to stop them.</p>
            {me.role !== "scribe" && (
              <label className="flex items-start gap-stack pt-1 text-sm">
                <input
                  type="checkbox"
                  className="accent-brand mt-0.5 size-4 shrink-0"
                  checked={!!draft.sharePhone}
                  onChange={(e) => set({ sharePhone: e.target.checked })}
                />
                <span>
                  Show this number to my scribes when they can't make a shift
                  <span className="text-muted-foreground block text-xs">Off unless you turn it on. Otherwise they see your name only.</span>
                </span>
              </label>
            )}
          </div>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="np-kinds">
        <h3 id="np-kinds" className="text-title-card font-semibold">What to send beyond the bell</h3>
        <div className="grid gap-inner sm:grid-cols-2">
          {kinds.map((k) => (
            <label key={k} className="flex items-center gap-stack text-sm">
              <Checkbox checked={!muted.has(k)} onChange={() => toggleKind(k)} />
              {NOTIFICATION_KIND_LABELS[k] ?? k}
            </label>
          ))}
        </div>
      </section>

      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>Couldn't save your settings.</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end">
        <Button onClick={() => save.mutate({ ...draft, smsPhone: draft.smsPhone?.trim() || null })} disabled={save.isPending}>
          Save
        </Button>
      </div>
    </div>
  );
}
