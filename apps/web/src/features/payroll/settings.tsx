/**
 * Settings for workstream 4, round two (docs/adr/0028):
 * - Attendance rules: early clock-in guard (TIM7), missing clock-out nudge (TIM2), attendance points (TIM5).
 * - Pay holidays (TIM4), also the busy dates for advance-notice reminders (OFF3).
 * - Time off planning: advance reminders (OFF3) and the Workday leave steps (OFF4).
 * - Time card reminders before the pay period cutoff (moved from the Time cards page, CVG15).
 */
import { useEffect, useState } from "react";
import { CalendarPlus, Trash2 } from "lucide-react";
import { EARLY_CLOCK_IN_LABELS, EARLY_CLOCK_IN_RULES, type AttendancePolicy, type PayPeriodCutoff, type TimeCardSettings, type TimeOffPlanning, dateFormat } from "@scribe-ops/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { api, del, get } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { formatDay } from "@/features/calendar/lib";
import { errText } from "@/features/people/scribe-panel";
import { post, useAct } from "@/features/attendance/api";
import { put, useAttendancePolicy, usePayHolidays, useTimeOffPlanning } from "./api";
import { orgZoneShort } from "@/lib/org-zone";

function Num({ id, label, value, onChange, suffix, step = 1 }: { id: string; label: string; value: number; onChange: (n: number) => void; suffix: string; step?: number }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-stack">
        <Input id={id} type="number" min={0} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-24" />
        <span className="text-muted-foreground text-sm">{suffix}</span>
      </div>
    </div>
  );
}

/** Early clock-ins, the forgot-to-clock-out nudge and attendance points. */
export function AttendancePolicyCard() {
  const q = useAttendancePolicy();
  const toast = useToast();
  const [p, setP] = useState<AttendancePolicy | null>(null);
  useEffect(() => {
    if (q.data) setP(q.data);
  }, [q.data]);
  const save = useAct((body: AttendancePolicy) => put("/api/payroll/policy", body), ["time_card", "shift"]);
  if (!p) return null;
  const set = (patch: Partial<AttendancePolicy>) => setP({ ...p, ...patch });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Early clock-ins, clock-outs and points</CardTitle>
        <CardDescription>The early window is "Can clock in early by" above. Attendance points are optional and only managers see them.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="pol-early">Clocking in earlier than the window</Label>
          <NativeSelect id="pol-early" value={p.earlyClockIn} onChange={(e) => set({ earlyClockIn: e.target.value as AttendancePolicy["earlyClockIn"] })} className="max-w-md">
            {EARLY_CLOCK_IN_RULES.map((r) => (
              <option key={r} value={r}>
                {EARLY_CLOCK_IN_LABELS[r]}
              </option>
            ))}
          </NativeSelect>
          <p className="text-muted-foreground text-xs">Flagged clock-ins show as Early on Attendance. Hours still count from the clock-in, so check them before payroll.</p>
        </div>
        <Num id="pol-nudge" label="Ask a scribe still clocked in after the shift ends" value={p.clockOutNudgeMinutes} onChange={(n) => set({ clockOutNudgeMinutes: n })} suffix="minutes after" />
        <div className="space-y-3 rounded-card border p-3">
          <div className="flex items-center gap-stack">
            <Switch id="pol-points" checked={p.pointsEnabled} onCheckedChange={(v) => set({ pointsEnabled: v })} />
            <Label htmlFor="pol-points">Use attendance points</Label>
          </div>
          {p.pointsEnabled && (
            <div className="grid gap-group sm:grid-cols-2 lg:grid-cols-3">
              <Num id="pol-late" label="Late" value={p.pointsLate} onChange={(n) => set({ pointsLate: n })} suffix="points" step={0.5} />
              <Num id="pol-noshow" label="No-show" value={p.pointsNoShow} onChange={(n) => set({ pointsNoShow: n })} suffix="points" step={0.5} />
              <Num id="pol-callout" label="Call-out" value={p.pointsCallOut} onChange={(n) => set({ pointsCallOut: n })} suffix="points" step={0.5} />
              <Num id="pol-roll" label="Points roll off after" value={p.pointsRollOffMonths} onChange={(n) => set({ pointsRollOffMonths: n })} suffix="months" />
              <Num id="pol-alert" label="Tell senior managers at" value={p.pointsAlertAt} onChange={(n) => set({ pointsAlertAt: n })} suffix="points (0 = never)" step={0.5} />
            </div>
          )}
          <p className="text-muted-foreground text-xs">Excused absences don't count. Set a kind to 0 points to leave it out.</p>
        </div>
        <Button onClick={() => save.mutate(p, { onSuccess: () => toast("Attendance rules saved."), onError: (e) => toast(errText(e)) })} loading={save.isPending}>
          Save
        </Button>
      </CardContent>
    </Card>
  );
}

/** Pay holidays: hours on these days are flagged on the timesheet (TIM4) and they drive advance reminders (OFF3). */
export function PayHolidaysCard() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const q = usePayHolidays(year);
  const toast = useToast();
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const add = useAct((body: { date: string; name: string }) => post("/api/payroll/holidays", body), ["time_card"]);
  const addUs = useAct((y: number) => post<{ added: number }>("/api/payroll/holidays/us", { year: y }), ["time_card"]);
  const remove = useAct((id: string) => del(`/api/payroll/holidays/${id}`), ["time_card"]);
  const list = (q.data ?? []).filter((h) => h.date.startsWith(String(year)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pay holidays</CardTitle>
        <CardDescription>
          Hours worked on these days are flagged as holiday hours on the timesheet and its export. Scribes are also reminded to ask early for time off around them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-stack">
          <Button size="sm" variant="outline" onClick={() => setYear(year - 1)}>
            {year - 1}
          </Button>
          <span className="font-medium tabular-nums">{year}</span>
          <Button size="sm" variant="outline" onClick={() => setYear(year + 1)}>
            {year + 1}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={addUs.isPending}
            onClick={() => addUs.mutate(year, { onSuccess: (r) => toast(r.added ? `Added ${r.added} US holidays for ${year}.` : "Those holidays are already on the list."), onError: (e) => toast(errText(e)) })}
          >
            <CalendarPlus /> Add US holidays for {year}
          </Button>
        </div>
        {list.length ? (
          <ul className="divide-y rounded-card border">
            {list.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-stack px-3 py-row text-sm">
                <span>
                  <span className="tabular-nums">{formatDay(h.date)}</span> · {h.name}
                </span>
                <Button size="icon" variant="ghost" aria-label={`Remove ${h.name}`} onClick={() => remove.mutate(h.id, { onError: (e) => toast(errText(e)) })}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">No pay holidays in {year} yet.</p>
        )}
        <form
          className="flex flex-wrap items-end gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!date || !name.trim()) return;
            add.mutate({ date, name: name.trim() }, { onSuccess: () => (setDate(""), setName("")), onError: (err) => toast(errText(err)) });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="hol-date">Date</Label>
            <Input id="hol-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
          </div>
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor="hol-name">Name</Label>
            <Input id="hol-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Day after Thanksgiving" />
          </div>
          <Button type="submit" variant="outline" disabled={!date || !name.trim()} loading={add.isPending}>
            Add holiday
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** Advance-notice reminders (OFF3) and the Workday leave steps (OFF4). */
export function TimeOffPlanningCard() {
  const q = useTimeOffPlanning();
  const toast = useToast();
  const [p, setP] = useState<TimeOffPlanning | null>(null);
  useEffect(() => {
    if (q.data) setP(q.data);
  }, [q.data]);
  const save = useAct((body: TimeOffPlanning) => put("/api/time-off/planning", body), ["time_off"]);
  if (!p) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reminders and leaves of absence</CardTitle>
        <CardDescription>
          Before each pay holiday and blackout date, scribes are reminded while asking still counts as Advance notice. Requests of 30 days or more are leaves: scribes see the Workday steps below.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Num id="plan-days" label="Remind scribes this long before the Advance deadline" value={p.advanceReminderDays} onChange={(n) => setP({ ...p, advanceReminderDays: n })} suffix="days (0 = off)" />
        <div className="space-y-1">
          <Label htmlFor="plan-steps">Workday leave steps (one per line)</Label>
          <NoPatientInfo value={p.leaveSteps} />
          <Textarea id="plan-steps" rows={5} maxLength={1500} value={p.leaveSteps} onChange={(e) => setP({ ...p, leaveSteps: e.target.value })} />
        </div>
        <Button onClick={() => save.mutate(p, { onSuccess: () => toast("Leave plan saved."), onError: (e) => toast(errText(e)) })} loading={save.isPending}>
          Save
        </Button>
      </CardContent>
    </Card>
  );
}

const hm = (t: string) => dateFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(`2000-01-01T${t}:00Z`));

const DAY_CHOICES = [
  [3, "3 days before"],
  [2, "2 days before"],
  [1, "The day before"],
  [0, "The day it closes"],
] as const;

/**
 * Settings > Time card reminders (moved from the Time cards page, CVG15): when scribes who worked
 * the pay period are reminded to send corrections before its 11:59 PM cutoff.
 */
export function TimeCardRemindersCard() {
  const canEdit = useCan("settings");
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: liveKey("time_card", "settings"), queryFn: () => get<TimeCardSettings & { period: PayPeriodCutoff }>("/api/time-cards/settings") });
  const [f, setF] = useState<TimeCardSettings | null>(null);
  useEffect(() => {
    if (q.data) setF({ reminderDaysBefore: q.data.reminderDaysBefore, reminderHour: q.data.reminderHour });
  }, [q.data]);
  const save = useMutation({
    mutationFn: (v: TimeCardSettings) => api<TimeCardSettings>("/api/time-cards/settings", { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: () => toast("Reminders saved."),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_card"] }),
  });
  if (!f) return null;
  const toggle = (d: number, on: boolean) => setF({ ...f, reminderDaysBefore: on ? [...f.reminderDaysBefore, d] : f.reminderDaysBefore.filter((x) => x !== d) });
  return (
    <Card id="time-card-reminders" className="scroll-mt-6">
      <CardHeader>
        <CardTitle>Time card reminders</CardTitle>
        <CardDescription>
          Scribes who worked this pay period get a notification to send any corrections before 11:59 pm on its last day. The pay period itself is set in
          Settings, under Time off rules.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(f);
          }}
        >
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium">Remind scribes</legend>
            {DAY_CHOICES.map(([d, l]) => (
              <Label key={d} className="flex min-h-11 items-center gap-stack font-normal">
                <Checkbox disabled={!canEdit} checked={f.reminderDaysBefore.includes(d)} onChange={(e) => toggle(d, e.target.checked)} />
                {l}
              </Label>
            ))}
          </fieldset>
          <div className="max-w-56 space-y-1">
            <Label htmlFor="tc-hour">At</Label>
            <NativeSelect id="tc-hour" className="w-full" disabled={!canEdit} value={f.reminderHour} onChange={(e) => setF({ ...f, reminderHour: Number(e.target.value) })}>
              {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                <option key={h} value={h}>
                  {hm(`${String(h).padStart(2, "0")}:00`)} ({orgZoneShort()})
                </option>
              ))}
            </NativeSelect>
          </div>
          {canEdit && (
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
