/**
 * Portal cards for round-three onboarding (docs/adr/0042), on top of My schedule:
 * - First week (ONB4): the scribe's steps of their training path (docs/adr/0057), until every one is
 *   ticked. Roster ticks what it can tell (installed, notifications on, phone added, intro meeting
 *   booked); the scribe ticks the rest. Steps for managers and trainers show only on the profile.
 * - Confirm my details (TRU1): every 6 months, one tap if nothing changed.
 * One card at a time: the details check waits until the first week is done.
 */
import { useState } from "react";
import { Missing } from "@/components/ui/text";
import { Link } from "react-router";
import { BellRing, Check, ContactRound, ListChecks } from "lucide-react";
import type { FirstWeekItemView } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { formatDate } from "@/features/directory/shared";
import { enablePush } from "@/features/notifications/push";
import { onboardingError, useConfirmDetails, useMyDetails, useMyFirstWeek, useTickFirstWeek } from "@/features/onboarding/api";

const SMALL: Record<number, string> = { 1: "One", 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six", 7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten" };

export function PortalOnboardingCards() {
  const week = useMyFirstWeek();
  const active = !!week.data && !week.data.completedAt;
  if (week.isPending) return null;
  return active ? <FirstWeekCard /> : <ConfirmDetailsCard />;
}

function FirstWeekCard() {
  const week = useMyFirstWeek();
  const tick = useTickFirstWeek();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const w = week.data!;
  const mine = w.items.filter((i) => i.who === "worker");
  const turnOnPush = async (item: FirstWeekItemView) => {
    setBusy(true);
    const s = await enablePush().catch(() => "off" as const);
    setBusy(false);
    if (s === "on") tick.mutate({ item: item.key, done: true });
    else toast(s === "denied" ? "Notifications are blocked for Roster in this browser's settings." : s === "needs_install" ? "Put Roster on your phone first, then turn them on." : "Couldn't turn them on here. Try again from the bell.");
  };
  return (
    <Card data-testid="first-week" aria-labelledby="first-week-title">
      <CardHeader>
        <CardTitle id="first-week-title" className="flex items-center gap-stack">
          <ListChecks className="size-4" aria-hidden /> Your first week
        </CardTitle>
        <CardDescription>
          {w.worker.done} of {w.worker.total} done. {SMALL[w.worker.total] ?? `${w.worker.total}`} small things to get set up.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Progress value={w.worker.total ? (w.worker.done / w.worker.total) * 100 : 100} aria-label={`${w.worker.done} of ${w.worker.total} done`} />
        <ul className="divide-y">
          {mine.map((i) => (
            <li key={i.key} className="flex items-start gap-stack py-2">
              <Checkbox
                className="mt-0.5"
                aria-label={i.label}
                checked={i.done}
                disabled={i.auto || !i.workerCanTick || tick.isPending}
                onChange={(e) => tick.mutate({ item: i.key, done: e.target.checked }, { onError: (err) => toast(onboardingError(err)) })}
              />
              <div className="min-w-0 flex-1">
                <p className={i.done ? "text-muted-foreground text-sm line-through" : "text-sm font-medium"}>{i.label}</p>
                {!i.done && i.hint && <p className="text-muted-foreground text-sm">{i.hint}</p>}
                {!i.done && i.dueOn && <p className={i.overdue ? "text-warning-foreground text-xs" : "text-muted-foreground text-xs"}>{i.overdue ? "Overdue: was due" : "Due"} {formatDate(i.dueOn)}</p>}
                {i.auto && <p className="text-muted-foreground text-xs">Roster ticked this for you.</p>}
              </div>
              {!i.done && i.kind === "automatic" && i.key === "push" && (
                <Button size="sm" variant="outline" loading={busy} onClick={() => void turnOnPush(i)}>
                  <BellRing /> Turn on
                </Button>
              )}
              {!i.done && i.link && (
                <Button size="sm" variant="ghost" asChild>
                  {i.link.startsWith("https://") ? (
                    <a href={i.link} target="_blank" rel="noreferrer">
                      Open<span className="sr-only"> {i.label} (opens a new tab)</span>
                    </a>
                  ) : (
                    <Link to={i.link}>Open</Link>
                  )}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function ConfirmDetailsCard() {
  const q = useMyDetails();
  const confirm = useConfirmDetails();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ phone: "", personalEmail: "", emergencyContactName: "", emergencyContactPhone: "" });
  const d = q.data;
  if (!d?.due) return null;
  const startEdit = () => {
    setForm({ phone: d.phone ?? "", personalEmail: d.personalEmail ?? "", emergencyContactName: d.emergencyContactName ?? "", emergencyContactPhone: d.emergencyContactPhone ?? "" });
    setEditing(true);
  };
  const done = { onSuccess: () => toast("Thanks, your details are up to date."), onError: (e: unknown) => toast(onboardingError(e)) };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const complete = !!(d.phone && d.personalEmail && d.emergencyContactName && d.emergencyContactPhone);
  const missing = <Missing>Not on file</Missing>;
  return (
    <Card data-testid="confirm-details" aria-labelledby="confirm-details-title">
      <CardHeader>
        <CardTitle id="confirm-details-title" className="flex items-center gap-stack">
          <ContactRound className="size-4" aria-hidden /> Are these still right?
        </CardTitle>
        <CardDescription>Your chief uses these to reach you, or someone close to you in an emergency.</CardDescription>
      </CardHeader>
      <CardContent>
        {editing ? (
          <form
            className="grid gap-stack"
            onSubmit={(e) => {
              e.preventDefault();
              confirm.mutate(form, { ...done, onSuccess: () => (setEditing(false), done.onSuccess()) });
            }}
          >
            <Field label="Phone">
              <Input type="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} />
            </Field>
            <Field label="Personal email">
              <Input type="email" autoComplete="email" value={form.personalEmail} onChange={set("personalEmail")} />
            </Field>
            <Field label="Emergency contact name">
              <Input autoComplete="off" value={form.emergencyContactName} onChange={set("emergencyContactName")} />
            </Field>
            <Field label="Emergency contact phone">
              <Input type="tel" autoComplete="off" value={form.emergencyContactPhone} onChange={set("emergencyContactPhone")} />
            </Field>
            <div className="flex flex-wrap gap-inner">
              <Button type="submit" loading={confirm.isPending}>
                Save
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <dl className="grid grid-cols-[auto_1fr] gap-x-group gap-y-1 text-sm">
              <dt className="text-muted-foreground">Phone</dt>
              <dd>{d.phone ?? missing}</dd>
              <dt className="text-muted-foreground">Personal email</dt>
              <dd className="break-all">{d.personalEmail ?? missing}</dd>
              <dt className="text-muted-foreground">Emergency contact</dt>
              <dd>{d.emergencyContactName ? `${d.emergencyContactName}${d.emergencyContactPhone ? `, ${d.emergencyContactPhone}` : ""}` : missing}</dd>
            </dl>
            {complete ? (
              <div className="flex flex-wrap gap-inner">
                <Button loading={confirm.isPending} onClick={() => confirm.mutate({}, done)}>
                  <Check /> Yes, all correct
                </Button>
                <Button variant="outline" onClick={startEdit}>
                  Change something
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-inner">
                <Button onClick={startEdit}>Add what's missing</Button>
                <Button variant="ghost" loading={confirm.isPending} onClick={() => confirm.mutate({}, done)}>
                  The rest is right
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
