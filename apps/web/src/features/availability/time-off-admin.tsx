/**
 * Managers' time off tools (workstream 5): who could cover a request (OFF1), a quick thank-you
 * to whoever covered (POR11), Blackout Dates (OFF3) and the time off rules card for Settings
 * (OFF2, OFF5, POR4).
 */
import { useEffect, useState } from "react";
import { Ban, Heart, Plus, Trash2, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatShiftWhen, type Blackout, type TimeOffImpact, type TimeOffRules } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDay } from "@/features/calendar/lib";
import { errorMessage } from "@/features/directory/shared";
import { api, del, get, post } from "@/lib/api";
import { useCan, useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";

const day = (d: string) => formatDay(d, { weekday: "short", month: "short", day: "numeric" });

// ---------------------------------------------------------------------------
// Who could cover (OFF1)

export function ImpactPanel({ requestId }: { requestId: string }) {
  const q = useQuery({ queryKey: liveKey("shift", "time-off-impact", requestId), queryFn: () => get<TimeOffImpact>(`/api/time-off/${requestId}/impact`) });
  if (q.isPending) return <Skeleton className="h-16" />;
  if (q.isError) return <p className="text-destructive text-xs">Couldn't work out who could cover. Try again.</p>;
  const open = q.data.shifts.filter((s) => !s.coveredBy);
  if (!open.length) return <p className="text-muted-foreground text-xs">Every shift is covered.</p>;
  return (
    <div className="space-y-2 rounded-control border p-3">
      <div className="flex flex-wrap items-center gap-stack text-xs font-medium">
        <Users className="size-3.5" aria-hidden /> Who could cover
        {q.data.uncoverable > 0 && (
          <Badge variant="attention">
            {q.data.uncoverable} {q.data.uncoverable === 1 ? "shift has" : "shifts have"} nobody free
          </Badge>
        )}
      </div>
      <ul className="space-y-1.5 text-sm">
        {open.map((s) => (
          <li key={s.id}>
            <div className="tabular-nums">
              {formatShiftWhen(s)} <span className="text-muted-foreground text-xs">{s.providerName}</span>
            </div>
            <div className="text-muted-foreground text-xs">
              {s.candidates === 0
                ? "Nobody is free: every scribe clashes, is off, or can't pick up yet."
                : `${s.candidates} free: ${s.top.map((c) => c.name + (c.warnings.length ? ` (${c.warnings.join("; ")})` : "")).join(", ")}${s.candidates > s.top.length ? ", …" : ""}`}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kudos (POR11)

export function ThanksButton({ scribeId, scribeName, shiftId }: { scribeId: string; scribeName: string; shiftId?: string | null }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const toast = useToast();
  const send = useMutation({
    mutationFn: () => post("/api/kudos", { scribeId, shiftId: shiftId ?? null, message: message.trim() }),
    onSuccess: () => {
      setOpen(false);
      setMessage("");
      toast(`Thanks sent to ${scribeName}.`);
    },
  });
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => (setMessage(`Thanks for covering, ${scribeName.split(" ")[0]}!`), setOpen(true))}>
        <Heart /> Say thanks
      </Button>
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby="kudos-title">
        <DialogHeader>
          <DialogTitle id="kudos-title">Thank {scribeName}</DialogTitle>
          <DialogDescription>They see it in their portal, with a notification.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (message.trim()) send.mutate();
          }}
        >
          <Input aria-label="Message" autoFocus maxLength={280} value={message} onChange={(e) => setMessage(e.target.value)} />
          <NoPatientInfo />
          {send.isError && <p className="text-destructive text-xs">{errorMessage(send.error)}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!message.trim()} loading={send.isPending}>
              Send thanks
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------------------
// Blackout Dates (OFF3)

/** Existing blackout dates as a list; the form opens from "Add blackout" (CVG14). */
export function BlackoutPanel() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: liveKey("time_off", "blackouts"), queryFn: () => get<Blackout[]>("/api/time-off/blackouts") });
  const divisions = useQuery({ queryKey: liveKey("division"), queryFn: () => get<{ id: string; name: string }[]>("/api/team/divisions") });
  // A Chief Scribe sets blackouts for their own Divisions; senior roles for everyone or one Division.
  const mine = me.divisionIds;
  const choices = (divisions.data ?? []).filter((d) => !mine || mine.includes(d.id));
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ startDate: "", endDate: "", label: "", divisionId: "" });
  useEffect(() => {
    if (mine && !form.divisionId && choices[0]) setForm((f) => ({ ...f, divisionId: choices[0]!.id }));
  }, [mine, choices, form.divisionId]);
  const done = () => qc.invalidateQueries({ queryKey: ["time_off"] });
  const add = useMutation({
    mutationFn: () => post("/api/time-off/blackouts", { ...form, endDate: form.endDate || form.startDate, divisionId: form.divisionId || null }),
    onSuccess: () => {
      setForm({ startDate: "", endDate: "", label: "", divisionId: mine ? form.divisionId : "" });
      setAdding(false);
      toast("Blackout dates added.");
    },
    onSettled: done,
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/time-off/blackouts/${id}`), onSuccess: () => toast("Blackout removed."), onSettled: done });
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-stack">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-stack">
            <Ban className="size-4" aria-hidden /> Blackout dates
          </CardTitle>
          <CardDescription>Days when coverage is thin, like holidays or a go-live. Scribes can't plan time off on them; sudden call-outs still go through.</CardDescription>
        </div>
        <Button variant="outline" onClick={() => setAdding(true)}>
          <Plus /> Add blackout
        </Button>
      </CardHeader>
      <CardContent>
        {list.isPending ? (
          <Skeleton className="h-10" />
        ) : !list.data?.length ? (
          <p className="text-muted-foreground text-sm">No blackout dates.</p>
        ) : (
          <ul className="divide-y rounded-control border text-sm">
            {list.data.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-stack px-3 py-1.5">
                <span>
                  <span className="font-medium">{b.label}</span>{" "}
                  <span className="text-muted-foreground">
                    {b.startDate === b.endDate ? day(b.startDate) : `${day(b.startDate)} to ${day(b.endDate)}`} · {b.divisionName ?? "Everyone"}
                  </span>
                </span>
                {(!mine || (b.divisionId && mine.includes(b.divisionId))) && (
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove ${b.label}`} onClick={() => remove.mutate(b.id)}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <Dialog open={adding} onOpenChange={setAdding} className="sm:max-w-md">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Add blackout dates</DialogTitle>
            <DialogDescription>Scribes can't plan time off on these days. Leave To empty for a single day.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-stack sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="bo-start">From</Label>
              <Input id="bo-start" type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="bo-end">To</Label>
              <Input id="bo-end" type="date" min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="bo-label">Reason scribes see</Label>
            <Input id="bo-label" required maxLength={80} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
            <p className="text-muted-foreground text-xs">For example: Epic go-live.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="bo-div">For</Label>
            <NativeSelect id="bo-div" className="w-full" value={form.divisionId} onChange={(e) => setForm({ ...form, divisionId: e.target.value })}>
              {!mine && <option value="">Everyone</option>}
              {choices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          {add.isError && (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(add.error)}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={add.isPending}>
              Add blackout
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Settings > Time off rules (OFF2, OFF5, POR4)

export function TimeOffRulesCard() {
  const canEdit = useCan("settings");
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: liveKey("time_off", "rules"), queryFn: () => get<TimeOffRules>("/api/time-off/rules") });
  const [f, setF] = useState<TimeOffRules | null>(null);
  useEffect(() => {
    if (q.data) setF(q.data);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (v: TimeOffRules) => api<TimeOffRules>("/api/time-off/rules", { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: () => toast("Time off rules saved."),
    onSettled: () => qc.invalidateQueries({ queryKey: ["time_off"] }),
  });
  if (!f) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Time off rules</CardTitle>
        <CardDescription>
          Requests with enough notice are approved at once and the Chief Scribe finds coverage. With less, the scribe finds coverage and it's approved
          once every shift is taken. Call-outs (today or soon after) work the same way, but the Chief Scribe is told at once, they can't be denied, and
          blackout dates don't stop them. Requests that touch no shifts are always approved at once.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-stack sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(f);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="tr-months">Approved at once with this much notice</Label>
            <NativeSelect id="tr-months" className="w-full" disabled={!canEdit} value={f.advanceNoticeMonths} onChange={(e) => setF({ ...f, advanceNoticeMonths: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? "month" : "months"}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tr-callout">Counts as a call-out when it starts</Label>
            <NativeSelect id="tr-callout" className="w-full" disabled={!canEdit} value={f.callOutDays} onChange={(e) => setF({ ...f, callOutDays: Number(e.target.value) })}>
              <option value={0}>Today</option>
              <option value={1}>Today or tomorrow</option>
              <option value={2}>Within 2 days</option>
              <option value={3}>Within 3 days</option>
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tr-pay">Pay period</Label>
            <NativeSelect id="tr-pay" className="w-full" disabled={!canEdit} value={f.payPeriodDays} onChange={(e) => setF({ ...f, payPeriodDays: Number(e.target.value) === 7 ? 7 : 14 })}>
              <option value={7}>Weekly</option>
              <option value={14}>Every 2 weeks</option>
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tr-anchor">A pay period that started on</Label>
            <Input id="tr-anchor" type="date" required disabled={!canEdit} value={f.payPeriodAnchor} onChange={(e) => setF({ ...f, payPeriodAnchor: e.target.value })} />
          </div>
          {canEdit && (
            <div className="sm:col-span-2">
              <Button type="submit" loading={save.isPending}>
                Save
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
