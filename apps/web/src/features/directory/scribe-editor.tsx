/**
 * The scribe editor (UI round 3, PPL1) and the quick Add a scribe dialog (PPL6, PPL7).
 * The editor has four sections (Details, Work, Training, Flags) and Save pinned at the bottom.
 * On a wide screen it sits beside the Scribes table; below 1024px it opens as a dialog
 * (full screen on phones). Chief Scribes edit their own divisions' scribes and send a Change
 * Request for anyone else (docs/adr/0023).
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { IdCard, Mail, Send, X } from "lucide-react";
import { Link } from "react-router";
import { canSetScribeDivision, scribeChangeLines, scribeChangesFrom, type DirectoryScribe, type DivisionView, type ScribeChangeSet, type ScribeUpdate } from "@scribe-ops/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { InlineWarning } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/toast";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { api, patch, post } from "@/lib/api";
import { useCan, useEmailExample, useMe } from "@/lib/auth";
import { LdaBadge, LdaConfirmation } from "@/features/directory/lda";
import { Field, SiteChecklist, errorMessage, useSites } from "@/features/directory/shared";
import { SheetProvenance } from "@/features/sheets/shared";
import { ScribeSummaryButton } from "@/features/reports/scribe-summary";
import { useCanEditScribe, useSendChangeRequest } from "@/features/scribe-profiles/api";
import { SendChangeRequestDialog } from "@/features/scribe-profiles/change-requests";
import { SuggestChangeButton } from "@/features/team/change-request";
import { ScribePeoplePanel } from "@/features/people/scribe-panel";
import { ScribeCoverageFields } from "@/features/open-shifts/shift-tools";

interface FormState {
  name: string;
  workEmail: string;
  personalEmail: string;
  phone: string;
  startDate: string;
  lastDayAvailable: string;
  active: boolean;
  soloFrom: string;
  onProbation: boolean;
  /** Comma-separated, e.g. "Spanish, Portuguese". */
  languages: string;
  gender: "" | "female" | "male";
  divisionIds: string[];
}

const toForm = (s?: DirectoryScribe): FormState => ({
  name: s?.name ?? "",
  workEmail: s?.workEmail ?? "",
  personalEmail: s?.personalEmail ?? "",
  phone: s?.phone ?? "",
  startDate: s?.startDate ?? "",
  lastDayAvailable: s?.lastDayAvailable ?? "",
  active: s?.active ?? true,
  soloFrom: s?.soloFrom ?? "",
  onProbation: s?.onProbation ?? false,
  languages: (s?.languages ?? []).join(", "),
  gender: s?.gender ?? "",
  divisionIds: s?.divisionIds ?? [],
});

/** "spanish, Portuguese ," → ["Spanish", "Portuguese"] (deduplicated, first letter capitalized). */
export function parseLanguages(v: string): string[] {
  const out: string[] = [];
  for (const raw of v.split(",")) {
    const l = raw.trim();
    if (!l) continue;
    const nice = l[0]!.toUpperCase() + l.slice(1);
    if (!out.some((x) => x.toLowerCase() === nice.toLowerCase())) out.push(nice);
  }
  return out.slice(0, 10);
}

export type EditorSection = "details" | "work" | "training" | "flags";
const SECTIONS: { value: EditorSection; label: string }[] = [
  { value: "details", label: "Details" },
  { value: "work", label: "Work" },
  { value: "training", label: "Training" },
  { value: "flags", label: "Flags" },
];

/**
 * Edit one scribe. `variant="panel"` is the side panel beside the table; `"dialog"` fills a dialog.
 */
export function ScribeEditor({
  scribe,
  divisions,
  variant,
  section: initialSection = "details",
  onDone,
}: {
  scribe: DirectoryScribe;
  divisions?: DivisionView[];
  variant: "panel" | "dialog";
  section?: EditorSection;
  onDone: () => void;
}) {
  const me = useMe();
  const emailExample = useEmailExample();
  const canEditScribe = useCanEditScribe();
  const canEdit = canEditScribe(scribe.divisionIds);
  const requestMode = !canEdit;
  const canSetDivision = canSetScribeDivision(me.role);
  const sendRequest = useSendChangeRequest();
  const [confirming, setConfirming] = useState<ScribeChangeSet | null>(null);
  const [section, setSection] = useState<EditorSection>(initialSection);
  const sites = useSites();
  const [form, setForm] = useState<FormState>(() => toForm(scribe));
  const [trainings, setTrainings] = useState<string[]>(scribe.siteIds);
  useEffect(() => setTrainings(scribe.siteIds), [scribe.siteIds]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toast = useToast();

  const save = useMutation({
    mutationFn: async () => {
      const body: ScribeUpdate = {
        name: form.name.trim(),
        workEmail: form.workEmail.trim(),
        personalEmail: form.personalEmail.trim() || null,
        phone: form.phone.trim() || null,
        startDate: form.startDate || null,
        lastDayAvailable: form.lastDayAvailable || null,
        active: form.active,
        soloFrom: form.soloFrom || null,
        onProbation: form.onProbation,
        languages: parseLanguages(form.languages),
        gender: form.gender || null,
        ...(canSetDivision ? { divisionIds: form.divisionIds } : {}),
      };
      return patch<DirectoryScribe>(`/api/directory/scribes/${scribe.id}`, body);
    },
    onSuccess: (row) => toast(`${row.name} saved.`),
  });
  const saveTrainings = useMutation({
    mutationFn: (siteIds: string[]) => api<DirectoryScribe>(`/api/directory/scribes/${scribe.id}/trainings`, { method: "PUT", body: JSON.stringify({ siteIds }) }),
    onSuccess: () => toast("Site training saved."),
    onError: () => setTrainings(scribe.siteIds),
  });

  /** The edits on the form as a Change Request: only what differs from the record. */
  const proposedChanges = (): ScribeChangeSet =>
    scribeChangesFrom(
      { ...scribe, languages: scribe.languages ?? [] },
      {
        name: form.name.trim(),
        workEmail: form.workEmail.trim().toLowerCase(),
        personalEmail: form.personalEmail.trim() || null,
        phone: form.phone.trim() || null,
        startDate: form.startDate || null,
        lastDayAvailable: form.lastDayAvailable || null,
        active: form.active,
        soloFrom: form.soloFrom || null,
        onProbation: form.onProbation,
        languages: parseLanguages(form.languages),
        gender: form.gender || null,
        siteIds: trainings,
      },
    );
  const myDivisions = (divisions ?? []).filter((d) => scribe.divisionIds.includes(d.id));
  const chiefNames = [...new Set(myDivisions.flatMap((d) => d.chiefs.map((c) => c.name)))].sort();
  const approvers = chiefNames.length ? chiefNames.join(" or ") : "the Senior Chief Scribe";
  const divisionLabel = myDivisions.length ? myDivisions.map((d) => d.name).join(" and ") : "no division";
  const siteName = (id: string) => sites.data?.find((x) => x.id === id)?.name ?? "Unknown site";
  const formId = `scribe-form-${scribe.id}`;

  const submit = () => {
    // The name and work email live under Details: go there if they're missing.
    if (!form.name.trim() || !form.workEmail.trim()) {
      setSection("details");
      toast("Fill in the name and work email first.");
      return;
    }
    if (!requestMode) return save.mutate();
    const changes = proposedChanges();
    if (Object.keys(changes).length === 0) toast("Change a field first, then send the request.");
    else (sendRequest.reset(), setConfirming(changes));
  };

  const heading = (
    <div className="flex min-w-0 items-start gap-stack">
      <ScribeAvatar name={scribe.name} photoUrl={null} size="md" />
      <div className="grid min-w-0 gap-inner">
        <DialogLikeTitle variant={variant}>{scribe.name}</DialogLikeTitle>
        <div className="flex flex-wrap items-center gap-x-stack gap-y-inner">
          <Link to={`/scribes/${scribe.id}`} className="text-link inline-flex w-fit items-center gap-inner text-xs font-medium hover:underline">
            <IdCard className="size-3.5" aria-hidden /> Open profile
          </Link>
          <LdaBadge lastDayAvailable={scribe.lastDayAvailable} />
          {!scribe.userId && <span className="text-muted-foreground text-xs">Hasn't signed in yet</span>}
        </div>
      </div>
    </div>
  );

  const fields = (
    <form
      id={formId}
      className="grid gap-group"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {requestMode && (
        <Alert>
          <AlertDescription>
            {scribe.name} is in {divisionLabel}. Make your changes, then send them to {approvers} to approve.
          </AlertDescription>
        </Alert>
      )}
      <Tabs value={section} onValueChange={(v) => setSection(v as EditorSection)}>
        <TabsList variant="segmented" aria-label="Editor sections">
          {SECTIONS.map((s) => (
            <TabsTrigger key={s.value} value={s.value}>
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="details" className="grid gap-stack">
          <Field label="Name" htmlFor="s-name">
            <Input id="s-name" required autoComplete="off" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Work email (sign-in)" htmlFor="s-work">
            <Input id="s-work" type="email" required placeholder={emailExample} value={form.workEmail} onChange={(e) => set("workEmail", e.target.value)} />
          </Field>
          <Field label="Personal email" htmlFor="s-personal">
            <Input id="s-personal" type="email" aria-describedby="s-personal-hint" value={form.personalEmail} onChange={(e) => set("personalEmail", e.target.value)} />
            <p id="s-personal-hint" className="text-muted-foreground text-xs">
              Shift reminders and booking links go here.
            </p>
          </Field>
          <Field label="Phone" htmlFor="s-phone">
            <Input id="s-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <SheetProvenance kind="scribes" id={scribe.id} />
        </TabsContent>

        <TabsContent value="work" className="grid gap-stack">
          <fieldset className="grid gap-inner" aria-describedby="s-division-hint">
            <legend className="mb-1.5 text-sm leading-none font-medium">Divisions</legend>
            <div className="flex flex-wrap gap-x-group gap-y-stack">
              {(divisions ?? []).map((d) => (
                <label key={d.id} className="flex min-h-9 items-center gap-stack text-sm">
                  <Checkbox
                    disabled={!canSetDivision}
                    checked={form.divisionIds.includes(d.id)}
                    onChange={(e) => set("divisionIds", e.target.checked ? [...form.divisionIds, d.id] : form.divisionIds.filter((x) => x !== d.id))}
                  />
                  {d.name}
                </label>
              ))}
              {!divisions?.length && <span className="text-muted-foreground text-sm">No divisions yet</span>}
            </div>
            <p id="s-division-hint" className="text-muted-foreground text-xs">
              {canSetDivision
                ? "The Chief Scribes of these divisions manage this scribe. Scribes still pick up shifts in any division."
                : "Only the Senior Chief Scribe or Account Manager changes a scribe's divisions."}
            </p>
          </fieldset>
          <div className="grid grid-cols-2 gap-stack">
            <Field label="Start date" htmlFor="s-start">
              <Input id="s-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </Field>
            <Field label="Last day available" htmlFor="s-lda">
              <Input id="s-lda" type="date" value={form.lastDayAvailable} onChange={(e) => set("lastDayAvailable", e.target.value)} />
            </Field>
          </div>
          <div className="-mt-1 flex items-center gap-stack">
            <LdaConfirmation lastDayAvailable={scribe.lastDayAvailable} ldaConfirmedAt={scribe.ldaConfirmedAt} />
            {form.lastDayAvailable && (
              <Button type="button" variant="ghost" size="sm" onClick={() => set("lastDayAvailable", "")}>
                Clear last day available
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-stack">
            <Field label="Other languages" htmlFor="s-langs">
              <Input id="s-langs" placeholder="e.g. Spanish" aria-describedby="s-match-hint" value={form.languages} onChange={(e) => set("languages", e.target.value)} />
            </Field>
            <Field label="Gender" htmlFor="s-gender">
              <NativeSelect id="s-gender" aria-describedby="s-match-hint" value={form.gender} onChange={(e) => set("gender", e.target.value as FormState["gender"])}>
                <option value="">Not on file</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </NativeSelect>
            </Field>
            <p id="s-match-hint" className="text-muted-foreground col-span-2 -mt-1 text-xs">
              Used only to match providers who need a language or prefer a scribe's gender. Scribes who don't match can't pick up those shifts in the portal; you can still assign them.
            </p>
          </div>
          <ScribeCoverageFields scribeId={scribe.id} />
        </TabsContent>

        <TabsContent value="training" className="grid gap-stack">
          <Field label="Solo from" htmlFor="s-solo">
            <Input id="s-solo" type="date" aria-describedby="s-solo-hint" value={form.soloFrom} onChange={(e) => set("soloFrom", e.target.value)} />
            <p id="s-solo-hint" className="text-muted-foreground text-xs">
              First day working solo. Until then they're in training and can't pick up shifts. Leave empty if they're past training.
            </p>
          </Field>
          <div className="grid gap-inner">
            <div className="text-sm font-medium">Site training</div>
            <p className="text-muted-foreground text-xs">
              Trained scribes are listed first when you assign a shift at that site.
              {canEdit ? " Ticks save straight away." : " Ticks go into your change request."}
            </p>
            <SiteChecklist
              sites={sites.data ?? []}
              value={trainings}
              disabled={saveTrainings.isPending}
              onChange={(next) => {
                setTrainings(next);
                if (!requestMode) saveTrainings.mutate(next);
              }}
            />
            {saveTrainings.isError && <p className="text-destructive text-xs">{errorMessage(saveTrainings.error)}</p>}
          </div>
        </TabsContent>

        <TabsContent value="flags" className="grid gap-stack">
          <label className="flex min-h-11 items-start gap-stack text-sm">
            <Checkbox className="mt-0.5" checked={form.onProbation} onChange={(e) => set("onProbation", e.target.checked)} />
            <span>
              On probation
              <span className="text-muted-foreground block text-xs">Can't pick up open or posted shifts in the portal.</span>
            </span>
          </label>
          <label className="flex min-h-11 items-start gap-stack text-sm">
            <Checkbox className="mt-0.5" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
            <span>
              Active
              <span className="text-muted-foreground block text-xs">Inactive scribes are hidden from scheduling lists.</span>
            </span>
          </label>
        </TabsContent>
      </Tabs>
      {save.isError && (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(save.error)}</AlertDescription>
        </Alert>
      )}
    </form>
  );

  const actions = canEdit ? (
    <>
      <Button type="button" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
      <Button type="submit" form={formId} loading={save.isPending}>
        Save
      </Button>
    </>
  ) : (
    <>
      <Button type="button" variant="ghost" onClick={() => (setForm(toForm(scribe)), setTrainings(scribe.siteIds))}>
        Reset
      </Button>
      <Button type="submit" form={formId}>
        <Send /> Ask to change
      </Button>
    </>
  );

  const confirm = confirming && (
    <SendChangeRequestDialog
      open
      onOpenChange={(o) => !o && setConfirming(null)}
      scribeName={scribe.name}
      approvers={approvers === "the Senior Chief Scribe" ? "The Senior Chief Scribe" : approvers}
      lines={scribeChangeLines({ ...scribe, languages: scribe.languages ?? [] }, confirming, siteName)}
      sending={sendRequest.isPending}
      error={sendRequest.error}
      onSend={(note) =>
        sendRequest.mutate(
          { scribeId: scribe.id, changes: confirming, note },
          {
            onSuccess: () => {
              toast(`Sent to ${approvers}.`);
              setConfirming(null);
              setForm(toForm(scribe));
              setTrainings(scribe.siteIds);
            },
          },
        )
      }
    />
  );

  if (variant === "dialog")
    return (
      <>
        <DialogHeader>{heading}</DialogHeader>
        <DialogBody>
          {fields}
          <div className="flex flex-wrap gap-stack">
            <ScribeSummaryButton scribeId={scribe.id} name={scribe.name} />
            {requestMode && <SuggestChangeButton target={{ about: "scribe", scribeId: scribe.id, name: scribe.name }} />}
          </div>
          <ScribePeoplePanel key={`people-${scribe.id}`} scribeId={scribe.id} />
        </DialogBody>
        <DialogFooter>{actions}</DialogFooter>
        {confirm}
      </>
    );

  return (
    <div className="grid gap-group">
      <section
        id="directory-editor"
        aria-label={`Edit ${scribe.name}`}
        className="bg-card rounded-card flex max-h-[calc(100svh-3rem)] flex-col border lg:sticky lg:top-6"
        onKeyDown={(e) => e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea, select") && onDone()}
      >
        <div className="flex items-start justify-between gap-stack border-b p-4">
          {heading}
          <Button variant="ghost" size="icon-sm" aria-label="Close editor" onClick={onDone}>
            <X />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {fields}
          <div className="mt-4 flex flex-wrap gap-stack">
            <ScribeSummaryButton scribeId={scribe.id} name={scribe.name} />
          </div>
        </div>
        {/* PPL1: Save stays in view while the fields scroll. */}
        <div className="bg-card rounded-b-card flex items-center justify-end gap-stack border-t px-4 py-3">{actions}</div>
      </section>
      <ScribePeoplePanel key={`people-${scribe.id}`} scribeId={scribe.id} />
      {confirm}
    </div>
  );
}

function DialogLikeTitle({ variant, children }: { variant: "panel" | "dialog"; children: React.ReactNode }) {
  return variant === "dialog" ? <DialogTitle className="truncate">{children}</DialogTitle> : <h2 className="text-title-card truncate font-semibold">{children}</h2>;
}

// ---- Add a scribe (PPL6) with a duplicate warning (PPL7) ----------------------------

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9@.]+/g, " ").trim();

/** Existing scribes whose name or work email matches what's being typed. */
export function findDuplicates(all: DirectoryScribe[], name: string, email: string): DirectoryScribe[] {
  const n = norm(name);
  const e = email.trim().toLowerCase();
  if (n.length < 3 && e.length < 5) return [];
  return all.filter((s) => (e.length >= 5 && s.workEmail.toLowerCase() === e) || (n.length >= 3 && norm(s.name) === n) || (n.length >= 5 && norm(s.name).startsWith(n)));
}

export function AddScribeDialog({
  open,
  onOpenChange,
  scribes,
  onAdded,
  onOpenExisting,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scribes: DirectoryScribe[];
  /** The new scribe, so the page can open the editor for the rest. */
  onAdded: (s: DirectoryScribe) => void;
  onOpenExisting: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const emailExample = useEmailExample();
  const toast = useToast();
  const canEdit = useCan("edit_directory");
  useEffect(() => {
    if (open) (setName(""), setEmail(""));
  }, [open]);
  const dupes = useMemo(() => findDuplicates(scribes, name, email), [scribes, name, email]);
  const add = useMutation({
    mutationFn: (_invite: boolean) => post<DirectoryScribe>("/api/directory/scribes", { name: name.trim(), workEmail: email.trim() }),
    onSuccess: (row, invite) => {
      if (invite) window.location.href = inviteMailto(row);
      toast(invite ? `${row.name} added. Your email app has the invite ready to send.` : `${row.name} added. Fill in the rest when you have it.`);
      onOpenChange(false);
      onAdded(row);
    },
  });
  const valid = !!name.trim() && /^\S+@\S+\.\S+$/.test(email.trim());
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby="add-scribe-title">
      <form
        className="grid gap-group"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) add.mutate(false);
        }}
      >
        <DialogHeader>
          <DialogTitle id="add-scribe-title">Add a scribe</DialogTitle>
          <DialogDescription>Two fields now. Phone, divisions, site training and the rest can wait until you have them.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label="Name" htmlFor="new-name">
            <Input id="new-name" autoFocus autoComplete="off" required value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Work email (sign-in)" htmlFor="new-email">
            <Input id="new-email" type="email" required placeholder={emailExample} value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {dupes.length > 0 && (
            <div role="status" className="grid gap-inner">
              {dupes.slice(0, 3).map((d) => (
                <InlineWarning key={d.id}>
                  <span>
                    {d.workEmail.toLowerCase() === email.trim().toLowerCase() ? `${d.workEmail} is already ${d.name}'s work email.` : `${d.name} is already on file${d.active ? "" : " (inactive)"}.`}{" "}
                    <button type="button" className="text-link font-medium underline" onClick={() => (onOpenChange(false), onOpenExisting(d.id))}>
                      Open {d.name}
                    </button>
                  </span>
                </InlineWarning>
              ))}
            </div>
          )}
          {add.isError && (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(add.error)}</AlertDescription>
            </Alert>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" variant="outline" disabled={!valid || !canEdit} loading={add.isPending && add.variables === true} onClick={() => add.mutate(true)}>
            <Mail /> Add and invite
          </Button>
          <Button type="submit" disabled={!valid || !canEdit} loading={add.isPending && add.variables === false}>
            Add scribe
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** A ready-to-send invite in the manager's own email app: where to sign in and with which account. */
export function inviteMailto(s: { name: string; workEmail: string }) {
  const first = s.name.split(/\s+/)[0] ?? s.name;
  const body = [
    `Hi ${first},`,
    "",
    `You're set up in Roster, where you'll see your schedule, pick up open shifts and ask for time off.`,
    `Sign in at ${window.location.origin} with your work Google account (${s.workEmail}).`,
    "",
    "On your phone, open that link and choose Add to Home screen to keep it one tap away.",
  ].join("\n");
  return `mailto:${encodeURIComponent(s.workEmail)}?subject=${encodeURIComponent("Your Roster sign-in")}&body=${encodeURIComponent(body)}`;
}
