/**
 * Scribe portal: Time Off Requests (docs/adr/0012). Fewer than 30 days per request; longer is
 * a leave of absence in Workday. With 2 months' notice it's approved at once and the Chief
 * Scribe finds coverage; with less, the Scribe posts the Shifts (with notes and any Personal
 * Incentive) and it's approved once every Shift is picked up.
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { CalendarX, CheckCircle2, Send, Share2 } from "lucide-react";
import {
  ADVANCE_NOTICE_MONTHS,
  addMonths,
  covered,
  daysInclusive,
  formatShiftWhen,
  formatTimeOffPost,
  LOA_MESSAGE,
  TIME_OFF_MAX_DAYS,
  TIME_OFF_STATUS_LABEL,
  timeOffNotice,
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
import { formatDay, shiftDate, todayLocal } from "@/features/calendar/lib";
import { dollarsToCents, PostNote, ShiftPerks } from "@/features/shifts/perks";
import { shareAnnouncement } from "@/features/open-shifts/share";
import { useMe } from "@/lib/auth";
import { useDocumentTitle } from "@/lib/use-document-title";
import { portalError, useMySchedule, useMyTimeOff, usePortalActions } from "./api";

const day = (d: string) => formatDay(d, { weekday: "short", month: "short", day: "numeric" });
const range = (a: string, b: string) => (a === b ? day(a) : `${day(a)} to ${day(b)}`);

export function TimeOffPage() {
  useDocumentTitle("Time off");
  const me = useMe();
  const requests = useMyTimeOff();
  const schedule = useMySchedule();
  return (
    <div className="space-y-4">
      <PageHeader title="Time off" description={`For time off under ${TIME_OFF_MAX_DAYS} days. Longer than that is a leave of absence: request it in Workday.`} />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={CalendarX} title="Your account isn't linked to a scribe profile yet">
            Ask your admin to add you to the scribe list with this email: {me.email}
          </EmptyState>
        </Card>
      ) : (
        <>
          <RequestForm schedule={schedule.data ?? []} />
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">My requests</h2>
            {requests.isPending ? (
              <Skeleton className="h-20" />
            ) : requests.isError ? (
              <Card className="py-0">
                <QueryError message="Couldn't load your requests." onRetry={() => requests.refetch()} />
              </Card>
            ) : !requests.data.length ? (
              <p className="text-muted-foreground text-sm">No upcoming time off.</p>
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
  const notice = start ? timeOffNotice(start, today) : null;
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
            r.status === "approved"
              ? r.shiftIds.length
                ? "Approved. Your chief scribe will find coverage."
                : "Approved. You had no shifts on those days."
              : "Sent. Your shifts are posted: share them in the group chat to find coverage.",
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
              <Label htmlFor="to-start">First day off</Label>
              <Input id="to-start" type="date" min={today} value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="to-end">
                Last day off <span className="text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Input id="to-end" type="date" min={start || today} value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>

          {loa ? (
            <Alert variant="destructive">
              <AlertTitle>That's a leave of absence</AlertTitle>
              <AlertDescription>{LOA_MESSAGE}</AlertDescription>
            </Alert>
          ) : notice === "advance" ? (
            <Alert>
              <CheckCircle2 />
              <AlertTitle>Advance notice: approved right away</AlertTitle>
              <AlertDescription>
                It starts at least {ADVANCE_NOTICE_MONTHS} months from now, so your shifts go back to your chief scribe, who finds coverage.
              </AlertDescription>
            </Alert>
          ) : notice === "short" ? (
            <Alert>
              <Send />
              <AlertTitle>Short notice: you find coverage</AlertTitle>
              <AlertDescription>
                Less than {ADVANCE_NOTICE_MONTHS} months away (before {day(addMonths(today, ADVANCE_NOTICE_MONTHS))}). Your shifts are posted for pickup, and
                you share them in the group chat. Whoever takes one gets it straight away. It's approved once every shift is covered.
              </AlertDescription>
            </Alert>
          ) : null}

          {start && !loa && (
            <div className="space-y-2">
              <div className="text-sm font-medium">
                {affected.length ? `Your shifts on ${range(start, last)} (${affected.length})` : `You have no shifts on ${range(start, last)}.`}
              </div>
              {affected.map((s) => (
                <div key={s.id} className="space-y-2 rounded-lg border p-3">
                  <div>
                    <div className="text-sm font-medium tabular-nums">{formatShiftWhen(s)}</div>
                    <div className="text-muted-foreground text-xs">
                      {s.providerName} · {s.siteName}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <ShiftPerks s={{ ...s, personalIncentiveCents: null }} />
                    </div>
                  </div>
                  {notice === "short" && (
                    <div className="grid gap-2 sm:grid-cols-[auto_8rem_1fr] sm:items-end">
                      <label className="flex h-9 items-center gap-2 text-sm">
                        <Checkbox checked={draft(s.id).precharted} onChange={(e) => setDraft(s.id, { precharted: e.target.checked })} />
                        Precharted
                      </label>
                      <div className="space-y-1">
                        <Label htmlFor={`pi-${s.id}`} className="text-xs">
                          Personal incentive $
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
                          Notes about the provider
                        </Label>
                        <Input
                          id={`pn-${s.id}`}
                          maxLength={300}
                          placeholder="e.g. Likes notes done by noon"
                          value={draft(s.id).note}
                          onChange={(e) => setDraft(s.id, { note: e.target.value })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {notice === "short" && affected.length > 0 && (
                <p className="text-muted-foreground text-xs">A personal incentive is paid by you, not the company. It shows that way to other scribes.</p>
              )}
            </div>
          )}

          {start && !loa && (
            <div className="space-y-1">
              <Label htmlFor="to-reason">
                Reason <span className="text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Input id="to-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Family trip" />
              <NoPatientInfo value={reason} />
            </div>
          )}

          {actions.timeOff.error && (
            <Alert variant="destructive">
              <AlertDescription>{portalError(actions.timeOff.error)}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={!start || loa} loading={actions.timeOff.isPending}>
            Request time off
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function RequestCard({ r, schedule }: { r: TimeOffView; schedule: PortalShift[] }) {
  const actions = usePortalActions();
  const me = useMe();
  const toast = useToast();
  const done = covered(r);
  const open = schedule.filter((s) => s.timeOff?.id === r.id);
  const share = () =>
    shareAnnouncement(formatTimeOffPost(open, { scribeName: me.name, appUrl: window.location.origin })).catch(() => toast("Couldn't open WhatsApp."));
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-medium">{range(r.startDate, r.endDate)}</div>
          <div className="flex gap-1.5">
            <Badge variant="secondary">{r.notice === "advance" ? "Advance notice" : "Short notice"}</Badge>
            <Badge variant={r.status === "approved" ? "success" : r.status === "finding_coverage" ? "warning" : "secondary"}>
              {TIME_OFF_STATUS_LABEL[r.status]}
            </Badge>
          </div>
        </div>
        {r.shifts.length > 0 && (
          <div className="text-muted-foreground text-xs">
            {r.notice === "advance"
              ? `${done} of ${r.shifts.length} covered by your chief scribe`
              : `${done} of ${r.shifts.length} covered`}
          </div>
        )}
        <ul className="space-y-1.5">
          {r.shifts.map((s) => {
            const mine = open.find((o) => o.id === s.id);
            return (
              <li key={s.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums">{formatShiftWhen(s)}</span>
                  <span className="text-muted-foreground text-xs">{s.providerName}</span>
                  {s.coveredBy ? (
                    <Badge variant="success">Covered by {s.coveredBy}</Badge>
                  ) : r.notice === "advance" ? (
                    <Badge variant="secondary">{s.coverageOwner} finding coverage</Badge>
                  ) : (
                    <Badge variant="warning">Needs coverage</Badge>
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
                <Share2 /> Post in group chat
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              loading={actions.withdrawTimeOff.isPending && actions.withdrawTimeOff.variables === r.id}
              onClick={() => actions.withdrawTimeOff.mutate(r.id, { onSuccess: () => toast("Withdrawn. Shifts nobody took are yours again.") })}
            >
              Withdraw
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
