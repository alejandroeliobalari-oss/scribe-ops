/**
 * Coverage > On call (CHF1, SEN5, docs/adr/0047). The weekly on-call rota per Division, with Repeat,
 * and each chief's backup for days off. Outside office hours, call-outs and urgent notices about a
 * Division's shifts go to its on-call chief first; on a chief's day off their backup covers them.
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, CalendarOff, Moon, Repeat2, X } from "lucide-react";
import { addDays, formatShiftDay, onCallDateAt, startOfWeek, type BackupRow, type ChiefOpsSettings, type OnCallWeek } from "@scribe-ops/shared";
import { SectionHeader } from "@/components/placeholder-page";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, NumberField } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { seesAllDivisions } from "@scribe-ops/shared";
import { chiefOpsError, useBackups, useChiefOpsActions, useChiefOpsSettings, useOnCallWeek } from "./api";
import { orgToday, orgZone } from "@/lib/org-zone";

const MIXED = "__mixed";
const dayName = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
const shortDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const clock = (hhmm: string) => new Date(`2000-01-01T${hhmm}:00`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** "Mon to Fri, 8:00 AM to 5:00 PM": office hours in words. */
export function officeHoursText(s: Pick<ChiefOpsSettings, "officeStart" | "officeEnd" | "officeDays">): string {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const days = [...s.officeDays].sort();
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1);
  const dayText = !days.length ? "No office days" : run ? `${names[days[0]!]} to ${names[days[days.length - 1]!]}` : days.map((d) => names[d]).join(", ");
  return `${dayText}, ${clock(s.officeStart)} to ${clock(s.officeEnd)}`;
}

export function OnCallTab() {
  const [week, setWeek] = useState(() => startOfWeek(orgToday()));
  const q = useOnCallWeek(week);
  const settings = useChiefOpsSettings();
  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-labelledby="on-call-rota">
        <SectionHeader
          id="on-call-rota"
          title="On-call rota"
          description={
            <>
              Who answers outside office hours{settings.data ? ` (${officeHoursText(settings.data)})` : ""}. Call-outs and urgent notices about a division's shifts go to its on-call chief first; its other chiefs get a quiet copy, and an urgent one if
              the call-out is still waiting after {settings.data?.onCallFirstMinutes ?? 15} minutes. Each day covers that evening and the night after.
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-inner">
          <Button size="sm" variant="outline" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">
            <ChevronLeft />
          </Button>
          <span className="min-w-40 text-center text-sm font-medium tabular-nums" aria-live="polite">
            Week of {shortDay(week)}
          </span>
          <Button size="sm" variant="outline" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">
            <ChevronRight />
          </Button>
          {week !== startOfWeek(orgToday()) && (
            <Button size="sm" variant="ghost" onClick={() => setWeek(startOfWeek(orgToday()))}>
              This week
            </Button>
          )}
        </div>
        {q.isError ? <QueryError onRetry={() => q.refetch()} /> : !q.data || !settings.data ? <Skeleton className="h-48" /> : <RotaGrid data={q.data} settings={settings.data} />}
      </section>
      <BackupsCard />
    </div>
  );
}

function RotaGrid({ data, settings }: { data: OnCallWeek; settings: ChiefOpsSettings }) {
  const { setOnCall } = useChiefOpsActions();
  const toast = useToast();
  const [same, setSame] = useState(data.divisions.length > 1 && data.divisions.length <= 3);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const days = Array.from({ length: 7 }, (_, i) => addDays(data.weekStart, i));
  const tonight = onCallDateAt(new Date(), settings, orgZone()) ?? orgToday();
  const cell = (date: string, divisionId: string) => data.entries.find((e) => e.date === date && e.divisionId === divisionId);
  const canCover = (divisionIds: string[]) => data.people.filter((p) => p.senior || divisionIds.every((id) => p.divisionIds.includes(id)));
  const save = (date: string, divisionIds: string[], userId: string) =>
    setOnCall.mutate(
      { dates: [date], divisionIds, userId: userId || null },
      { onSuccess: () => toast(userId ? `${data.people.find((p) => p.userId === userId)?.name ?? "They"} is on call ${dayName(date)}.` : `Cleared ${dayName(date)}.`) },
    );
  if (!data.divisions.length) return <p className="text-muted-foreground text-sm">You don't look after any divisions yet, so there's no rota to set.</p>;
  const error = chiefOpsError(setOnCall.error);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-stack">
        {data.divisions.length > 1 ? (
          <div className="flex items-center gap-inner text-sm">
            <Checkbox id="on-call-same" checked={same} onChange={(e) => setSame(e.target.checked)} />
            <Label htmlFor="on-call-same" className="font-normal">
              Same person for all {data.divisions.length} divisions
            </Label>
          </div>
        ) : (
          <span />
        )}
        <Button size="sm" variant="outline" onClick={() => setRepeatOpen(true)} disabled={!data.entries.length}>
          <Repeat2 /> Repeat this week
        </Button>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
      <ol className="grid gap-stack sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-7" aria-label={`On-call rota, week of ${shortDay(data.weekStart)}`}>
        {days.map((date) => {
          const groups = same ? [{ key: "all", label: "All divisions", ids: data.divisions.map((x) => x.id) }] : data.divisions.map((x) => ({ key: x.id, label: x.name, ids: [x.id] }));
          const now = date === tonight;
          return (
            <li key={date} className={cn("bg-card space-y-2 rounded-card border p-3", now && "border-brand/50 selected")}>
              <div className="flex items-center justify-between gap-inner text-sm font-medium">
                <span>{shortDay(date)}</span>
                {now && (
                  <Badge variant="brand">
                    <Moon /> {onCallDateAt(new Date(), settings, orgZone()) ? "Now" : "Tonight"}
                  </Badge>
                )}
              </div>
              {groups.map((g) => {
                const values = g.ids.map((id) => cell(date, id)?.userId ?? "");
                const value = values.every((v) => v === values[0]) ? values[0]! : MIXED;
                const people = canCover(g.ids);
                const id = `oncall-${date}-${g.key}`;
                return (
                  <div key={g.key} className="space-y-1">
                    <Label htmlFor={id} className="text-muted-foreground text-xs font-normal">
                      {g.label}
                      <span className="sr-only">, {dayName(date)}</span>
                    </Label>
                    <NativeSelect id={id} className="w-full" value={value} disabled={setOnCall.isPending} onChange={(e) => e.target.value !== MIXED && save(date, g.ids, e.target.value)}>
                      {value === MIXED && <NativeSelectOption value={MIXED}>Different people</NativeSelectOption>}
                      <NativeSelectOption value="">Nobody</NativeSelectOption>
                      {people.map((p) => (
                        <NativeSelectOption key={p.userId} value={p.userId}>
                          {p.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                );
              })}
            </li>
          );
        })}
      </ol>
      <p className="text-muted-foreground text-xs">Nobody on call for a division means urgent notices go to all its chiefs at once, as before. Chiefs can be on call for divisions they look after; senior managers for any.</p>
      {repeatOpen && <RepeatDialog weekStart={data.weekStart} onClose={() => setRepeatOpen(false)} />}
    </div>
  );
}

function RepeatDialog({ weekStart, onClose }: { weekStart: string; onClose: () => void }) {
  const { repeatOnCall } = useChiefOpsActions();
  const toast = useToast();
  const [weeks, setWeeks] = useState<number | "">(4);
  const [overwrite, setOverwrite] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md" aria-labelledby="repeat-on-call-title">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!weeks) return;
          repeatOnCall.mutate(
            { weekStart, weeks, divisionIds: [], overwrite },
            {
              onSuccess: (r) => {
                toast(r.copied ? `Copied to the next ${weeks} week${weeks === 1 ? "" : "s"}.` : "Nothing to copy: those weeks were already filled.");
                onClose();
              },
            },
          );
        }}
      >
        <DialogHeader>
          <DialogTitle id="repeat-on-call-title">Repeat this week</DialogTitle>
          <DialogDescription>Copy the week of {shortDay(weekStart)} to the weeks after it, day by day.</DialogDescription>
        </DialogHeader>
        <Field label="How many weeks">
          <NumberField className="w-32" unit="weeks" min={1} max={12} value={weeks} onValueChange={setWeeks} />
        </Field>
        <div className="flex items-center gap-inner text-sm">
          <Checkbox id="repeat-overwrite" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
          <Label htmlFor="repeat-overwrite" className="font-normal">
            Replace days that are already set
          </Label>
        </div>
        {repeatOnCall.error && <p className="text-destructive text-sm">{chiefOpsError(repeatOnCall.error)}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={repeatOnCall.isPending} disabled={!weeks}>
            Repeat
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

// ---- Backups on days off (SEN5) --------------------------------------------

export function BackupsCard() {
  const q = useBackups();
  const week = useOnCallWeek(startOfWeek(orgToday()));
  const me = useMe();
  const senior = seesAllDivisions(me.role);
  const managers = useMemo(() => week.data?.people ?? [], [week.data]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Backup on days off</CardTitle>
        <CardDescription>
          {senior ? "Each chief's backup. " : "Your backup. "}On a day off (marked here, or approved time off on your own scribe record) your backup gets your call-outs, requests and notifications, and sees your divisions, without anyone
          setting it up that day.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isError && <QueryError onRetry={() => q.refetch()} />}
        {!q.data ? <Skeleton className="h-16" /> : q.data.length === 0 ? <p className="text-muted-foreground text-sm">No chiefs on the team yet.</p> : q.data.map((r) => <BackupLine key={r.userId} row={r} managers={managers} self={r.userId === me.userId} />)}
      </CardContent>
    </Card>
  );
}

function BackupLine({ row, managers, self }: { row: BackupRow; managers: OnCallWeek["people"]; self: boolean }) {
  const { setBackup, setDaysOff } = useChiefOpsActions();
  const toast = useToast();
  const [marking, setMarking] = useState(false);
  const id = `backup-${row.userId}`;
  const forUser = self ? {} : { userId: row.userId };
  const error = chiefOpsError(setBackup.error ?? setDaysOff.error);
  return (
    <div className="space-y-2 border-b pb-3 last:border-b-0 last:pb-0">
      <div className="flex flex-wrap items-end gap-stack">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-inner font-medium">
            {self ? `${row.name} (you)` : row.name}
            {row.offToday && <Badge variant="attention">Off today{row.backupName ? `, ${row.backupName.split(" ")[0]} covering` : ", no backup"}</Badge>}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor={id} className="text-muted-foreground text-xs font-normal">
            Backup<span className="sr-only"> for {row.name}</span>
          </Label>
          <NativeSelect
            id={id}
            className="w-52"
            value={row.backupUserId ?? ""}
            disabled={setBackup.isPending}
            onChange={(e) => setBackup.mutate({ ...forUser, backupUserId: e.target.value || null }, { onSuccess: () => toast(e.target.value ? "Backup saved." : "Backup removed.") })}
          >
            <NativeSelectOption value="">No backup</NativeSelectOption>
            {managers
              .filter((m) => m.userId !== row.userId)
              .map((m) => (
                <NativeSelectOption key={m.userId} value={m.userId}>
                  {m.name}
                </NativeSelectOption>
              ))}
          </NativeSelect>
        </div>
        <Button size="sm" variant="outline" onClick={() => setMarking(true)}>
          <CalendarOff /> Mark days off
        </Button>
      </div>
      {row.daysOff.length > 0 && (
        <ul className="flex flex-wrap gap-inner" aria-label={`Days off coming up for ${row.name}`}>
          {row.daysOff.slice(0, 12).map((d) => (
            <li key={d.date}>
              <Badge variant="outline" className="gap-1">
                {formatShiftDay(`${d.date}T12:00:00Z`, "UTC")}
                {d.source === "time_off" ? (
                  <span className="text-muted-foreground">· time off</span>
                ) : (
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground -mr-1 inline-flex size-5 items-center justify-center rounded-full"
                    aria-label={`Remove day off ${d.date}`}
                    onClick={() => setDaysOff.mutate({ ...forUser, dates: [d.date], off: false })}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                )}
              </Badge>
            </li>
          ))}
          {row.daysOff.length > 12 && <li className="text-muted-foreground text-xs">and {row.daysOff.length - 12} more</li>}
        </ul>
      )}
      {!row.backupUserId && row.daysOff.length > 0 && <p className="text-warning-foreground text-xs">Days off are set but nobody is named as backup, so nothing is passed on.</p>}
      {error && <p className="text-destructive text-sm">{error}</p>}
      {marking && <DaysOffDialog name={self ? "you" : row.name} onSave={(dates) => setDaysOff.mutateAsync({ ...forUser, dates, off: true })} onClose={() => setMarking(false)} />}
    </div>
  );
}

function DaysOffDialog({ name, onSave, onClose }: { name: string; onSave: (dates: string[]) => Promise<unknown>; onClose: () => void }) {
  const today = orgToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const dates: string[] = [];
  for (let d = from; d <= to && dates.length < 31; d = addDays(d, 1)) dates.push(d);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md" aria-labelledby="days-off-title">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSave(dates);
            toast(`${dates.length} day${dates.length === 1 ? "" : "s"} off marked.`);
            onClose();
          } catch (err) {
            setError(chiefOpsError(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle id="days-off-title">Mark days off</DialogTitle>
          <DialogDescription>Days {name === "you" ? "you're" : `${name} is`} off. The backup covers each one automatically.</DialogDescription>
        </DialogHeader>
        <Field label="From">
          <DateField value={from} min={today} onValueChange={(v) => (setFrom(v), v > to && setTo(v))} />
        </Field>
        <Field label="To" hint="Up to 31 days at a time.">
          <DateField value={to} min={from} max={addDays(from, 30)} onValueChange={setTo} />
        </Field>
        {error && <p className="text-destructive text-sm">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!dates.length}>
            Mark {dates.length} day{dates.length === 1 ? "" : "s"} off
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
