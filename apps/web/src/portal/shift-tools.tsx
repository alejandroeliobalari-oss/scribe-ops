/**
 * Scribe portal: open shift and coverage tools, round two (docs/adr/0026). Follow and Take part
 * say what they do in words, not only an icon (PRT6).
 * - Site Emergency banner on My schedule, with "Mark as read" (COM1)
 * - Running late on today's shifts (OPE3)
 * - Follow a Provider or Site from Pick up, and choose which alerts to get on Me (OPE5)
 * - Take part of an Open Shift (OPE11)
 * - Home ZIP code on Me (PRO7)
 */
import { useState } from "react";
import { AlertTriangle, Bell, Scissors, Star, Timer } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  canSayLate,
  LATE_MINUTES,
  PARTIAL_MIN_MINUTES,
  type FollowState,
  type LateMinutes,
  type OpenShiftAlerts,
  type PortalEmergency,
  type PortalPickup,
  type PortalShift,
} from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { api, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { fmtDay, fmtTime, useLocale, useT } from "@/lib/i18n";
import { shiftDate } from "@/features/calendar/lib";
import { fromLocalFields, toLocalFields } from "@/features/calendar/lib";
import { portalError } from "./api";

const base = "/api/portal/shift-tools";

// ---- Queries ---------------------------------------------------------------------
export const useEmergencies = () => useQuery({ queryKey: liveKey("coverage", "portal-emergencies"), queryFn: () => get<PortalEmergency[]>(`${base}/emergencies`) });
const useLate = () => useQuery({ queryKey: liveKey("coverage", "portal-late"), queryFn: () => get<{ shiftId: string; minutes: number }[]>(`${base}/late`) });
export const useFollows = () => useQuery({ queryKey: liveKey("scribe", "portal-follows"), queryFn: () => get<FollowState>(`${base}/follows`) });
const useHomeZip = () => useQuery({ queryKey: liveKey("scribe", "portal-home-zip"), queryFn: () => get<{ homeZip: string | null }>(`${base}/home-zip`) });

function useRefetch(...keys: string[]) {
  const qc = useQueryClient();
  return () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

// ---- Site Emergency (COM1) ---------------------------------------------------------
/** "North Clinic is closed today" with the managers' message, until the Scribe taps Mark as read (and greyed after). */
export function EmergencyBanner() {
  const t = useT();
  const locale = useLocale();
  const q = useEmergencies();
  const done = useRefetch("coverage");
  const read = useMutation({ mutationFn: (id: string) => post(`${base}/emergencies/${id}/read`), onSettled: done });
  const unread = (q.data ?? []).filter((e) => !e.readAt);
  if (!unread.length) return null;
  return (
    <div className="space-y-2">
      {unread.map((e) => (
        <Alert key={e.id} variant="destructive">
          <AlertTriangle />
          <AlertTitle>{t("{site} is closed {day}", { site: e.siteName, day: fmtDay(locale, e.date, { weekday: "long", month: "short", day: "numeric" }) })}</AlertTitle>
          <AlertDescription>
            <p className="whitespace-pre-line">{e.message}</p>
            <p>{t("Your shifts there that day are cancelled.")}</p>
            <Button size="sm" variant="outline" className="mt-2" loading={read.isPending && read.variables === e.id} onClick={() => read.mutate(e.id)}>
              {t("Mark as read")}
            </Button>
          </AlertDescription>
        </Alert>
      ))}
    </div>
  );
}

// ---- Running late (OPE3) -------------------------------------------------------------
/** Shown on my shifts from 3 hours before they start until they end. */
export function RunningLate({ shift: s }: { shift: PortalShift }) {
  const t = useT();
  const toast = useToast();
  const late = useLate();
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState<LateMinutes>(10);
  const [tellClinic, setTellClinic] = useState(false);
  const done = useRefetch("coverage");
  const say = useMutation({
    mutationFn: () => post(`${base}/late/${s.id}`, { minutes, tellClinic }),
    onSuccess: () => {
      setOpen(false);
      toast(t("Your chief scribe knows. Drive safely."));
    },
    onSettled: done,
  });
  if (s.status !== "assigned" || !canSayLate(s, Date.now())) return null;
  const said = late.data?.find((l) => l.shiftId === s.id);
  const label = (m: number) => (m >= 30 ? t("30+ min") : t("{n} min", { n: m }));
  return (
    <>
      {said ? (
        <Badge variant="warning">
          <Timer /> {t("You said {n} late", { n: label(said.minutes) })}
        </Badge>
      ) : null}
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Timer /> {said ? t("Update") : t("Running late")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby={`late-${s.id}`}>
        <DialogHeader>
          <DialogTitle id={`late-${s.id}`}>{t("Running late")}</DialogTitle>
          <DialogDescription>{t("How late will you be? Your chief scribe is told right away.")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-4 gap-stack" role="radiogroup" aria-label={t("Minutes late")}>
          {LATE_MINUTES.map((m) => (
            <Button key={m} type="button" role="radio" aria-checked={minutes === m} variant={minutes === m ? "default" : "outline"} onClick={() => setMinutes(m)}>
              {label(m)}
            </Button>
          ))}
        </div>
        <Label className="flex items-center gap-stack text-sm font-normal">
          <Checkbox checked={tellClinic} onChange={(e) => setTellClinic(e.target.checked)} />
          {t("Also email the clinic contact")}
        </Label>
        {say.error && (
          <Alert variant="destructive">
            <AlertDescription>{t(portalError(say.error) ?? "")}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {t("Cancel")}
          </Button>
          <Button loading={say.isPending} onClick={() => say.mutate()}>
            {t("Send")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

// ---- Follow (OPE5) ----------------------------------------------------------------------
function useFollowAction() {
  const done = useRefetch("scribe", "shift");
  return useMutation({ mutationFn: (v: { kind: "provider" | "site"; targetId: string; on: boolean }) => api<FollowState>(`${base}/follows`, { method: "PUT", body: JSON.stringify(v) }), onSettled: done });
}

/** Star on a Pick up row: follow or unfollow the shift's Provider. */
export function FollowProviderButton({ shift: s }: { shift: PortalPickup }) {
  const t = useT();
  const toast = useToast();
  const follows = useFollows();
  const act = useFollowAction();
  const on = !!follows.data?.follows.some((f) => f.kind === "provider" && f.targetId === s.providerId);
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-pressed={on}
      aria-label={on ? t("Stop following {name}", { name: s.providerName }) : t("Follow {name}", { name: s.providerName })}
      loading={act.isPending}
      onClick={() =>
        act.mutate(
          { kind: "provider", targetId: s.providerId, on: !on },
          { onSuccess: () => toast(on ? t("You stopped following {name}.", { name: s.providerName }) : t("You'll hear first about {name}'s open shifts.", { name: s.providerName })) },
        )
      }
    >
      <Star className={on ? "fill-current text-warning" : undefined} /> {on ? "Following" : "Follow"}
    </Button>
  );
}

/** Badges on a Pick up row: Following, and the Pickup Waitlist's first chance. */
export function PickupBadges({ shift: s }: { shift: PortalPickup }) {
  const t = useT();
  const locale = useLocale();
  return (
    <>
      {s.firstChanceUntil && (
        <Badge variant="success" title={t("You asked for this shift before. Other scribes can't take it until then.")}>
          <Bell /> {t("Yours first until {time}", { time: fmtTime(locale, s.firstChanceUntil, s.siteTimezone) })}
        </Badge>
      )}
      {s.followed && (
        <Badge variant="secondary">
          <Star /> {t("Following")}
        </Badge>
      )}
    </>
  );
}

/** Me: which open-shift alerts I get, and the Providers and Sites I follow. */
export function FollowSection() {
  const t = useT();
  const q = useFollows();
  const act = useFollowAction();
  const done = useRefetch("scribe");
  const alerts = useMutation({ mutationFn: (v: OpenShiftAlerts) => patch(`${base}/follows/alerts`, { alerts: v }), onSettled: done });
  const [pick, setPick] = useState("");
  if (!q.data) return null;
  const { follows, options } = q.data;
  const followed = new Set(follows.map((f) => `${f.kind}:${f.targetId}`));
  const choices = [
    ...options.providers.filter((p) => !followed.has(`provider:${p.id}`)).map((p) => ({ v: `provider:${p.id}`, label: p.name })),
    ...options.sites.filter((s) => !followed.has(`site:${s.id}`)).map((s) => ({ v: `site:${s.id}`, label: `${s.name} (${t("site")})` })),
  ];
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="alerts">{t("Open shift alerts")}</Label>
        <NativeSelect id="alerts" value={q.data.alerts} onChange={(e) => alerts.mutate(e.target.value as OpenShiftAlerts)}>
          <option value="all">{t("Every open shift I could pick up")}</option>
          <option value="followed">{t("Only providers and sites I follow")}</option>
        </NativeSelect>
        <p className="text-muted-foreground text-xs">{t("You hear about the ones you follow up to 60 days ahead, sooner than usual.")}</p>
      </div>
      {follows.length > 0 && (
        <ul className="flex flex-wrap gap-inner" aria-label={t("Following")}>
          {follows.map((f) => (
            <li key={`${f.kind}:${f.targetId}`}>
              <Badge variant="secondary" className="gap-inner pr-1">
                <Star /> {f.name}
                <button
                  type="button"
                  className="hover:bg-muted rounded-control px-1"
                  aria-label={t("Stop following {name}", { name: f.name })}
                  onClick={() => act.mutate({ kind: f.kind, targetId: f.targetId, on: false })}
                >
                  ×
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {choices.length > 0 && (
        <div className="flex gap-stack">
          <NativeSelect aria-label={t("Provider or site to follow")} value={pick} onChange={(e) => setPick(e.target.value)} className="min-w-0 flex-1">
            <option value="">{t("Follow a provider or site…")}</option>
            {choices.map((c) => (
              <option key={c.v} value={c.v}>
                {c.label}
              </option>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            variant="outline"
            disabled={!pick}
            loading={act.isPending}
            onClick={() => {
              const [kind, targetId] = pick.split(":") as ["provider" | "site", string];
              act.mutate({ kind, targetId, on: true }, { onSuccess: () => setPick("") });
            }}
          >
            {t("Follow")}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---- Partial pickup (OPE11) --------------------------------------------------------------
/** "Take part": pick the hours you can do; your chief scribe approves and the rest stays open. */
export function PartialPickupButton({ shift: s, disabled }: { shift: PortalPickup; disabled?: boolean }) {
  const t = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const local = toLocalFields(s, s.siteTimezone);
  const [start, setStart] = useState(local.start);
  const [end, setEnd] = useState(local.end);
  const done = useRefetch("shift", "shift_request");
  const send = useMutation({
    mutationFn: () => post(`${base}/pickups/${s.id}/partial`, fromLocalFields({ date: shiftDate(s), start, end }, s.siteTimezone)),
    onSuccess: () => {
      setOpen(false);
      toast(t("Sent. If your chief scribe approves, that part is yours and the rest stays open."));
    },
    onSettled: done,
  });
  // Only Open Shifts long enough to leave a useful part.
  if (s.postedBy || Date.parse(s.endsAt) - Date.parse(s.startsAt) <= PARTIAL_MIN_MINUTES * 60_000) return null;
  const error = portalError(send.error);
  return (
    <>
      <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>
        <Scissors /> {t("Take part of this shift")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby={`part-${s.id}`}>
        <DialogHeader>
          <DialogTitle id={`part-${s.id}`}>{t("Take part of this shift")}</DialogTitle>
          <DialogDescription>
            {t("{provider}, {from} – {to}. Choose the hours you can work (at least 2). Your chief scribe approves it.", {
              provider: s.providerName,
              from: local.start,
              to: local.end,
            })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-stack">
          <div className="space-y-1.5">
            <Label htmlFor={`part-from-${s.id}`}>{t("From")}</Label>
            <Input id={`part-from-${s.id}`} type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`part-to-${s.id}`}>{t("To")}</Label>
            <Input id={`part-to-${s.id}`} type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{t(error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {t("Cancel")}
          </Button>
          <Button loading={send.isPending} onClick={() => send.mutate()}>
            {t("Ask for these hours")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

// ---- Home ZIP (PRO7) ------------------------------------------------------------------------
export function HomeZipField() {
  const t = useT();
  const toast = useToast();
  const q = useHomeZip();
  const [zip, setZip] = useState<string | null>(null);
  const done = useRefetch("scribe");
  const save = useMutation({
    mutationFn: (homeZip: string | null) => patch(`${base}/home-zip`, { homeZip }),
    onSuccess: () => toast(t("Saved.")),
    onSettled: done,
  });
  const value = zip ?? q.data?.homeZip ?? "";
  const valid = value === "" || /^\d{5}$/.test(value);
  return (
    <div className="space-y-1.5">
      <Label htmlFor="home-zip">{t("Home ZIP code (optional)")}</Label>
      <div className="flex gap-stack">
        <Input
          id="home-zip"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={5}
          className="w-28"
          value={value}
          aria-invalid={!valid}
          onChange={(e) => setZip(e.target.value.replace(/\D/g, ""))}
        />
        <Button size="sm" variant="outline" disabled={!valid || zip === null} loading={save.isPending} onClick={() => save.mutate(value || null)}>
          {t("Save")}
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">{t("Only the ZIP, never your address. For shifts that open at short notice, your chief scribe sees who lives nearby.")}</p>
    </div>
  );
}
