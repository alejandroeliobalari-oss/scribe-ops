/**
 * Scribe directory (admin only): contact details incl. personal email and phone, Last Day Available,
 * and the Site Training editor. Owned by workstream: Directories, documents and metrics.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Search, X } from "lucide-react";
import type { DirectoryScribe, ScribeUpdate } from "@scribe-ops/shared";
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
import { Field, SiteChecklist, errorMessage, siteNames, useSites } from "@/features/directory/shared";
import { NotInSheetBadge, SheetButton, SheetProvenance, useSheetFlags } from "@/features/sheets/shared";

type Selection = { mode: "new" } | { mode: "edit"; id: string } | null;

export function ScribesPage() {
  // Trainings are part of each row; the API emits a "scribe" event when they change too.
  const scribes = useQuery({ queryKey: liveKey("scribe"), queryFn: () => get<DirectoryScribe[]>("/api/directory/scribes") });
  const sites = useSites();
  const notInSheet = useSheetFlags("scribes");
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (scribes.data ?? []).filter(
      (s) =>
        (showInactive || s.active) &&
        (!needle || [s.name, s.workEmail, s.personalEmail ?? "", s.phone ?? ""].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [scribes.data, q, showInactive]);
  const selected = selection?.mode === "edit" ? scribes.data?.find((s) => s.id === selection.id) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scribes"
        description="Contact details, Last Day Available and Site Training. Only Admins can see this page."
        actions={
          <div className="flex gap-2">
            <SheetButton />
            <Button onClick={() => setSelection({ mode: "new" })}>
              <Plus /> Add scribe
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-primary size-4" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show inactive
        </label>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="py-0">
          <CardContent className="px-0">
            {scribes.isPending ? (
              <Skeleton className="m-4 h-6" />
            ) : scribes.isError ? (
              <p className="text-destructive p-4 text-sm">{errorMessage(scribes.error)}</p>
            ) : rows.length === 0 ? (
              <p className="text-muted-foreground p-4 text-sm">{q ? "No scribes match." : "No scribes yet."}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Personal email</TableHead>
                    <TableHead className="hidden xl:table-cell">Phone</TableHead>
                    <TableHead>Site Training</TableHead>
                    <TableHead>LDA</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((s) => (
                    <TableRow
                      key={s.id}
                      data-state={selected?.id === s.id ? "selected" : undefined}
                      className="cursor-pointer"
                      onClick={() => setSelection({ mode: "edit", id: s.id })}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2 font-medium">
                          {s.name}
                          {!s.active && <Badge variant="secondary">Inactive</Badge>}
                          {notInSheet.data?.has(s.id) && <NotInSheetBadge />}
                        </div>
                        <div className="text-muted-foreground text-xs">{s.workEmail}</div>
                      </TableCell>
                      <TableCell className="max-w-48 truncate">{s.personalEmail ?? <span className="text-muted-foreground">Missing</span>}</TableCell>
                      <TableCell className="hidden xl:table-cell">{s.phone}</TableCell>
                      <TableCell className="max-w-40 truncate">{siteNames(sites.data, s.siteIds) || <span className="text-muted-foreground">None</span>}</TableCell>
                      <TableCell>
                        <LdaBadge lastDayAvailable={s.lastDayAvailable} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {selection?.mode === "new" && <ScribeForm key="new" onDone={(id) => setSelection(id ? { mode: "edit", id } : null)} />}
        {selected && <ScribeForm key={selected.id} scribe={selected} onDone={() => setSelection(null)} />}
        {!selection && (
          <Card className="hidden lg:flex">
            <CardHeader>
              <CardDescription>Select a scribe to edit their details and Site Training.</CardDescription>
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
}

const toForm = (s?: DirectoryScribe): FormState => ({
  name: s?.name ?? "",
  workEmail: s?.workEmail ?? "",
  personalEmail: s?.personalEmail ?? "",
  phone: s?.phone ?? "",
  startDate: s?.startDate ?? "",
  lastDayAvailable: s?.lastDayAvailable ?? "",
  active: s?.active ?? true,
});

function ScribeForm({ scribe, onDone }: { scribe?: DirectoryScribe; onDone: (createdId?: string) => void }) {
  const sites = useSites();
  const [form, setForm] = useState<FormState>(() => toForm(scribe));
  const [trainings, setTrainings] = useState<string[]>(scribe?.siteIds ?? []);
  useEffect(() => setTrainings(scribe?.siteIds ?? []), [scribe?.siteIds]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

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
      if (!scribe) onDone(row.id);
    },
  });
  const saveTrainings = useMutation({
    mutationFn: (siteIds: string[]) =>
      api<DirectoryScribe>(`/api/directory/scribes/${scribe!.id}/trainings`, { method: "PUT", body: JSON.stringify({ siteIds }) }),
  });

  return (
    <Card className="h-fit">
      <CardHeader className="grid-cols-[1fr_auto]">
        <div className="grid gap-1">
          <CardTitle>{scribe ? scribe.name : "New scribe"}</CardTitle>
          {scribe && (
            <div className="flex items-center gap-2">
              <LdaBadge lastDayAvailable={scribe.lastDayAvailable} />
              {!scribe.userId && <span className="text-muted-foreground text-xs">Hasn't signed in yet</span>}
            </div>
          )}
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={() => onDone()}>
          <X />
        </Button>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" htmlFor="s-name">
            <Input id="s-name" required value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Work email (sign-in)" htmlFor="s-work">
            <Input id="s-work" type="email" required placeholder="name@scribeamerica.com" value={form.workEmail} onChange={(e) => set("workEmail", e.target.value)} />
          </Field>
          <Field label="Personal email (reminders and invites go here)" htmlFor="s-personal">
            <Input id="s-personal" type="email" value={form.personalEmail} onChange={(e) => set("personalEmail", e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone" htmlFor="s-phone">
              <Input id="s-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
            </Field>
            <Field label="Start date" htmlFor="s-start">
              <Input id="s-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </Field>
          </div>
          <Field label="Last Day Available" htmlFor="s-lda">
            <div className="flex items-center gap-2">
              <Input id="s-lda" type="date" value={form.lastDayAvailable} onChange={(e) => set("lastDayAvailable", e.target.value)} />
              {form.lastDayAvailable && (
                <Button type="button" variant="ghost" size="sm" onClick={() => set("lastDayAvailable", "")}>
                  Clear
                </Button>
              )}
            </div>
            {scribe && <LdaConfirmation lastDayAvailable={scribe.lastDayAvailable} ldaConfirmedAt={scribe.ldaConfirmedAt} />}
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-primary size-4" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
            Active (inactive scribes are hidden from scheduling lists)
          </label>
          {!scribe && (
            <Field label="Site Training">
              <SiteChecklist sites={sites.data ?? []} value={trainings} onChange={setTrainings} />
            </Field>
          )}
          {save.isError && (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(save.error)}</AlertDescription>
            </Alert>
          )}
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={save.isPending}>
              {scribe ? "Save changes" : "Add scribe"}
            </Button>
            {save.isSuccess && scribe && <span className="text-success text-xs">Saved</span>}
          </div>
        </form>

        {scribe && <SheetProvenance kind="scribes" id={scribe.id} />}
        {scribe && (
          <>
            <Separator className="my-4" />
            <div className="grid gap-2">
              <div className="text-sm font-medium">Site Training</div>
              <p className="text-muted-foreground text-xs">Scribes can only request or claim Open Shifts at sites they're trained for. Changes save right away.</p>
              <SiteChecklist
                sites={sites.data ?? []}
                value={trainings}
                disabled={saveTrainings.isPending}
                onChange={(next) => {
                  setTrainings(next);
                  saveTrainings.mutate(next);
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
