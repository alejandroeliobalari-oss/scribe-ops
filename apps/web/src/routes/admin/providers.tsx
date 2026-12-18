/**
 * Provider directory with per-provider Preference Documents.
 * Owned by workstream: Directories, documents and metrics.
 */
import { ExportButton } from "@/features/export/export-button";
import { useMemo, useState } from "react";
import { useUrlSelection } from "@/features/admin-tools/use-url-selection";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Paperclip, Plus, Stethoscope, Trash2, X } from "lucide-react";
import type { DirectoryProvider, PreferenceDocument, ProviderUpdate } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { DocumentList, DocumentUpload } from "@/features/directory/documents";
import { Field, SearchInput, SiteChecklist, errorMessage, revealEditor, rowProps, siteNames, useSites } from "@/features/directory/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { NotInSheetBadge, SheetButton, SheetProvenance, useSheetFlags } from "@/features/sheets/shared";
import { ProviderToolsPanel } from "@/features/people/provider-panel";
import { ProviderIntrosPanel } from "@/features/client-reports/provider-intros";
import { useCan } from "@/lib/auth";
import { SuggestChangeButton } from "@/features/team/change-request";
import { useDivisions } from "@/features/team/team-settings";

type Selection = { mode: "new" } | { mode: "edit"; id: string } | null;

export function ProvidersPage() {
  const canEdit = useCan("edit_directory");
  const divisions = useDivisions();
  const divisionName = new Map((divisions.data ?? []).map((d) => [d.id, d.name]));
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  const sites = useSites();
  const notInSheet = useSheetFlags("providers");
  const [q, setQ] = useState("");
  const [siteFilter, setSiteFilter] = useState("");
  const [selection, setSelection] = useState<Selection>(null);
  useUrlSelection((id) => setSelection({ mode: "edit", id }));

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (providers.data ?? []).filter(
      (p) =>
        (!siteFilter || p.siteIds.includes(siteFilter)) &&
        (!needle || [p.name, p.email ?? "", p.specialty ?? ""].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [providers.data, q, siteFilter]);
  const selected = selection?.mode === "edit" ? providers.data?.find((p) => p.id === selection.id) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Providers"
        description={
          canEdit
            ? "Clinicians your scribes work for, and their Preference Documents."
            : "Clinicians at your sites, and their Preference Documents. If a provider's schedule or details change, open them and suggest a change."
        }
        actions={
          canEdit ? (
            <div className="flex gap-stack">
              <ExportButton dataset="providers" />
              <SheetButton />
              <Button onClick={() => (setSelection({ mode: "new" }), revealEditor())}>
                <Plus /> Add provider
              </Button>
            </div>
          ) : (
            <div className="flex gap-stack">
              <ExportButton dataset="providers" />
              <SuggestChangeButton target={{ about: "other" }} />
            </div>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-stack">
        <SearchInput value={q} onChange={setQ} placeholder="Search name, email or specialty" />
        <NativeSelect aria-label="Filter by site" className="w-full sm:w-48" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
          <option value="">All sites</option>
          {sites.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
        {providers.data && (
          <span className="text-muted-foreground ml-auto text-xs tabular-nums" aria-live="polite">
            {rows.length} of {providers.data.length} providers
          </span>
        )}
      </div>

      <div className="grid items-start gap-group lg:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="py-0">
          <CardContent className="px-0">
            {providers.isPending ? (
              <Skeleton className="m-4 h-6" />
            ) : providers.isError ? (
              <QueryError message={errorMessage(providers.error)} onRetry={() => providers.refetch()} />
            ) : rows.length === 0 ? (
              q || siteFilter ? (
                <EmptyState
                  title="No providers match"
                  action={<Button variant="outline" onClick={() => (setQ(""), setSiteFilter(""))}>Clear search and filter</Button>}
                />
              ) : (
                <EmptyState icon={Stethoscope} title="No providers yet">Add your first provider, or connect a Google Sheet that lists them.</EmptyState>
              )
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead className="hidden md:table-cell">Email</TableHead>
                    <TableHead className="hidden 2xl:table-cell">Phone</TableHead>
                    <TableHead>Sites</TableHead>
                    <TableHead className="text-right">Docs</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((p) => (
                    <TableRow
                      key={p.id}
                      data-state={selected?.id === p.id ? "selected" : undefined}
                      {...rowProps(selected?.id === p.id, () => (setSelection({ mode: "edit", id: p.id }), revealEditor()), `Edit ${p.name}`)}
                    >
                      <TableCell>
                        <div className="flex items-center gap-stack font-medium">
                          {p.name}
                          {notInSheet.data?.has(p.id) && <NotInSheetBadge />}
                        </div>
                        <div className="text-muted-foreground text-xs">
                          {[p.specialty, p.language, p.divisionId ? divisionName.get(p.divisionId) : divisions.data?.length ? "No division" : null].filter(Boolean).join(" · ")}
                        </div>
                      </TableCell>
                      <TableCell className="hidden max-w-56 truncate md:table-cell" title={p.email ?? undefined}>
                        {p.email ?? <span className="text-warning-foreground">Missing</span>}
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell">{p.phone}</TableCell>
                      <TableCell className="max-w-48 truncate" title={siteNames(sites.data, p.siteIds)}>{siteNames(sites.data, p.siteIds)}</TableCell>
                      <TableCell className="text-right">
                        {p.documentCount > 0 && (
                          <span className="text-muted-foreground inline-flex items-center gap-inner text-xs" aria-label={`${p.documentCount} documents`}>
                            <Paperclip className="size-3" aria-hidden />
                            {p.documentCount}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {selection?.mode === "new" && <ProviderForm key="new" onDone={(id) => setSelection(id ? { mode: "edit", id } : null)} />}
        {selected && (
          <div className="space-y-4">
            <ProviderForm key={selected.id} provider={selected} onDone={() => setSelection(null)} />
            {/* Onboarding checklist, needed skills, read-only link and pulse (workstream 7, provider_tools flag). */}
            <ProviderToolsPanel key={`tools-${selected.id}`} providerId={selected.id} />
            {/* Scribe intros (round two WS6, docs/adr/0030). */}
            <ProviderIntrosPanel key={`intros-${selected.id}`} providerId={selected.id} />
          </div>
        )}
        {!selection && (
          <Card className="hidden h-fit border-dashed shadow-none lg:flex">
            <CardHeader>
              <CardDescription>Pick a provider to edit their details and Preference Documents.</CardDescription>
            </CardHeader>
          </Card>
        )}
      </div>
    </div>
  );
}

function ProviderForm({ provider, onDone }: { provider?: DirectoryProvider; onDone: (createdId?: string) => void }) {
  const sites = useSites();
  // Chief Scribes see the record read-only and suggest changes instead (docs/adr/0011).
  const canEdit = useCan("edit_directory");
  const [form, setForm] = useState({
    name: provider?.name ?? "",
    email: provider?.email ?? "",
    phone: provider?.phone ?? "",
    specialty: provider?.specialty ?? "",
    siteIds: provider?.siteIds ?? [],
    divisionId: provider?.divisionId ?? "",
    language: provider?.language ?? "",
    genderPreference: (provider?.genderPreference ?? "") as "" | "female" | "male",
  });
  const divisions = useDivisions();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toast = useToast();
  const confirm = useConfirm();
  const docs = useQuery({
    queryKey: liveKey("preference_document", provider?.id),
    queryFn: () => get<PreferenceDocument[]>(`/api/documents/providers/${provider!.id}`),
    enabled: !!provider,
  });

  const save = useMutation({
    mutationFn: async () => {
      const body: ProviderUpdate = {
        name: form.name.trim(),
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        specialty: form.specialty.trim() || null,
        siteIds: form.siteIds,
        divisionId: form.divisionId || null,
        language: form.language.trim() || null,
        genderPreference: form.genderPreference || null,
      };
      if (provider) return patch<DirectoryProvider>(`/api/directory/providers/${provider.id}`, body);
      return post<DirectoryProvider>("/api/directory/providers", {
        ...body,
        email: body.email ?? undefined,
        phone: body.phone ?? undefined,
        specialty: body.specialty ?? undefined,
      });
    },
    onSuccess: (row) => {
      toast(provider ? `${row.name} saved` : `${row.name} added`);
      if (!provider) onDone(row.id);
    },
  });
  const remove = useMutation({
    mutationFn: () => del(`/api/directory/providers/${provider!.id}`),
    onSuccess: () => {
      toast(`${provider!.name} deleted`);
      onDone();
    },
  });

  return (
    <Card
      id="directory-editor"
      className="h-fit scroll-mt-20"
      onKeyDown={(e) => e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea, select") && onDone()}
    >
      <CardHeader className="grid-cols-[1fr_auto]">
        <CardTitle>{provider ? provider.name : "New provider"}</CardTitle>
        <Button variant="ghost" size="icon-sm" aria-label="Close editor" onClick={() => onDone()}>
          <X />
        </Button>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-stack"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <fieldset disabled={!canEdit} className="grid gap-stack">
          <Field label="Name" htmlFor="p-name">
            <Input id="p-name" required autoFocus={!provider} autoComplete="off" placeholder="Dr. Avery Lin" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Specialty" htmlFor="p-spec">
            <Input id="p-spec" placeholder="Emergency medicine" value={form.specialty} onChange={(e) => set("specialty", e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-stack">
            <Field label="Language needed" htmlFor="p-lang">
              <Input id="p-lang" placeholder="e.g. Spanish" maxLength={40} value={form.language} onChange={(e) => set("language", e.target.value)} />
            </Field>
            <Field label="Scribe preference" htmlFor="p-gender">
              <NativeSelect id="p-gender" className="w-full" value={form.genderPreference} onChange={(e) => set("genderPreference", e.target.value as "" | "female" | "male")}>
                <option value="">No preference</option>
                <option value="female">Prefers a female scribe</option>
                <option value="male">Prefers a male scribe</option>
              </NativeSelect>
            </Field>
            <p className="text-muted-foreground col-span-2 -mt-1 text-xs">Shown to scribes on every shift with this provider. Information only: it never stops anyone from picking up.</p>
          </div>
          <div className="grid grid-cols-2 gap-stack">
            <Field label="Email" htmlFor="p-email" className="col-span-2">
              <Input id="p-email" type="email" aria-describedby="p-email-hint" value={form.email} onChange={(e) => set("email", e.target.value)} />
              <p id="p-email-hint" className="text-muted-foreground text-xs">Provider Notices go here.</p>
            </Field>
            <Field label="Phone" htmlFor="p-phone">
              <Input id="p-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
            </Field>
          </div>
          <Field label="Division" htmlFor="p-division">
            <NativeSelect id="p-division" className="w-full" aria-describedby="p-division-hint" value={form.divisionId} onChange={(e) => set("divisionId", e.target.value)}>
              <option value="">No division</option>
              {divisions.data?.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </NativeSelect>
            <p id="p-division-hint" className="text-muted-foreground text-xs">That division's Chief Scribes run this provider's shifts at every location.</p>
          </Field>
          <Field label="Locations they work at">
            <SiteChecklist sites={sites.data ?? []} value={form.siteIds} onChange={(v) => set("siteIds", v)} disabled={!canEdit} />
          </Field>
          </fieldset>
          {(save.isError || remove.isError) && (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(save.error ?? remove.error)}</AlertDescription>
            </Alert>
          )}
          {!canEdit && provider && (
            <div>
              <SuggestChangeButton target={{ about: "provider", providerId: provider.id, name: provider.name }} />
            </div>
          )}
          {canEdit && <div className="flex items-center gap-stack">
            <Button type="submit" loading={save.isPending}>
              {provider ? "Save changes" : "Add provider"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => onDone()}>Cancel</Button>
            {provider && (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive hover:text-destructive ml-auto"
                loading={remove.isPending}
                onClick={async () => {
                  const ok = await confirm({
                    title: `Delete ${provider.name}?`,
                    description: "Their Preference Documents are deleted too. Providers with shifts can't be deleted.",
                    confirmLabel: "Delete provider",
                    destructive: true,
                  });
                  if (ok) remove.mutate();
                }}
              >
                <Trash2 /> Delete
              </Button>
            )}
          </div>}
        </form>

        {provider && <SheetProvenance kind="providers" id={provider.id} />}
        {provider && (
          <>
            <Separator className="my-4" />
            <div className="grid gap-stack">
              <div>
                <div className="text-sm font-medium">Preference Documents</div>
                <p className="text-muted-foreground text-xs">Scribes with shifts for this provider can view these.</p>
              </div>
              {docs.isPending ? <Skeleton className="h-6" /> : <DocumentList documents={docs.data ?? []} canDelete={canEdit} />}
              {canEdit && <DocumentUpload providerId={provider.id} />}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
