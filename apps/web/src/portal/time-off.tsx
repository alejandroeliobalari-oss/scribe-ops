/**
 * Scribe portal: Time Off Requests (docs/adr/0012). Fewer than 30 days per request; longer is
 * a leave of absence in Workday. With 2 months' notice it's approved at once and the Chief
 * Scribe finds coverage; with less, the Scribe posts the Shifts (with notes and any Personal
 * Incentive) and it's approved once every Shift is picked up. A request starting today or
 * tomorrow is a Call-out (OFF2). Before sending, the Scribe sees which shifts it takes and how
 * many scribes are free to cover each (OFF1); blackout dates stop planned requests (OFF3).
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Ban, CalendarX, CheckCircle2, Send, Share2, Siren, Users } from "lucide-react";
import {
  addMonths,
  covered,
  daysInclusive,
  formatTimeOffPost,
  LOA_MESSAGE,
  TIME_OFF_KIND_LABEL,
  TIME_OFF_MAX_DAYS,
  TIME_OFF_STATUS_LABEL,
  timeOffKind,
  type TimeOffImpact,
  type CoverageDetails,
  type PortalShift,
  type TimeOffView,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { shiftDate, todayLocal } from "@/features/calendar/lib";
import { dollarsToCents, PostNote, ShiftPerks } from "@/features/shifts/perks";
import { shareAnnouncement } from "@/features/open-shifts/share";
import { useMe } from "@/lib/auth";
import { useDocumentTitle } from "@/lib/use-document-title";
import { fmtDay, fmtShiftWhen, useLocale, useT, type Locale } from "@/lib/i18n";
import { portalError, useMySchedule, useMyTimeOff, usePortalActions, useTimeOffPreview, useTimeOffRules } from "./api";

const day = (l: Locale, d: string) => fmtDay(l, d, { weekday: "short", month: "short", day: "numeric" });
function useRange() {
  const t = useT();
  const locale = useLocale();
  return (a: string, b: string) => (a === b ? day(locale, a) : t("{from} to {to}", { from: day(locale, a), to: day(locale, b) }));
}

export function TimeOffPage() {
  const t = useT();
  useDocumentTitle(t("Time off"));
  const me = useMe();
  const requests = useMyTimeOff();
  const schedule = useMySchedule();
  return (
    <div className="space-y-4">
      <PageHeader title={t("Time off")} description={t("For time off under {n} days. Longer than that is a leave of absence: request it in Workday.", { n: TIME_OFF_MAX_DAYS })} />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={CalendarX} title={t("Your account isn't linked to a scribe profile yet")}>
            {t("Ask your admin to add you to the scribe list with this email: {email}", { email: me.email })}
          </EmptyState>
        </Card>
      ) : (
        <>
          <RequestForm schedule={schedule.data ?? []} />
          <section className="space-y-2">
            <BlackoutList />
            <h2 className="text-sm font-semibold">{t("My requests")}</h2>
            {requests.isPending ? (
              <Skeleton className="h-20" />
            ) : requests.isError ? (
              <Card className="py-0">
                <QueryError message={t("Couldn't load your requests.")} onRetry={() => requests.refetch()} />
              </Card>
            ) : !requests.data.length ? (
              <p className="text-muted-foreground text-sm">{t("No upcoming time off.")}</p>
            ) : (
              requests.data.map((r) => <RequestCard key={r.id} r={r} schedule={schedule.data ?? []} />)
            )}
          </section>
        </>
      )}
    </div>
  );
}

interface Draft {
  precharted: boolean;
  incentive: string;
  note: string;
}

function RequestForm({ schedule }: { schedule: PortalShift[] }) {
  const t = useT();
  const locale = useLocale();
  const range = useRange();
  const rules = useTimeOffRules();
  const months = rules.data?.advanceNoticeMonths ?? 2;
  const actions = usePortalActions();
  const toast = useToast();
  const today = todayLocal();
  const [params] = useSearchParams();
  const [start, setStart] = useState(() => params.get("start") ?? "");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const last = end || start;
  const days = start && last >= start ? daysInclusive(start, last) : 0;
  const loa = days >= TIME_OFF_MAX_DAYS;
  const kind = start ? timeOffKind(start, today, { advanceNoticeMonths: months, callOutDays: rules.data?.callOutDays ?? 1 }) : null;
  // Short Notice and Call-outs: the Scribe finds coverage, so they add details per shift.
  const notice = kind === "advance" ? "advance" : kind ? "short" : null;
  const preview = useTimeOffPreview(start, last, !!start && last >= start && !loa);
  const affected = useMemo(
    () => (start && last >= start ? schedule.filter((s) => s.status === "assigned" && !s.timeOff && shiftDate(s) >= start && shiftDate(s) <= last) : []),
    [schedule, start, last],
  );
  const draft = (id: string): Draft => drafts[id] ?? { precharted: schedule.find((s) => s.id === id)?.precharted ?? false, incentive: "", note: "" };
  const setDraft = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...draft(id), ...patch } }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!start || loa) return;
    const shifts: CoverageDetails[] =
      notice === "short"
        ? affected.map((s) => {
            const d = draft(s.id);
            return { shiftId: s.id, precharted: d.precharted, personalIncentiveCents: dollarsToCents(d.incentive), note: d.note.trim() || undefined };
          })
        : [];
    actions.timeOff.mutate(
      { startDate: start, endDate: last, reason: reason.trim() || undefined, shifts },
      {
        onSuccess: (r) => {
          setStart("");
          setEnd("");
          setReason("");
          setDrafts({});
          toast(
            t(
              r.status === "approved"
                ? r.shiftIds.length
                  ? "Approved. Your chief scribe will find coverage."
                  : "Approved. You had no shifts on those days."
                : r.status === "awaiting_chief"
                  ? "Sent to your chief scribe. Once they approve, your shifts are posted. If they don't answer soon, you'll be asked to confirm you told them and your provider."
                  : "Sent. Your shifts are posted: share them in the group chat to find coverage.",
            ),
          );
        },
      },
    );
  };

  return (
    <Card>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="to-start">{t("First day off")}</Label>
              <Input id="to-start" type="date" min={today} value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="to-end">
                {t("Last day off")} <span className="text-muted-foreground font-normal">{t("(optional)")}</span>
              </Label>
              <Input id="to-end" type="date" min={start || today} value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>

          {loa ? (
            <Alert variant="destructive">
              <AlertTitle>{t("That's a leave of absence")}</AlertTitle>
              <AlertDescription>{t(LOA_MESSAGE)}</AlertDescription>
            </Alert>
          ) : preview.data?.blackout ? (
            <Alert variant="destructive">
              <Ban />
              <AlertTitle>{t("Blackout dates: {label}", { label: preview.data.blackout.label })}</AlertTitle>
              <AlertDescription>
                {t("Time off can't be requested from {from} to {to}. Talk to your chief scribe if it's an emergency.", {
                  from: day(locale, preview.data.blackout.startDate),
                  to: day(locale, preview.data.blackout.endDate),
                })}
              </AlertDescription>
            </Alert>
          ) : kind === "advance" ? (
            <Alert>
              <CheckCircle2 />
              <AlertTitle>{t("Advance notice: approved right away")}</AlertTitle>
              <AlertDescription>
                {t("It starts at least {n} months from now, so your shifts go back to your chief scribe, who finds coverage.", { n: months })}
              </AlertDescription>
            </Alert>
          ) : kind === "call_out" ? (
            <Alert variant="warning">
              <Siren />
              <AlertTitle>{t("Call-out")}</AlertTitle>
              <AlertDescription>
                {t("Your chief scribe is told right away and approves it. If they don't answer in time, you confirm you told them and your provider. Then your shifts are posted as urgent and your chief scribe helps find coverage.")}
              </AlertDescription>
            </Alert>
          ) : kind === "short" ? (
            <Alert>
              <Send />
              <AlertTitle>{t("Short notice: you find coverage")}</AlertTitle>
              <AlertDescription>
                {t(
                  "Less than {n} months away (before {date}). Your shifts are posted for pickup, and you share them in the group chat. Whoever takes one gets it straight away. It's approved once every shift is covered.",
                  { n: months, date: day(locale, addMonths(today, months)) },
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          {start && !loa && (
            <div className="space-y-2">
              <div className="text-sm font-medium">
                {affected.length
                  ? t("Your shifts on {range} ({n})", { range: range(start, last), n: affected.length })
                  : t("You have no shifts on {range}.", { range: range(start, last) })}
              </div>
              {affected.map((s) => (
                <div key={s.id} className="space-y-2 rounded-lg border p-3">
                  <div>
                    <div className="text-sm font-medium tabular-nums">{fmtShiftWhen(locale, s)}</div>
                    <div className="text-muted-foreground text-xs">
                      {s.providerName} · {s.siteName}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <ShiftPerks s={{ ...s, personalIncentiveCents: null }} />
                      <CoverageHint impact={preview.data} shiftId={s.id} />
                    </div>
                  </div>
                  {notice === "short" && (
                    <div className="grid gap-2 sm:grid-cols-[auto_8rem_1fr] sm:items-end">
                      <label className="flex h-9 items-center gap-2 text-sm">
                        <Checkbox checked={draft(s.id).precharted} onChange={(e) => setDraft(s.id, { precharted: e.target.checked })} />
                        {t("Precharted")}
                      </label>
                      <div className="space-y-1">
                        <Label htmlFor={`pi-${s.id}`} className="text-xs">
                          {t("Personal incentive $")}
                        </Label>
                        <Input
                          id={`pi-${s.id}`}
                          inputMode="decimal"
                          placeholder="0"
                          value={draft(s.id).incentive}
                          onChange={(e) => setDraft(s.id, { incentive: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`pn-${s.id}`} className="text-xs">
                          {t("Notes about the provider")}
                        </Label>
                        <Input
                          id={`pn-${s.id}`}
                          maxLength={300}
                          placeholder={t("e.g. Likes notes done by noon")}
                          value={draft(s.id).note}
                          onChange={(e) => setDraft(s.id, { note: e.target.value })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {notice === "short" && affected.length > 0 && (
                <p className="text-muted-foreground text-xs">{t("A personal incentive is paid by you, not the company. It shows that way to other scribes.")}</p>
              )}
            </div>
          )}

          {start && !loa && (
            <div className="space-y-1">
              <Label htmlFor="to-reason">
                {t("Reason")} <span className="text-muted-foreground font-normal">{t("(optional)")}</span>
              </Label>
              <Input id="to-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("e.g. Family trip")} />
              <NoPatientInfo value={reason} />
            </div>
          )}

          {actions.timeOff.error && (
            <Alert variant="destructive">
              <AlertDescription>{t(portalError(actions.timeOff.error) ?? "")}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={!start || loa || !!preview.data?.blackout} loading={actions.timeOff.isPending}>
            {kind === "call_out" ? t("Call out") : t("Request time off")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function RequestCard({ r, schedule }: { r: TimeOffView; schedule: PortalShift[] }) {
  const t = useT();
  const locale = useLocale();
  const range = useRange();
  const actions = usePortalActions();
  const me = useMe();
  const toast = useToast();
  const done = covered(r);
  const open = schedule.filter((s) => s.timeOff?.id === r.id);
  const share = () =>
    shareAnnouncement(formatTimeOffPost(open, { scribeName: me.name, appUrl: window.location.origin })).catch(() => toast(t("Couldn't open WhatsApp.")));
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-medium">{range(r.startDate, r.endDate)}</div>
          <div className="flex gap-1.5">
            <Badge variant={r.notice === "call_out" ? "warning" : "secondary"}>{t(TIME_OFF_KIND_LABEL[r.notice])}</Badge>
            <Badge variant={r.status === "approved" ? "success" : r.status === "finding_coverage" ? "warning" : "secondary"}>
              {t(TIME_OFF_STATUS_LABEL[r.status])}
            </Badge>
          </div>
        </div>
        {r.shifts.length > 0 && (
          <div className="text-muted-foreground text-xs">
            {r.notice === "advance"
              ? t("{done} of {total} covered by your chief scribe", { done, total: r.shifts.length })
              : t("{done} of {total} covered", { done, total: r.shifts.length })}
          </div>
        )}
        <ul className="space-y-1.5">
          {r.shifts.map((s) => {
            const mine = open.find((o) => o.id === s.id);
            return (
              <li key={s.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums">{fmtShiftWhen(locale, s)}</span>
                  <span className="text-muted-foreground text-xs">{s.providerName}</span>
                  {s.coveredBy ? (
                    <Badge variant="success">{t("Covered by {name}", { name: s.coveredBy })}</Badge>
                  ) : r.notice === "advance" ? (
                    <Badge variant="secondary">{t("{name} finding coverage", { name: s.coverageOwner ?? "" })}</Badge>
                  ) : (
                    <Badge variant="warning">{t("Needs coverage")}</Badge>
                  )}
                </div>
                {mine && (
                  <>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <ShiftPerks s={mine} personalFrom="you" />
                    </div>
                    <PostNote note={mine.postNote} />
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {r.status === "finding_coverage" && (
          <div className="flex flex-wrap gap-2 pt-1">
            {open.length > 0 && (
              <Button size="sm" onClick={share}>
                <Share2 /> {t("Post in group chat")}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              loading={actions.withdrawTimeOff.isPending && actions.withdrawTimeOff.variables === r.id}
              onClick={() => actions.withdrawTimeOff.mutate(r.id, { onSuccess: () => toast(t("Withdrawn. Shifts nobody took are yours again.")) })}
            >
              {t("Withdraw")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** How many scribes are free to take this shift (OFF1). */
function CoverageHint({ impact, shiftId }: { impact: TimeOffImpact | undefined; shiftId: string }) {
  const t = useT();
  const s = impact?.shifts.find((x) => x.id === shiftId);
  if (!s) return null;
  return (
    <Badge variant={s.candidates ? "outline" : "warning"} title={t("Scribes with no clash or time off then")}>
      <Users /> {s.candidates === 1 ? t("1 scribe free") : s.candidates ? t("{n} scribes free", { n: s.candidates }) : t("Nobody free yet")}
    </Badge>
  );
}

/** Upcoming blackout dates, so nobody plans into them (OFF3). */
function BlackoutList() {
  const t = useT();
  const locale = useLocale();
  const rules = useTimeOffRules();
  const list = rules.data?.blackouts ?? [];
  if (!list.length) return null;
  return (
    <Alert>
      <Ban />
      <AlertTitle>{t("Blackout dates")}</AlertTitle>
      <AlertDescription>
        <ul className="mt-1 space-y-0.5">
          {list.map((b) => (
            <li key={b.id}>
              {b.label}: {b.startDate === b.endDate ? day(locale, b.startDate) : t("{from} to {to}", { from: day(locale, b.startDate), to: day(locale, b.endDate) })}
            </li>
          ))}
        </ul>
        <p className="mt-1">{t("Planned time off can't be requested on these days. Sudden absences still go through.")}</p>
      </AlertDescription>
    </Alert>
  );
}
