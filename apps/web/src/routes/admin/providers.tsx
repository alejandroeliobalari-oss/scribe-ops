/**
 * Provider directory with per-provider Preference Documents.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useMemo, useState } from "react";
import { Missing } from "@/components/ui/text";
import { useSearchParams } from "react-router";
import { useRememberRecord } from "@/features/ease/records";
import { useUrlSelection } from "@/features/admin-tools/use-url-selection";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Paperclip, Plus, Stethoscope, Trash2, X } from "lucide-react";
import type { DirectoryProvider, PreferenceDocument, ProviderUpdate, WeeklyPatternView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field as KitField } from "@/components/ui/field";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Fab } from "@/components/ui/page-actions";
import { FilterSheet } from "@/components/ui/sheet";
import { SplitPane } from "@/components/ui/split-pane";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { ContactButtons, FilterChip, SavedViewsBar, SiteChips, useIsPhone, useIsWide, useSavedViews } from "@/features/directory/people-ui";
import { ExportColumnsButton } from "@/features/directory/export-columns";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { PreferenceSummaryPanel } from "@/features/leadership/preference-summary";
import { DocumentList, DocumentUpload } from "@/features/directory/documents";
import { Field, SearchInput, SiteChecklist, errorMessage, useSites } from "@/features/directory/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { NativeSelect } from "@/components/ui/native-select";
import { NotInSheetBadge, SheetButton, SheetProvenance, useSheetFlags } from "@/features/sheets/shared";
import { ProviderToolsPanel } from "@/features/people/provider-panel";
import { ProviderIntrosPanel } from "@/features/client-reports/provider-intros";
import { ProviderPortalPanel } from "@/features/provider-portal/provider-portal-panel";
import { useCan } from "@/lib/auth";
import { SuggestChangeButton } from "@/features/team/change-request";
import { useDivisions } from "@/features/team/team-settings";
import { Peek } from "@/features/ease/peek-card";
import { useWords } from "@/lib/words";

type Selection = { mode: "new" } | { mode: "edit"; id: string } | null;

export function ProvidersPage() {
  const w = useWords();
  const canEdit = useCan("edit_directory");
  const divisions = useDivisions();
  const divisionName = useMemo(() => new Map((divisions.data ?? []).map((d) => [d.id, d.name])), [divisions.data]);
  const providers = useQuery({ queryKey: liveKey("provider"), queryFn: () => get<DirectoryProvider[]>("/api/directory/providers") });
  // DIR8: the regular scribe (most regular schedules) and the backup (next most), from Weekly Patterns.
  const patterns = useQuery({ queryKey: liveKey("weekly_pattern"), queryFn: () => get<WeeklyPatternView[]>("/api/patterns") });
  const sites = useSites();
  const notInSheet = useSheetFlags("providers");
  const isPhone = useIsPhone();
  const isWide = useIsWide();
  const toast = useToast();
  const [params] = useSearchParams();
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<ProviderFilters>(() => ({ ...NO_FILTERS, site: params.get("site") ?? "", division: params.get("division") ?? "" }));
  const [draft, setDraft] = useState<ProviderFilters>(filters);
  const [selection, setSelection] = useState<Selection>(null);
  useUrlSelection((id) => setSelection({ mode: "edit", id }));
  const saved = useSavedViews<ProviderFilters>("providers", [
    { id: "noscribe", name: "No regular scribe", filters: { ...NO_FILTERS, quick: ["noRegular"] } },
    { id: "noemail", name: "No email", filters: { ...NO_FILTERS, quick: ["noEmail"] } },
  ]);

  const regulars = useMemo(() => {
    const by = new Map<string, Map<string, { name: string; n: number }>>();
    for (const p of patterns.data ?? []) {
      if (!p.scribeId || !p.scribeName) continue;
      const m = by.get(p.providerId) ?? new Map();
      const cur = m.get(p.scribeId) ?? { name: p.scribeName, n: 0 };
      cur.n += p.weekdays.length || 1;
      m.set(p.scribeId, cur);
      by.set(p.providerId, m);
    }
    const out = new Map<string, { regular?: string; backup?: string }>();
    for (const [pid, m] of by) {
      const top = [...m.values()].sort((a, b) => b.n - a.n);
      out.set(pid, { regular: top[0]?.name, backup: top[1]?.name });
    }
    return out;
  }, [patterns.data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const has = (k: ProviderQuick) => filters.quick.includes(k);
    return (providers.data ?? []).filter(
      (p) =>
        (!filters.site || p.siteIds.includes(filters.site)) &&
        (!filters.division || (filters.division === "none" ? !p.divisionId : p.divisionId === filters.division)) &&
        (!has("noRegular") || !regulars.get(p.id)?.regular) &&
        (!has("noEmail") || !p.email) &&
        (!has("language") || !!p.language) &&
        (!needle || [p.name, p.email ?? "", p.specialty ?? ""].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [providers.data, q, filters, regulars]);
  const selected = selection?.mode === "edit" ? providers.data?.find((p) => p.id === selection.id) : undefined;
  useRememberRecord(selected ? { kind: "provider", id: selected.id, title: selected.name, to: `/providers?id=${selected.id}` } : null);
  const siteList = (p: DirectoryProvider) => p.siteIds.map((id) => sites.data?.find((s) => s.id === id)?.name).filter((n): n is string => !!n);
  const anyFilter = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  const chips = [
    ...(filters.site ? [{ key: "site", label: sites.data?.find((s) => s.id === filters.site)?.name ?? "Site", onRemove: () => setFilters({ ...filters, site: "" }) }] : []),
    ...(filters.division
      ? [{ key: "division", label: filters.division === "none" ? "No division" : (divisionName.get(filters.division) ?? "Division"), onRemove: () => setFilters({ ...filters, division: "" }) }]
      : []),
  ];

  const columns: DataColumn<DirectoryProvider>[] = [
    {
      id: "name",
      header: "Name",
      sortValue: (p) => p.name,
      cell: (p) => (
        <span className="flex min-w-0 items-center gap-stack">
          <ScribeAvatar name={p.name.replace(/^dr\.?\s+/i, "")} photoUrl={null} size="sm" />
          <span className="grid min-w-0 gap-0.5">
            <span className="flex flex-wrap items-center gap-inner font-medium">
              <Peek kind="provider" id={p.id} name={p.name} />
              {notInSheet.data?.has(p.id) && <NotInSheetBadge />}
            </span>
            <span className="text-muted-foreground text-xs">
              {[p.specialty, p.language && `Needs ${p.language}`, p.divisionId ? divisionName.get(p.divisionId) : divisions.data?.length ? "No division" : null].filter(Boolean).join(" · ")}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: "scribes",
      header: "Regular scribe",
      sortValue: (p) => regulars.get(p.id)?.regular ?? null,
      cell: (p) => {
        const r = regulars.get(p.id);
        if (!r?.regular) return <Missing>None</Missing>;
        return (
          <span className="grid gap-0.5">
            <span>{r.regular}</span>
            {r.backup && <span className="text-muted-foreground text-xs">Backup: {r.backup}</span>}
          </span>
        );
      },
    },
    { id: "sites", header: "Sites", priority: 2, sortValue: (p) => siteList(p).join(", "), cell: (p) => <SiteChips names={siteList(p)} /> },
    {
      id: "phone",
      header: "Phone",
      priority: 3,
      sortValue: (p) => p.phone,
      cell: (p) =>
        p.phone ? (
          <span className="flex flex-wrap items-center gap-stack">
            <span className="whitespace-nowrap">{p.phone}</span>
            {isPhone && <ContactButtons phone={p.phone} name={p.name} />}
          </span>
        ) : null,
    },
    {
      id: "email",
      header: "Email",
      priority: 4,
      cardLabel: false,
      sortValue: (p) => p.email,
      cell: (p) => (p.email ? <span className="break-all">{p.email}</span> : <span className="text-warning-foreground">Missing</span>),
    },
    {
      id: "docs",
      header: "Docs",
      align: "end",
      priority: 2,
      sortValue: (p) => p.documentCount,
      cell: (p) =>
        p.documentCount > 0 ? (
          <span className="text-muted-foreground inline-flex items-center gap-inner text-xs" aria-label={`${p.documentCount} documents`}>
            <Paperclip className="size-3" aria-hidden />
            {p.documentCount}
          </span>
        ) : null,
    },
  ];

  const editor =
    selection?.mode === "new" ? (
      <ProviderForm key="new" variant={isWide ? "panel" : "dialog"} onDone={(id) => setSelection(id ? { mode: "edit", id } : null)} />
    ) : selected ? (
      <ProviderForm key={selected.id} provider={selected} variant={isWide ? "panel" : "dialog"} onDone={() => setSelection(null)} />
    ) : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={w.Providers}
        description={
          canEdit
            ? `Keep each clinician's details, ${w.workers} and preference documents up to date.`
            : `Find clinicians at your ${w.places} and their preference documents. If something changes, open the ${w.provider} and suggest a change.`
        }
        actions={
          <div className="flex flex-wrap gap-stack">
            <ExportColumnsButton
              page="providers"
              title={w.Providers}
              rows={rows}
              columns={[
                { id: "name", label: "Name", value: (p) => p.name },
                { id: "specialty", label: "Specialty", value: (p) => p.specialty },
                { id: "division", label: "Division", value: (p) => (p.divisionId ? (divisionName.get(p.divisionId) ?? "") : "") },
                { id: "sites", label: "Sites", value: (p) => siteList(p).join(", ") },
                { id: "regular", label: "Regular scribe", value: (p) => regulars.get(p.id)?.regular ?? "" },
                { id: "backup", label: "Backup scribe", value: (p) => regulars.get(p.id)?.backup ?? "", defaultOn: false },
                { id: "email", label: "Email", value: (p) => p.email },
                { id: "phone", label: "Phone", value: (p) => p.phone },
                { id: "language", label: "Language needed", value: (p) => p.language, defaultOn: false },
              ]}
            />
            {canEdit ? (
              <>
                <SheetButton />
                <Button className="max-md:hidden" onClick={() => setSelection({ mode: "new" })}>
                  <Plus /> Add provider
                </Button>
              </>
            ) : (
              <SuggestChangeButton target={{ about: "other" }} />
            )}
          </div>
        }
      />
      <div className="grid gap-stack">
        <div className="flex flex-wrap items-center gap-stack">
          <SearchInput value={q} onChange={setQ} placeholder="Search name, email or specialty" />
          <FilterSheet chips={chips} onOpen={() => setDraft(filters)} onApply={() => setFilters(draft)} onClear={() => setFilters({ ...filters, site: "", division: "" })}>
            <KitField label="Site">
              <NativeSelect value={draft.site} onChange={(e) => setDraft({ ...draft, site: e.target.value })}>
                <option value="">All sites</option>
                {sites.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </KitField>
            <KitField label="Division">
              <NativeSelect value={draft.division} onChange={(e) => setDraft({ ...draft, division: e.target.value })}>
                <option value="">All divisions</option>
                {divisions.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
                <option value="none">No division</option>
              </NativeSelect>
            </KitField>
          </FilterSheet>
          {providers.data && (
            <span className="text-muted-foreground ml-auto text-xs tabular-nums" aria-live="polite">
              {rows.length} of {providers.data.length} providers
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick filters">
          <FilterChip on={filters.quick.includes("language")} onToggle={() => setFilters((f) => ({ ...f, quick: f.quick.includes("language") ? f.quick.filter((x) => x !== "language") : [...f.quick, "language"] }))}>
            Needs a language
          </FilterChip>
        </div>
        <SavedViewsBar
          views={saved.views}
          current={filters}
          canSave={anyFilter}
          onApply={(f) => setFilters(JSON.stringify(f) === JSON.stringify(filters) ? NO_FILTERS : f)}
          onSave={(name) => (saved.save(name, filters), toast(`View “${name}” saved on this device.`))}
          onRemove={saved.remove}
        />
      </div>

      <SplitPane id="providers" side={editor} sideLabel="Provider editor" showSide={isWide && !!editor} stackBelow={0} maxShare={0.5}>
        <Card className="py-0">
          <CardContent className="px-0">
            <DataTable
              label="Providers"
              rows={rows}
              getRowId={(p) => p.id}
              loading={providers.isPending}
              error={providers.isError ? { message: errorMessage(providers.error), onRetry: () => providers.refetch() } : null}
              empty={
                q || anyFilter ? (
                  <EmptyState title="No providers match" action={<Button variant="outline" onClick={() => (setQ(""), setFilters(NO_FILTERS))}>Clear search and filters</Button>} />
                ) : (
                  <EmptyState icon={Stethoscope} title="No providers yet" action={<SetupLink step="people" />}>
                    Add your first provider, or connect a Google Sheet that lists them.
                  </EmptyState>
                )
              }
              onRowClick={(p) => setSelection({ mode: "edit", id: p.id })}
              rowLabel={(p) => `Edit ${p.name}`}
              isRowSelected={(p) => selected?.id === p.id}
              defaultSort={{ id: "name", dir: "asc" }}
              cardRow={{
                avatar: (p) => <ScribeAvatar name={p.name.replace(/^dr\.?\s+/i, "")} photoUrl={null} size="sm" />,
                title: (p) => <span className="truncate font-medium">{p.name}</span>,
                line: (p) =>
                  [p.specialty, p.divisionId ? divisionName.get(p.divisionId) : null, regulars.get(p.id)?.regular ? `Regular: ${regulars.get(p.id)!.regular}` : "No regular scribe"]
                    .filter(Boolean)
                    .join(" · "),
              }}
              columns={columns}
            />
          </CardContent>
        </Card>
      </SplitPane>
      {/* PPL18: below 1024px the editor opens as a sheet over the list, not below it. */}
      {!isWide && (
        <Dialog open={!!editor} onOpenChange={(o) => !o && setSelection(null)} fullScreenOnPhone aria-label={selected ? `Edit ${selected.name}` : "Add provider"}>
          {editor}
        </Dialog>
      )}
      {canEdit && <Fab label="Add provider" onClick={() => setSelection({ mode: "new" })} />}
    </div>
  );
}

type ProviderQuick = "noRegular" | "noEmail" | "language";
interface ProviderFilters {
  site: string;
  /** "" all, "none" or a division id. */
  division: string;
  quick: ProviderQuick[];
}
const NO_FILTERS: ProviderFilters = { site: "", division: "", quick: [] };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** "a@x.com, b@x.com" or one per line, to a clean list (max 10, like the API). */
const splitEmails = (text: string) => [...new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))].slice(0, 10);

function ProviderForm({ provider, variant, onDone }: { provider?: DirectoryProvider; variant: "panel" | "dialog"; onDone: (createdId?: string) => void }) {
  const sites = useSites();
  // Chief Scribes see the record read-only and suggest changes instead (docs/adr/0011).
  const canEdit = useCan("edit_directory");
  const [form, setForm] = useState({
    name: provider?.name ?? "",
    email: provider?.email ?? "",
    teamEmails: (provider?.teamEmails ?? []).join(", "),
    phone: provider?.phone ?? "",
    specialty: provider?.specialty ?? "",
    siteIds: provider?.siteIds ?? [],
    divisionId: provider?.divisionId ?? "",
    language: provider?.language ?? "",
    genderPreference: (provider?.genderPreference ?? "") as "" | "female" | "male",
  });
  const divisions = useDivisions();
  const badTeam = splitEmails(form.teamEmails).filter((e) => !EMAIL_RE.test(e));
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
        teamEmails: splitEmails(form.teamEmails),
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
      toast(provider ? `${row.name} saved.` : `${row.name} added.`);
      if (!provider) onDone(row.id);
    },
  });
  const remove = useMutation({
    mutationFn: () => del(`/api/directory/providers/${provider!.id}`),
    onSuccess: () => {
      toast(`${provider!.name} deleted.`);
      onDone();
    },
  });

  const formId = provider ? `provider-form-${provider.id}` : "provider-form-new";
  const askDelete = async () => {
    const ok = await confirm({
      title: `Delete ${provider!.name}?`,
      description: "Their preference documents are deleted too. This can't be undone. (A provider with shifts can't be deleted.)",
      confirmLabel: "Delete provider",
      destructive: true,
    });
    if (ok) remove.mutate();
  };
  const title = provider ? provider.name : "Add provider";
  // PPL15: Delete lives in a menu, never beside Save or Edit.
  const more = canEdit && provider && (
    <Menu label={`More actions for ${provider.name}`}>
      <MenuItem destructive onSelect={() => void askDelete()}>
        <Trash2 /> Delete provider
      </MenuItem>
    </Menu>
  );
  const formEl = (
    <form
      id={formId}
      className="grid gap-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!badTeam.length) save.mutate();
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
              <p id="p-email-hint" className="text-muted-foreground text-xs">Provider notices go here.</p>
            </Field>
            <Field label="Team emails" htmlFor="p-team" className="col-span-2">
              <Input
                id="p-team"
                aria-describedby="p-team-hint"
                placeholder="office@clinic.com, ma@clinic.com"
                value={form.teamEmails}
                aria-invalid={badTeam.length > 0 || undefined}
                onChange={(e) => set("teamEmails", e.target.value)}
              />
              <p id="p-team-hint" className={badTeam.length ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
                {badTeam.length
                  ? `Check ${badTeam.join(", ")}: that isn't an email address.`
                  : "Their office manager or medical assistants. They get a copy of every provider email (see Automatic emails)."}
              </p>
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
    </form>
  );
  const extras = provider && (
    <>
      <SheetProvenance kind="providers" id={provider.id} />
      <Separator className="my-4" />
      <div className="grid gap-stack">
        <div>
          <div className="text-sm font-medium">Preference Documents</div>
          <p className="text-muted-foreground text-xs">Scribes with shifts for this provider can view these.</p>
        </div>
        {docs.isPending ? <Skeleton className="h-6" /> : <DocumentList documents={docs.data ?? []} canDelete={canEdit} />}
        {canEdit && <DocumentUpload providerId={provider.id} />}
      </div>
      <Separator className="my-4" />
      {/* Preference sheet summary (CHF5, docs/adr/0048): 5 points scribes see once a chief approves them. */}
      <PreferenceSummaryPanel providerId={provider.id} documents={docs.data ?? []} canEdit={canEdit} />
    </>
  );
  const actions = canEdit && (
    <>
      <Button type="button" variant="ghost" onClick={() => onDone()}>
        Cancel
      </Button>
      <Button type="submit" form={formId} loading={save.isPending}>
        {provider ? "Save" : "Add provider"}
      </Button>
    </>
  );
  const panels = provider && (
    <>
      {/* Onboarding checklist, needed skills, read-only link and pulse (workstream 7). */}
      <ProviderToolsPanel key={`tools-${provider.id}`} providerId={provider.id} />
      {/* Scribe intros (round two WS6, docs/adr/0030). */}
      <ProviderIntrosPanel key={`intros-${provider.id}`} providerId={provider.id} />
      {/* Provider portal (docs/adr/0051): requests from the provider's team, and who can sign in. */}
      <ProviderPortalPanel key={`portal-${provider.id}`} providerId={provider.id} providerName={provider.name} providerEmail={provider.email} teamEmails={provider.teamEmails} />
    </>
  );

  if (variant === "dialog")
    return (
      <>
        <DialogHeader>
          <div className="flex items-center gap-stack pr-8">
            <DialogTitle className="min-w-0 flex-1 truncate">{title}</DialogTitle>
            {more}
          </div>
        </DialogHeader>
        <DialogBody>
          {formEl}
          {extras}
          {panels}
        </DialogBody>
        {actions && <DialogFooter>{actions}</DialogFooter>}
      </>
    );

  return (
    <div className="grid gap-group">
      <section
        id="directory-editor"
        aria-label={title}
        className="bg-card rounded-card flex max-h-[calc(100svh-3rem)] flex-col border lg:sticky lg:top-6"
        onKeyDown={(e) => e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea, select") && onDone()}
      >
        <div className="flex items-center gap-stack border-b p-4">
          <h2 className="text-title-card min-w-0 flex-1 truncate font-semibold">{title}</h2>
          {more}
          <Button variant="ghost" size="icon-sm" aria-label="Close editor" onClick={() => onDone()}>
            <X />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {formEl}
          {extras}
        </div>
        {actions && <div className="flex items-center justify-end gap-stack border-t px-4 py-3">{actions}</div>}
      </section>
      {panels}
    </div>
  );
}
