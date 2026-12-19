/**
 * Settings > Attendance (workstream 7, docs/adr/0019): how clock-in checks location, timing rules,
 * clock-in types (Time Codes) with their Workday codes, Site locations, and the requirements list.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LocateFixed, Plus, Trash2 } from "lucide-react";
import {
  CLOCK_IN_MODES,
  CLOCK_IN_MODE_LABELS,
  type AttendanceSettings,
  type CalendarLookups,
  type RequirementType,
  type TimeCode,
} from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { api, del, get, patch } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { useFlag } from "@/lib/flags";
import { useCan } from "@/lib/auth";
import { post, useAct, useAttendanceSettings, useRequirements, useTimeCodes } from "./api";
import { errText } from "@/features/people/scribe-panel";
import { AttendancePolicyCard, PayHolidaysCard } from "@/features/payroll/settings";

const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

export function AttendanceSettingsSection() {
  const attendance = useFlag("attendance");
  const people = useFlag("people_tools");
  if (!attendance && !people) return null;
  return (
    <section className="space-y-4">
      <h2 id="attendance" className="scroll-mt-6 text-title-section font-semibold">
        Attendance and people
      </h2>
      {attendance && <ClockRules />}
      {attendance && <AttendancePolicyCard />}
      {attendance && <PayHolidaysCard />}
      {attendance && <TimeCodes />}
      {attendance && <SiteLocations />}
      {people && <RequirementTypes />}
    </section>
  );
}

function NumberField({ id, label, value, onChange, suffix }: { id: string; label: string; value: number; onChange: (n: number) => void; suffix: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-stack">
        <Input id={id} type="number" min={0} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-24" />
        <span className="text-muted-foreground text-sm">{suffix}</span>
      </div>
    </div>
  );
}

function ClockRules() {
  const q = useAttendanceSettings();
  const toast = useToast();
  const [s, setS] = useState<AttendanceSettings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  const save = useAct((body: AttendanceSettings) => put("/api/attendance/settings", body), ["schedule_settings"]);
  if (!s) return null;
  const set = (patch: Partial<AttendanceSettings>) => setS({ ...s, ...patch });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Clock in and out</CardTitle>
        <CardDescription>Precharting shifts and clock-in types without a location check can be clocked from anywhere. Only the distance from the site is kept, never where the phone was.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="att-mode">Location</Label>
          <NativeSelect id="att-mode" value={s.clockInMode} onChange={(e) => set({ clockInMode: e.target.value as AttendanceSettings["clockInMode"] })} className="max-w-sm">
            {CLOCK_IN_MODES.map((m) => (
              <option key={m} value={m}>
                {CLOCK_IN_MODE_LABELS[m]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-group sm:grid-cols-2 lg:grid-cols-3">
          <NumberField id="att-radius" label="Counts as at the site within" value={s.radiusMeters} onChange={(n) => set({ radiusMeters: n })} suffix="meters" />
          <NumberField id="att-early" label="Can clock in early by" value={s.earlyMinutes} onChange={(n) => set({ earlyMinutes: n })} suffix="minutes" />
          <NumberField id="att-grace" label="Late after" value={s.lateGraceMinutes} onChange={(n) => set({ lateGraceMinutes: n })} suffix="minutes" />
          <NumberField id="att-missing" label="Tell the chief if not clocked in after" value={s.missingAfterMinutes} onChange={(n) => set({ missingAfterMinutes: n })} suffix="minutes" />
          <NumberField id="att-recon" label="Review hours off the schedule by more than" value={s.reconcileMinutes} onChange={(n) => set({ reconcileMinutes: n })} suffix="minutes" />
          <NumberField id="att-prob" label="Probation review after" value={s.probationDays} onChange={(n) => set({ probationDays: n })} suffix="days" />
          <NumberField id="att-stall" label="Onboarding stalled after" value={s.stalledDays} onChange={(n) => set({ stalledDays: n })} suffix="days in a stage" />
        </div>
        <div className="flex items-center gap-stack">
          <Switch id="att-free" checked={s.freeClockApproval} onCheckedChange={(v) => set({ freeClockApproval: v })} />
          <Label htmlFor="att-free">Clock-ins with no shift wait for approval before they count</Label>
        </div>
        <Button onClick={() => save.mutate(s, { onSuccess: () => toast("Attendance settings saved."), onError: (e) => toast(errText(e)) })} disabled={save.isPending}>
          Save
        </Button>
      </CardContent>
    </Card>
  );
}

function TimeCodes() {
  const q = useTimeCodes();
  const toast = useToast();
  const lookups = useQuery({ queryKey: liveKey("provider", "lookups"), queryFn: () => get<CalendarLookups>("/api/shifts/lookups") });
  const providers = lookups.data?.providers ?? [];
  const add = useAct(() => post("/api/attendance/time-codes", { name: "New clock-in type", workdayCode: null, kind: "free", forTraining: false, checkLocation: false, providerIds: [], active: true }), ["schedule_settings"]);
  const edit = useAct(({ id, body }: { id: string; body: Partial<TimeCode> }) => patch(`/api/attendance/time-codes/${id}`, body), ["schedule_settings"]);
  const remove = useAct((id: string) => del(`/api/attendance/time-codes/${id}`), ["schedule_settings"]);
  const onErr = { onError: (e: unknown) => toast(errText(e)) };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Clock-in types</CardTitle>
        <CardDescription>
          "With a shift" types are picked for scheduled shifts (the training one for training shifts). "Any time" types are for staff meetings, compliance training and the like. The Workday code
          goes into the payroll export.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {(q.data ?? []).map((c) => (
          <div key={c.id} className="space-y-2 rounded-control border p-3">
            <div className="flex flex-wrap items-end gap-stack">
              <div className="min-w-40 flex-1 space-y-1">
                <Label htmlFor={`tc-name-${c.id}`}>Name</Label>
                <Input id={`tc-name-${c.id}`} defaultValue={c.name} onBlur={(e) => e.target.value !== c.name && edit.mutate({ id: c.id, body: { name: e.target.value } }, onErr)} />
              </div>
              <div className="w-32 space-y-1">
                <Label htmlFor={`tc-wd-${c.id}`}>Workday code</Label>
                <Input id={`tc-wd-${c.id}`} defaultValue={c.workdayCode ?? ""} onBlur={(e) => e.target.value !== (c.workdayCode ?? "") && edit.mutate({ id: c.id, body: { workdayCode: e.target.value || null } }, onErr)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`tc-kind-${c.id}`}>Used</Label>
                <NativeSelect
                  id={`tc-kind-${c.id}`}
                  value={c.kind === "free" ? "free" : c.forTraining ? "training" : "shift"}
                  onChange={(e) => edit.mutate({ id: c.id, body: e.target.value === "free" ? { kind: "free", forTraining: false } : { kind: "shift", forTraining: e.target.value === "training" } }, onErr)}
                >
                  <option value="shift">With a regular shift</option>
                  <option value="training">With a training shift</option>
                  <option value="free">Any time, no shift</option>
                </NativeSelect>
              </div>
              <Button size="icon" variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => remove.mutate(c.id, onErr)}>
                <Trash2 />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-group text-sm">
              <label className="flex items-center gap-stack">
                <Switch checked={c.checkLocation} onCheckedChange={(v) => edit.mutate({ id: c.id, body: { checkLocation: v } }, onErr)} aria-label={`Check location for ${c.name}`} />
                Check location
              </label>
              <label className="flex items-center gap-stack">
                <Switch checked={c.active} onCheckedChange={(v) => edit.mutate({ id: c.id, body: { active: v } }, onErr)} aria-label={`${c.name} in use`} />
                In use
              </label>
              <div className="flex items-center gap-stack">
                <Label htmlFor={`tc-prov-${c.id}`} className="font-normal">
                  Providers
                </Label>
                <NativeSelect
                  id={`tc-prov-${c.id}`}
                  value=""
                  onChange={(e) => e.target.value && edit.mutate({ id: c.id, body: { providerIds: [...c.providerIds, e.target.value] } }, onErr)}
                  className="h-8 w-44 text-xs"
                >
                  <option value="">{c.providerIds.length ? "Add a provider…" : "Any provider (limit…)"}</option>
                  {providers
                    .filter((p) => !c.providerIds.includes(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </NativeSelect>
                {c.providerIds.map((id) => (
                  <Badge key={id} variant="secondary">
                    {providers.find((p) => p.id === id)?.name ?? "Provider"}
                    <button type="button" aria-label="Remove provider" className="ml-0.5" onClick={() => edit.mutate({ id: c.id, body: { providerIds: c.providerIds.filter((x) => x !== id) } }, onErr)}>
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => add.mutate(undefined, onErr)}>
          <Plus /> Add a clock-in type
        </Button>
      </CardContent>
    </Card>
  );
}

function SiteLocations() {
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const sites = useQuery({ queryKey: liveKey("site", "locations"), queryFn: () => get<{ id: string; name: string; address: string | null; latitude: number | null; longitude: number | null }[]>("/api/sites") });
  const save = useAct(({ id, body }: { id: string; body: unknown }) => put(`/api/attendance/sites/${id}/location`, body), ["site"]);
  const [busy, setBusy] = useState<string | null>(null);
  const here = (id: string) => {
    if (!navigator.geolocation) return toast("This browser can't share its location.");
    setBusy(id);
    navigator.geolocation.getCurrentPosition(
      (p) => save.mutate({ id, body: { latitude: p.coords.latitude, longitude: p.coords.longitude } }, { onSuccess: () => toast("Site location saved."), onSettled: () => setBusy(null) }),
      () => (setBusy(null), toast("Couldn't get your location. Allow location for Roster and try again.")),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Site locations</CardTitle>
        <CardDescription>Clock-in compares the phone to these. Stand at the site's entrance and tap "Use where I am", or type the coordinates from a map. Sites without one are never flagged.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {(sites.data ?? []).map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-stack rounded-control border px-3 py-2 text-sm">
            <div className="min-w-40 flex-1">
              <div className="font-medium">{s.name}</div>
              <div className="text-muted-foreground text-xs">{s.latitude != null ? `${s.latitude.toFixed(5)}, ${s.longitude?.toFixed(5)}` : "No location"}</div>
            </div>
            {canEdit && (
              <>
                <Input
                  aria-label={`${s.name} coordinates`}
                  placeholder="lat, long"
                  className="w-48"
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    const [lat, lng] = (e.target as HTMLInputElement).value.split(",").map((x) => Number(x.trim()));
                    if (Number.isFinite(lat) && Number.isFinite(lng)) save.mutate({ id: s.id, body: { latitude: lat, longitude: lng } }, { onSuccess: () => toast("Site location saved."), onError: (err) => toast(errText(err)) });
                    else toast("Type it as latitude, longitude, e.g. 40.7128, -74.0060.");
                  }}
                />
                <Button size="sm" variant="outline" disabled={busy === s.id} onClick={() => here(s.id)}>
                  <LocateFixed /> Use where I am
                </Button>
                {s.latitude != null && (
                  <Button size="sm" variant="ghost" onClick={() => save.mutate({ id: s.id, body: { clear: true } })}>
                    Clear
                  </Button>
                )}
              </>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function RequirementTypes() {
  const q = useRequirements();
  const toast = useToast();
  const add = useAct(() => post("/api/people/requirement-types", { name: "New credential", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: false }), ["scribe"]);
  const edit = useAct(({ id, body }: { id: string; body: Partial<RequirementType> }) => patch(`/api/people/requirement-types/${id}`, body), ["scribe"]);
  const remove = useAct((id: string) => del(`/api/people/requirement-types/${id}`), ["scribe"]);
  const onErr = { onError: (e: unknown) => toast(errText(e)) };
  return (
    <Card>
      <CardHeader>
        <CardTitle id="credentials">Credentials</CardTitle>
        <CardDescription>
          Badges, trainings, screenings and licences scribes keep current: when each expires, how many days ahead Roster warns, and whether scribes add it
          themselves. A scribe's own entry counts only after a manager approves it. Roster stores names, dates and the document only, never results or
          health details.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {(q.data?.types ?? []).map((t) => (
          <div key={t.id} className="flex flex-wrap items-end gap-stack rounded-control border p-3">
            <div className="min-w-40 flex-1 space-y-1">
              <Label htmlFor={`rt-name-${t.id}`}>Name</Label>
              <Input id={`rt-name-${t.id}`} defaultValue={t.name} onBlur={(e) => e.target.value !== t.name && edit.mutate({ id: t.id, body: { name: e.target.value } }, onErr)} />
            </div>
            <div className="w-36 space-y-1">
              <Label htmlFor={`rt-renew-${t.id}`}>Renew every (months)</Label>
              <Input
                id={`rt-renew-${t.id}`}
                type="number"
                min={0}
                defaultValue={t.renewalMonths ?? ""}
                placeholder="Never"
                onBlur={(e) => edit.mutate({ id: t.id, body: { renewalMonths: e.target.value ? Number(e.target.value) : null } }, onErr)}
              />
            </div>
            <div className="w-32 space-y-1">
              <Label htmlFor={`rt-remind-${t.id}`}>Warn (days before)</Label>
              <Input id={`rt-remind-${t.id}`} type="number" min={1} defaultValue={t.remindDaysBefore} onBlur={(e) => edit.mutate({ id: t.id, body: { remindDaysBefore: Number(e.target.value) || 30 } }, onErr)} />
            </div>
            <label className="flex items-center gap-stack pb-2 text-sm">
              <Switch checked={t.requiredForStart} onCheckedChange={(v) => edit.mutate({ id: t.id, body: { requiredForStart: v } }, onErr)} aria-label={`${t.name} needed before starting`} />
              Needed to start
            </label>
            <label className="flex items-center gap-stack pb-2 text-sm">
              <Switch checked={t.workerMayAdd} onCheckedChange={(v) => edit.mutate({ id: t.id, body: { workerMayAdd: v } }, onErr)} aria-label={`Scribes add their own ${t.name}`} />
              Scribes add it
            </label>
            <label className="flex items-center gap-stack pb-2 text-sm">
              <Switch
                checked={t.uploadRequired}
                disabled={!t.workerMayAdd}
                onCheckedChange={(v) => edit.mutate({ id: t.id, body: { uploadRequired: v } }, onErr)}
                aria-label={`${t.name} needs a photo or PDF`}
              />
              Needs a document
            </label>
            <Button size="icon" variant="ghost" aria-label={`Delete ${t.name}`} onClick={() => remove.mutate(t.id, onErr)}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => add.mutate(undefined, onErr)}>
          <Plus /> Add a credential
        </Button>
      </CardContent>
    </Card>
  );
}
