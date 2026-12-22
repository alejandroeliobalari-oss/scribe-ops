/**
 * New hire in one step (ONB3, docs/adr/0042): one form on the Scribes page adds the scribe, sets the
 * Home Division and sites to train at, books Training Shifts with a trainer, sends the intro meeting
 * Booking Link and the portal invite with a welcome email, and starts the first-week checklist.
 * Afterwards each step shows as done or failed, with Try again.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { DirectoryScribe, OnboardingRunView } from "@scribe-ops/shared";
import { runOutcome } from "@scribe-ops/shared";
import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { get } from "@/lib/api";
import { useEmailExample } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { formatDay, formatTime } from "@/features/calendar/lib";
import { SiteChecklist, useSites } from "@/features/directory/shared";
import { useDivisions } from "@/features/team/team-settings";
import { useTrainerShifts } from "@/features/attendance/api";
import { onboardingError, useNewHire } from "./api";
import { RunSteps } from "./run-steps";
import { useTrainingPaths } from "@/features/training-steps/api";

const EMAIL = /^\S+@\S+\.\S+$/;

export function NewHireDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [run, setRun] = useState<OnboardingRunView | null>(null);
  useEffect(() => {
    if (open) setRun(null);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} fullScreenOnPhone aria-labelledby="new-hire-title" className="sm:max-w-2xl">
      {run ? <Result run={run} onUpdated={setRun} onClose={() => onOpenChange(false)} /> : <NewHireForm onDone={setRun} onCancel={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function Result({ run, onUpdated, onClose }: { run: OnboardingRunView; onUpdated: (r: OnboardingRunView) => void; onClose: () => void }) {
  const ok = runOutcome(run.steps) === "done";
  return (
    <>
      <DialogHeader>
        <DialogTitle id="new-hire-title">{ok ? `${run.subjectName} is all set` : `${run.subjectName} is added`}</DialogTitle>
        <DialogDescription>{ok ? "Every step worked." : "Some steps need you. Fix them here or come back to them later on this page."}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <RunSteps run={run} onUpdated={onUpdated} />
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" asChild>
          <Link to={`/scribes/${run.subjectId}`}>Open profile</Link>
        </Button>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  );
}

function NewHireForm({ onDone, onCancel }: { onDone: (r: OnboardingRunView) => void; onCancel: () => void }) {
  const emailExample = useEmailExample();
  const [name, setName] = useState("");
  const [workEmail, setWorkEmail] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [startDate, setStartDate] = useState("");
  const [soloFrom, setSoloFrom] = useState("");
  const [division, setDivision] = useState("");
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [trainer, setTrainer] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sendBookingLink, setSendBookingLink] = useState(true);
  const [sendInvite, setSendInvite] = useState(true);
  const paths = (useTrainingPaths().data ?? []).filter((p) => p.published);
  const [pathId, setPathId] = useState("");
  const [tried, setTried] = useState(false);
  const divisions = useDivisions();
  const sites = useSites();
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const shifts = useTrainerShifts(trainer);
  const save = useNewHire();

  const errors = {
    name: tried && !name.trim() ? "Enter their name." : null,
    workEmail: tried && !EMAIL.test(workEmail.trim()) ? "Enter the work email they sign in with." : null,
    personalEmail: tried && personalEmail.trim() && !EMAIL.test(personalEmail.trim()) ? "Check this email." : null,
  };
  const toggle = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])));
  const submit = () => {
    setTried(true);
    if (!name.trim() || !EMAIL.test(workEmail.trim()) || (personalEmail.trim() && !EMAIL.test(personalEmail.trim()))) return;
    save.mutate(
      {
        name: name.trim(),
        workEmail: workEmail.trim(),
        personalEmail: personalEmail.trim() || undefined,
        phone: phone.trim() || undefined,
        startDate: startDate || undefined,
        soloFrom: soloFrom || undefined,
        divisionIds: division ? [division] : [],
        trainingSiteIds: siteIds,
        trainerScribeId: trainer && picked.size ? trainer : undefined,
        trainerShiftIds: trainer ? [...picked] : [],
        sendBookingLink,
        sendInvite,
        pathId: pathId || undefined,
      },
      { onSuccess: onDone },
    );
  };

  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle id="new-hire-title">Add a new hire</DialogTitle>
        <DialogDescription>One form for everything a new scribe needs. Each step shows as done or failed after you add them.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-group">
        <fieldset className="grid gap-stack sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold">Who</legend>
          <Field label="Name" error={errors.name}>
            <Input autoFocus autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Work email (sign-in)" hint={`Example: ${emailExample}`} error={errors.workEmail}>
            <Input type="email" autoComplete="off" value={workEmail} onChange={(e) => setWorkEmail(e.target.value)} />
          </Field>
          <Field label="Personal email" optional hint="The intro meeting link and welcome email go here." error={errors.personalEmail}>
            <Input type="email" autoComplete="off" value={personalEmail} onChange={(e) => setPersonalEmail(e.target.value)} />
          </Field>
          <Field label="Phone" optional>
            <Input type="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Start date" optional>
            {(p) => <DateField {...p} value={startDate} onValueChange={setStartDate} />}
          </Field>
          <Field label="First solo day" optional hint="Blank: the day after the last training shift.">
            {(p) => <DateField {...p} value={soloFrom} onValueChange={setSoloFrom} />}
          </Field>
        </fieldset>

        <fieldset className="grid gap-stack">
          <legend className="mb-2 text-sm font-semibold">Where</legend>
          <Field label="Home Division" optional hint="Its Chief Scribes manage this scribe.">
            <NativeSelect value={division} onChange={(e) => setDivision(e.target.value)}>
              <option value="">No Division yet</option>
              {(divisions.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid gap-1.5">
            <p className="text-sm font-medium">Sites to train at</p>
            {sites.isPending ? <Skeleton className="h-16" /> : <SiteChecklist sites={sites.data ?? []} value={siteIds} onChange={setSiteIds} />}
          </div>
        </fieldset>

        <fieldset className="grid gap-stack">
          <legend className="mb-2 text-sm font-semibold">Training shifts</legend>
          <Field label="Trainer" optional hint="Pick a trainer, then the shifts the new hire shadows.">
            <NativeSelect value={trainer} onChange={(e) => (setTrainer(e.target.value), setPicked(new Set()))}>
              <option value="">Book training later</option>
              {(scribes.data ?? [])
                .filter((s) => s.active)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </NativeSelect>
          </Field>
          {trainer &&
            (shifts.isPending ? (
              <Skeleton className="h-20" />
            ) : !shifts.data?.length ? (
              <p className="text-sm">This trainer has no upcoming shifts.</p>
            ) : (
              <fieldset className="max-h-64 space-y-1 overflow-y-auto rounded-control border p-2">
                <legend className="sr-only">Trainer's shifts</legend>
                {shifts.data
                  .filter((s) => !siteIds.length || (sites.data ?? []).some((x) => siteIds.includes(x.id) && x.name === s.siteName))
                  .map((s) => (
                    <label key={s.id} className="hover:bg-accent flex min-h-9 cursor-pointer items-center gap-stack rounded-control px-1.5 py-1 text-sm">
                      <Checkbox checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
                      <span className="tabular-nums">
                        {formatDay(new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone }))} {formatTime(s.startsAt, s.timezone)}
                      </span>
                      <span className="text-muted-foreground truncate">
                        {s.providerName} · {s.siteName}
                      </span>
                    </label>
                  ))}
              </fieldset>
            ))}
        </fieldset>

        {paths.length > 1 && (
          <Field label="Training steps" hint="The steps they work through. Change them in Settings > Training steps.">
            <NativeSelect value={pathId || paths.find((p) => p.isDefault)?.id || ""} onChange={(e) => setPathId(e.target.value)}>
              {paths.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}

        <fieldset className="grid gap-inner">
          <legend className="mb-2 text-sm font-semibold">Emails</legend>
          <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
            <Checkbox checked={sendBookingLink} onChange={(e) => setSendBookingLink(e.target.checked)} />
            <span>Send the intro meeting link so they can book time with you</span>
          </label>
          <label className="flex min-h-9 cursor-pointer items-center gap-stack text-sm">
            <Checkbox checked={sendInvite} onChange={(e) => setSendInvite(e.target.checked)} />
            <span>Send the portal invite and welcome email</span>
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
          Add new hire
        </Button>
      </DialogFooter>
    </form>
  );
}
