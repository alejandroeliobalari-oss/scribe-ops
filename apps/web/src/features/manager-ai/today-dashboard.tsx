/**
 * The home dashboard sections on Today (docs/adr/0038): today at a glance, my tasks, today's
 * schedule, coming up in the next 7 days, open shifts over 14 days, and a metrics snapshot for this
 * pay period against the last one. Each heading opens the page where the work happens.
 */
import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarClock, CalendarDays, Check, ExternalLink, Gauge, ListTodo, Megaphone, Video } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  OPEN_AHEAD_DAYS,
  dayHeading,
  deadlineChip,
  formatMetric,
  groupComingUp,
  metricChange,
  openLevel,
  taskAge,
  type ComingUpKind,
  type MyTaskRow,
  type TodayOverview,
  type TodaySchedule,
  dateFormat,
} from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat, statStrip } from "@/components/ui/stat";
import { useToast } from "@/components/toast";
import { API_URL, patch } from "@/lib/api";
import { cn } from "@/lib/utils";
import { todayKey } from "./api";
import { orgToday, orgZone } from "@/lib/org-zone";

export function DashCard({ id, title, icon: Icon, to, action, children, className }: { id: string; title: string; icon: LucideIcon; to?: string | null; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <Card aria-labelledby={id} role="region" className={className}>
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-stack text-sm">
          <Icon className="text-muted-foreground size-4" aria-hidden />
          <h2 id={id} className="font-semibold">
            {to ? (
              <Link to={to} className="group inline-flex items-center gap-inner hover:underline">
                {title}
                <ArrowRight className="text-muted-foreground size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </Link>
            ) : (
              title
            )}
          </h2>
          {action && <span className="ml-auto">{action}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Lines({ n = 3 }: { n?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <Skeleton key={i} className={cn("h-4", i % 2 ? "w-1/2" : "w-3/4")} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Today at a glance

/**
 * Six tiles: shifts today, working now, open today, call-outs, not clocked in, time off today. Call-outs
 * and clock-ins come from the Today cards' own data, so the numbers always match the cards below.
 */
export function GlanceStrip({ overview, callOuts, notClockedIn, date }: { overview: TodayOverview | undefined; callOuts: number | null; notClockedIn: number | null; date: string | null }) {
  const g = overview?.glance;
  const day = date ? `/?view=day&date=${date}` : "/";
  const tiles: { key: string; label: string; value: number | null; to: string; warn?: boolean }[] = [
    { key: "shifts", label: "Shifts today", value: g?.shifts ?? null, to: day },
    { key: "working", label: "Working now", value: g?.working ?? null, to: "/attendance" },
    { key: "open", label: "Open today", value: g?.open ?? null, to: "/?scribe=open", warn: !!g?.open },
    { key: "callouts", label: "Call-outs", value: callOuts, to: "/coverage", warn: !!callOuts },
    { key: "clock", label: "Not clocked in", value: notClockedIn, to: "/attendance", warn: !!notClockedIn },
    { key: "time_off", label: "Time off today", value: g?.timeOff ?? null, to: "/time-off" },
  ];
  return (
    // Critique R9: two rows of three on phones, all six showing, instead of a row that runs off the edge.
    <section aria-label="Today at a glance">
      {/* References review D1: one status strip, not six boxes that read like form fields. */}
      <ul className={cn(statStrip, "grid-cols-3 md:grid-cols-6")}>
        {tiles.map((t) => (
          <li key={t.key} className="min-w-0">
            <Stat
              label={t.label}
              value={t.value === null ? <Skeleton className="h-6 w-8" /> : t.value}
              to={t.to}
              className={cn("h-full", t.warn && "bg-warning/10 shadow-[inset_0_3px_0_var(--warning)]")}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// My tasks

function TaskLine({ row, now, today }: { row: MyTaskRow; now: Date; today: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [gone, setGone] = useState(false);
  const done = useMutation({
    mutationFn: () => patch(`/api/tasks/${row.id}`, { status: "done" }),
    onMutate: () => setGone(true),
    onSuccess: () => {
      toast(`Done: ${row.title}.`);
      void qc.invalidateQueries({ queryKey: todayKey });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: () => {
      setGone(false);
      toast("That didn't work. Check your connection and try again.");
    },
  });
  if (gone) return null;
  const chip = row.dueDate ? deadlineChip(row.dueDate, row.dueTime, now, today, orgZone()) : null;
  const age = taskAge(row.createdAt, now, row.dueDate, today);
  return (
    <li className="flex items-start gap-stack py-row first:pt-0 last:pb-0">
      <Button type="button" variant="outline" size="icon-sm" aria-label={`Mark done: ${row.title}`} onClick={() => done.mutate()} disabled={done.isPending}>
        <Check />
      </Button>
      <div className="min-w-0 flex-1">
        <Link to="/tasks" className="font-medium break-words hover:underline">
          {row.title}
        </Link>
        <p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-stack gap-y-inner text-xs">
          {chip && <Badge variant={chip.level === 2 ? "callout" : chip.level === 1 ? "attention" : "outline"}>{chip.label}</Badge>}
          {!chip && <Badge variant={age.level === 2 ? "callout" : age.level === 1 ? "attention" : "outline"}>{age.label}</Badge>}
          {row.assignedByName && <span>From {row.assignedByName}</span>}
        </p>
      </div>
    </li>
  );
}

export function MyTasksCard({ overview }: { overview: TodayOverview | undefined }) {
  const now = new Date();
  const today = orgToday(now);
  const t = overview?.tasks;
  return (
    <DashCard id="today-my-tasks" title="My tasks" icon={ListTodo} to="/tasks" action={t && t.rows.length > 0 ? <Badge variant="outline">{t.rows.length + t.more} open</Badge> : null}>
      {!t ? (
        <Lines />
      ) : t.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No open tasks. Nice.</p>
      ) : (
        <>
          <ul className="divide-y text-sm" aria-label="My tasks">
            {t.rows.map((r) => (
              <TaskLine key={r.id} row={r} now={now} today={today} />
            ))}
          </ul>
          {t.more > 0 && (
            <Link to="/tasks" className="text-link mt-2 inline-block text-sm hover:underline">
              {t.more} more on Tasks
            </Link>
          )}
        </>
      )}
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Today's schedule

const timeFmt = dateFormat("en-US", { hour: "numeric", minute: "2-digit" });

export function ScheduleCard({ schedule, isError }: { schedule: TodaySchedule | undefined; isError: boolean }) {
  const connect = `${API_URL}/api/task-rules/google/connect?from=today`;
  const now = Date.now();
  const items = schedule?.items ?? [];
  const note =
    schedule?.calendar === "not_connected"
      ? { text: "Connect your Google account to see your meetings here.", button: "Connect Google Calendar" }
      : schedule?.calendar === "needs_permission"
        ? { text: `Roster needs permission to read the calendar of ${schedule.email ?? "your Google account"}.`, button: "Allow calendar access" }
        : schedule?.calendar === "error"
          ? { text: "Couldn't reach Google Calendar. Showing Roster's events only.", button: null }
          : null;
  return (
    <DashCard id="today-schedule" title="Today's schedule" icon={CalendarClock}>
      {!schedule && !isError ? (
        <Lines />
      ) : (
        <div className="space-y-3">
          {isError && <p className="text-muted-foreground text-sm">Couldn't load today's schedule.</p>}
          {items.length === 0 && !isError && <p className="text-muted-foreground text-sm">{note ? "No Roster events today." : "Nothing on your calendar today."}</p>}
          {items.length > 0 && (
            <ol className="divide-y text-sm" aria-label="Today's schedule">
              {items.map((i) => {
                const past = !i.allDay && Date.parse(i.end) < now;
                const nowOn = !i.allDay && Date.parse(i.start) <= now && Date.parse(i.end) > now;
                const external = i.link?.startsWith("https://");
                return (
                  <li key={i.id} className={cn("flex gap-stack py-row first:pt-0 last:pb-0", past && "text-muted-foreground")}>
                    <span className="w-16 shrink-0 text-xs tabular-nums">{i.allDay ? "All day" : timeFmt.format(new Date(i.start))}</span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-inner font-medium break-words">
                        {i.link ? (
                          external ? (
                            <a href={i.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                              {i.title}
                              {i.link.includes("meet.google.com") ? <Video className="size-3.5" aria-label="Video call" /> : <ExternalLink className="size-3" aria-hidden />}
                            </a>
                          ) : (
                            <Link to={i.link} className="hover:underline">
                              {i.title}
                            </Link>
                          )
                        ) : (
                          i.title
                        )}
                        {nowOn && <Badge variant="brand">Now</Badge>}
                        {i.source === "roster" && <Badge variant="outline">Roster</Badge>}
                      </p>
                      {i.where && <p className="text-muted-foreground text-xs break-words">{i.where}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {note && (
            <div className="bg-muted/40 flex flex-wrap items-center gap-stack rounded-control px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{note.text}</span>
              {note.button && (
                <Button size="sm" variant="outline" className="h-auto max-w-full py-1.5 whitespace-normal" asChild>
                  <a href={connect}>{note.button}</a>
                </Button>
              )}
            </div>
          )}
          {schedule?.calendar === "connected" && schedule.email && <p className="text-muted-foreground text-xs break-all">From {schedule.email} and Roster.</p>}
        </div>
      )}
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Coming up

const KIND_LABEL: Record<ComingUpKind, string> = {
  task: "Task",
  pay_cutoff: "Payroll",
  requirement: "Requirement",
  provider_start: "Provider",
  provider_end: "Provider",
  scribe_start: "New scribe",
  scribe_leaving: "Leaving",
  time_off: "Time off",
};

export function ComingUpCard({ overview }: { overview: TodayOverview | undefined }) {
  const today = orgToday();
  const groups = overview ? groupComingUp(overview.comingUp) : null;
  return (
    <DashCard id="today-coming-up" title="Coming up, next 7 days" icon={CalendarDays}>
      {!groups ? (
        <Lines n={4} />
      ) : groups.length === 0 ? (
        <p className="text-muted-foreground text-sm">No deadlines or dates in the next 7 days.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <section key={g.date} aria-label={dayHeading(g.date, today)}>
              <h3 className="text-muted-foreground mb-1 text-xs font-semibold tracking-wide uppercase">{dayHeading(g.date, today)}</h3>
              <ul className="divide-y text-sm">
                {g.items.map((i) => (
                  <li key={i.key} className="flex items-start gap-stack py-1.5">
                    <Badge variant={i.kind === "pay_cutoff" ? "attention" : "outline"} className="mt-0.5 shrink-0">
                      {KIND_LABEL[i.kind]}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      {i.link ? (
                        <Link to={i.link} className="font-medium break-words hover:underline">
                          {i.title}
                        </Link>
                      ) : (
                        <span className="font-medium">{i.title}</span>
                      )}
                      {i.detail && <p className="text-muted-foreground text-xs break-words">{i.detail}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Open shifts, next 14 days

const shortDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "narrow", timeZone: "UTC" });
const dayNum = (date: string) => Number(date.slice(8));

export function OpenAheadCard({ overview }: { overview: TodayOverview | undefined }) {
  const days = overview?.openAhead;
  const max = Math.max(1, ...(days ?? []).map((d) => d.open));
  const total = (days ?? []).reduce((n, d) => n + d.open, 0);
  return (
    <DashCard id="today-open-ahead" title={`Open shifts, next ${OPEN_AHEAD_DAYS} days`} icon={Megaphone} to="/coverage" action={days ? <Badge variant={total ? "attention" : "outline"}>{total} open</Badge> : null}>
      {!days ? (
        <Skeleton className="h-24" />
      ) : (
        <div className="@container">
          <ol className="grid grid-cols-7 items-end gap-1 @[25rem]:grid-cols-14" aria-label="Open shifts per day">
            {/* Each day keeps a 24px tap target (WCAG 2.5.8): when 14 don't fit (large text, narrow card), two rows of 7. */}
            {days.map((d, i) => {
              const level = openLevel(d);
              // Weekday names get the date added; from a week out dayHeading already is the date ("Jan 1").
              const label = `${dayHeading(d.date, days[0]!.date)}${i > 1 && i < 7 ? ` ${new Date(`${d.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : ""}: ${d.open} open of ${d.total}`;
              return (
                <li key={d.date} className="min-w-0">
                  <Link to={`/coverage?from=${d.date}&to=${d.date}`} className="group flex flex-col items-center gap-1 rounded-control py-1 hover:bg-accent/50" title={label}>
                    <span className="sr-only">{label}</span>
                    <span className="text-xs tabular-nums" aria-hidden>
                      {d.open || ""}
                    </span>
                    <span className="bg-muted relative flex h-16 w-full max-w-6 items-end overflow-hidden rounded-sm" aria-hidden>
                      <span
                        className={cn("w-full rounded-sm", level === 2 ? "bg-status-callout-foreground/80" : level === 1 ? "bg-warning" : "bg-transparent")}
                        style={{ height: `${d.open ? Math.max(12, (d.open / max) * 100) : 0}%` }}
                      />
                    </span>
                    <span className={cn("text-muted-foreground text-[0.7rem] leading-none", i === 0 && "text-foreground font-semibold")} aria-hidden>
                      {shortDay(d.date)}
                    </span>
                    <span className="text-muted-foreground text-[0.7rem] leading-none tabular-nums" aria-hidden>
                      {dayNum(d.date)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {days && <p className="text-muted-foreground mt-2 text-xs">Amber: some open. Red: a third or more of the day's shifts open. Tap a day to see it on Coverage.</p>}
    </DashCard>
  );
}

// ---------------------------------------------------------------------------
// Metrics snapshot

const rangeLabel = (r: { start: string; end: string }) => {
  const f = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${f(r.start)} to ${f(r.end)}`;
};

export function MetricsSnapshot({ overview }: { overview: TodayOverview | undefined }) {
  const m = overview?.metrics;
  return (
    <DashCard id="today-metrics" title="This pay period" icon={Gauge} to="/metrics">
      {!m ? (
        <div className="grid grid-cols-2 gap-stack lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : (
        <>
          <p className="text-muted-foreground mb-3 text-xs">
            {rangeLabel(m.period)}, compared with {rangeLabel(m.previous)}.
          </p>
          <ul className="grid grid-cols-2 gap-stack lg:grid-cols-4" aria-label="Metrics this pay period">
            {m.tiles.map((t) => {
              const ch = metricChange(t);
              return (
                <li key={t.key} className="min-w-0">
                  <Stat
                    label={t.label}
                    value={formatMetric(t.value, t.unit)}
                    to={t.link}
                    className="h-full"
                    change={
                      ch
                        ? { value: `${ch.label} vs last period`, direction: ch.label.startsWith("+") ? "up" : "down", good: ch.good }
                        : t.value !== null && t.previous !== null
                          ? { value: "Same as last period", direction: "flat" }
                          : undefined
                    }
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </DashCard>
  );
}
