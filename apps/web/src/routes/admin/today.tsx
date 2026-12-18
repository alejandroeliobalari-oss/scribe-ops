/**
 * Today (MET1, docs/adr/0031): what needs a manager today, for the Divisions they look after:
 * call-outs, who hasn't clocked in, open shifts in the next 48 hours, approvals waiting, requests
 * waiting over 2 days, day notes, unusual patterns and @mentions. A manager can make it their start page.
 */
import { Link } from "react-router";
import { AtSign, CalendarX, Clock, Hourglass, Inbox, Megaphone, NotebookPen, TrendingUp, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { TodayRow } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { QueryError } from "@/components/empty-state";
import { timeAgo } from "@/components/assistant/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/toast";
import { AskRoster } from "@/features/manager-ai/ask-roster";
import { useDismissUnusual, useStartPage, useToday } from "@/features/manager-ai/api";

function Section({ id, title, icon: Icon, count, empty, children }: { id: string; title: string; icon: LucideIcon; count: number; empty: string; children: React.ReactNode }) {
  return (
    <Card aria-labelledby={id} role="region">
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-stack text-sm">
          <Icon className="text-muted-foreground size-4" aria-hidden />
          <h2 id={id} className="font-semibold">
            {title}
          </h2>
          {count > 0 && <Badge variant="secondary">{count}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent>{count ? children : <p className="text-sm">{empty}</p>}</CardContent>
    </Card>
  );
}

function Rows({ rows, label }: { rows: TodayRow[]; label: string }) {
  return (
    <ul className="divide-y text-sm" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id} className="py-row first:pt-0 last:pb-0">
          {r.link ? (
            <Link to={r.link} className="font-medium hover:underline">
              {r.title}
            </Link>
          ) : (
            <span className="font-medium">{r.title}</span>
          )}
          {r.detail && <p className="text-muted-foreground text-xs break-words">{r.detail}</p>}
        </li>
      ))}
    </ul>
  );
}

export function TodayPage() {
  const today = useToday();
  const startPage = useStartPage();
  const dismiss = useDismissUnusual();
  const toast = useToast();
  const t = today.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Today"
        description={t ? `${t.dateLabel}. What needs you today, for the divisions you look after.` : "What needs you today, for the divisions you look after."}
        actions={
          t && (
            <label className="flex items-center gap-stack text-sm">
              <Switch
                checked={t.startPage === "today"}
                disabled={startPage.isPending}
                onCheckedChange={(on) =>
                  startPage.mutate(on ? "today" : "calendar", { onSuccess: () => toast(on ? "Roster now opens on Today." : "Roster now opens on the Calendar.") })
                }
              />
              Open Roster on Today
            </label>
          )
        }
      />
      <AskRoster />
      {today.isError ? (
        <QueryError onRetry={() => today.refetch()} />
      ) : !t ? (
        <div className="grid gap-group md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      ) : (
        <div className="grid items-start gap-group md:grid-cols-2">
          <Section id="today-callouts" title="Call-outs today" icon={CalendarX} count={t.callOuts.length} empty="No call-outs today.">
            <Rows rows={t.callOuts} label="Call-outs today" />
          </Section>
          <Section id="today-clock" title="Not clocked in" icon={Clock} count={t.notClockedIn.length} empty="Everyone whose shift started has clocked in.">
            <Rows rows={t.notClockedIn} label="Not clocked in" />
          </Section>
          <Section id="today-open" title="Open in the next 48 hours" icon={Megaphone} count={t.openSoon.length} empty="No open shifts in the next 48 hours.">
            <Rows rows={t.openSoon} label="Open in the next 48 hours" />
          </Section>
          <Section id="today-approvals" title="Waiting for approval" icon={Inbox} count={t.approvals.reduce((n, a) => n + a.count, 0)} empty="Nothing is waiting for you to approve.">
            <ul className="divide-y text-sm" aria-label="Waiting for approval">
              {t.approvals.map((a) => (
                <li key={a.key} className="flex items-center justify-between py-row first:pt-0 last:pb-0">
                  <Link to={a.link} className="font-medium hover:underline">
                    {a.label}
                  </Link>
                  <Badge variant="secondary">{a.count}</Badge>
                </li>
              ))}
            </ul>
          </Section>
          <Section id="today-stale" title="Waiting over 2 days" icon={Hourglass} count={t.stale.length} empty="Nothing has waited over 2 days.">
            <ul className="divide-y text-sm" aria-label="Waiting over 2 days">
              {t.stale.map((s) => (
                <li key={s.key} className="py-row first:pt-0 last:pb-0">
                  <Link to={s.link} className="font-medium hover:underline">
                    {s.title}
                  </Link>
                  <p className="text-muted-foreground text-xs">
                    Waiting {s.waited}
                    {s.stage === 2 ? " · senior managers told" : ""}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
          <Section id="today-notes" title="Day notes and ops log" icon={NotebookPen} count={t.dayNotes.length} empty="No notes for today. Add one on the Calendar's day view.">
            <Rows rows={t.dayNotes} label="Day notes and ops log" />
          </Section>
          <Section id="today-unusual" title="Unusual patterns" icon={TrendingUp} count={t.unusual.length} empty="No unusual call-out or lateness patterns in the last two weeks.">
            <ul className="divide-y text-sm" aria-label="Unusual patterns">
              {t.unusual.map((u) => (
                <li key={u.id} className="flex items-start gap-stack py-row first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <Link to={u.link} className="font-medium hover:underline">
                      {u.subjectName}
                    </Link>
                    <p className="text-muted-foreground text-xs">{u.sentence}</p>
                  </div>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Dismiss: ${u.sentence}`} onClick={() => dismiss.mutate(u.id)}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          </Section>
          <Section id="today-mentions" title="Mentions" icon={AtSign} count={t.mentions.length} empty="Nobody has @mentioned you this week.">
            <ul className="divide-y text-sm" aria-label="Mentions">
              {t.mentions.map((m) => (
                <li key={m.id} className="py-row first:pt-0 last:pb-0">
                  <Link to={m.link} className="font-medium hover:underline">
                    {m.byName} · {m.where === "chat" ? "Chat" : m.where === "task" ? "Task" : "Shift comment"}
                  </Link>
                  <p className="text-muted-foreground text-xs break-words">
                    {m.excerpt} · {timeAgo(m.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )}
    </div>
  );
}
