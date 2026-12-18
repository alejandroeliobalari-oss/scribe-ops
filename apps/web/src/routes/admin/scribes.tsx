/**
 * Scribe directory (admin only): contact details incl. personal email and phone, Last Day Available,
 * and the Site Training editor. Owned by workstream: Directories, documents and metrics.
 * With the scribe_profiles flag (docs/adr/0023): Divisions column and filter, a link to each
 * Scribe's profile, Chief Scribes edit their own division's Scribes, and for anyone else the
 * same form sends a Scribe Change Request to that division's Chief Scribe.
 */
import { ExportButton } from "@/features/export/export-button";
import { useEffect, useMemo, useState } from "react";
import { BulkBar } from "@/features/talent/bulk-bar";
import { useUrlSelection } from "@/features/admin-tools/use-url-selection";
import { useMutation, useQuery } from "@tanstack/react-query";
import { IdCard, Plus, Send, Users, X } from "lucide-react";
import { Link } from "react-router";
import { canSetScribeDivision, scribeChangeLines, scribeChangesFrom, type DirectoryScribe, type DivisionView, type ScribeChangeSet, type ScribeUpdate } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get, patch, post, api } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { LdaBadge, LdaConfirmation } from "@/features/directory/lda";
import { Field, SearchInput, SiteChecklist, errorMessage, revealEditor, rowProps, siteNames, useSites } from "@/features/directory/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { NotInSheetBadge, SheetButton, SheetProvenance, useSheetFlags } from "@/features/sheets/shared";
import { ScribeSummaryButton } from "@/features/reports/scribe-summary";
import { useCan, useMe } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { useDivisions } from "@/features/team/team-settings";
import { useCanEditScribe, useChangeRequests, useSendChangeRequest } from "@/features/scribe-profiles/api";
import { SendChangeRequestDialog } from "@/features/scribe-profiles/change-requests";
import { SuggestChangeButton } from "@/features/team/change-request";
import { ScribePeoplePanel } from "@/features/people/scribe-panel";
import { FloatBadge, ScribeCoverageFields, useScribeCoverage } from "@/features/open-shifts/shift-tools";

type Selection = { mode: "new" } | { mode: "edit"; id: string } | null;

export function ScribesPage() {
  // Trainings are part of each row; the API emits a "scribe" event when they change too.
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const sites = useSites();
  const notInSheet = useSheetFlags("scribes");
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  useUrlSelection((id) => setSelection({ mode: "edit", id }));
  const canEdit = useCan("edit_directory");
  const coverage = useScribeCoverage();
  const floats = useMemo(() => new Set((coverage.data ?? []).filter((x) => x.isFloat).map((x) => x.id)), [coverage.data]);
  const me = useMe();
  const profilesOn = useFlag("scribe_profiles");
  const divisions = useDivisions();
  const inbox = useChangeRequests("inbox");
  // "all", "mine" (a Chief Scribe's divisions), "none" (no division) or a division id.
  const [division, setDivision] = useState("all");
  // Bulk edit (ADM5, workstream 5): pick rows, then one change for all of them.
  const [bulk, setBulk] = useState<Set<string> | null>(null);
  const toggleBulk = (id: string) => setBulk((b) => (b ? (b.has(id) ? new Set([...b].filter((x) => x !== id)) : new Set([...b, id])) : b));
  const divisionName = useMemo(() => new Map((divisions.data ?? []).map((d) => [d.id, d.name])), [divisions.data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const mine = new Set(me.divisionIds ?? []);
    return (scribes.data ?? []).filter(
      (s) =>
        (showInactive || s.active) &&
        (!profilesOn ||
          division === "all" ||
          (division === "mine" ? s.divisionIds.some((d) => mine.has(d)) : division === "none" ? !s.divisionIds.length : s.divisionIds.includes(division))) &&
        (!needle || [s.name, s.workEmail, s.personalEmail ?? "", s.phone ?? ""].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [scribes.data, q, showInactive, profilesOn, division, me.divisionIds]);
  const selected = selection?.mode === "edit" ? scribes.data?.find((s) => s.id === selection.id) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scribes"
        description={
          canEdit
            ? "Contact details, Last Day Available and Site Training. Scribes never see this page."
            : profilesOn
              ? "Every scribe, in every division. You edit the scribes in your divisions; for anyone else, edit them and send the change to their chief scribe."
              : "Contact details, Last Day Available and Site Training. Open a scribe to suggest a change to the Senior Chief Scribe."
        }
        actions={
          canEdit ? (
            <div className="flex gap-stack">
              <ExportButton dataset="scribes" />
              <SheetButton />
              <Button onClick={() => (setSelection({ mode: "new" }), revealEditor())}>
                <Plus /> Add scribe
              </Button>
            </div>
          ) : (
            <ExportButton dataset="scribes" />
          )
        }
      />
      {profilesOn && !!inbox.data?.length && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-stack">
            <span>
              {inbox.data.length === 1 ? "1 change request is" : `${inbox.data.length} change requests are`} waiting for you.
            </span>
            <Button size="sm" variant="outline" asChild>
              <Link to="/change-requests">Review</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-stack">
        <SearchInput value={q} onChange={setQ} placeholder="Search name, email or phone" />
        {profilesOn && (
          <NativeSelect aria-label="Division" className="w-auto" value={division} onChange={(e) => setDivision(e.target.value)}>
            <option value="all">All divisions</option>
            {!!me.divisionIds?.length && <option value="mine">My divisions</option>}
            {(divisions.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
            <option value="none">No division</option>
          </NativeSelect>
        )}
        <Button size="sm" variant={bulk ? "default" : "outline"} aria-pressed={!!bulk} onClick={() => (setBulk(bulk ? null : new Set()), setSelection(null))}>
          {bulk ? "Selecting" : "Select"}
        </Button>
        <label className="text-muted-foreground flex items-center gap-stack text-sm">
          <Checkbox checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show inactive
        </label>
        {scribes.data && (
          <span className="text-muted-foreground ml-auto text-xs tabular-nums" aria-live="polite">
            {rows.length} of {scribes.data.length} scribes
          </span>
        )}
      </div>

      {bulk && <BulkBar ids={[...bulk]} divisions={divisions.data ?? []} onClear={() => setBulk(null)} />}
      <div className="grid items-start gap-group lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="py-0">
          <CardContent className="px-0">
            {scribes.isPending ? (
              <Skeleton className="m-4 h-6" />
            ) : scribes.isError ? (
              <QueryError message={errorMessage(scribes.error)} onRetry={() => scribes.refetch()} />
            ) : rows.length === 0 ? (
              q ? (
                <EmptyState title={`No scribes match “${q.trim()}”`} action={<Button variant="outline" onClick={() => setQ("")}>Clear search</Button>} />
              ) : (
                <EmptyState icon={Users} title="No scribes yet">Add your first scribe, or connect a Google Sheet that lists them.</EmptyState>
              )
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {bulk && (
                      <TableHead className="w-10">
                        <Checkbox
                          aria-label="Select all shown"
                          checked={rows.length > 0 && rows.every((r) => bulk.has(r.id))}
                          onChange={(e) => setBulk(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                        />
                      </TableHead>
                    )}
                    <TableHead>Name</TableHead>
                    {profilesOn && <TableHead>Division</TableHead>}
                    <TableHead className="hidden md:table-cell">Personal email</TableHead>
                    <TableHead className="hidden 2xl:table-cell">Phone</TableHead>
                    <TableHead>Site Training</TableHead>
                    <TableHead><abbr title="Last Day Available" className="no-underline">LDA</abbr></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((s) => (
                    <TableRow
                      key={s.id}
                      data-state={(bulk ? bulk.has(s.id) : selected?.id === s.id) ? "selected" : undefined}
                      {...(bulk
                        ? rowProps(bulk.has(s.id), () => toggleBulk(s.id), `Select ${s.name}`)
                        : rowProps(selected?.id === s.id, () => (setSelection({ mode: "edit", id: s.id }), revealEditor()), `Edit ${s.name}`))}
                    >
                      {bulk && (
                        <TableCell>
                          <Checkbox aria-label={`Select ${s.name}`} tabIndex={-1} checked={bulk.has(s.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleBulk(s.id)} />
                        </TableCell>
                      )}
                      <TableCell>
                        <div className="flex items-center gap-stack font-medium">
                          {s.name}
                          {!s.active && <Badge variant="secondary">Inactive</Badge>}
                          {s.onProbation && <Badge variant="warning">Probation</Badge>}
                          <FloatBadge isFloat={floats.has(s.id)} />
                          {s.soloFrom && s.soloFrom > todayIso() && <Badge variant="info">In training</Badge>}
                          {s.languages?.map((l) => (
                            <Badge key={l} variant="secondary">
                              {l}
                            </Badge>
                          ))}
                          {notInSheet.data?.has(s.id) && <NotInSheetBadge />}
                        </div>
                        <div className="text-muted-foreground text-xs">{s.workEmail}</div>
                      </TableCell>
                      {profilesOn && (
                        <TableCell className="whitespace-nowrap">
                          {s.divisionIds.length ? (
                            s.divisionIds.map((d) => divisionName.get(d) ?? "…").sort().join(", ")
                          ) : (
                            <span className="text-muted-foreground">None</span>
                          )}
                        </TableCell>
                      )}
                      <TableCell className="hidden max-w-48 truncate md:table-cell" title={s.personalEmail ?? undefined}>
                        {s.personalEmail ?? <span className="text-warning-foreground">Missing</span>}
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell">{s.phone}</TableCell>
                      <TableCell className="max-w-40 truncate" title={siteNames(sites.data, s.siteIds)}>{siteNames(sites.data, s.siteIds) || <span className="text-muted-foreground">None</span>}</TableCell>
                      <TableCell>
                        {s.lastDayAvailable ? <LdaBadge lastDayAvailable={s.lastDayAvailable} /> : <span className="text-muted-foreground">None set</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {selection?.mode === "new" && <ScribeForm key="new" divisions={divisions.data} onDone={(id) => setSelection(id ? { mode: "edit", id } : null)} />}
        {selected && (
          <div className="space-y-4">
            <ScribeForm key={selected.id} scribe={selected} divisions={divisions.data} onDone={() => setSelection(null)} />
            {/* Skills, requirements, probation, onboarding and notes (workstream 7, people_tools flag). */}
            <ScribePeoplePanel key={`people-${selected.id}`} scribeId={selected.id} />
          </div>
        )}
        {!selection && (
          <Card className="hidden h-fit border-dashed shadow-none lg:flex">
            <CardHeader>
              <CardDescription>Pick a scribe to edit their details and Site Training.</CardDescription>
            </CardHeader>
          </Card>
        )}
      </div>
    </div>
  );
}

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
function parseLanguages(v: string): string[] {
  const out: string[] = [];
  for (const raw of v.split(",")) {
    const l = raw.trim();
    if (!l) continue;
    const nice = l[0]!.toUpperCase() + l.slice(1);
    if (!out.some((x) => x.toLowerCase() === nice.toLowerCase())) out.push(nice);
  }
  return out.slice(0, 10);
}

function ScribeForm({ scribe, divisions, onDone }: { scribe?: DirectoryScribe; divisions?: DivisionView[]; onDone: (createdId?: string) => void }) {
  // Senior roles edit every Scribe. With scribe_profiles on, a Chief Scribe edits their own Home
  // Division's Scribes and sends a Change Request for anyone else (docs/adr/0023); with it off,
  // Chief Scribes see the record read-only and suggest changes (docs/adr/0011).
  const me = useMe();
  const profilesOn = useFlag("scribe_profiles");
  const canEditScribe = useCanEditScribe();
  const canEditDirectory = useCan("edit_directory");
  const canEdit = scribe ? canEditScribe(scribe.divisionIds) : canEditDirectory;
  const requestMode = profilesOn && !!scribe && !canEdit;
  const canSetDivision = canSetScribeDivision(me.role);
  const sendRequest = useSendChangeRequest();
  const [confirming, setConfirming] = useState<ScribeChangeSet | null>(null);
  const sites = useSites();
  const [form, setForm] = useState<FormState>(() => toForm(scribe));
  const [trainings, setTrainings] = useState<string[]>(scribe?.siteIds ?? []);
  useEffect(() => setTrainings(scribe?.siteIds ?? []), [scribe?.siteIds]);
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
        ...(profilesOn && canSetDivision ? { divisionIds: form.divisionIds } : {}),
      };
      if (scribe) return patch<DirectoryScribe>(`/api/directory/scribes/${scribe.id}`, body);
      const created = await post<DirectoryScribe>("/api/directory/scribes", {
        ...body,
        personalEmail: body.personalEmail ?? undefined,
        phone: body.phone ?? undefined,
        startDate: body.startDate ?? undefined,
      });
      if (trainings.length) await api(`/api/directory/scribes/${created.id}/trainings`, { method: "PUT", body: JSON.stringify({ siteIds: trainings }) });
      return created;
    },
    onSuccess: (row) => {
      toast(scribe ? `${row.name} saved` : `${row.name} added`);
      if (!scribe) onDone(row.id);
    },
  });
  const saveTrainings = useMutation({
    mutationFn: (siteIds: string[]) =>
      api<DirectoryScribe>(`/api/directory/scribes/${scribe!.id}/trainings`, { method: "PUT", body: JSON.stringify({ siteIds }) }),
    onSuccess: () => toast("Site Training saved"),
    // Put the checkboxes back the way the server has them.
    onError: () => setTrainings(scribe?.siteIds ?? []),
  });

  /** The edits on the form as a Change Request: only what differs from the record. */
  const proposedChanges = (): ScribeChangeSet =>
    scribe
      ? scribeChangesFrom(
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
        )
      : {};
  const myDivisions = (divisions ?? []).filter((d) => scribe?.divisionIds.includes(d.id));
  const chiefNames = [...new Set(myDivisions.flatMap((d) => d.chiefs.map((c) => c.name)))].sort();
  const approvers = chiefNames.length ? chiefNames.join(" or ") : "The Senior Chief Scribe";
  const divisionLabel = myDivisions.length ? myDivisions.map((d) => d.name).join(" and ") : "no division";
  const siteName = (id: string) => sites.data?.find((x) => x.id === id)?.name ?? "Unknown site";

  return (
    <Card
      id="directory-editor"
      className="h-fit scroll-mt-20 lg:sticky lg:top-6 lg:max-h-[calc(100svh-3rem)] lg:overflow-y-auto"
      onKeyDown={(e) => e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea, select") && onDone()}
    >
      <CardHeader className="grid-cols-[1fr_auto]">
        <div className="grid gap-inner">
          <CardTitle>{scribe ? scribe.name : "New scribe"}</CardTitle>
          {scribe && profilesOn && (
            <Link to={`/scribes/${scribe.id}`} className="text-link inline-flex w-fit items-center gap-inner text-xs font-medium hover:underline">
              <IdCard className="size-3.5" aria-hidden /> Open profile
            </Link>
          )}
          {scribe && (
            <div className="flex items-center gap-stack">
              <LdaBadge lastDayAvailable={scribe.lastDayAvailable} />
              {!scribe.userId && <span className="text-muted-foreground text-xs">Hasn't signed in yet</span>}
            </div>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close editor" onClick={() => onDone()}>
          <X />
        </Button>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!requestMode) return save.mutate();
            const changes = proposedChanges();
            if (Object.keys(changes).length === 0) toast("Change a field first, then send the request.");
            else (sendRequest.reset(), setConfirming(changes));
          }}
        >
          {requestMode && (
            <Alert>
              <AlertDescription>
                {scribe!.name} is in {divisionLabel}. Make your changes, then send them to {approvers === "The Senior Chief Scribe" ? "the Senior Chief Scribe" : approvers} to approve.
              </AlertDescription>
            </Alert>
          )}
          <fieldset disabled={!canEdit && !requestMode} className="grid gap-stack">
          <Field label="Name" htmlFor="s-name">
            <Input id="s-name" required autoFocus={!scribe} autoComplete="off" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          {profilesOn && (
            <fieldset className="grid gap-inner" aria-describedby="s-division-hint">
              <legend className="mb-1.5 text-sm leading-none font-medium">Divisions</legend>
              <div className="flex flex-wrap gap-x-group gap-y-stack">
                {(divisions ?? []).map((d) => (
                  <label key={d.id} className="flex items-center gap-stack text-sm">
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
                  ? "The chief scribes of these divisions manage this scribe. Scribes still pick up shifts in any division."
                  : "Only the Senior Chief Scribe or Account Manager changes a scribe's divisions."}
              </p>
            </fieldset>
          )}
          <Field label="Work email (sign-in)" htmlFor="s-work">
            <Input id="s-work" type="email" required placeholder="name@scribeamerica.com" value={form.workEmail} onChange={(e) => set("workEmail", e.target.value)} />
          </Field>
          <Field label="Personal email" htmlFor="s-personal">
            <Input id="s-personal" type="email" aria-describedby="s-personal-hint" value={form.personalEmail} onChange={(e) => set("personalEmail", e.target.value)} />
            <p id="s-personal-hint" className="text-muted-foreground text-xs">Shift Reminders and Booking Links go here.</p>
          </Field>
          <div className="grid grid-cols-2 gap-stack">
            <Field label="Phone" htmlFor="s-phone">
              <Input id="s-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
            </Field>
            <Field label="Start date" htmlFor="s-start">
              <Input id="s-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </Field>
          </div>
          <Field label="Last Day Available" htmlFor="s-lda">
            <div className="flex items-center gap-stack">
              <Input id="s-lda" type="date" value={form.lastDayAvailable} onChange={(e) => set("lastDayAvailable", e.target.value)} />
              {form.lastDayAvailable && (
                <Button type="button" variant="ghost" size="sm" onClick={() => set("lastDayAvailable", "")}>
                  Clear
                </Button>
              )}
            </div>
            {scribe && <LdaConfirmation lastDayAvailable={scribe.lastDayAvailable} ldaConfirmedAt={scribe.ldaConfirmedAt} />}
          </Field>
          <Field label="Solo from" htmlFor="s-solo">
            <Input id="s-solo" type="date" aria-describedby="s-solo-hint" value={form.soloFrom} onChange={(e) => set("soloFrom", e.target.value)} />
            <p id="s-solo-hint" className="text-muted-foreground text-xs">First day working solo. Until then they're in training and can't pick up shifts. Leave empty if they're past training.</p>
          </Field>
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
          <label className="flex items-start gap-stack text-sm">
            <Checkbox className="mt-0.5" checked={form.onProbation} onChange={(e) => set("onProbation", e.target.checked)} />
            <span>
              On probation
              <span className="text-muted-foreground block text-xs">Can't pick up open or posted shifts in the portal.</span>
            </span>
          </label>
          <label className="flex items-start gap-stack text-sm">
            <Checkbox className="mt-0.5" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
            <span>
              Active
              <span className="text-muted-foreground block text-xs">Inactive scribes are hidden from scheduling lists.</span>
            </span>
          </label>
          {scribe && <ScribeCoverageFields scribeId={scribe.id} />}
          {!scribe && (
            <Field label="Site Training">
              <SiteChecklist sites={sites.data ?? []} value={trainings} onChange={setTrainings} />
            </Field>
          )}
          </fieldset>
          {save.isError && (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(save.error)}</AlertDescription>
            </Alert>
          )}
          {canEdit ? (
            <div className="flex items-center gap-stack">
              <Button type="submit" loading={save.isPending}>
                {scribe ? "Save changes" : "Add scribe"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => onDone()}>Cancel</Button>
            </div>
          ) : requestMode ? (
            <div className="flex flex-wrap items-center gap-stack">
              <Button type="submit">
                <Send /> Ask to change
              </Button>
              <Button type="button" variant="ghost" onClick={() => (setForm(toForm(scribe)), setTrainings(scribe?.siteIds ?? []))}>
                Reset
              </Button>
              <ScribeSummaryButton scribeId={scribe!.id} name={scribe!.name} />
            </div>
          ) : (
            scribe && (
              <div className="flex flex-wrap gap-stack">
                <SuggestChangeButton target={{ about: "scribe", scribeId: scribe.id, name: scribe.name }} />
                <ScribeSummaryButton scribeId={scribe.id} name={scribe.name} />
              </div>
            )
          )}
        </form>

        {scribe && confirming && (
          <SendChangeRequestDialog
            open
            onOpenChange={(o) => !o && setConfirming(null)}
            scribeName={scribe.name}
            approvers={approvers}
            lines={scribeChangeLines({ ...scribe, languages: scribe.languages ?? [] }, confirming, siteName)}
            sending={sendRequest.isPending}
            error={sendRequest.error}
            onSend={(note) =>
              sendRequest.mutate(
                { scribeId: scribe.id, changes: confirming, note },
                {
                  onSuccess: () => {
                    toast(`Sent to ${approvers === "The Senior Chief Scribe" ? "the Senior Chief Scribe" : approvers}`);
                    setConfirming(null);
                    setForm(toForm(scribe));
                    setTrainings(scribe.siteIds);
                  },
                },
              )
            }
          />
        )}
        {scribe && canEdit && (
          <div className="mt-3">
            <ScribeSummaryButton scribeId={scribe.id} name={scribe.name} />
          </div>
        )}
        {scribe && <SheetProvenance kind="scribes" id={scribe.id} />}
        {scribe && (
          <>
            <Separator className="my-4" />
            <div className="grid gap-stack">
              <div className="text-sm font-medium">Site Training</div>
              <p className="text-muted-foreground text-xs">
                Trained scribes are listed first when you assign a shift at that site.
                {canEdit ? " Changes save as you tick." : requestMode ? " Ticks go into your change request." : ""}
              </p>
              <SiteChecklist
                sites={sites.data ?? []}
                value={trainings}
                disabled={(!canEdit && !requestMode) || saveTrainings.isPending}
                onChange={(next) => {
                  setTrainings(next);
                  if (!requestMode) saveTrainings.mutate(next);
                }}
              />
              {saveTrainings.isError && <p className="text-destructive text-xs">{errorMessage(saveTrainings.error)}</p>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Today's date (YYYY-MM-DD) on this device, for the "In training" badge. */
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
