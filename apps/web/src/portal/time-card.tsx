/**
 * Scribe portal: Time Card Corrections (docs/adr/0018). Missed a clock-in or clock-out, or
 * worked different hours than scheduled? Choose the shift, enter the real times and why; the
 * correction goes to the chief scribe of that provider's division. Corrections are due by
 * 11:59 pm on the last day of the pay period; one sent later is still taken, marked Late, and
 * needs a historical time card correction in Workday (Ale, 2026-12-17).
 */
import { PayCalendarSection } from "./me-extras";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { AlarmClock, CheckCircle2, Clock } from "lucide-react";
import {
  checkCorrection,
  correctedHours,
  LATE_CORRECTION_MESSAGE,
  TIME_CARD_REASON_LABEL,
  TIME_CARD_REASONS,
  TIME_CARD_STATUS_LABEL,
  type PortalTimeCards,
  type TimeCardCorrectionInput,
  type TimeCardCorrectionView,
  type TimeCardReason,
  type TimeCardShift,
} from "@scribe-ops/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { del, get, post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/auth";
import { fmtDay, useLocale, useT, type Locale } from "@/lib/i18n";
import { liveKey } from "@/lib/live";
import { useDocumentTitle } from "@/lib/use-document-title";
import { portalError } from "./api";

const base = "/api/portal/time-cards";
const day = (l: Locale, d: string) => fmtDay(l, d, { weekday: "short", month: "short", day: "numeric" });
/** "HH:MM" as a local-looking time ("5:30 PM"). */
const hm = (l: Locale, t: string) =>
  new Intl.DateTimeFormat(l === "es" ? "es-US" : "en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`2000-01-01T${t}:00Z`));
const fmtH = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

export const useMyTimeCards = () => useQuery({ queryKey: liveKey("time_card", "portal"), queryFn: () => get<PortalTimeCards>(base) });

export function TimeCardPage() {
  const t = useT();
  useDocumentTitle(t("Time card"));
  const me = useMe();
  const q = useMyTimeCards();
  return (
    <div className="space-y-4">
      <PageHeader title={t("Time card")} description={t("Missed a clock-in or clock-out, or worked different hours? Send a correction to your chief scribe.")} />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={Clock} title={t("Your account isn't linked to a scribe profile yet")}>
            {t("Ask your admin to add you to the scribe list with this email: {email}", { email: me.email })}
          </EmptyState>
        </Card>
      ) : q.isPending ? (
        <Skeleton className="h-60" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message={t("Couldn't load your time card.")} onRetry={() => q.refetch()} />
        </Card>
      ) : (
        <>
          <Deadline period={q.data.period} />
          <CorrectionForm shifts={q.data.shifts} />
          <PayCalendarSection />
          <section className="space-y-2">
            <h2 className="text-title-card font-semibold">{t("My corrections")}</h2>
            {!q.data.corrections.length ? (
              <p className="text-sm">{t("No corrections yet.")}</p>
            ) : (
              q.data.corrections.map((c) => <CorrectionCard key={c.id} c={c} />)
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Deadline({ period }: { period: PortalTimeCards["period"] }) {
  const t = useT();
  const locale = useLocale();
  const ms = Date.parse(period.cutoffAt) - Date.now();
  const daysLeft = Math.floor(ms / 86_400_000);
  const soon = ms < 2 * 86_400_000 + 3_600_000;
  return (
    <Alert variant={soon ? "warning" : "default"}>
      <AlarmClock />
      <AlertTitle>
        {daysLeft <= 0
          ? t("Corrections are due tonight at 11:59 pm")
          : t("Corrections are due {date} at 11:59 pm", { date: day(locale, period.end) })}
      </AlertTitle>
      <AlertDescription>{t("Pay period {from} to {to}", { from: day(locale, period.start), to: day(locale, period.end) })}</AlertDescription>
    </Alert>
  );
}

interface Draft {
  clockIn: string;
  clockOut: string;
  breakMinutes: string;
  reason: TimeCardReason | "";
  note: string;
}

function CorrectionForm({ shifts }: { shifts: TimeCardShift[] }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const choices = shifts.filter((s) => !s.correctionId);
  const [shiftId, setShiftId] = useState(() => params.get("shift") ?? "");
  const [more, setMore] = useState(false);
  const shift = choices.find((s) => s.id === shiftId);
  const [f, setF] = useState<Draft>({ clockIn: "", clockOut: "", breakMinutes: "0", reason: "", note: "" });
  // Start from the clocked times, else the scheduled ones; the scribe changes what was different.
  // Filled in the same update as the pick, so nothing typed right after is overwritten.
  const startFrom = (s: (typeof choices)[number]) =>
    setF((d) => ({ ...d, clockIn: s.clockIn ?? s.scheduledStart, clockOut: s.clockOut ?? s.scheduledEnd }));
  const pick = (id: string) => {
    setShiftId(id);
    const s = choices.find((x) => x.id === id);
    if (s) startFrom(s);
  };
  // A shift linked from elsewhere (?shift=) starts the same way once the list has loaded.
  const linked = params.get("shift");
  const [linkedDone, setLinkedDone] = useState(false);
  useEffect(() => {
    if (linkedDone || !linked) return;
    const s = choices.find((x) => x.id === linked);
    if (s) {
      startFrom(s);
      setLinkedDone(true);
    }
  }, [linked, linkedDone, choices]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = useMutation({
    mutationFn: (v: TimeCardCorrectionInput) => post<TimeCardCorrectionView>(base, v),
    onSuccess: (c) => {
      toast(c.late ? t("Sent, marked late. Your chief scribe will enter it in Workday.") : t("Sent to your chief scribe."));
      setShiftId("");
      setF({ clockIn: "", clockOut: "", breakMinutes: "0", reason: "", note: "" });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_card"] }),
  });
  const breakMinutes = Number(f.breakMinutes) || 0;
  const problem = f.clockIn && f.clockOut ? checkCorrection({ clockIn: f.clockIn, clockOut: f.clockOut, breakMinutes }) : null;
  const hours = f.clockIn && f.clockOut ? correctedHours(f.clockIn, f.clockOut, breakMinutes) : null;
  const scheduled = shift ? correctedHours(shift.scheduledStart, shift.scheduledEnd) : null;
  const byPeriod = useMemo(() => {
    const open = choices.filter((s) => !s.closed);
    const closed = choices.filter((s) => s.closed);
    return { open, closed };
  }, [choices]);

  if (!shifts.length) {
    return (
      <Card>
        <EmptyState icon={Clock} title={t("No recent shifts to correct")}>
          {t("Shifts you've worked in this pay period and the two before it show up here.")}
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!shift || !f.reason || problem) return;
            send.mutate({ shiftId: shift.id, clockIn: f.clockIn, clockOut: f.clockOut, breakMinutes, reason: f.reason, note: f.note.trim() || undefined });
          }}
        >
          <h2 className="text-title-card font-semibold">{t("Send a correction")}</h2>
          {/* PRT10: recent shifts as rows with their clocked times; tap one to correct it. */}
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium">{t("Shift")}</legend>
            {([
              ["This pay period", byPeriod.open],
              ["Closed pay periods (late)", byPeriod.closed],
            ] as const).map(
              ([title, list]) =>
                list.length > 0 && (
                  <div key={title} className="space-y-1">
                    <div className="text-muted-foreground text-xs font-medium">{t(title)}</div>
                    <ul className="divide-y rounded-control border">
                      {(more || list.length <= 6 ? list : list.slice(0, 6)).map((s) => (
                        <li key={s.id}>
                          <label
                            className={cn(
                              "flex min-h-11 cursor-pointer items-center gap-stack px-3 py-2 text-sm",
                              shiftId === s.id ? "selected" : "hover:bg-accent",
                            )}
                          >
                            <input type="radio" name="tc-shift" className="accent-brand size-4 shrink-0" value={s.id} checked={shiftId === s.id} onChange={() => pick(s.id)} />
                            <span className="min-w-0 flex-1">
                              <span className="block font-medium break-words">
                                {day(locale, s.workDate)} · {s.providerName}
                              </span>
                              <span className="text-muted-foreground block text-xs tabular-nums">
                                Scheduled {hm(locale, s.scheduledStart)} – {hm(locale, s.scheduledEnd)} ·{" "}
                                {s.clockIn ? `clocked ${hm(locale, s.clockIn)} – ${s.clockOut ? hm(locale, s.clockOut) : "no clock-out"}` : "no clock-in"}
                              </span>
                            </span>
                            {(!s.clockIn || !s.clockOut) && <Badge variant="warning">{s.clockIn ? "Missing out" : "Missing in"}</Badge>}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                ),
            )}
            {!more && Math.max(byPeriod.open.length, byPeriod.closed.length) > 6 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setMore(true)}>
                Show all shifts
              </Button>
            )}
            {choices.length < shifts.length && <p className="text-muted-foreground text-xs">{t("Shifts you've already sent a correction for aren't listed.")}</p>}
          </fieldset>
          {shift?.closed && (
            <Alert variant="warning">
              <AlarmClock />
              <AlertTitle>{t("Late")}</AlertTitle>
              <AlertDescription>{t(LATE_CORRECTION_MESSAGE)}</AlertDescription>
            </Alert>
          )}
          {shift && (
            <>
              <div className="grid grid-cols-3 gap-stack">
                <div className="space-y-1">
                  <Label htmlFor="tc-in">{t("Clocked in")}</Label>
                  <Input id="tc-in" type="time" required value={f.clockIn} onChange={(e) => setF({ ...f, clockIn: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tc-out">{t("Clocked out")}</Label>
                  <Input id="tc-out" type="time" required value={f.clockOut} onChange={(e) => setF({ ...f, clockOut: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tc-break">{t("Unpaid break (min)")}</Label>
                  <Input id="tc-break" type="number" inputMode="numeric" min={0} max={240} step={5} value={f.breakMinutes} onChange={(e) => setF({ ...f, breakMinutes: e.target.value })} />
                </div>
              </div>
              <p className="text-muted-foreground text-xs" aria-live="polite">
                {problem === "break_too_long"
                  ? t("The break is longer than the time worked.")
                  : problem === "too_long"
                    ? t("That's more than 18 hours. Check the times; an out time earlier than the in time counts as the next day.")
                    : hours !== null && scheduled !== null
                      ? t("{h} hours paid (scheduled {s} hours)", { h: fmtH(hours), s: fmtH(scheduled) })
                      : null}
              </p>
              <div className="space-y-1">
                <Label htmlFor="tc-reason">{t("What happened")}</Label>
                <NativeSelect id="tc-reason" className="w-full" required value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value as TimeCardReason })}>
                  <option value="">{t("Choose a reason")}</option>
                  {TIME_CARD_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {t(TIME_CARD_REASON_LABEL[r])}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor="tc-note">{t("Details for your chief scribe (optional)")}</Label>
                <NoPatientInfo value={f.note} />
                <Textarea id="tc-note" rows={2} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
              </div>
              {send.isError && <p className="text-destructive text-sm">{t(portalError(send.error) ?? "")}</p>}
              <Button type="submit" loading={send.isPending} disabled={!f.reason || !!problem}>
                {t("Send to chief scribe")}
              </Button>
            </>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function CorrectionCard({ c }: { c: TimeCardCorrectionView }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const qc = useQueryClient();
  const withdraw = useMutation({
    mutationFn: () => del(`${base}/${c.id}`),
    onSuccess: () => toast(t("Withdrawn.")),
    onError: (e) => toast(t(portalError(e) ?? "")),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_card"] }),
  });
  return (
    <Card className="py-0">
      <CardContent className="space-y-1.5 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-stack">
          <div className="font-medium">{day(locale, c.workDate)}</div>
          <div className="flex flex-wrap gap-inner">
            {c.late && <Badge variant="late">{t("Late")}</Badge>}
            <Badge variant={c.status === "approved" ? "success" : c.status === "pending" ? "secondary" : c.status === "denied" ? "destructive" : "outline"}>
              {c.status === "approved" ? <CheckCircle2 /> : null}
              {t(TIME_CARD_STATUS_LABEL[c.status])}
            </Badge>
          </div>
        </div>
        <div className="text-sm tabular-nums">
          {hm(locale, c.clockIn)} – {hm(locale, c.clockOut)}
          {c.breakMinutes > 0 && <span className="text-muted-foreground"> · {t("{n} min break", { n: c.breakMinutes })}</span>}
          <span className="text-muted-foreground"> · {t("{h} h", { h: fmtH(c.hours) })}</span>
        </div>
        <div className="text-muted-foreground text-xs">
          {t("Scheduled {from} – {to}", { from: hm(locale, c.scheduledStart), to: hm(locale, c.scheduledEnd) })} · {c.providerName ?? ""} · {t(TIME_CARD_REASON_LABEL[c.reason])}
        </div>
        {c.note && <p className="text-sm">{c.note}</p>}
        {c.late && c.status !== "withdrawn" && <p className="text-muted-foreground text-xs">{t(LATE_CORRECTION_MESSAGE)}</p>}
        {c.decisionNote && (
          <p className="text-sm">
            <span className="text-muted-foreground">{c.decidedByName ?? t("Your chief scribe")}:</span> {c.decisionNote}
          </p>
        )}
        {c.status === "pending" && (
          <Button size="sm" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>
            {t("Withdraw")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
