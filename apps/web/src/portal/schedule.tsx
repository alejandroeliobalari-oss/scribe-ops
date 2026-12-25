/**
 * Scribe portal: my schedule. The next shift comes first (POR5), with one large Clock in button
 * from 30 minutes before it (PRT3). Then anything waiting on me (call-outs, swaps, the monthly
 * check-in once), my hours as a bar toward overtime (PRT14), a week strip to jump to a day
 * (PRT13), and my upcoming shifts. Each shift shows only "I can't make it" and Running late; the
 * rest sit in a More menu (POR7). Standby shows only when I have free days. On a computer, Pick up
 * sits in a second column (PRT20). The list opens with no signal from the copy saved on the
 * phone, marked "Saved copy from 9:40 AM" (PRT19).
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { CalendarCheck, CalendarX, CloudOff, Megaphone, MessageSquare, Repeat } from "lucide-react";
import { addDays, type PortalShift } from "@scribe-ops/shared";
import { ShiftComments } from "@/features/notifications/shift-comments";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { PostNote, ShiftPerks } from "@/features/shifts/perks";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { shiftDate, todayLocal } from "@/features/calendar/lib";
import { ConfirmChip, ConfirmShiftsCard } from "@/features/chief-ops/portal-confirmations";
import { CallOutButton, PortalCoverageCards, StandbyCard, SwapDialog, useShiftCoverage } from "@/features/open-shifts/portal-coverage";
import { useMe } from "@/lib/auth";
import { fmtDay, fmtTime, useLocale, useT } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/use-document-title";
import { portalError, useMySchedule, usePortalActions, usePrep } from "./api";
import { HoursCard, PrepCardView, TrainingCard } from "./schedule-cards";
import { ExitSurveyCard, PulseCard } from "./check-ins";
import { ClockCard, ClockHero, useHeroClock } from "./clock";
import { EmergencyBanner, RunningLate } from "./shift-tools";
import { PickupList } from "./pickup";
import { PortalOnboardingCards } from "./onboarding-cards";
import { CheckOutCard, DirectionsLink } from "./round3";

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

function useWide(): boolean {
  const query = "(min-width: 64rem)";
  const [wide, setWide] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

export function SchedulePage() {
  const t = useT();
  const locale = useLocale();
  useDocumentTitle(t("My schedule"));
  const me = useMe();
  const shifts = useMySchedule();
  const hero = useHeroClock();
  const prep = usePrep();
  const online = useOnline();
  const wide = useWide();
  const list = shifts.data ?? [];
  const today = todayLocal();
  // The next shift has its own card with its actions, so the list below leaves it out.
  const next = list.find((s) => s.id === prep.data?.shiftId);
  const days = new Map<string, PortalShift[]>();
  for (const s of list) days.set(shiftDate(s), [...(days.get(shiftDate(s)) ?? []), s]);
  const groups = new Map<string, PortalShift[]>();
  for (const s of list) if (s !== next) groups.set(shiftDate(s), [...(groups.get(shiftDate(s)) ?? []), s]);
  const working = list.filter((s) => s.status === "assigned" && !s.timeOff).map(shiftDate);
  const saved = !!shifts.data && (!online || shifts.isRefetchError) && shifts.dataUpdatedAt > 0;

  const schedule = (
    <div className="min-w-0 space-y-4">
      <EmergencyBanner />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={CalendarCheck} title={t("Your account isn't linked to a scribe profile yet")}>
            {t("Ask your admin to add you to the scribe list with this email: {email}", { email: me.email })}
          </EmptyState>
        </Card>
      ) : (
        <>
          <PrepCardView hero={hero ? <ClockHero s={hero} /> : null} heroShiftId={hero?.shiftId ?? null} shifts={list} anchor={next && !groups.has(shiftDate(next)) ? `day-${shiftDate(next)}` : undefined}>
            {next && <ShiftRow shift={next} inCard />}
          </PrepCardView>
          <ClockCard heroId={hero?.shiftId} part="shifts" />
          {saved && (
            <p role="status" className="text-muted-foreground flex items-center gap-inner text-xs">
              <CloudOff className="size-3.5" aria-hidden />
              Saved copy from {new Date(shifts.dataUpdatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </p>
          )}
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
               />
            </Card>
          ) : (
            <>
              <WeekStrip today={today} days={days} />
              <div className="space-y-4">
                {[...groups.entries()].map(([day, items]) => (
                  <section key={day} id={`day-${day}`} aria-labelledby={`day-${day}-title`} className="scroll-mt-32">
                    <h2 id={`day-${day}-title`} className="mb-1.5 text-title-card font-semibold first-letter:uppercase">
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
            </>
          )}
          {/* P1: prompts come after the week (Remote, DoorDash Dasher and Grab open on the schedule). The heading hides when every card is empty. */}
          <section aria-labelledby="todo-title" className="space-y-4 [&:not(:has([data-slot=card]))]:hidden">
            <h2 id="todo-title" className="text-title-section font-semibold">
              {t("To do")}
            </h2>
            <CheckOutCard />
            <ConfirmShiftsCard nextId={next?.id} />
            <PortalOnboardingCards />
            <PortalCoverageCards />
            <ClockCard heroId={hero?.shiftId} part="free" />
            <ExitSurveyCard />
            <PulseCard />
            <TrainingCard />
            <HoursCard />
          </section>
          <StandbyCard busyDates={working} />
        </>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader title={t("My schedule")} />
      {!me.scribeId && <PortalOnboardingCards />}
      {wide && me.scribeId ? (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,26rem)] items-start gap-group">
          {schedule}
          <section aria-labelledby="side-pickup" className="sticky top-20 space-y-2">
            <div className="flex items-baseline justify-between gap-stack">
              <h2 id="side-pickup" className="text-title-section font-semibold">
                Pick up
              </h2>
              <Link to="/open-shifts" className="text-link text-sm">
                See all
              </Link>
            </div>
            <PickupList compact />
          </section>
        </div>
      ) : (
        schedule
      )}
    </div>
  );
}

/** PRT13: the next seven days, with a dot where I work; tap a day to jump to it. */
function WeekStrip({ today, days }: { today: string; days: Map<string, PortalShift[]> }) {
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const at = (d: string) => new Date(`${d}T12:00:00Z`);
  return (
    <nav aria-label="This week" className="grid grid-cols-7 gap-1">
      {week.map((d) => {
        const n = (days.get(d) ?? []).filter((s) => s.status !== "cancelled").length;
        const label = `${at(d).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" })}: ${n ? `${n} shift${n === 1 ? "" : "s"}` : "no shifts"}`;
        return (
          <button
            key={d}
            type="button"
            disabled={!n}
            onClick={() => document.getElementById(`day-${d}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className={
              "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-control border text-xs tabular-nums transition-colors duration-fast disabled:border-transparent " +
              (d === today ? "selected font-semibold" : "enabled:hover:bg-accent")
            }
          >
            <span className="sr-only">{label}</span>
            <span aria-hidden className="text-muted-foreground">{at(d).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span>
            <span aria-hidden className="text-sm">{at(d).getUTCDate()}</span>
            <span aria-hidden className={n ? "bg-brand size-1.5 rounded-pill" : "size-1.5"} />
          </button>
        );
      })}
    </nav>
  );
}

/** One shift with its actions. `inCard`: only what the Next shift card doesn't say already. */
function ShiftRow({ shift: s, inCard }: { shift: PortalShift; inCard?: boolean }) {
  const actions = usePortalActions();
  const toast = useToast();
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const can = useShiftCoverage(s);
  const [swap, setSwap] = useState(false);
  const [comments, setComments] = useState(false);
  const cancelled = s.status === "cancelled";
  const error = portalError(actions.post.error ?? actions.unpost.error);
  const when = `${fmtTime(locale, s.startsAt, s.siteTimezone)} – ${fmtTime(locale, s.endsAt, s.siteTimezone)}`;
  const free = !cancelled && !s.timeOff && !s.postedAt;

  return (
    <div className={inCard ? "flex flex-wrap items-center gap-stack" : "space-y-2 px-4 py-3"}>
      <div className={inCard ? "contents" : "flex items-start justify-between gap-stack"}>
        {!inCard && <div className="min-w-0">
          <div className={cancelled ? "text-muted-foreground font-medium tabular-nums line-through" : "font-medium tabular-nums"}>{when}</div>
          <div className="truncate text-sm">{s.providerName}</div>
          <div className="text-muted-foreground truncate text-xs">{s.siteName}</div>
          {!cancelled && !!s.coworkers?.length && <div className="text-muted-foreground text-xs">Also there: {s.coworkers.join(", ")}</div>}
          <PostNote note={s.postNote} />
        </div>}
        <div className={inCard ? "contents" : "flex shrink-0 flex-col items-end gap-inner"}>
          {cancelled && <Badge variant="cancelled">{t("Cancelled")}</Badge>}
          {s.timeOff?.status === "pending_leave" ? (
            <Badge variant="requested">{t("Pending leave")}</Badge>
          ) : s.timeOff ? (
            <Badge variant="warning">{t("Time off: needs coverage")}</Badge>
          ) : (
            s.postedAt && <Badge variant="open">{t("Posted for pickup")}</Badge>
          )}
          <ShiftPerks s={s} personalFrom="you" />
          {!cancelled && !s.timeOff && !s.postedAt && <ConfirmChip shiftId={s.id} />}
        </div>
      </div>

      {!cancelled && (
        <div className={inCard ? "contents" : "flex flex-wrap items-center gap-stack"}>
          <RunningLate shift={s} />
          <CallOutButton shift={s} />
          {s.timeOff ? (
            <Button size="sm" variant="outline" asChild>
              <Link to="/time-off">{s.timeOff.status === "pending_leave" ? t("See leave notice") : t("See time off request")}</Link>
            </Button>
          ) : (
            s.postedAt && (
              <Button
                size="sm"
                variant="ghost"
                loading={actions.unpost.isPending}
                onClick={() => actions.unpost.mutate(s.id, { onSuccess: () => toast(t("Taken back. You're still on this shift.")) })}
              >
                {t("Take it back")}
              </Button>
            )
          )}
          {/* POR7: everything else in one menu, so the card stays calm. */}
          <span className="ml-auto">
            <Menu label={`More for ${fmtDay(locale, shiftDate(s))}, ${when}`}>
              {free && (
                <MenuItem
                  icon={Megaphone}
                  disabled={actions.post.isPending}
                  onSelect={() => actions.post.mutate(s.id, { onSuccess: () => toast(t("Posted. You keep the shift until someone else is approved for it.")) })}
                >
                  {t("Post for pickup")}
                </MenuItem>
              )}
              {free && (
                <MenuItem icon={CalendarX} onSelect={() => navigate(`/time-off?start=${shiftDate(s)}`)}>
                  {t("Ask for time off")}
                </MenuItem>
              )}
              {can.swap && (
                <MenuItem icon={Repeat} onSelect={() => setSwap(true)}>
                  Swap with someone
                </MenuItem>
              )}
              <MenuItem icon={MessageSquare} onSelect={() => setComments(true)}>
                Comments
              </MenuItem>
            </Menu>
          </span>
        </div>
      )}

      {/* SCR4: directions, parking and badge notes on every shift card (not for remote shifts). */}
      {!cancelled && !s.remote && !inCard && <DirectionsLink address={s.siteAddress} parking={s.siteParking} badge={s.siteBadge} />}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      {!cancelled && comments && (
        <div className="w-full">
          <ShiftComments shiftId={s.id} defaultOpen />
        </div>
      )}
      {swap && <SwapDialog shift={s} onClose={() => setSwap(false)} />}
    </div>
  );
}
