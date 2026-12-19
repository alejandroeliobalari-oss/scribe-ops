/**
 * Scribe portal, ideas round three (workstream 8, docs/adr/0049), English only:
 * - CheckOutCard (SCR3): after a shift, one tap for how it went; problems go to the chief.
 * - DirectionsLink (SCR4): opens Maps to the Site, with parking and badge notes.
 * - MoreHoursSection (SCR2): "I want more hours" on Me, with optional dates and a weekly limit.
 * - ShoutOutButton (SCR5): thank a colleague from the Scribes page.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Car, CheckCircle2, Heart, IdCard, Navigation, TrendingUp } from "lucide-react";
import {
  CHECK_OUT_ISSUES,
  CHECK_OUT_ISSUE_LABEL,
  directionsUrl,
  type CheckOutInput,
  type CheckOutIssue,
  type CoveredShift,
  type MoreHours,
  type MoreHoursInput,
  type PendingCheckOut,
  type ShoutOutInput,
} from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, get, post } from "@/lib/api";
import { fmtShiftWhen, useLocale } from "@/lib/i18n";
import { liveKey } from "@/lib/live";
import { patientInfoMessage } from "@/lib/patient-info";

const base = "/api/portal/extra";

function errorText(e: unknown): string {
  const phi = patientInfoMessage(e);
  if (phi) return phi;
  const body = e instanceof ApiError ? (e.body as { error?: string; message?: string } | null) : null;
  if (body?.message) return body.message;
  if (e instanceof ApiError && e.status === 400) return "Check what you entered and try again.";
  return "That didn't work. Check your connection and try again.";
}

// ---------------------------------------------------------------------------
// SCR3 End-of-shift check-out

export const usePendingCheckOuts = () =>
  useQuery({ queryKey: liveKey("shift", "portal-check-outs"), queryFn: () => get<PendingCheckOut[]>(`${base}/check-outs/pending`), refetchInterval: 5 * 60_000 });

export function CheckOutCard() {
  const q = usePendingCheckOuts();
  const s = q.data?.[0];
  if (!s) return null;
  return <CheckOut key={s.shiftId} shift={s} />;
}

function CheckOut({ shift: s }: { shift: PendingCheckOut }) {
  const locale = useLocale();
  const toast = useToast();
  const qc = useQueryClient();
  const [issues, setIssues] = useState<CheckOutIssue[]>([]);
  const [note, setNote] = useState("");
  const send = useMutation({
    mutationFn: (body: CheckOutInput) => post(`${base}/check-outs/${s.shiftId}`, body),
    onSuccess: (_r, body) => {
      toast(body.issues.length ? "Sent to your chief. Thanks for telling us." : "Thanks. Glad it went well.");
      void qc.invalidateQueries({ queryKey: liveKey("shift", "portal-check-outs") });
    },
  });
  const toggle = (k: CheckOutIssue) => setIssues((xs) => (xs.includes(k) ? xs.filter((x) => x !== k) : [...xs, k]));
  const needsNote = issues.includes("other") && !note.trim();
  return (
    <section aria-labelledby="check-out-title">
    <Card className="py-0">
      <CardContent className="space-y-3 px-4 py-3">
        <div>
          <h2 id="check-out-title" className="text-title-card font-semibold">
            How did your shift go?
          </h2>
          <p className="text-muted-foreground text-xs">
            {s.providerName} · {s.siteName} · {fmtShiftWhen(locale, s)}
          </p>
        </div>
        <Button
          className="w-full sm:w-auto"
          variant="outline"
          loading={send.isPending && !send.variables?.issues.length}
          disabled={send.isPending}
          onClick={() => send.mutate({ issues: [], note: null })}
        >
          <CheckCircle2 /> All good
        </Button>
        <fieldset className="space-y-2">
          <legend className="text-sm">Or tell your chief what went wrong:</legend>
          <ToggleGroup variant="pills" aria-label="What went wrong">
            {CHECK_OUT_ISSUES.map((k) => (
              <ToggleGroupItem key={k} pressed={issues.includes(k)} onClick={() => toggle(k)}>
                {CHECK_OUT_ISSUE_LABEL[k]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </fieldset>
        {issues.length > 0 && (
          <div className="space-y-1">
            <Label htmlFor="check-out-note">{issues.includes("other") ? "What happened?" : "Anything to add? (optional)"}</Label>
            <NoPatientInfo value={note} />
            <Textarea id="check-out-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        )}
        {send.isError && (
          <Alert variant="destructive">
            <AlertDescription>{errorText(send.error)}</AlertDescription>
          </Alert>
        )}
        {issues.length > 0 && (
          <Button disabled={needsNote || send.isPending} loading={send.isPending && !!send.variables?.issues.length} onClick={() => send.mutate({ issues, note: note.trim() || null })}>
            Send to my chief
          </Button>
        )}
      </CardContent>
    </Card>
    </section>
  );
}

// ---------------------------------------------------------------------------
// SCR4 Directions to the Site

export function DirectionsLink({ address, parking, badge }: { address?: string | null; parking?: string | null; badge?: string | null }) {
  if (!address && !parking && !badge) return null;
  return (
    <div className="space-y-1">
      {address && (
        <Button size="sm" variant="outline" asChild>
          <a href={directionsUrl(address, navigator.userAgent)} target="_blank" rel="noreferrer">
            <Navigation /> Directions
          </a>
        </Button>
      )}
      {parking && (
        <p className="text-muted-foreground flex items-start gap-inner text-xs">
          <Car className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="sr-only">Parking: </span>
            {parking}
          </span>
        </p>
      )}
      {badge && (
        <p className="text-muted-foreground flex items-start gap-inner text-xs">
          <IdCard className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="sr-only">Badge: </span>
            {badge}
          </span>
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SCR2 I want more hours

export const useMoreHours = () => useQuery({ queryKey: liveKey("scribe", "portal-more-hours"), queryFn: () => get<MoreHours | null>(`${base}/more-hours`) });

export function MoreHoursSection() {
  const q = useMoreHours();
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({ from: "", until: "", max: "" });
  useEffect(() => {
    const m = q.data;
    setForm({ from: m?.from ?? "", until: m?.until ?? "", max: m?.maxExtraHours ? String(m.maxExtraHours) : "" });
  }, [q.data]);
  const save = useMutation({
    mutationFn: (body: MoreHoursInput) => api<MoreHours | null>(`${base}/more-hours`, { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: (r) => {
      qc.setQueryData(liveKey("scribe", "portal-more-hours"), r);
      toast(r ? "Your chiefs now see you first when they fill shifts." : "Turned off.");
    },
  });
  const on = !!q.data;
  const body = (o: boolean): MoreHoursInput => ({
    on: o,
    from: form.from || null,
    until: form.until || null,
    maxExtraHours: form.max ? Math.max(1, Math.min(60, Math.round(Number(form.max)))) : null,
  });
  const badRange = !!form.from && !!form.until && form.from > form.until;
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-stack">
        <p className="flex min-w-0 items-start gap-inner text-sm">
          <TrendingUp className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
          {on ? "On. Your chiefs see you first when they fill open shifts." : "Off. Turn it on and your chiefs see you first when they fill open shifts."}
        </p>
        <Switch
          aria-label="I want more hours"
          checked={on}
          disabled={q.isPending || save.isPending || badRange}
          onCheckedChange={(v: boolean) => save.mutate(body(v))}
        />
      </div>
      <div className="grid gap-stack sm:grid-cols-3">
        <Field label="From" optional>
          <DateField value={form.from} max={form.until || undefined} onValueChange={(from: string) => setForm((f) => ({ ...f, from }))} />
        </Field>
        <Field label="Until" optional error={badRange ? "Pick an end after the start." : undefined}>
          <DateField value={form.until} min={form.from || undefined} onValueChange={(until: string) => setForm((f) => ({ ...f, until }))} />
        </Field>
        <Field label="Extra hours a week, at most" optional>
          <Input type="number" inputMode="numeric" min={1} max={60} value={form.max} onChange={(e) => setForm((f) => ({ ...f, max: e.target.value }))} />
        </Field>
      </div>
      {on && (
        <Button size="sm" variant="outline" disabled={badRange} loading={save.isPending} onClick={() => save.mutate(body(true))}>
          Save dates and hours
        </Button>
      )}
      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorText(save.error)}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SCR5 Peer shout-outs

export function ShoutOutButton({ scribeId, name }: { scribeId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Say thanks to ${name}`}>
        <Heart /> Say thanks
      </Button>
      {open && <ShoutOutDialog scribeId={scribeId} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShoutOutDialog({ scribeId, name, onClose }: { scribeId: string; name: string; onClose: () => void }) {
  const toast = useToast();
  const [message, setMessage] = useState("");
  const [shiftId, setShiftId] = useState("");
  const covered = useQuery({
    queryKey: liveKey("shift", "portal-covered", scribeId),
    queryFn: () => get<CoveredShift[]>(`${base}/shout-outs/covered?scribeId=${encodeURIComponent(scribeId)}`),
  });
  const send = useMutation({
    mutationFn: (body: ShoutOutInput) => post(`${base}/shout-outs`, body),
    onSuccess: () => {
      toast(`Sent. ${name} will see it on their profile.`);
      onClose();
    },
  });
  const first = name.split(" ")[0] ?? name;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="shout-out-title">
      <DialogHeader>
        <DialogTitle id="shout-out-title">Thank {name}</DialogTitle>
        <DialogDescription>A shout-out shows on {first}'s profile, and your chiefs see it too.</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate({ scribeId, shiftId: shiftId || null, message: message.trim() });
        }}
      >
        {!!covered.data?.length && (
          <Field label="For covering a shift" optional>
            <NativeSelect value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">No particular shift</option>
              {covered.data.map((c) => (
                <option key={c.shiftId} value={c.shiftId}>
                  {c.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <div className="space-y-1">
          <Label htmlFor="shout-out-message">Your message</Label>
          <NoPatientInfo value={message} />
          <Textarea
            id="shout-out-message"
            rows={3}
            maxLength={280}
            placeholder={`e.g. Thanks for jumping in on Friday, ${first}!`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </div>
        {send.isError && (
          <Alert variant="destructive">
            <AlertDescription>{errorText(send.error)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={message.trim().length < 2} loading={send.isPending}>
            Send thanks
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
