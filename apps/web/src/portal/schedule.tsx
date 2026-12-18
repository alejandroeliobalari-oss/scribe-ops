/**
 * Scribe portal: my upcoming shifts, with Post for pickup and a link to ask for time off.
 * On top: training progress while In Training (POR7), hours this week and pay period (POR4),
 * and the prep card for the next shift (POR2).
 */
import { ShiftComments } from "@/features/notifications/shift-comments";
import { Link } from "react-router";
import { CalendarCheck, Megaphone } from "lucide-react";
import { addDays, type PortalShift } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { PostNote, ShiftPerks } from "@/features/shifts/perks";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { shiftDate, todayLocal } from "@/features/calendar/lib";
import { useMe } from "@/lib/auth";
import { fmtDay, fmtTime, useLocale, useT } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/use-document-title";
import { portalError, useMySchedule, usePortalActions } from "./api";
import { PortalCoverageCards, ShiftCoverageActions } from "@/features/open-shifts/portal-coverage";
import { HoursCard, PrepCardView, TrainingCard } from "./schedule-cards";
import { ExitSurveyCard, PulseCard } from "./check-ins";
import { ClockCard } from "./clock";
import { EmergencyBanner, RunningLate } from "./shift-tools";

export function SchedulePage() {
  const t = useT();
  const locale = useLocale();
  useDocumentTitle(t("My schedule"));
  const me = useMe();
  const shifts = useMySchedule();
  const list = shifts.data ?? [];
  const today = todayLocal();
  const groups = new Map<string, PortalShift[]>();
  for (const s of list) groups.set(shiftDate(s), [...(groups.get(shiftDate(s)) ?? []), s]);

  return (
    <div className="space-y-4">
      <PageHeader title={t("My schedule")} />
      <EmergencyBanner />
      <PortalCoverageCards />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={CalendarCheck} title={t("Your account isn't linked to a scribe profile yet")}>
            {t("Ask your admin to add you to the scribe list with this email: {email}", { email: me.email })}
          </EmptyState>
        </Card>
      ) : (
        <>
          <ClockCard />
          <ExitSurveyCard />
          <PulseCard />
          <TrainingCard />
          <HoursCard />
          <PrepCardView />
          {shifts.isPending ? (
            <Skeleton className="h-32" />
          ) : shifts.isError && !shifts.data ? (
            <Card className="py-0">
              <QueryError message={t("Couldn't load your shifts.")} onRetry={() => shifts.refetch()} />
            </Card>
          ) : list.length === 0 ? (
            <Card>
              <EmptyState
                icon={CalendarCheck}
                title={t("No upcoming shifts")}
                action={
                  <Button asChild variant="outline">
                    <Link to="/open-shifts">
                      <Megaphone /> {t("Pick up shifts")}
                    </Link>
                  </Button>
                }
              >
                {t("Shifts you pick up show here.")}
              </EmptyState>
            </Card>
          ) : (
            <div className="space-y-4">
              {[...groups.entries()].map(([day, items]) => (
                <section key={day}>
                  <h2 className="mb-1.5 text-title-card font-semibold first-letter:uppercase">
                    {day === today ? t("Today") : day === addDays(today, 1) ? t("Tomorrow") : fmtDay(locale, day, { weekday: "long", month: "short", day: "numeric" })}
                  </h2>
                  <Card className="py-0">
                    <CardContent className="divide-y px-0">
                      {items.map((s) => (
                        <ShiftRow key={s.id} shift={s} />
                      ))}
                    </CardContent>
                  </Card>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ShiftRow({ shift: s }: { shift: PortalShift }) {
  const actions = usePortalActions();
  const toast = useToast();
  const t = useT();
  const locale = useLocale();
  const cancelled = s.status === "cancelled";
  const error = portalError(actions.post.error ?? actions.unpost.error);
  const when = `${fmtTime(locale, s.startsAt, s.siteTimezone)} – ${fmtTime(locale, s.endsAt, s.siteTimezone)}`;

  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-start justify-between gap-stack">
        <div className="min-w-0">
          <div className={cancelled ? "text-muted-foreground font-medium tabular-nums line-through" : "font-medium tabular-nums"}>{when}</div>
          <div className="truncate text-sm">{s.providerName}</div>
          <div className="text-muted-foreground truncate text-xs">{s.siteName}</div>
          <PostNote note={s.postNote} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-inner">
          {cancelled && <Badge variant="cancelled">{t("Cancelled")}</Badge>}
          {s.timeOff?.status === "pending_leave" ? (
            <Badge variant="requested">{t("Pending leave")}</Badge>
          ) : s.timeOff ? (
            <Badge variant="warning">{t("Time off: needs coverage")}</Badge>
          ) : (
            s.postedAt && <Badge variant="open">{t("Posted for pickup")}</Badge>
          )}
          <ShiftPerks s={s} personalFrom="you" />
        </div>
      </div>

      {!cancelled && (
        <div className="flex flex-wrap items-center gap-stack">
          <RunningLate shift={s} />
          {s.timeOff ? (
            <Button size="sm" variant="outline" asChild>
              <Link to="/time-off">{s.timeOff.status === "pending_leave" ? t("See leave notice") : t("See time off request")}</Link>
            </Button>
          ) : s.postedAt ? (
            <Button
              size="sm"
              variant="ghost"
              loading={actions.unpost.isPending}
              onClick={() => actions.unpost.mutate(s.id, { onSuccess: () => toast(t("Taken back. You're still on this shift.")) })}
            >
              {t("Take it back")}
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                loading={actions.post.isPending}
                onClick={() => actions.post.mutate(s.id, { onSuccess: () => toast(t("Posted. You keep the shift until someone else is approved for it.")) })}
              >
                {t("Post for pickup")}
              </Button>
              <Button size="sm" variant="ghost" asChild>
                <Link to={`/time-off?start=${shiftDate(s)}`}>{t("Ask for time off")}</Link>
              </Button>
              <ShiftCoverageActions shift={s} />
            </>
          )}
        </div>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      {!cancelled && <ShiftComments shiftId={s.id} />}
    </div>
  );
}
