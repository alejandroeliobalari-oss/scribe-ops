/**
 * Owned by workstream 4; the portal's design pass (UI round 3, W9) reshaped the parts below.
 * Scribe portal coverage pieces, mounted by the portal's schedule page:
 * - PortalCoverageCards: my call-out (and the attestation step) and swap requests.
 * - StandbyCard: standby days as a two-week grid (PRT11), shown only when I have free days.
 * - CallOutButton: "I can't make it" (today or tomorrow), with a confirm step (PRT12).
 * - SwapDialog: "Swap" on one of my Shifts, opened from the shift's More menu (POR7).
 */
import { usePortalOnCall } from "@/features/chief-ops/api";
import { useEffect, useState } from "react";
import { ArrowLeft, Hand, MessageSquare, PhoneOff } from "lucide-react";
import { addDays, formatShiftWhen, nextDates, type CallOutView, type PortalShift, type SwapView } from "@scribe-ops/shared";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/toast";
import { shiftDate, todayLocal } from "@/features/calendar/lib";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useOnFile } from "@/portal/api";
import {
  coverageError,
  useMyCallOuts,
  useMyStandby,
  useMySwaps,
  usePortalCoverageActions,
  usePortalCoverageFeatures,
  useSwapOptions,
} from "./coverage-api";

// ---- Cards above my schedule ----------------------------------------------

export function PortalCoverageCards() {
  const me = useMe();
  if (!me.scribeId) return null;
  return (
    <>
      <MyCallOuts />
      <MySwaps scribeId={me.scribeId} />
    </>
  );
}

/** Ticks every 30 s so the attestation step appears when the wait is over. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function MyCallOuts() {
  const q = useMyCallOuts();
  const list = (q.data ?? []).filter((c) => c.status === "awaiting_chief");
  if (!list.length) return null;
  return (
    <>
      {list.map((c) => (
        <CallOutCard key={c.id} c={c} />
      ))}
    </>
  );
}

function CallOutCard({ c }: { c: CallOutView }) {
  const a = usePortalCoverageActions();
  const toast = useToast();
  const now = useNow();
  const [toldChief, setToldChief] = useState(false);
  const [toldProvider, setToldProvider] = useState(false);
  const canAttest = now >= Date.parse(c.attestFrom);
  const error = coverageError(a.attest.error ?? a.withdrawCallOut.error);
  return (
    <Card className="border-warning/60">
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <PhoneOff className="size-4" aria-hidden /> Call-out waiting for your Chief Scribe
        </CardTitle>
        <CardDescription>
          {formatShiftWhen(c)} · {c.providerName}. Your Chief Scribe has been told. You're still on the shift until they approve.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {canAttest ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              a.attest.mutate(c.id, { onSuccess: () => toast("Posted as urgent. You keep the shift until someone takes it.") });
            }}
          >
            <p className="text-sm font-medium">No answer yet. If you've already let them know, confirm below and your shift is posted as urgent.</p>
            <label className="flex items-start gap-stack text-sm">
              <Checkbox checked={toldChief} onChange={(e) => setToldChief(e.target.checked)} /> I told my Chief Scribe I can't make this shift.
            </label>
            <label className="flex items-start gap-stack text-sm">
              <Checkbox checked={toldProvider} onChange={(e) => setToldProvider(e.target.checked)} /> I told the provider ({c.providerName}).
            </label>
            <Button type="submit" disabled={!toldChief || !toldProvider} loading={a.attest.isPending}>
              Confirm and post as urgent
            </Button>
          </form>
        ) : (
          <p className="text-sm">
            Please also tell the provider. If your chief doesn't answer by {new Date(c.attestFrom).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}, you can confirm you told them and the shift posts anyway.
          </p>
        )}
        <Button size="sm" variant="ghost" loading={a.withdrawCallOut.isPending} onClick={() => a.withdrawCallOut.mutate(c.id, { onSuccess: () => toast("Call-out withdrawn. You're working the shift.") })}>
          I can make it after all
        </Button>
        {error && <p className="text-destructive text-sm">{error}</p>}
      </CardContent>
    </Card>
  );
}

function MySwaps({ scribeId }: { scribeId: string }) {
  const q = useMySwaps();
  const list = (q.data ?? []).filter((s) => s.status === "awaiting_partner" || s.status === "awaiting_manager");
  if (!list.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          Shift swaps
        </CardTitle>
      </CardHeader>
      <CardContent className="divide-y px-0">
        {list.map((s) => (
          <SwapRow key={s.id} s={s} mine={s.from.scribeId === scribeId} />
        ))}
      </CardContent>
    </Card>
  );
}

function SwapRow({ s, mine }: { s: SwapView; mine: boolean }) {
  const a = usePortalCoverageActions();
  const toast = useToast();
  const give = mine ? s.from.shift : s.to.shift;
  const get = mine ? s.to.shift : s.from.shift;
  const other = mine ? s.to.name : s.from.name;
  const error = coverageError(a.acceptSwap.error ?? a.declineSwap.error ?? a.withdrawSwap.error);
  return (
    <div className="space-y-2 px-6 py-3 text-sm">
      <div>
        {mine ? `You asked ${other} to swap.` : `${other} wants to swap with you.`}
        <div className="text-muted-foreground text-xs">
          You'd give {formatShiftWhen(give)} · {give.providerName}, and take {formatShiftWhen(get)} · {get.providerName}.
        </div>
        {s.note && <div className="text-muted-foreground mt-0.5 text-xs">“{s.note}”</div>}
      </div>
      <div className="flex flex-wrap items-center gap-stack">
        {s.status === "awaiting_manager" ? (
          <Badge variant="requested">Waiting for a manager</Badge>
        ) : mine ? (
          <Badge variant="requested">Waiting for {other}</Badge>
        ) : (
          <>
            <Button size="sm" loading={a.acceptSwap.isPending} onClick={() => a.acceptSwap.mutate(s.id, { onSuccess: () => toast("Agreed. A manager approves next.") })}>
              Agree to swap
            </Button>
            <Button size="sm" variant="ghost" loading={a.declineSwap.isPending} onClick={() => a.declineSwap.mutate(s.id, { onSuccess: () => toast("Swap declined.") })}>
              No thanks
            </Button>
          </>
        )}
        {mine && (
          <Button size="sm" variant="ghost" loading={a.withdrawSwap.isPending} onClick={() => a.withdrawSwap.mutate(s.id, { onSuccess: () => toast("Swap withdrawn.") })}>
            Withdraw
          </Button>
        )}
      </div>
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}

/** PRT11: standby days as a two-week grid. Shown only when some of the next 14 days are free (POR5). */
export function StandbyCard({ busyDates }: { busyDates: string[] }) {
  const features = usePortalCoverageFeatures();
  const q = useMyStandby();
  const a = usePortalCoverageActions();
  const [open, setOpen] = useState(false);
  if (!features.data?.standby || !q.data) return null;
  const dates = q.data.dates;
  const days = nextDates(todayLocal(), 14);
  const busy = new Set(busyDates);
  if (!dates.length && days.every((d) => busy.has(d))) return null;
  const at = (d: string) => new Date(`${d}T12:00:00Z`);
  const fmt = (d: string) => at(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const toggle = (d: string) => a.setStandby.mutate(dates.includes(d) ? dates.filter((x) => x !== d) : [...dates, d]);
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-stack">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-stack">
            <Hand className="size-4" aria-hidden /> Standby
          </CardTitle>
          <CardDescription>
            {dates.length ? `You're on standby ${dates.length === 1 ? `on ${fmt(dates[0]!)}` : `${dates.length}\u00a0days`}. You'll be asked first when someone calls out.` : "Free on a day? Go on standby and you'll be asked first when someone calls out."}
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Done" : "Choose days"}
        </Button>
      </CardHeader>
      {open && (
        <CardContent>
          <div className="grid grid-cols-7 gap-1" role="group" aria-label="Standby days, next two weeks">
            {days.slice(0, 7).map((d) => (
              <div key={`h-${d}`} aria-hidden className="text-muted-foreground text-center text-xs font-medium">
                {at(d).toLocaleDateString("en-US", { weekday: "narrow", timeZone: "UTC" })}
              </div>
            ))}
            {days.map((d) => {
              const on = dates.includes(d);
              const working = busy.has(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${fmt(d)}${working ? ", you're working" : ""}`}
                  disabled={a.setStandby.isPending}
                  onClick={() => toggle(d)}
                  className={cn(
                    "flex aspect-square min-h-11 flex-col items-center justify-center rounded-control border text-sm tabular-nums transition-colors duration-fast",
                    on ? "border-brand bg-brand text-brand-foreground" : "hover:bg-accent",
                    working && !on && "text-muted-foreground",
                  )}
                >
                  {at(d).getUTCDate()}
                  {working && <span aria-hidden className={cn("mt-0.5 size-1 rounded-pill", on ? "bg-brand-foreground" : "bg-muted-foreground")} />}
                </button>
              );
            })}
          </div>
          <p className="text-muted-foreground mt-2 text-xs">A dot marks a day you're already working.</p>
          {a.setStandby.error && <p className="text-destructive mt-2 text-xs">{coverageError(a.setStandby.error)}</p>}
          {a.setStandby.isSuccess && !a.setStandby.isPending && (
            <p role="status" className="text-muted-foreground mt-2 text-xs">
              Saved.
            </p>
          )}
        </CardContent>
      )}
    </Card>
  );
}

// ---- Actions on one of my Shifts ------------------------------------------

/** Which coverage tools are on for my shifts (call-outs today and tomorrow, swaps). */
export function useShiftCoverage(s: PortalShift) {
  const features = usePortalCoverageFeatures();
  const ok = s.status === "assigned" && !s.timeOff && !s.postedAt && !!features.data;
  return {
    callOut: ok && !!features.data?.callOuts && shiftDate(s) <= addDays(todayLocal(), 1),
    swap: ok && !!features.data?.swaps,
  };
}

/** "I can't make it" on today's or tomorrow's shift (PRT12: a confirm step names the consequence). */
export function CallOutButton({ shift: s }: { shift: PortalShift }) {
  const can = useShiftCoverage(s);
  const [open, setOpen] = useState(false);
  if (!can.callOut) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PhoneOff /> I can't make it
      </Button>
      {open && <CallOutDialog shift={s} onClose={() => setOpen(false)} />}
    </>
  );
}

function CallOutDialog({ shift: s, onClose }: { shift: PortalShift; onClose: () => void }) {
  const a = usePortalCoverageActions();
  const toast = useToast();
  const onFile = useOnFile();
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"reason" | "confirm">("reason");
  const chiefs = onFile.data?.chiefContacts ?? (onFile.data?.chiefs ?? []).map((name) => ({ name, phone: null }));
  // Outside office hours the on-call chief hears first (CHF1, docs/adr/0047; issue #67: always show their number, tap to message).
  const onCall = usePortalOnCall(s.id).data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (step === "reason") return setStep("confirm");
          a.callOut.mutate(
            { shiftId: s.id, reason: reason.trim() || undefined },
            {
              onSuccess: () => {
                toast("Your Chief Scribe has been told.");
                onClose();
              },
            },
          );
        }}
      >
        <DialogHeader>
          <DialogTitle>{step === "reason" ? "Can't make it?" : "Call out of this shift?"}</DialogTitle>
          <DialogDescription>
            {formatShiftWhen(s)} · {s.providerName}, {s.siteName}
          </DialogDescription>
        </DialogHeader>
        {step === "reason" ? (
          <div className="space-y-1">
            <Label htmlFor={`co-${s.id}`}>Reason (optional)</Label>
            <Textarea id={`co-${s.id}`} maxLength={300} rows={2} placeholder="e.g. car trouble. No health details, please." value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        ) : (
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="font-medium">Who Roster tells right away</dt>
              <dd className="text-muted-foreground">
                {onCall?.offHours && onCall.name && (
                  <p className="text-foreground mb-1 flex flex-wrap items-center gap-x-stack">
                    {onCall.name}, the chief on call now
                    {onCall.phone && (
                      <a href={`sms:${onCall.phone}`} className="text-link inline-flex min-h-11 items-center gap-1 tabular-nums">
                        <MessageSquare className="size-3.5" aria-hidden /> Text {onCall.phone}
                      </a>
                    )}
                  </p>
                )}
                {chiefs.length ? (
                  <ul className="space-y-1">
                    {chiefs.map((c) => (
                      <li key={c.name} className="flex flex-wrap items-center gap-x-stack">
                        {c.name}, your Chief Scribe
                        {c.phone && (
                          <a href={`sms:${c.phone}`} className="text-link inline-flex min-h-11 items-center gap-1 tabular-nums">
                            <MessageSquare className="size-3.5" aria-hidden /> Text {c.phone}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  "Your Chief Scribe"
                )}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Who you tell</dt>
              <dd className="text-muted-foreground">{s.providerName}. Roster doesn't contact the provider for you.</dd>
            </div>
            <div>
              <dt className="font-medium">What happens next</dt>
              <dd className="text-muted-foreground">You stay on the shift until your Chief Scribe approves. Then your shifts that day are posted as urgent.</dd>
            </div>
          </dl>
        )}
        {a.callOut.error && (
          <Alert variant="destructive">
            <AlertDescription>{coverageError(a.callOut.error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          {step === "reason" ? (
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setStep("reason")}>
              <ArrowLeft /> Back
            </Button>
          )}
          {step === "reason" ? (
            <Button type="submit">Next</Button>
          ) : (
            <Button type="submit" variant="destructive" loading={a.callOut.isPending}>
              Call out
            </Button>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function SwapDialog({ shift: s, onClose }: { shift: PortalShift; onClose: () => void }) {
  const q = useSwapOptions(s.id);
  const a = usePortalCoverageActions();
  const toast = useToast();
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          a.proposeSwap.mutate(
            { myShiftId: s.id, theirShiftId: pick, note: note.trim() || undefined },
            {
              onSuccess: () => {
                toast("Asked. They'll see it in Roster.");
                onClose();
              },
            },
          );
        }}
      >
        <DialogHeader>
          <DialogTitle>Swap this shift</DialogTitle>
          <DialogDescription>
            Trade {formatShiftWhen(s)} · {s.providerName} for a colleague's shift. They agree, then a manager approves. To just give a shift away, post it for pickup instead.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor={`sw-${s.id}`}>Their shift</Label>
          <NativeSelect id={`sw-${s.id}`} value={pick} onChange={(e) => setPick(e.target.value)} required disabled={!q.data}>
            <NativeSelectOption value="">{q.isPending ? "Loading…" : q.data?.length ? "Choose a shift" : "No shifts to swap with"}</NativeSelectOption>
            {q.data?.map((o) => (
              <NativeSelectOption key={o.id} value={o.id}>
                {o.scribeName}: {formatShiftWhen(o)} · {o.providerName}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`sw-note-${s.id}`}>Note (optional)</Label>
          <Textarea id={`sw-note-${s.id}`} maxLength={300} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {a.proposeSwap.error && (
          <Alert variant="destructive">
            <AlertDescription>{coverageError(a.proposeSwap.error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!pick} loading={a.proposeSwap.isPending}>Ask to swap</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
