/**
 * Clock in and out in the scribe portal (workstream 7, docs/adr/0019). From 30 minutes before a
 * shift, one large "Clock in for Dr. Lin, 8:00 AM" button leads the schedule (PRT3); after the tap a
 * full confirmation shows the time and Site, buzzes the phone and offers Undo for a minute (PRT4).
 * "Clock in for something else" covers clock-in types with no shift (staff meetings, compliance
 * training, precharting). The phone's location is asked for only when the site has one and the
 * setting checks it; Roster keeps only the distance.
 */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { CheckCircle2, ChevronDown, Clock, LogIn, LogOut, MapPin, Undo2 } from "lucide-react";
import type { ClockInput, PortalClockShift } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api";
import { useFlag } from "@/lib/flags";
import { fmtTime, useLocale, useT } from "@/lib/i18n";
import { post, useAct, usePortalClock } from "@/features/attendance/api";

/** The phone's position once, or a note that it isn't available (never blocks unless the site requires it). */
function position(): Promise<ClockInput> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ locationUnavailable: true });
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => resolve({ locationUnavailable: true }),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

/** The shift to put the big Clock in (or Clock out) button on: from 30 minutes before it starts until I clock out. */
export function useHeroClock(): PortalClockShift | null {
  const on = useFlag("attendance");
  const q = usePortalClock(on);
  const now = useMinute();
  if (!on || !q.data) return null;
  return q.data.shifts.find((s) => !s.clockOutAt && (s.clockInAt || now >= Date.parse(s.startsAt) - 30 * 60_000)) ?? null;
}

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Other clockable shifts and "Clock in for something else" (the hero shift has its own button).
 * `part` splits it for the schedule page (P1): "shifts" (shift clocks and a running free clock) sits by
 * the next shift; "free" (only the Clock in for something else form) sits in the To do stack below the week.
 */
export function ClockCard({ heroId, part = "all" }: { heroId?: string | null; part?: "all" | "shifts" | "free" }) {
  const on = useFlag("attendance");
  const q = usePortalClock(on);
  const t = useT();
  const card = useRef<HTMLDivElement>(null);
  const shifts = part === "free" ? [] : (q.data?.shifts ?? []).filter((s) => s.shiftId !== heroId);
  const running = q.data?.free.find((f) => !f.clockOutAt);
  // The "free" part shows only the form; a running free clock belongs with the shifts, at the top.
  const openFree = part === "free" ? undefined : running;
  const freeCodes = part === "shifts" || (part === "free" && running) ? [] : (q.data?.freeCodes ?? []);
  const shown = !!q.data && (shifts.length > 0 || freeCodes.length > 0 || !!openFree);
  useClockShortcut(on && !!q.data && part !== "free", shown || !!heroId, card);
  if (!on || !q.data || !shown) return null;
  return (
    <Card ref={card} id="clock" tabIndex={-1} className="scroll-mt-20 py-0 outline-none">
      <CardContent className="space-y-3 px-4 py-3">
        {shifts.length > 0 && (
          <div className="flex items-center gap-stack text-sm font-semibold">
            <Clock className="text-link size-4" aria-hidden /> {t("Clock in and out")}
          </div>
        )}
        {shifts.map((s) => (
          <ShiftClock key={s.shiftId} s={s} />
        ))}
        {openFree ? (
          <FreeOut id={openFree.id} name={openFree.timeCodeName} since={openFree.clockInAt} divided={shifts.length > 0} />
        ) : (
          freeCodes.length > 0 && <FreeIn divided={shifts.length > 0} />
        )}
      </CardContent>
    </Card>
  );
}

/** PRT3: one large button at shift time. */
export function ClockHero({ s }: { s: PortalClockShift }) {
  const locale = useLocale();
  const { tap, busy, locating, confirm, setConfirm } = useClockTap(s);
  const time = (iso: string) => fmtTime(locale, iso, s.timezone);
  return (
    <div id="clock" className="space-y-1.5">
      {s.clockInAt ? (
        <Button size="lg" variant="outline" className="h-14 w-full text-base" disabled={busy} onClick={() => tap("out")}>
          <LogOut /> Clock out of {s.providerName}
        </Button>
      ) : (
        <Button size="lg" className="h-14 w-full text-base" disabled={busy} onClick={() => tap("in")}>
          <LogIn /> {locating ? "Finding you…" : `Clock in for ${s.providerName}, ${time(s.startsAt)}`}
        </Button>
      )}
      <p className="text-muted-foreground text-center text-xs">
        {s.clockInAt
          ? `In at ${time(s.clockInAt)}. Shift ends at ${time(s.endsAt)}.`
          : s.earlyFlag
            ? "This is earlier than usual, so your Chief Scribe will see it flagged as early."
            : s.siteHasLocation
              ? "Your location is checked once when you tap."
              : `${s.siteName} · until ${time(s.endsAt)}`}
      </p>
      {confirm && <ClockedIn s={s} at={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

/** PRT4: a full confirmation after clocking in, with Undo for one minute. */
function ClockedIn({ s, at, onClose }: { s: PortalClockShift; at: { time: string; note: string | null } ; onClose: () => void }) {
  const locale = useLocale();
  const toast = useToast();
  const onError = useClockError();
  const undo = useAct(() => post(`/api/portal/clock/shifts/${s.shiftId}/undo`), ["shift"]);
  const [left, setLeft] = useState(60);
  useEffect(() => {
    navigator.vibrate?.(80);
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} dirty={false} className="sm:max-w-sm" aria-labelledby="clocked-in-title">
      <DialogHeader className="items-center text-center">
        <CheckCircle2 className="text-success size-12" aria-hidden />
        <DialogTitle id="clocked-in-title" className="text-xl">
          Clocked in at {fmtTime(locale, at.time, s.timezone)}
        </DialogTitle>
        <DialogDescription>
          {s.siteName} · {s.providerName}
        </DialogDescription>
      </DialogHeader>
      {at.note && <p className="text-center text-sm">{at.note}</p>}
      <DialogFooter>
        {left > 0 && (
          <Button
            variant="ghost"
            loading={undo.isPending}
            onClick={() =>
              undo.mutate(undefined, {
                onSuccess: () => {
                  toast("Clock-in taken back.");
                  onClose();
                },
                onError,
              })
            }
          >
            <Undo2 /> Undo ({left}s)
          </Button>
        )}
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * The "Clock in" home screen shortcut (MOB4, docs/adr/0033) opens /?go=clock: bring this card
 * into view and focus it, or say there is nothing to clock in to today.
 */
function useClockShortcut(ready: boolean, shown: boolean, card: React.RefObject<HTMLDivElement | null>) {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const t = useT();
  const go = params.get("go") === "clock";
  useEffect(() => {
    if (!go || !ready) return;
    if (shown && card.current) {
      card.current.scrollIntoView({ block: "start" });
      card.current.focus({ preventScroll: true });
    } else toast(t("No shift to clock in to right now."));
    setParams({}, { replace: true });
  }, [go, ready, shown, card, setParams, toast, t]);
}

function useClockError() {
  const toast = useToast();
  const t = useT();
  return (e: unknown) => toast((e instanceof ApiError ? (e.body as { message?: string } | null)?.message : null) ?? t("Couldn't clock you. Try again."));
}

function useClockTap(s: PortalClockShift) {
  const t = useT();
  const toast = useToast();
  const onError = useClockError();
  const [locating, setLocating] = useState(false);
  const [confirm, setConfirm] = useState<{ time: string; note: string | null } | null>(null);
  const act = useAct(
    ({ dir, body }: { dir: "in" | "out"; body: ClockInput }) =>
      post<{ farFromSite?: boolean; status?: string; clockInAt?: string; lateMinutes?: number }>(`/api/portal/clock/shifts/${s.shiftId}/${dir}`, body),
    ["shift"],
  );
  const tap = async (dir: "in" | "out") => {
    let body: ClockInput = {};
    if (s.siteHasLocation) {
      setLocating(true);
      body = await position();
      setLocating(false);
    }
    act.mutate(
      { dir, body },
      {
        onSuccess: (r) => {
          if (dir === "out") return toast(t("Clocked out."));
          setConfirm({
            time: r.clockInAt ?? new Date().toISOString(),
            note: r.farFromSite ? "You seem far from the site, so your chief will see a note." : r.status === "late" ? "Marked late." : null,
          });
        },
        onError,
      },
    );
  };
  return { tap, busy: act.isPending || locating, locating, confirm, setConfirm };
}

function ShiftClock({ s }: { s: PortalClockShift }) {
  const t = useT();
  const locale = useLocale();
  const { tap, busy, locating, confirm, setConfirm } = useClockTap(s);
  const time = (iso: string) => fmtTime(locale, iso, s.timezone);
  return (
    <div className="flex flex-wrap items-center justify-between gap-stack">
      <div className="min-w-0 text-sm">
        <div className="font-medium tabular-nums">
          {time(s.startsAt)} – {time(s.endsAt)} · {s.providerName}
        </div>
        <div className="text-muted-foreground text-xs">
          {s.siteName}
          {s.timeCodeName ? ` · ${s.timeCodeName}` : ""}
          {s.clockInAt ? ` · ${t("In at {time}", { time: time(s.clockInAt) })}` : ""}
          {s.clockOutAt ? ` · ${t("Out at {time}", { time: time(s.clockOutAt) })}` : ""}
        </div>
        {s.earlyFlag && (
          <div className="text-warning-foreground text-xs">{t("This is earlier than usual, so your Chief Scribe will see it flagged as early.")}</div>
        )}
        {s.siteHasLocation && !s.clockOutAt && (
          <div className="text-muted-foreground flex items-center gap-inner text-xs">
            <MapPin className="size-3" aria-hidden /> {t("Your location is checked once when you tap.")}
          </div>
        )}
      </div>
      {s.clockOutAt ? (
        <Badge variant="done">{t("Done")}</Badge>
      ) : s.clockInAt ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => tap("out")}>
          <LogOut /> {t("Clock out")}
        </Button>
      ) : (
        <Button size="sm" disabled={busy} onClick={() => tap("in")}>
          <LogIn /> {locating ? t("Finding you…") : t("Clock in")}
        </Button>
      )}
      {confirm && <ClockedIn s={s} at={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

function FreeIn({ divided }: { divided: boolean }) {
  const t = useT();
  const toast = useToast();
  const onError = useClockError();
  const q = usePortalClock(true);
  const [code, setCode] = useState("");
  const [provider, setProvider] = useState("");
  const act = useAct((body: ClockInput) => post(`/api/portal/clock/free/in`, body), ["shift"]);
  const codes = q.data?.freeCodes ?? [];
  const chosen = codes.find((c) => c.id === code);
  const providers = (q.data?.providers ?? []).filter((p) => !chosen?.providerIds.length || chosen.providerIds.includes(p.id));
  return (
    <div className={divided ? "space-y-2 border-t pt-3" : "space-y-2"}>
      <div className="text-xs font-medium">{t("Clock in for something else")}</div>
      <div className="flex flex-wrap items-end gap-stack">
        <div className="max-w-full space-y-1">
          <Label htmlFor="free-code" className="sr-only">
            {t("Reason")}
          </Label>
          <NativeSelect id="free-code" value={code} onChange={(e) => (setCode(e.target.value), setProvider(""))} className="w-52 max-w-full">
            <option value="">{t("Choose a reason")}</option>
            {codes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        {chosen && providers.length > 0 && (
          <div className="max-w-full space-y-1">
            <Label htmlFor="free-provider" className="sr-only">
              {t("Provider")}
            </Label>
            <NativeSelect id="free-provider" value={provider} onChange={(e) => setProvider(e.target.value)} className="w-48 max-w-full">
              <option value="">{chosen.providerIds.length ? t("Choose a provider") : t("No provider")}</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!code || act.isPending || (!!chosen?.providerIds.length && !provider)}
          onClick={() => act.mutate({ timeCodeId: code, providerId: provider || undefined }, { onSuccess: () => toast(t("Clocked in.")), onError })}
        >
          <LogIn /> {t("Clock in")}
        </Button>
      </div>
    </div>
  );
}

function FreeOut({ id, name, since, divided }: { id: string; name: string; since: string; divided: boolean }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const onError = useClockError();
  const act = useAct(() => post(`/api/portal/clock/free/${id}/out`), ["shift"]);
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2${divided ? " border-t pt-3" : ""}`}>
      <div className="text-sm">
        <div className="font-medium">{name}</div>
        <div className="text-muted-foreground text-xs">{t("In at {time}", { time: fmtTime(locale, since, Intl.DateTimeFormat().resolvedOptions().timeZone) })}</div>
      </div>
      <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate(undefined, { onSuccess: () => toast(t("Clocked out.")), onError })}>
        <LogOut /> {t("Clock out")}
      </Button>
    </div>
  );
}
