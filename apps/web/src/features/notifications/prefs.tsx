/**
 * My notifications (EVE8, docs/adr/0044), for every user (managers and Scribes): Settings > You for
 * managers, /notifications in the portal, and the bell's settings button. Phone notifications for
 * this device, email (one at a time or one a day), opt-in texts (Ale, 2026-12-17: urgent shifts can
 * come at any hour, so texts are off until each person turns them on), quiet hours, and one table
 * with a phone, email and text switch for every kind. Urgent kinds can't be fully switched off.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Lock, Mail, MessageSquareText, Moon, Smartphone } from "lucide-react";
import {
  isLockedKind,
  MANAGER_KINDS,
  NO_CHANNELS_OFF,
  NOTIFICATION_GROUPS,
  NOTIFICATION_KIND_GROUP,
  NOTIFICATION_KIND_LABELS,
  SCRIBE_KINDS,
  type ChannelOff,
  type NotificationKind,
  type NotificationPrefs,
  type NotificationPrefsView,
} from "@scribe-ops/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/toast";
import { ApiError, get, post, api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { disablePush, enablePush, pushState, type PushState } from "./push";
import { orgZone } from "@/lib/org-zone";
import { tzLabel } from "@/lib/timezones";

const PUSH_HELP: Record<PushState, string> = {
  unsupported: "This browser can't show notifications. Try Chrome, Edge, Firefox or Safari.",
  needs_install: "On iPhone and iPad, add Roster to your home screen first (Share, then Add to Home Screen), then open it from there.",
  not_configured: "Phone notifications aren't set up for Roster yet. Your manager can turn them on.",
  denied: "Notifications are blocked for Roster in this browser's settings. Allow them there, then come back.",
  off: "Get a notification on this device even when Roster is closed.",
  on: "This device gets notifications even when Roster is closed.",
};

type Draft = NotificationPrefs & { off: ChannelOff };

/** Older settings kept a "muted" list (off everywhere): fold it into the per-channel switches. */
function toDraft(v: NotificationPrefsView): Draft {
  const off = v.off ?? NO_CHANNELS_OFF;
  const merge = (list: NotificationKind[]) => [...new Set([...list, ...v.muted])];
  return {
    push: v.push,
    email: v.email,
    sms: v.sms,
    muted: [],
    smsPhone: v.smsPhone ?? "",
    off: { push: merge(off.push), email: merge(off.email), sms: merge(off.sms) },
    quietStart: v.quietStart ?? null,
    quietEnd: v.quietEnd ?? null,
    digest: !!v.digest,
  };
}

function fromDraft(d: Draft): NotificationPrefs {
  return { ...d, muted: [], smsPhone: d.smsPhone?.trim() || null };
}

const CHANNELS = [
  { key: "push", label: "Phone", icon: Smartphone },
  { key: "email", label: "Email", icon: Mail },
  { key: "sms", label: "Text", icon: MessageSquareText },
] as const;

/** Every kind with a phone, email and text switch, grouped (EVE8). */
function KindsTable({ kinds, draft, onChange, smsOn }: { kinds: NotificationKind[]; draft: Draft; onChange: (off: ChannelOff) => void; smsOn: boolean }) {
  const groups = NOTIFICATION_GROUPS.map((g) => ({ g, items: kinds.filter((k) => NOTIFICATION_KIND_GROUP[k] === g) })).filter((x) => x.items.length);
  const toggle = (ch: keyof ChannelOff, k: NotificationKind) => {
    const list = draft.off[ch];
    onChange({ ...draft.off, [ch]: list.includes(k) ? list.filter((x) => x !== k) : [...list, k] });
  };
  // Every box can be set ahead (they apply once a device, email or texts are on), except texts the team hasn't turned on.
  const enabled = { push: true, email: true, sms: smsOn };
  const allOn = (ch: keyof ChannelOff) => kinds.every((k) => !draft.off[ch].includes(k));
  const setAll = (ch: keyof ChannelOff, on: boolean) => onChange({ ...draft.off, [ch]: on ? [] : kinds.filter((k) => !(ch === "push" && isLockedKind(k))) });
  return (
    <section className="space-y-2" aria-labelledby="np-kinds">
      <h3 id="np-kinds" className="text-title-card font-semibold">What reaches you where</h3>
      <p className="text-muted-foreground text-xs">
        Untick a box to keep that kind in the bell only on that channel. Texts are only ever sent for urgent ones.{" "}
        <Lock className="inline size-3" aria-hidden /> Always on: urgent, so they can't be switched off on your phone.
      </p>
      <Table className="text-sm">
        <TableHeader>
          <TableRow>
            <TableHead>Notification</TableHead>
            {CHANNELS.map((c) => (
              <TableHead key={c.key} className="w-14 text-center">
                <span className="flex flex-col items-center gap-0.5">
                  <c.icon className="size-4" aria-hidden />
                  <span className="text-xs">{c.label}</span>
                </span>
              </TableHead>
            ))}
          </TableRow>
          <TableRow>
            <TableCell className="text-muted-foreground text-xs">All of them</TableCell>
            {CHANNELS.map((c) => (
              <TableCell key={c.key} className="text-center">
                <Checkbox
                  aria-label={`${c.label}: all`}
                  checked={allOn(c.key)}
                  disabled={!enabled[c.key]}
                  onChange={(e) => setAll(c.key, e.target.checked)}
                />
              </TableCell>
            ))}
          </TableRow>
        </TableHeader>
        {groups.map(({ g, items }) => (
          <TableBody key={g}>
            <TableRow>
              <TableHead colSpan={4} scope="colgroup" className="bg-muted/50 h-8 text-xs font-semibold">
                {g}
              </TableHead>
            </TableRow>
            {items.map((k) => {
              const locked = isLockedKind(k);
              const label = NOTIFICATION_KIND_LABELS[k] ?? k;
              return (
                <TableRow key={k}>
                  <TableCell className="whitespace-normal">
                    {label}
                    {locked && (
                      <span className="text-muted-foreground ml-1 inline-flex items-center gap-0.5 text-xs">
                        <Lock className="size-3" aria-hidden /> Always on
                      </span>
                    )}
                  </TableCell>
                  {CHANNELS.map((c) => {
                    const lockedOn = locked && c.key === "push";
                    return (
                      <TableCell key={c.key} className="text-center">
                        <Checkbox
                          aria-label={`${label}: ${c.label}`}
                          checked={lockedOn || !draft.off[c.key].includes(k)}
                          disabled={lockedOn || !enabled[c.key]}
                          onChange={() => toggle(c.key, k)}
                        />
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
          </TableBody>
        ))}
      </Table>
    </section>
  );
}

/** `embedded`: on a page (Settings > You, the portal), not in the bell's dialog. */
export function NotificationPrefsPanel({ embedded = false }: { embedded?: boolean }) {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ["notification", "prefs"], queryFn: () => get<NotificationPrefsView>("/api/notifications/prefs") });
  const device = useQuery({ queryKey: ["notification", "push-state"], queryFn: pushState });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (prefs.data && !draft) setDraft(toDraft(prefs.data));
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
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const state = device.data ?? "off";
  const quietOn = !!draft.quietStart && !!draft.quietEnd;

  return (
    <div className="space-y-5">
      {!embedded && (
        <DialogHeader>
          <DialogTitle>My notifications</DialogTitle>
          <DialogDescription>Everything always shows under the bell. Choose where else you hear about it.</DialogDescription>
        </DialogHeader>
      )}
      {embedded && <p className="text-sm">Everything always shows under the bell. Choose where else you hear about it.</p>}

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
      {draft.email && (
        <label className="-mt-3 flex items-start gap-stack pl-7 text-sm">
          <Checkbox checked={!!draft.digest} onChange={(e) => set({ digest: e.target.checked })} />
          <span>
            One email a day instead, at 7 AM
            <span className="text-muted-foreground block text-xs">Urgent ones still come right away.</span>
          </span>
        </label>
      )}

      <section className="space-y-2" aria-labelledby="np-quiet">
        <div className="flex items-start gap-stack">
          <Moon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <h3 id="np-quiet" className="text-title-card font-semibold">Quiet hours</h3>
            <p className="text-sm">Phone notifications wait until quiet hours end. Urgent ones still come through. {tzLabel(orgZone())}.</p>
          </div>
          <Switch
            checked={quietOn}
            onCheckedChange={(v) => set(v ? { quietStart: draft.quietStart || "22:00", quietEnd: draft.quietEnd || "07:00" } : { quietStart: null, quietEnd: null })}
            aria-labelledby="np-quiet"
          />
        </div>
        {quietOn && (
          <div className="flex flex-wrap items-end gap-stack pl-7">
            <label className="space-y-1 text-sm">
              <span className="block">Quiet from</span>
              <Input type="time" value={draft.quietStart ?? ""} onChange={(e) => set({ quietStart: e.target.value || null })} className="w-32" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block">Until</span>
              <Input type="time" value={draft.quietEnd ?? ""} onChange={(e) => set({ quietEnd: e.target.value || null })} className="w-32" />
            </label>
          </div>
        )}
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
              <p className="text-muted-foreground text-xs">Your scribes see this number when they can't make a shift, so they can text you.</p>
            )}
          </div>
        )}
      </section>

      <KindsTable kinds={kinds} draft={draft} onChange={(off) => set({ off })} smsOn={view.smsAvailable} />

      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>Couldn't save your settings.</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end">
        <Button onClick={() => save.mutate(fromDraft(draft))} disabled={save.isPending}>
          Save notifications
        </Button>
      </div>
    </div>
  );
}
