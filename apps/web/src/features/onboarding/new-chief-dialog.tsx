/**
 * New chief setup (ONB5, docs/adr/0042): "Make Chief Scribe" in Settings > Team. Picks Divisions,
 * keeps the person's scribe record linked, adds starter saved views and Task rules, and sends a
 * welcome email with first steps. Each step then shows as done or failed, with Try again.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { runOutcome, type DirectoryScribe, type OnboardingRunView } from "@scribe-ops/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { useDivisions } from "@/features/team/team-settings";
import { onboardingError, useNewChief } from "./api";
import { RunSteps } from "./run-steps";

const EMAIL = /^\S+@\S+\.\S+$/;

export function NewChiefDialog({ open, onOpenChange, scribeId }: { open: boolean; onOpenChange: (open: boolean) => void; scribeId?: string }) {
  const [run, setRun] = useState<OnboardingRunView | null>(null);
  useEffect(() => {
    if (open) setRun(null);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} fullScreenOnPhone aria-labelledby="new-chief-title" className="sm:max-w-xl">
      {run ? (
        <>
          <DialogHeader>
            <DialogTitle id="new-chief-title">{run.subjectName} is a Chief Scribe</DialogTitle>
            <DialogDescription>{runOutcome(run.steps) === "done" ? "Every step worked." : "Some steps need you."}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <RunSteps run={run} onUpdated={setRun} />
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          </DialogFooter>
        </>
      ) : (
        <ChiefForm initialScribeId={scribeId} onDone={setRun} onCancel={() => onOpenChange(false)} />
      )}
    </Dialog>
  );
}

function ChiefForm({ initialScribeId, onDone, onCancel }: { initialScribeId?: string; onDone: (r: OnboardingRunView) => void; onCancel: () => void }) {
  const divisions = useDivisions();
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const [scribeId, setScribeId] = useState(initialScribeId ?? "");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [divisionIds, setDivisionIds] = useState<string[]>([]);
  const [starterViews, setStarterViews] = useState(true);
  const [starterRules, setStarterRules] = useState(true);
  const [sendWelcome, setSendWelcome] = useState(true);
  const [tried, setTried] = useState(false);
  const save = useNewChief();
  const scribe = scribes.data?.find((s) => s.id === scribeId);
  useEffect(() => {
    if (!scribe) return;
    setName((n) => n || scribe.name);
    setDivisionIds((d) => (d.length ? d : scribe.divisionIds ?? []));
  }, [scribe]);

  const errors = {
    name: tried && !name.trim() ? "Enter their name." : null,
    email: tried && !EMAIL.test(email.trim()) ? "Enter the email they'll sign in with as a manager." : scribe && email.trim().toLowerCase() === scribe.workEmail.toLowerCase() ? "That's their scribe sign-in. Use a different email for the manager account." : null,
    divisions: tried && !divisionIds.length ? "Pick at least one Division." : null,
  };
  const submit = () => {
    setTried(true);
    if (!name.trim() || !EMAIL.test(email.trim()) || !divisionIds.length || errors.email) return;
    save.mutate({ name: name.trim(), email: email.trim(), divisionIds, scribeId: scribeId || undefined, starterViews, starterRules, sendWelcome }, { onSuccess: onDone });
  };
  const toggle = (id: string) => setDivisionIds((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle id="new-chief-title">Make Chief Scribe</DialogTitle>
        <DialogDescription>Adds their manager sign-in with starter views and Task rules, and sends a welcome with first steps.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-group">
        <Field label="Was a scribe here" optional hint="Their scribe record stays active and linked to the new account.">
          <NativeSelect value={scribeId} onChange={(e) => setScribeId(e.target.value)}>
            <option value="">No, new to Roster</option>
            {(scribes.data ?? [])
              .filter((s) => s.active)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </NativeSelect>
        </Field>
        <Field label="Name" error={errors.name}>
          <Input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Manager sign-in email" hint={scribe ? "Not their scribe work email: each sign-in is one account." : "The Google account they'll sign in with."} error={errors.email}>
          <Input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <fieldset className="grid gap-inner" aria-describedby={errors.divisions ? "chief-div-error" : undefined}>
          <legend className="mb-1 text-sm font-medium">Divisions</legend>
          <div className="grid gap-inner sm:grid-cols-2">
            {(divisions.data ?? []).map((d) => {
              const on = divisionIds.includes(d.id);
              return (
                <label key={d.id} className={cn("hover:bg-accent flex min-h-9 cursor-pointer items-center gap-stack rounded-control border px-2.5 py-1.5 text-sm", on && "selected border-brand/40")}>
                  <Checkbox checked={on} onChange={() => toggle(d.id)} />
                  {d.name}
                </label>
              );
            })}
          </div>
          {errors.divisions && (
            <p id="chief-div-error" className="text-destructive text-sm">
              {errors.divisions}
            </p>
          )}
        </fieldset>
        <fieldset className="grid gap-inner">
          <legend className="mb-1 text-sm font-medium">Set them up with</legend>
          <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
            <Checkbox checked={starterViews} onChange={(e) => setStarterViews(e.target.checked)} />
            <span>Saved Calendar views: today's day view and a week view per Site</span>
          </label>
          <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
            <Checkbox checked={starterRules} onChange={(e) => setStarterRules(e.target.checked)} />
            <span>Task rules for call-outs, time off requests and scribes out sick</span>
          </label>
          <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
            <Checkbox checked={sendWelcome} onChange={(e) => setSendWelcome(e.target.checked)} />
            <span>Welcome email with first steps</span>
          </label>
        </fieldset>
        {save.isError && (
          <Alert variant="destructive">
            <AlertDescription>{onboardingError(save.error)}</AlertDescription>
          </Alert>
        )}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Make Chief Scribe
        </Button>
      </DialogFooter>
    </form>
  );
}
