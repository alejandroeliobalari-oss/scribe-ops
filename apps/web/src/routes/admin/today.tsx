/**
 * Today (MET1, docs/adr/0031): what needs a manager today, for the Divisions they look after.
 * UI round 3 (W4): a sentence with the answer first (TDY2), cards that hold something at full size
 * and the clear ones folded into one row (TDY1), acting from the card (TDY4), headings that open the
 * full list (TDY6), cards each person can hide and reorder (TDY7), Division chips (TDY8), Tomorrow
 * after 3 pm (TDY9), a wall display (TAB9) and a skeleton per card (PRF8). The date follows the
 * organization's time zone, like the Calendar (TDY3).
 * Home dashboard (docs/adr/0038): today at a glance, my tasks, today's schedule, coming up, open
 * shifts over 14 days and a metrics snapshot sit around the cards. Senior roles see the metrics
 * higher; chiefs see their tasks and open shifts first.
 */
import { Suspense, lazy, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowRight, AtSign, CalendarX, CheckCircle2, Clock, Hourglass, Inbox, Megaphone, Monitor, NotebookPen, SlidersHorizontal, TrendingUp, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { seesAllDivisions, type TodayRow, type TodayView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { QueryError } from "@/components/empty-state";
import { timeAgo } from "@/components/assistant/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { frameTitle, text2, typeBodySm } from "@/components/ui/pro";
import { cn } from "@/lib/utils";
import { CountBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AskRoster } from "@/features/manager-ai/ask-roster";
import { useDismissUnusual, useToday, useTodayOverview, useTodaySchedule } from "@/features/manager-ai/api";
import { ComingUpCard, GlanceStrip, MetricsSnapshot, MyTasksCard, OpenAheadCard, ScheduleCard } from "@/features/manager-ai/today-dashboard";
import { useMe } from "@/lib/auth";
import { TODAY_CARD_TITLE, todaySentence, useTodayLayout, type TodayCardId } from "@/features/manager-ai/today-layout";
import { CustomizeTodayDialog } from "@/features/manager-ai/today-customize";
import { ApprovalsCard, OpenSoonRows } from "@/features/manager-ai/today-actions";
import { OnCallCard, TomorrowRisksCard } from "@/features/chief-ops/today-cards";
import { CheckInsCard, GoalsCard } from "@/features/leadership/today-cards";
import { TomorrowCard, useAfternoon } from "@/features/manager-ai/today-tomorrow";
import { WallDisplay } from "@/features/manager-ai/today-wall";
import { browserTimeZone } from "@/features/calendar/lib";
import { orgZoneNote } from "@/lib/org-zone";

/** First-run setup (docs/adr/0072): only companies setting up download it. */
const SetupCard = lazy(() => import("@/features/setup/setup-card").then((m) => ({ default: m.SetupCard })));

const ICON: Record<TodayCardId, LucideIcon> = {
  callouts: CalendarX,
  clock: Clock,
  open: Megaphone,
  approvals: Inbox,
  stale: Hourglass,
  notes: NotebookPen,
  unusual: TrendingUp,
  mentions: AtSign,
};

/** Where each card's heading goes (TDY6): the full list, with the same Division when one is chosen. */
function cardLink(id: TodayCardId, t: TodayView): string | null {
  const day = `/?view=day&date=${t.date}`;
  switch (id) {
    case "callouts":
      return "/coverage";
    case "clock":
      return `/attendance`;
    case "open":
      return "/?scribe=open";
    case "approvals":
      return "/approvals";
    case "stale":
      return "/approvals";
    case "notes":
      return day;
    case "unusual":
      return "/metrics";
    case "mentions":
      return null;
  }
}

function countOf(id: TodayCardId, t: TodayView): number {
  switch (id) {
    case "callouts":
      return t.callOuts.length;
    case "clock":
      return t.notClockedIn.length;
    case "open":
      return t.openSoon.length;
    case "approvals":
      return t.approvals.reduce((n, a) => n + a.count, 0);
    case "stale":
      return t.stale.length;
    case "notes":
      return t.dayNotes.length;
    case "unusual":
      return t.unusual.length;
    case "mentions":
      return t.mentions.length;
  }
}

function Section({ id, title, icon: Icon, count, to, children }: { id: string; title: string; icon: LucideIcon; count: number; to: string | null; children: React.ReactNode }) {
  return (
    <Card aria-labelledby={id} role="region">
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-stack">
          <Icon className="text-muted-foreground size-4" aria-hidden />
          <h2 id={id} className={frameTitle}>
            {to ? (
              <Link to={to} className="group inline-flex items-center gap-inner hover:underline">
                {title}
                <ArrowRight className="text-muted-foreground size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </Link>
            ) : (
              title
            )}
          </h2>
          <CountBadge count={count} tone="attention" className="ml-auto" />
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Rows({ rows, label }: { rows: TodayRow[]; label: string }) {
  return (
    <ul className="divide-y divide-neutral-900/8 dark:divide-neutral-100/8 text-[14px]/[20px]" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} className="py-row first:pt-0 last:pb-0">
          {r.link ? (
            <Link to={r.link} className="font-[450] hover:underline">
              {r.title}
            </Link>
          ) : (
            <span className="font-[450]">{r.title}</span>
          )}
          {r.detail && <p className={cn(typeBodySm, text2, "break-words")}>{r.detail}</p>}
        </li>
      ))}
    </ul>
  );
}

function CardBody({ id, t, onDismiss }: { id: TodayCardId; t: TodayView; onDismiss: (id: string) => void }) {
  const label = TODAY_CARD_TITLE[id];
  switch (id) {
    case "callouts":
      return <Rows rows={t.callOuts} label={label} />;
    case "clock":
      return <Rows rows={t.notClockedIn} label={label} />;
    case "open":
      return <OpenSoonRows rows={t.openSoon} label={label} />;
    case "approvals":
      return <ApprovalsCard kinds={t.approvals} label={label} division={t.division} />;
    case "stale":
      return (
        <ul className="divide-y divide-neutral-900/8 dark:divide-neutral-100/8 text-[14px]/[20px]" aria-label={label}>
          {t.stale.map((s) => (
            <li key={s.key} className="py-row first:pt-0 last:pb-0">
              <Link to={s.link} className="font-medium hover:underline">
                {s.title}
              </Link>
              <p className={cn(typeBodySm, text2)}>
                Waiting {s.waited}
                {s.stage === 2 ? " · senior managers told" : ""}
              </p>
            </li>
          ))}
        </ul>
      );
    case "notes":
      return <Rows rows={t.dayNotes} label={label} />;
    case "unusual":
      return (
        <ul className="divide-y divide-neutral-900/8 dark:divide-neutral-100/8 text-[14px]/[20px]" aria-label={label}>
          {t.unusual.map((u) => (
            <li key={u.id} className="flex items-start gap-stack py-row first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <Link to={u.link} className="font-medium hover:underline">
                  {u.subjectName}
                </Link>
                <p className={cn(typeBodySm, text2)}>{u.sentence}</p>
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Dismiss: ${u.sentence}`} onClick={() => onDismiss(u.id)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      );
    case "mentions":
      return (
        <ul className="divide-y divide-neutral-900/8 dark:divide-neutral-100/8 text-[14px]/[20px]" aria-label={label}>
          {t.mentions.map((m) => (
            <li key={m.id} className="py-row first:pt-0 last:pb-0">
              <Link to={m.link} className="font-medium hover:underline">
                {m.byName} · {m.where === "chat" ? "Chat" : m.where === "task" ? "Task" : "Shift comment"}
              </Link>
              <p className={cn(typeBodySm, text2, "break-words")}>
                {m.excerpt} · {timeAgo(m.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      );
  }
}

export function TodayPage() {
  const [params, setParams] = useSearchParams();
  const division = params.get("division");
  const wall = params.get("wall") === "1";
  const today = useToday(division, wall ? 30_000 : 60_000);
  const overview = useTodayOverview(division);
  const schedule = useTodaySchedule(division);
  const me = useMe();
  const senior = seesAllDivisions(me.role);
  const dismiss = useDismissUnusual();
  const [layout, setLayout] = useTodayLayout();
  const [customizing, setCustomizing] = useState(false);
  const afternoon = useAfternoon();
  const t = today.data;
  const zoneNote = orgZoneNote(browserTimeZone());
  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  // A stale ?division= (no longer one of theirs) falls back to all quietly.
  useEffect(() => {
    if (t && division && t.division === null) setParam("division", null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, division]);

  const visible = layout.order.filter((id) => !layout.hidden.includes(id));
  const busy = t ? visible.filter((id) => countOf(id, t) > 0) : [];
  const clear = t ? visible.filter((id) => countOf(id, t) === 0) : [];
  const sentence = t
    ? todaySentence({
        callOuts: t.callOuts.length,
        notClockedIn: t.notClockedIn.length,
        openSoon: t.openSoon.length,
        approvals: countOf("approvals", t),
        stale: t.stale.length,
      })
    : null;

  const show = (id: (typeof layout.hiddenSections)[number]) => !layout.hiddenSections.includes(id);
  const metrics = show("metrics") && <MetricsSnapshot overview={overview.data} />;
  const left = [
    show("tasks") && <MyTasksCard key="tasks" overview={overview.data} />,
    show("checkins") && <CheckInsCard key="checkins" />,
    show("ahead") && <OpenAheadCard key="ahead" overview={overview.data} />,
  ].filter(Boolean);
  const right = [
    show("oncall") && <OnCallCard key="oncall" />,
    show("goals") && <GoalsCard key="goals" division={division} />,
    show("schedule") && <ScheduleCard key="schedule" schedule={schedule.data} isError={schedule.isError} />,
    show("coming") && <ComingUpCard key="coming" overview={overview.data} />,
  ].filter(Boolean);
  const plan = (left.length > 0 || right.length > 0) && (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-group lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {left.length > 0 && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-group">{left}</div>}
      {right.length > 0 && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-group">{right}</div>}
    </div>
  );

  if (wall) return <WallDisplay today={today.data} sentence={sentence} zoneNote={zoneNote} onExit={() => setParam("wall", null)} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Today"
        description={
          <>
            {t ? `${t.dateLabel}. ` : ""}What's going on today, for the divisions you look after.
            {zoneNote && <span className="text-muted-foreground block text-xs">{zoneNote}</span>}
          </>
        }
        actions={
          <div className="flex items-center gap-inner">
            <Button variant="outline" size="sm" onClick={() => setCustomizing(true)}>
              <SlidersHorizontal /> Customize
            </Button>
            <Button variant="outline" size="sm" className="max-md:hidden" onClick={() => setParam("wall", "1")}>
              <Monitor /> Wall display
            </Button>
          </div>
        }
      />

      {me.settingUp && (
        <Suspense fallback={<Skeleton className="h-72" />}>
          <SetupCard />
        </Suspense>
      )}

      {t && t.divisions.length > 0 && (
        <ToggleGroup variant="pills" aria-label="Division" className="-mt-2">
          <ToggleGroupItem pressed={!division} onClick={() => setParam("division", null)}>
            All divisions
          </ToggleGroupItem>
          {t.divisions.map((d) => (
            <ToggleGroupItem key={d.id} pressed={division === d.id} onClick={() => setParam("division", d.id)}>
              {d.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}

      {sentence ? (
        <p className="text-title-section font-semibold text-balance" aria-live="polite">
          {sentence}
        </p>
      ) : (
        !today.isError && <Skeleton className="h-7 w-2/3" />
      )}

      {show("glance") && <GlanceStrip overview={overview.data} callOuts={t ? t.callOuts.length : null} notClockedIn={t ? t.notClockedIn.length : null} date={t?.date ?? null} />}
      {overview.isError && <QueryError onRetry={() => overview.refetch()} />}

      <AskRoster />

      {today.isError ? (
        <QueryError onRetry={() => today.refetch()} />
      ) : !t ? (
        // PRF8: a skeleton in each card's place, so the page has its shape at once.
        <div className="grid gap-group md:grid-cols-2" aria-busy>
          {visible.slice(0, 4).map((id) => (
            <Card key={id} aria-hidden>
              <CardHeader className="pb-0">
                <CardTitle className="text-sm">{TODAY_CARD_TITLE[id]}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <>
          {busy.length > 0 && (
            // Critique R10: a card left alone on the last row takes the whole row, not half of it.
            <div className="grid items-start gap-group md:grid-cols-2 md:[&>*:last-child:nth-child(odd)]:col-span-2">
              {busy.map((id) => (
                <Section key={id} id={`today-${id}`} title={TODAY_CARD_TITLE[id]} icon={ICON[id]} count={countOf(id, t)} to={cardLink(id, t)}>
                  <CardBody id={id} t={t} onDismiss={(uid) => dismiss.mutate(uid)} />
                </Section>
              ))}
            </div>
          )}
          {clear.length > 0 && (
            <section aria-labelledby="today-clear" className="bg-card flex flex-wrap items-start gap-x-stack gap-y-inner rounded-card border px-4 py-3 text-sm">
              <h2 id="today-clear" className="text-success inline-flex items-center gap-inner font-semibold">
                <CheckCircle2 className="size-4" aria-hidden /> All clear
              </h2>
              <ul className="text-muted-foreground flex min-w-0 flex-1 flex-wrap gap-x-stack gap-y-inner" aria-label="Nothing waiting">
                {clear.map((id) => {
                  const to = cardLink(id, t);
                  return (
                    <li key={id}>
                      {to ? (
                        <Link to={to} className="hover:text-foreground hover:underline">
                          {TODAY_CARD_TITLE[id]}
                        </Link>
                      ) : (
                        TODAY_CARD_TITLE[id]
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}

      {/* Senior roles look at the numbers first; chiefs at their tasks and open shifts. */}
      {senior && metrics}
      {plan}
      {!senior && metrics}

      {show("risks") && <TomorrowRisksCard division={division} />}
      {afternoon && t && <TomorrowCard today={t.date} />}

      <p className="text-muted-foreground text-sm">
        Leaving soon and last-day requests are on{" "}
        <Link to="/people#leaving" className="text-link hover:underline">
          People
        </Link>
        .
      </p>

      <CustomizeTodayDialog open={customizing} layout={layout} onSave={setLayout} onClose={() => setCustomizing(false)} />
    </div>
  );
}
